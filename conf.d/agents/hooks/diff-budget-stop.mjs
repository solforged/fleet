#!/usr/bin/env node
// One-shot Stop hook for Antigravity (`--harness agy`) and Claude Code
// (`--harness claude`). Stays silent on normal edits; when net production lines
// added across the branch/working tree reach the threshold, asks the agent once
// to audit complexity vs. payoff before stopping.
//
// Usage: fleet-diff-budget-stop [--harness agy|claude]  (hook JSON on stdin)
//
// Configure per repo:
//   git config --local diff-budget.hook false
//   git config --local diff-budget.threshold 400
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_THRESHOLD = 350;
const TIMEOUT_MS = 3_000;
const LOCKFILE_RE = /(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)$|\.lock$/i;
const TEST_PATH_RE = /(?:^|\/)(?:tests?|__tests__|spec|specs|fixtures)\/|(?:\.|_)(?:test|spec)\.[^/]+$/i;
const DOC_PATH_RE = /(?:^|\/)docs\/|\.(?:md|mdx|markdown|txt)$/i;

const EXCLUDES = [
  ":(exclude,attr:linguist-generated)",
  ":(exclude,attr:linguist-generated=true)",
  ":(exclude,attr:linguist-vendored)",
  ":(exclude,attr:linguist-vendored=true)",
];

export function parseHarness(argv) {
  const idx = argv.indexOf("--harness");
  return idx >= 0 && argv[idx + 1] ? argv[idx + 1] : "agy";
}

function git(cwd, args) {
  try {
    return execFileSync("git", ["--no-optional-locks", ...args], {
      cwd,
      encoding: "utf8",
      timeout: TIMEOUT_MS,
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return null;
  }
}

function getThreshold(cwd) {
  const envVal = Number(process.env.DIFF_BUDGET_THRESHOLD);
  if (Number.isFinite(envVal) && envVal > 0) return envVal;
  const cfg = git(cwd, ["config", "get", "--type=int", "diff-budget.threshold"]);
  const parsed = cfg ? Number(cfg.trim()) : NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_THRESHOLD;
}

function collectNumstat(cwd) {
  const head = git(cwd, ["rev-parse", "--verify", "-q", "HEAD"])?.trim();
  if (!head) {
    const staged = git(cwd, ["diff", "--cached", "--numstat", "--find-renames", "--", ".", ...EXCLUDES]) ?? "";
    const unstaged = git(cwd, ["diff", "--numstat", "--find-renames", "--", ".", ...EXCLUDES]) ?? "";
    return `${staged}\n${unstaged}`;
  }
  for (const ref of ["origin/HEAD", "origin/main", "main", "origin/master", "master"]) {
    const mb = git(cwd, ["merge-base", "HEAD", ref])?.trim();
    if (mb && mb !== head) {
      return git(cwd, ["diff", "--numstat", "--find-renames", mb, "--", ".", ...EXCLUDES]) ?? "";
    }
  }
  return git(cwd, ["diff", "--numstat", "--find-renames", "HEAD", "--", ".", ...EXCLUDES]) ?? "";
}

export function summarize(numstat) {
  const prod = { add: 0, del: 0, files: [] };
  const test = { add: 0, del: 0, files: 0 };
  for (const raw of numstat.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const parts = line.split("\t");
    if (parts.length < 3) continue;
    const add = Number(parts[0]);
    const del = Number(parts[1]);
    if (!Number.isFinite(add) || !Number.isFinite(del)) continue;
    const path = parts.slice(2).join("\t").replace(/\{[^{}]* => ([^{}]*)\}/g, "$1").replace(/^.* => /, "");
    if (LOCKFILE_RE.test(path) || DOC_PATH_RE.test(path)) continue;
    if (TEST_PATH_RE.test(path)) {
      test.add += add;
      test.del += del;
      test.files++;
    } else {
      prod.add += add;
      prod.del += del;
      prod.files.push({ path, net: add - del, churn: add + del });
    }
  }
  prod.files.sort((a, b) => b.net - a.net || b.churn - a.churn);
  return { prod, test, netProd: prod.add - prod.del };
}

function alreadyPrompted(sessionKey, fingerprint) {
  const stateHome = process.env.XDG_STATE_HOME || join(homedir(), ".local", "state");
  const file = join(stateHome, "diff-budget", "seen.json");
  let seen = {};
  try {
    seen = JSON.parse(readFileSync(file, "utf8")) || {};
  } catch {
    seen = {};
  }
  if (seen[sessionKey] === fingerprint) return true;
  seen[sessionKey] = fingerprint;
  const entries = Object.entries(seen);
  if (entries.length > 100) seen = Object.fromEntries(entries.slice(-100));
  try {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(file, `${JSON.stringify(seen)}\n`, { mode: 0o600 });
  } catch {
    // Non-fatal; continuationActive / stop_hook_active still prevents looping.
  }
  return false;
}

function allow() {
  process.stdout.write("{}\n");
}

function main() {
  const harness = parseHarness(process.argv.slice(2));
  let payload = {};
  try {
    const raw = readFileSync(0, "utf8").trim();
    if (raw) payload = JSON.parse(raw);
  } catch {
    allow();
    return;
  }

  if (harness === "agy") {
    if (payload.continuationActive) { allow(); return; }
    if (payload.terminationReason && payload.terminationReason !== "NO_TOOL_CALL") { allow(); return; }
  } else if (payload.stop_hook_active) {
    allow();
    return;
  }

  const cwd = typeof payload.cwd === "string" && payload.cwd ? payload.cwd : process.cwd();
  const root = git(cwd, ["rev-parse", "--show-toplevel"])?.trim();
  if (!root) { allow(); return; }

  const enabled = git(cwd, ["config", "get", "--type=bool", "--default=true", "diff-budget.hook"])?.trim();
  if (enabled === "false") { allow(); return; }

  const threshold = getThreshold(cwd);
  const numstat = collectNumstat(cwd);
  const { prod, test, netProd } = summarize(numstat);
  if (netProd < threshold) { allow(); return; }

  const sessionKey = String(payload.conversationId || payload.session_id || root);
  const fingerprint = createHash("sha256").update(numstat).digest("hex").slice(0, 16);
  if (alreadyPrompted(sessionKey, fingerprint)) { allow(); return; }

  const top = prod.files.slice(0, 4).map((f) => `${f.path} (${f.net >= 0 ? "+" : ""}${f.net})`).join(", ");
  const testNote = test.files ? `, plus +${test.add}/-${test.del} test lines` : "";
  const reason = [
    `Diff budget check: this change adds +${prod.add}/-${prod.del} (net +${netProd}) production lines across ${prod.files.length} file(s)${testNote} [top: ${top}].`,
    "Before finishing, step back and audit complexity vs. payoff:",
    "(1) check whether any parallel/bifurcated code paths or fallback branches can be collapsed by reshaping one existing abstraction without over-abstracting;",
    "(2) weigh whether the fix or guarantee justifies this footprint, or whether a narrower cut or dropping the change is better.",
    "If you keep it as written, state that tradeoff briefly in your reply.",
  ].join(" ");

  const decision = harness === "claude" ? "block" : "continue";
  process.stdout.write(`${JSON.stringify({ decision, reason })}\n`);
}

function isMain() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMain()) {
  main();
}
