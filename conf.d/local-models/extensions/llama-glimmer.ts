import { type ChildProcess, spawn } from "node:child_process";
import { homedir } from "node:os";
import { AssistantMessageEventStream, streamSimple } from "@oh-my-pi/pi-ai";
import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";

const provider = "llama-glimmer";
const modelId = "glimmer_1_5_uncensored";
const host = "127.0.0.1";
const contextWindow = 500_000;
const startupTimeout = 180_000;

interface LlamaServer {
  child: ChildProcess;
  ready: Promise<string>;
}

function startServer(): LlamaServer {
  // The CLI rejects port 0. Ask the OS for a free port, then let llama-server bind it.
  const listener = Bun.listen({ hostname: host, port: 0, socket: { data() {} } });
  const port = String(listener.port);
  listener.stop(true);

  const baseUrl = `http://${host}:${port}/v1`;
  const child = spawn(
    "fleet-llama",
    ["serve", "--host", host, "--port", port, "--ctx-size", String(contextWindow)],
    { cwd: homedir(), detached: true, stdio: ["ignore", "ignore", "pipe"] },
  );
  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => {
    stderr = (stderr + chunk).slice(-8192);
  });

  const { promise: loaded, resolve, reject } = Promise.withResolvers<void>();
  let settled = false;
  const fail = (error: Error) => {
    if (settled) return;
    settled = true;
    reject(error);
  };
  child.once("error", error => fail(error));
  child.once("close", (code, signal) => {
    fail(new Error(
      `llama-server exited during startup (${signal ?? code}). Check \`fleet-llama ready\` and run \`hf download AtomicChat/Muse-Glimmer-1.5-30B-Uncensored-GGUF Muse-Glimmer-1.5-30B-Uncensored-Q8_0.gguf\` if the model is missing.\n${stderr.trim()}`,
    ));
  });

  void (async () => {
    const deadline = Date.now() + startupTimeout;
    while (!settled && Date.now() < deadline) {
      try {
        const response = await fetch(`http://${host}:${port}/health`, { signal: AbortSignal.timeout(2_000) });
        if (response.ok) break;
      } catch {
        // The server is still binding or loading the model.
      }
      await new Promise(wait => setTimeout(wait, 500));
    }
    if (settled) return;
    if (Date.now() >= deadline) {
      fail(new Error(`llama-server did not finish loading within ${startupTimeout / 1000} seconds.\n${stderr.trim()}`));
      return;
    }
    try {
      const response = await fetch(`${baseUrl}/models`, { signal: AbortSignal.timeout(5_000) });
      const models = response.ok ? (await response.json() as { data: { id: string }[] }).data : [];
      if (!models.some(model => model.id === modelId)) {
        throw new Error(`llama-server is not serving ${modelId}.`);
      }
      settled = true;
      resolve();
    } catch (error) {
      fail(error instanceof Error ? error : new Error(String(error)));
    }
  })();

  return {
    child,
    ready: loaded.then(() => baseUrl),
  };
}

function waitForServer(ready: Promise<string>, signal?: AbortSignal) {
  if (!signal) return ready;
  signal.throwIfAborted();
  const { promise, reject } = Promise.withResolvers<never>();
  const abort = () => reject(signal.reason);
  signal.addEventListener("abort", abort, { once: true });
  return Promise.race([ready, promise]).finally(() => signal.removeEventListener("abort", abort));
}

export default function (pi: ExtensionAPI) {
  let server: LlamaServer | undefined;
  function stopServer() {
    const child = server?.child;
    server = undefined;
    if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
    try {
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

  pi.on("session_shutdown", stopServer);

  pi.registerProvider(provider, {
    baseUrl: `http://${host}/v1`,
    apiKey: provider,
    api: "llama-glimmer-openai",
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
      name: "Muse Glimmer 1.5 Uncensored",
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
