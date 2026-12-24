// Shared by muse-glimmer.ts and llama-glimmer.ts. omp only loads `.ts` and `.js`
// files as extensions, so `.mts` keeps this helper from being loaded as one.
import type { ChildProcess } from "node:child_process";
import { AssistantMessageEventStream, streamSimple } from "@oh-my-pi/pi-ai";
import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";

export const host = "127.0.0.1";
export const contextWindow = 500_000;

export interface ModelServer {
  child: ChildProcess;
  ready: Promise<string>;
}

interface GlimmerProvider {
  provider: string;
  api: string;
  modelId: string;
  modelName: string;
  startServer: () => ModelServer;
}

/** The server CLIs reject port 0, so ask the OS for a free port they can bind. */
export function freePort(): string {
  const listener = Bun.listen({ hostname: host, port: 0, socket: { data() {} } });
  const port = String(listener.port);
  listener.stop(true);
  return port;
}

export async function servesModel(baseUrl: string, modelId: string): Promise<boolean> {
  const response = await fetch(`${baseUrl}/models`, { signal: AbortSignal.timeout(5_000) });
  const models = response.ok ? (await response.json() as { data: { id: string }[] }).data : [];
  return models.some(model => model.id === modelId);
}

function waitForServer(ready: Promise<string>, signal?: AbortSignal) {
  if (!signal) return ready;
  signal.throwIfAborted();
  const { promise, reject } = Promise.withResolvers<never>();
  const abort = () => reject(signal.reason);
  signal.addEventListener("abort", abort, { once: true });
  return Promise.race([ready, promise]).finally(() => signal.removeEventListener("abort", abort));
}

export function registerGlimmerProvider(pi: ExtensionAPI, options: GlimmerProvider) {
  const { provider, api, modelId, modelName, startServer } = options;

  let server: ModelServer | undefined;
  function stopServer() {
    const child = server?.child;
    server = undefined;
    if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
    try {
      // The server and any native model worker share this process group.
      process.kill(-child.pid, "SIGTERM");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
    }
  }
  const ensureServer = async () => {
    if (server?.child.exitCode === null && server.child.signalCode === null) return server.ready;
    const started = startServer();
    server = started;
    try {
      return await started.ready;
    } catch (error) {
      if (server === started) stopServer();
      throw error;
    }
  };

  // omp can select this provider automatically when cloud credentials are
  // absent. Don't load the weights until the first actual request.
  pi.on("session_shutdown", stopServer);

  pi.registerProvider(provider, {
    baseUrl: `http://${host}/v1`,
    apiKey: provider,
    api,
    streamSimple(model, context, options) {
      const output = new AssistantMessageEventStream();
      void (async () => {
        options?.signal?.throwIfAborted();
        const baseUrl = await waitForServer(ensureServer(), options?.signal);
        const headers = { ...options?.headers };
        if (options?.sessionId) headers.session_id = options.sessionId;
        const response = streamSimple({ ...model, baseUrl, api: "openai-completions" }, context, { ...options, headers });
        for await (const event of response) output.push(event);
        output.end(await response.result());
      })().catch(error => output.fail(error));
      return output;
    },
    models: [{
      id: modelId,
      name: modelName,
      reasoning: true,
      thinking: { mode: "effort", efforts: ["low", "medium", "high", "xhigh"], requiresEffort: true },
      input: ["text"],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow,
      maxTokens: 32_768,
      compat: {
        supportsStore: false,
        supportsDeveloperRole: false,
        supportsReasoningEffort: true,
        supportsForcedToolChoice: false,
        maxTokensField: "max_tokens",
      },
    }],
  });
}
