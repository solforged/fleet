import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), "models-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const cache = join(home, ".omp/agent/cache");
  const repo = join(cache, "tiny-models/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8");
  const detector = join(cache, "tiny-models/istupakov/silero-vad-onnx/silero_vad.onnx");
  mkdirSync(repo, { recursive: true });
  mkdirSync(dirname(detector), { recursive: true });
  writeFileSync(detector, "vad");
  for (const name of ["encoder.int8.onnx", "decoder.int8.onnx", "joiner.int8.onnx", "tokens.txt"]) {
    writeFileSync(join(repo, name), "model");
  }
  const run = (args, input, enabled = "") => {
    const env = { HOME: home, PATH: home };
    if (enabled !== undefined) env.FLEET_LOCAL_MODELS = enabled;
    return spawnSync(process.execPath, [join(import.meta.dirname, "models.mjs"), ...args], {
      input, encoding: "utf8", env,
    });
  };
  return { home, repo, detector, run };
}

test("disabled hosts reject pulls but allow confirmed, model-scoped removal", t => {
  const { repo, detector, run } = fixture(t);
  for (const model of ["parakeet", "glimmer"]) {
    assert.match(run(["pull", model]).stderr, /disabled/);
  }
  const tokens = join(repo, "tokens.txt");
  const partial = join(repo, "encoder.int8.onnx.part");
  writeFileSync(partial, "partial");
  assert.equal(run(["remove", "parakeet"], "\n").status, 0);
  assert.ok(existsSync(tokens));
  assert.equal(run(["remove", "parakeet"], "yes\n").status, 0);
  assert.ok(!existsSync(tokens) && !existsSync(partial));
  assert.ok(existsSync(detector));
});

test("a failed repair of an evicted runtime keeps cached weights", t => {
  const { run, repo } = fixture(t);
  const result = run(["pull"], undefined, "parakeet");
  assert.match(result.stderr, /spawn omp ENOENT/);
  assert.ok(existsSync(join(repo, "tokens.txt")));
  assert.ok(existsSync(join(repo, "encoder.int8.onnx")));
});

test("unset FLEET_LOCAL_MODELS defaults to parakeet and works via symlink", t => {
  const { home, repo } = fixture(t);
  const bin = join(home, "bin");
  mkdirSync(bin, { recursive: true });
  const link = join(bin, "models");
  symlinkSync(join(import.meta.dirname, "models.mjs"), link);

  // Put node's directory on PATH so #!/usr/bin/env node resolves, without fleet-muse.
  const env = { HOME: home, PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin` };
  const status = spawnSync(link, ["status"], { encoding: "utf8", env });
  assert.equal(status.status, 0, status.stderr);
  assert.match(status.stdout, /parakeet: enabled, missing detector or runtime/);
  assert.match(status.stdout, /glimmer: disabled, missing selection, runtime unavailable/);
  assert.match(status.stdout, /Prepare dictation: models pull parakeet/);

  const pullGlimmer = spawnSync(link, ["pull", "glimmer"], { encoding: "utf8", env });
  assert.equal(pullGlimmer.status, 1);
  assert.match(pullGlimmer.stderr, /glimmer is disabled on this host/);

  // Stub `omp` to verify PI_CONFIG_FILES resolves to ../speech.yml across the symlink.
  const stubOmp = join(bin, "omp");
  writeFileSync(stubOmp, "#!/bin/sh\nprintf 'CFG=%s\\n' \"$PI_CONFIG_FILES\"\nexit 1\n");
  chmodSync(stubOmp, 0o755);
  const pullParakeet = spawnSync(link, ["pull", "parakeet"], { encoding: "utf8", env });
  assert.equal(pullParakeet.status, 1);
  assert.match(pullParakeet.stdout, /conf\.d\/local-models\/speech\.yml/);
  assert.ok(existsSync(join(repo, "tokens.txt")));
});
