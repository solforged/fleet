import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { parseHarness, summarize } from "./diff-budget-stop.mjs";

const HOOK = join(dirname(fileURLToPath(import.meta.url)), "diff-budget-stop.mjs");

test("parseHarness selects explicit harness or defaults to agy", () => {
  assert.equal(parseHarness(["--harness", "claude"]), "claude");
  assert.equal(parseHarness(["--harness", "agy"]), "agy");
  assert.equal(parseHarness([]), "agy");
});

test("summarize separates prod, test, docs, lockfiles, and renames", () => {
  const numstat = [
    "120\t10\tsrc/app.ts",
    "50\t0\tsrc/{old => new}/util.ts",
    "200\t5\tsrc/app.test.ts",
    "500\t0\tmise.lock",
    "300\t0\tdocs/guide.md",
    "-\t-\tassets/logo.png",
  ].join("\n");

  const { prod, test: tests, netProd } = summarize(numstat);
  assert.equal(netProd, 160);
  assert.deepEqual(prod.files, [
    { path: "src/app.ts", net: 110, churn: 130 },
    { path: "src/new/util.ts", net: 50, churn: 50 },
  ]);
  assert.deepEqual(tests, { add: 200, del: 5, files: 1 });
});

test("symlinked executable runs main and returns allow JSON outside git repos", () => {
  const dir = mkdtempSync(join(tmpdir(), "diff-budget-"));
  try {
    const link = join(dir, "fleet-diff-budget-stop");
    symlinkSync(HOOK, link);
    const res = spawnSync(link, ["--harness", "agy"], {
      input: JSON.stringify({ cwd: dir }),
      encoding: "utf8",
    });
    assert.equal(res.status, 0);
    assert.equal(res.stdout.trim(), "{}");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
