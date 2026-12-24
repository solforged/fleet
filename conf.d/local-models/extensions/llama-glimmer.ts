import { spawn } from "node:child_process";
import { homedir } from "node:os";
import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";
import { contextWindow, freePort, host, type ModelServer, registerGlimmerProvider, servesModel } from "./glimmer-provider.mts";

const modelId = "glimmer_1_5_uncensored";
const startupTimeout = 180_000;

function startServer(): ModelServer {
  const port = freePort();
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
      if (!await servesModel(baseUrl, modelId)) {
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

export default function (pi: ExtensionAPI) {
  registerGlimmerProvider(pi, {
    provider: "llama-glimmer",
    api: "llama-glimmer-openai",
    modelId,
    modelName: "Muse Glimmer 1.5 Uncensored",
    startServer,
  });
}
