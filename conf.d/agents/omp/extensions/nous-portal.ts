import { OAuthError } from "@oh-my-pi/pi-ai/error";
import { type OAuthCredentials, type OAuthLoginCallbacks, pollOAuthDeviceCodeFlow } from "@oh-my-pi/pi-ai/oauth";
import type { ExtensionAPI, ProviderConfig, ProviderModelConfig } from "@oh-my-pi/pi-coding-agent";

// Nous Portal: device-code login as Hermes Agent does it, then the OpenAI-compatible inference API.
const provider = "nous";
const portalUrl = "https://portal.nousresearch.com";
const inferenceUrl = "https://inference-api.nousresearch.com/v1";
// The Portal's only public OAuth client is Hermes's own.
const clientId = "hermes-cli";
const scope = "inference:invoke";
const formHeaders = { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" };

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  refresh_token_expires_in?: number;
  scope?: string;
  error?: string;
  error_description?: string;
}

interface CatalogRow {
  id: string;
  name?: string;
  context_length?: number | null;
  expiration_date?: string | null;
  architecture?: { input_modalities?: string[]; output_modalities?: string[] };
  pricing?: Record<string, string | null | undefined>;
  top_provider?: { max_completion_tokens?: number | null };
  supported_parameters?: string[];
  reasoning?: unknown;
}

function credentialsFrom(token: TokenResponse, previous?: OAuthCredentials): OAuthCredentials {
  const now = Date.now();
  if (!token.access_token) {
    throw new OAuthError("Nous Portal token response has no access_token", { kind: "validation", provider });
  }
  return {
    ...previous,
    access: token.access_token,
    // Refresh tokens are single-use and rotate; keep the old one only if the Portal sent none.
    refresh: token.refresh_token ?? previous?.refresh ?? "",
    expires: now + (token.expires_in ?? 0) * 1000,
    scope: token.scope ?? previous?.scope,
    refreshExpires: token.refresh_token_expires_in ? now + token.refresh_token_expires_in * 1000 : previous?.refreshExpires,
  };
}

function retryAfterMs(response: Response): number | undefined {
  const seconds = Number(response.headers.get("retry-after"));
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : undefined;
}

// Vercel's edge checkpoint in front of the Portal refuses some requests without judging the grant.
function edgeRefused(response: Response): boolean {
  return response.status === 408 || response.status === 429 || response.status >= 500
    || (response.status === 403 && response.headers.has("x-vercel-mitigated"));
}

async function login(callbacks: OAuthLoginCallbacks): Promise<OAuthCredentials> {
  const fetchImpl = callbacks.fetch ?? fetch;
  const response = await fetchImpl(`${portalUrl}/api/oauth/device/code`, {
    method: "POST",
    headers: formHeaders,
    body: new URLSearchParams({ client_id: clientId, scope }),
    signal: callbacks.signal,
  });
  if (!response.ok) {
    throw new OAuthError(`Nous Portal device authorization failed: HTTP ${response.status}`, {
      kind: "device-auth",
      provider,
      status: response.status,
    });
  }
  const device = await response.json() as {
    device_code: string;
    user_code: string;
    verification_uri_complete: string;
    expires_in: number;
    interval: number;
  };
  callbacks.onAuth({ url: device.verification_uri_complete, instructions: `Enter code: ${device.user_code}` });

  const token = await pollOAuthDeviceCodeFlow<TokenResponse>({
    intervalSeconds: device.interval,
    expiresInSeconds: device.expires_in,
    signal: callbacks.signal,
    async poll(signal) {
      const response = await fetchImpl(`${portalUrl}/api/oauth/token`, {
        method: "POST",
        headers: formHeaders,
        body: new URLSearchParams({
          grant_type: "urn:ietf:params:oauth:grant-type:device_code",
          client_id: clientId,
          device_code: device.device_code,
        }),
        signal,
      });
      if (response.ok) return { status: "complete", value: await response.json() as TokenResponse };
      const body = await response.json().catch(() => undefined) as TokenResponse | undefined;
      if (body?.error === "authorization_pending") return { status: "pending" };
      if (body?.error === "slow_down") return { status: "slow_down" };
      if (!body && edgeRefused(response)) return { status: "slow_down", retryAfterMs: retryAfterMs(response) };
      return { status: "failed", message: body?.error_description ?? body?.error ?? `HTTP ${response.status}` };
    },
  });
  return credentialsFrom(token);
}

