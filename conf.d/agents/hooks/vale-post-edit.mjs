#!/usr/bin/env node
// Agent PostToolUse hook for Write/Edit/MultiEdit. In repos that opt in with a
// .vale.ini or _vale.ini, lints the prose file the agent just changed and feeds
// back only the warnings and errors that the change introduced (exit 2). Stays
// silent for non-prose files, repos without a Vale config, and clean edits.
//
// Usage: fleet-vale-post-edit [--vale /path/to/vale]  (hook JSON on stdin)
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, extname, join, parse, relative } from "node:path";
import { fileURLToPath } from "node:url";

const PROSE_EXT = new Set([".md", ".mdx", ".markdown", ".txt", ".rst", ".adoc"]);
const CONFIG_NAMES = [".vale.ini", "_vale.ini"];
const MAX_REPORTED = 20;

export function parseValePath(argv) {
  const idx = argv.indexOf("--vale");
  return idx >= 0 && argv[idx + 1] ? argv[idx + 1] : "vale";
}

export function findConfig(file) {
  for (let dir = dirname(file); ; dir = dirname(dir)) {
    for (const name of CONFIG_NAMES) {
      const candidate = join(dir, name);
      if (existsSync(candidate)) return { configPath: candidate, cwd: dir };
    }
    if (dir === parse(dir).root) break;
  }
  return null;
}

export function defaultEnv(env = process.env, home = homedir()) {
  if (env.VALE_STYLES_PATH) return env;
  const dataHome = env.XDG_DATA_HOME || join(home, ".local", "share");
  const stylesDir = join(dataHome, "vale", "styles");
  // Leave VALE_STYLES_PATH unset when the user styles dir does not exist so
  // Vale falls back to its own default resolution.
  return existsSync(stylesDir) ? { ...env, VALE_STYLES_PATH: stylesDir } : env;
}

// Returns alerts, or throws on a Vale runtime/config error (exit >= 2).
function lint(vale, { configPath, cwd }, { file, text, ext }) {
  const args = [`--config=${configPath}`, "--output=JSON", "--minAlertLevel=warning", "--no-exit"];
  const opts = {
    cwd,
    env: defaultEnv(),
    encoding: "utf8",
    timeout: 8_000,
    maxBuffer: 16 << 20,
    stdio: ["pipe", "pipe", "pipe"],
  };
  const out = file
    ? execFileSync(vale, [...args, file], opts)
    : execFileSync(vale, [...args, `--ext=${ext}`], { ...opts, input: text });
  const parsed = out.trim() ? JSON.parse(out) : {};
  return Object.values(parsed).flat();
}

const key = (a) => `${a.Check}\u0000${a.Match}`;

// Alerts in `after` beyond what `before` already had, matched by check and text.
export function introduced(before, after) {
  const budget = new Map();
  for (const a of before) budget.set(key(a), (budget.get(key(a)) ?? 0) + 1);
  return after.filter((a) => {
    const left = budget.get(key(a)) ?? 0;
    if (left > 0) budget.set(key(a), left - 1);
    return left === 0;
  });
}

function main() {
  const vale = parseValePath(process.argv.slice(2));
  const event = JSON.parse(readFileSync(0, "utf8"));
  const file = event.tool_input?.file_path;
  if (!file || !PROSE_EXT.has(extname(file).toLowerCase()) || !existsSync(file)) return 0;

  const found = findConfig(file);
  if (!found) return 0;

  let added;
  try {
    const after = lint(vale, found, { file });
    if (after.length === 0) return 0;
    const original = event.tool_response?.originalFile;
    const before = original ? lint(vale, found, { text: original, ext: extname(file) }) : [];
    added = introduced(before, after);
  } catch (err) {
    // Broken config or missing binary: tell the user, don't derail the agent.
    process.stderr.write(`fleet-vale-post-edit: ${err.stderr || err.message}\n`);
    return 1;
  }
  if (added.length === 0) return 0;

  const shown = added.slice(0, MAX_REPORTED).map(
    (a) => `  ${a.Line}:${a.Span[0]} ${a.Severity} ${a.Check}: ${a.Message}`,
  );
  const more = added.length > shown.length ? [`  …and ${added.length - shown.length} more`] : [];
  process.stderr.write(
    [
      `Vale flagged prose this edit introduced in ${relative(found.cwd, file)}:`,
      ...shown,
      ...more,
      "Rewrite the flagged passages so the pattern is gone, not reworded around the rule.",
    ].join("\n") + "\n",
  );
  return 2;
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
  process.exitCode = main();
}
