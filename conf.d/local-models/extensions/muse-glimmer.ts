import { spawn } from "node:child_process";
import { homedir } from "node:os";
import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";
import { contextWindow, freePort, host, type ModelServer, registerGlimmerProvider, servesModel } from "./glimmer-provider.mts";

const modelId = "glimmer_1_5";

function startServer(): ModelServer {
  const port = freePort();
  const baseUrl = `http://${host}:${port}/v1`;
  const args = ["serve", "--host", host, "--port", port, "--context", String(contextWindow)];
  if (process.platform === "darwin") args.push("--kv-storage", "q4_gs32_zpf16");
  const child = spawn("fleet-muse", args, {
    cwd: homedir(), detached: true, stdio: ["ignore", "ignore", "pipe"],
  });
  let stderr = "";
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const timer = setTimeout(() => reject(new Error("Muse Inference did not finish loading within 45 seconds.")), 45_000);
  child.once("error", reject);
  child.once("close", () => reject(new Error(
    `Muse Inference exited during startup. Check \`models status\` or run \`models pull glimmer\`.\n${stderr.trim()}`,
  )));
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", function onLog(chunk: string) {
    stderr = (stderr + chunk).slice(-4096);
    // Wait for our child, not just a listener on the port: the bind can race.
    if (stderr.includes("Application startup complete.")) {
      child.stderr.off("data", onLog);
      resolve();
    }
  });

  return {
    child,
    ready: promise.finally(() => clearTimeout(timer)).then(async () => {
      if (!await servesModel(baseUrl, modelId)) {
        throw new Error("Muse Inference is not serving Glimmer 1.5. Run `models pull glimmer`.");
      }
      return baseUrl;
    }),
  };
}

export default function (pi: ExtensionAPI) {
  // Meta's launcher registers the same provider itself.
  if (process.env.MUSE_INFERENCE_OMP_MODEL) return;

  registerGlimmerProvider(pi, {
    provider: "muse-inference",
    api: "muse-inference-openai",
    modelId,
    modelName: "Muse Glimmer 1.5",
    startServer,
  });
}
