import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// Match omp's default profile. XDG takes over only once its omp root exists.
const xdg = process.env.XDG_CACHE_HOME && join(process.env.XDG_CACHE_HOME, "omp");
const agent = process.env.PI_CODING_AGENT_DIR || join(homedir(), ".omp", "agent");
const cache = join(!process.env.PI_CODING_AGENT_DIR && xdg && existsSync(xdg) ? xdg : agent, "cache");
const tiny = join(cache, "tiny-models");
const repo = join(tiny, "csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8");
export const weights = ["encoder.int8.onnx", "decoder.int8.onnx", "joiner.int8.onnx", "tokens.txt"]
  .map(name => join(repo, name));

// omp's setup probe tests just the four names, but the worker also fetches
// Silero and the native runtime when either is missing.
const modules = join(cache, "stt-runtime/sherpa-2.0.3/node_modules");
const dependencies = [
  join(tiny, "istupakov/silero-vad-onnx/silero_vad.onnx"),
  join(modules, "sherpa-onnx-node/package.json"),
  join(modules, `sherpa-onnx-${process.platform}-${process.arch}/package.json`),
];

export function present(path) {
  const stat = statSync(path, { throwIfNoEntry: false });
  return stat?.isFile() && stat.size > 0;
}

export function parakeetStatus() {
  if (!weights.every(present)) {
    return weights.some(file => existsSync(file) || existsSync(`${file}.part`)) ? "incomplete" : "missing";
  }
  return dependencies.every(present) ? "cached" : "missing detector or runtime";
}