async function refreshToken(credentials: OAuthCredentials, signal?: AbortSignal): Promise<OAuthCredentials> {
  // The Portal takes the refresh token in a header, not the form body.
  const response = await fetch(`${portalUrl}/api/oauth/token`, {
    method: "POST",
    headers: { ...formHeaders, "x-nous-refresh-token": credentials.refresh },
    body: new URLSearchParams({ grant_type: "refresh_token", client_id: clientId }),
    signal,
  });
  if (response.ok) return credentialsFrom(await response.json() as TokenResponse, credentials);

  const body = await response.json().catch(() => undefined) as TokenResponse | undefined;
  // Only an OAuth error code (or a bare 401/403 from the token endpoint) says the grant is dead.
  const code = body?.error ?? (!edgeRefused(response) && (response.status === 401 || response.status === 403)
    ? "invalid_grant"
    : undefined);
  throw new OAuthError(`Nous Portal token refresh failed: ${body?.error_description ?? code ?? `HTTP ${response.status}`}`, {
    kind: "token-refresh",
    provider,
    status: response.status,
    code,
    definitive: code === "invalid_grant" || code === "refresh_token_reused",
  });
}

function perMillion(price: string | null | undefined): number {
  const value = Number(price);
  return Number.isFinite(value) ? value * 1_000_000 : 0;
}

function toModel(row: CatalogRow): ProviderModelConfig | undefined {
  const output = row.architecture?.output_modalities ?? [];
  // Chat models only: skip embeddings, image generators, async batch tiers, and retired rows.
  if (output.length !== 1 || output[0] !== "text" || row.id.endsWith(":batch") || !row.context_length) return;
  if (row.expiration_date && Date.parse(row.expiration_date) <= Date.now()) return;
  const parameters = row.supported_parameters ?? [];
  const pricing = row.pricing ?? {};
  return {
    id: row.id,
    name: row.name ?? row.id,
    // Thinking levels come from omp's catalog rules for the model family.
    reasoning: row.reasoning != null || parameters.includes("reasoning"),
    supportsTools: parameters.includes("tools"),
    input: row.architecture?.input_modalities?.includes("image") ? ["text", "image"] : ["text"],
    cost: {
      input: perMillion(pricing.prompt),
      output: perMillion(pricing.completion),
      cacheRead: perMillion(pricing.input_cache_read),
      cacheWrite: perMillion(pricing.input_cache_write),
    },
    contextWindow: row.context_length,
    maxTokens: row.top_provider?.max_completion_tokens ?? row.context_length,
  };
}

async function fetchModels(apiKey: string | undefined): Promise<ProviderModelConfig[]> {
  const response = await fetch(`${inferenceUrl}/models`, {
    headers: apiKey ? { Accept: "application/json", Authorization: `Bearer ${apiKey}` } : { Accept: "application/json" },
  });
  if (!response.ok) throw new Error(`Nous Portal GET /models returned HTTP ${response.status}`);
  const { data } = await response.json() as { data: CatalogRow[] };
  return data.flatMap(row => toModel(row) ?? []);
}

export default function (pi: ExtensionAPI) {
  pi.registerProvider(provider, {
    baseUrl: inferenceUrl,
    api: "openai-completions",
    // The Portal serves OpenRouter's catalog schema and wire; this applies omp's OpenRouter rules.
    type: "openrouter",
    // A Portal API key, used when no /login credential is stored.
    apiKey: "NOUS_API_KEY",
    oauth: {
      name: "Nous Portal",
      login,
      refreshToken,
      getApiKey: credentials => credentials.access,
    },
    fetchDynamicModels: fetchModels,
  } as ProviderConfig);
}
