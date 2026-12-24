#!/usr/bin/env node
// Status line for Antigravity (`--harness agy`) and Claude Code (`--harness claude`).
// Reads the harness's JSON state payload from stdin and writes an ANSI-colored
// status line (terminal 16-color palette, Nerd Font icons) to stdout.
//
// Usage: fleet-statusline [--harness agy|claude]
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

const VCS_CACHE_MS = 2_000;
const VCS_TIMEOUT_MS = 1_500;
const CACHE_SHOWN_BELOW = 80;
const GAP = 2;

const SGR = {
  text: "",
  muted: "2",
  dim: "90",
  border: "90",
  accent: "35",
  success: "32",
  error: "31",
  warning: "33",
  blue: "34",
  teal: "36",
};

const THINKING_COLORS = {
  off: "border",
  minimal: "dim",
  low: "blue",
  medium: "accent",
  high: "teal",
  xhigh: "warning",
  max: "error",
};

const ICONS = {
  model: "\uEC19",
  folder: "\uF115",
  branch: "\uF126",
  context: "\u{F029A}",
  cache: "\uF1C0",
  noBilling: "\u{F067A}",
};

const THINKING_ICONS = {
  off: "\u{F0766}",
  minimal: "\u{F0A9E}",
  low: "\u{F0A9F}",
  medium: "\u{F0AA1}",
  high: "\u{F0AA3}",
  xhigh: "\u{F0AA5}",
  max: "\u{F06D}",
};

const JJ_TEMPLATE = [
  "change_id.shortest(8)",
  'local_bookmarks.map(|b| b.name()).join(" ")',
  'parents.map(|p| p.local_bookmarks().map(|b| b.name()).join(" ")).join(" ")',
  "working_copies",
  'if(conflict, "conflict", "")',
].join(' ++ "\\t" ++ ') + ' ++ "\\n"';

// oxlint-disable-next-line no-control-regex
const ANSI_RE = /\x1b\[[0-9;:?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
// oxlint-disable-next-line no-control-regex
const ANSI_TOKEN_RE = /(\x1b\[[0-9;:?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\))/g;
const SEGMENTER = new Intl.Segmenter(undefined, { granularity: "grapheme" });

const fg = (name, text) => {
  const code = SGR[name];
  return code ? `\x1b[${code}m${text}\x1b[0m` : text;
};

const dim = (text) => fg("dim", text);

function isWideCodePoint(cp) {
  if (cp < 0x1100) return false;
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||
    cp === 0x2329 || cp === 0x232a ||
    (cp >= 0x2e80 && cp <= 0x303e) ||
    (cp >= 0x3040 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe10 && cp <= 0xfe19) ||
    (cp >= 0xfe30 && cp <= 0xfe6f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1faff) ||
    (cp >= 0x20000 && cp <= 0x3fffd)
  );
}

function graphemeWidth(grapheme) {
  if (!grapheme) return 0;
  if (/^[\p{Mark}\p{Format}\p{Control}]+$/u.test(grapheme)) return 0;
  const cp = grapheme.codePointAt(0);
  if (cp === undefined) return 0;
  if (grapheme.includes("\uFE0F") && cp >= 0x2300) return 2;
  return isWideCodePoint(cp) ? 2 : 1;
}

function visibleWidth(text) {
  const plain = text.replace(ANSI_RE, "");
  let total = 0;
  for (const { segment } of SEGMENTER.segment(plain)) total += graphemeWidth(segment);
  return total;
}

function truncateToWidth(text, maxWidth, ellipsis = "…") {
  if (maxWidth <= 0) return "";
  if (visibleWidth(text) <= maxWidth) return text;
  const ellWidth = visibleWidth(ellipsis);
  const target = Math.max(0, maxWidth - ellWidth);
  let out = "";
  let width = 0;
  let hasAnsi = false;
  for (const part of text.split(ANSI_TOKEN_RE)) {
    if (!part) continue;
    if (part.startsWith("\x1b")) {
      out += part;
      hasAnsi = true;
      continue;
    }
    for (const { segment } of SEGMENTER.segment(part)) {
      const w = graphemeWidth(segment);
      if (width + w > target) {
        return out + (hasAnsi ? "\x1b[0m" : "") + (ellWidth <= maxWidth ? ellipsis : "");
      }
      out += segment;
      width += w;
    }
  }
  return out + (hasAnsi ? "\x1b[0m" : "");
}

const measure = {
  width: visibleWidth,
  truncate: (text, width) => truncateToWidth(text, width, "…"),
};

function formatTokens(n) {
  if (n >= 1e6) return `${+(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}k`;
  return `${n}`;
}

function formatCost(cost, subscription = false) {
  const amount = cost > 0 ? cost.toFixed(cost >= 1 ? 2 : 3) : "";
  return subscription ? `${ICONS.noBilling}${amount && ` ${amount}`}` : `$${amount || "0"}`;
}

function displayPath(cwd, home, max = 40) {
  let path = cwd;
  if (home && (cwd === home || cwd.startsWith(`${home}/`))) path = `~${cwd.slice(home.length)}`;
  if (path.length <= max) return path;
  const parts = path.split("/");
  let tail = parts.pop();
  while (parts.length && tail.length + parts[parts.length - 1].length + 3 <= max) {
    tail = `${parts.pop()}/${tail}`;
  }
  return `…/${tail}`;
}

function worktreeHome(cwd, layout) {
  if (!layout || layout.gitDir === layout.commonDir || !layout.commonDir.endsWith("/.git")) return undefined;
  if (cwd !== layout.workTree && !cwd.startsWith(`${layout.workTree}/`)) return undefined;
  return layout.commonDir.slice(0, -"/.git".length) + cwd.slice(layout.workTree.length);
}

const branchLabel = (branch, worktree) => (worktree ? branch.replace(/^pi\//, "") : branch);

function modelLabel(name, effort) {
  let label = name.replace(/^Claude\s+/i, "");
  if (effort) {
    const escaped = effort.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    label = label.replace(new RegExp(`\\s*\\(${escaped}\\)$`, "i"), "");
  }
  return label;
}

const kind = (path) => {
  try {
    const s = statSync(path);
    return s.isDirectory() ? "dir" : s.isFile() ? "file" : undefined;
  } catch {
    return undefined;
  }
};
const present = (path) => {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
};
const readText = (path) => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
};
const canonical = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
};

function jjRepository(workTree) {
  const pointer = join(workTree, ".jj", "repo");
  const found = kind(pointer);
  const raw = found === "file" ? readText(pointer).trim() : "";
  const repo = found === "dir" ? pointer : raw ? resolve(dirname(pointer), raw) : undefined;
  return repo && kind(repo) === "dir" ? repo : undefined;
}

function findLayout(cwd) {
  for (let dir = resolve(cwd); ; dir = dirname(dir)) {
    const dotGit = join(dir, ".git");
    const found = kind(dotGit);
    if (found === "dir" && present(join(dotGit, "HEAD"))) {
      const jj = jjRepository(dir);
      return jj ? { workTree: dir, gitDir: dotGit, commonDir: dotGit, jj } : { workTree: dir, gitDir: dotGit, commonDir: dotGit };
    }
    if (found === "file") {
      const target = /^gitdir: (.+)$/m.exec(readText(dotGit))?.[1]?.trim();
      const gitDir = target ? resolve(dir, target) : undefined;
      if (!gitDir || !present(join(gitDir, "HEAD"))) return undefined;
      const linked = basename(dirname(gitDir)) === "worktrees" && present(join(gitDir, "commondir"));
      const commonDir = linked ? dirname(dirname(gitDir)) : gitDir;
      const jj = jjRepository(dir);
      return jj ? { workTree: dir, gitDir, commonDir, jj } : { workTree: dir, gitDir, commonDir };
    }
    if (dir === dirname(dir)) return undefined;
  }
}

function jjSafe(layout) {
  const repo = layout?.jj;
  if (!repo) return false;
  if (present(join(repo, "config.toml")) && !present(join(repo, "config-id"))) return false;
  const target = readText(join(repo, "store", "git_target")).trim();
  return Boolean(target && canonical(resolve(repo, "store", target)) === canonical(layout.commonDir));
}

function submoduleNames(text) {
  const names = new Set();
  for (const match of text.matchAll(/^[ \t]*\[[ \t]*submodule[ \t]+"((?:[^"\\\n]|\\.)*)"[ \t]*\]/gim)) {
    names.add(match[1].replace(/\\(.)/g, "$1"));
  }
  return [...names].slice(0, 200);
}

function gitEnv(layout) {
  const env = {
    ...process.env,
    GIT_DIR: layout.gitDir,
    GIT_WORK_TREE: layout.workTree,
    GIT_COMMON_DIR: layout.commonDir,
  };
  const config = [
    ["diff.ignoreSubmodules", "dirty"],
    ["status.submoduleSummary", "false"],
    ["submodule.recurse", "false"],
    ["fetch.recurseSubmodules", "false"],
    ...submoduleNames(readText(join(layout.workTree, ".gitmodules"))).map((name) => [`submodule.${name}.ignore`, "dirty"]),
  ];
  let count = Number(env.GIT_CONFIG_COUNT) || 0;
  for (const [key, value] of config) {
    env[`GIT_CONFIG_KEY_${count}`] = key;
    env[`GIT_CONFIG_VALUE_${count}`] = value;
    count++;
  }
  env.GIT_CONFIG_COUNT = String(count);
  return env;
}

function parseGitStatus(stdout) {
  const git = { ahead: 0, behind: 0, staged: 0, unstaged: 0, untracked: 0, conflicts: 0, changed: 0 };
  for (const line of stdout.split("\n")) {
    if (line.startsWith("# branch.head ")) {
      const head = line.slice(14);
      if (head !== "(detached)") git.branch = head;
    } else if (line.startsWith("# branch.oid ")) {
      const oid = line.slice(13);
      if (oid !== "(initial)") git.oid = oid;
    } else if (line.startsWith("# branch.ab ")) {
      const [ahead, behind] = line.slice(12).split(" ");
      git.ahead = Math.abs(Number(ahead)) || 0;
      git.behind = Math.abs(Number(behind)) || 0;
    } else if (line.startsWith("1 ") || line.startsWith("2 ")) {
      if (line[2] !== ".") git.staged++;
      if (line[3] !== ".") git.unstaged++;
      git.changed++;
    } else if (line.startsWith("u ")) {
      git.conflicts++;
      git.changed++;
    } else if (line.startsWith("? ")) {
      git.untracked++;
      git.changed++;
    }
  }
  return git;
}

function parseJj(stdout) {
  const [change, bookmarks = "", parents = "", copies = "", conflict = ""] = (stdout.split("\n")[0] || "").split("\t");
  if (!change) return undefined;
  const words = (text) => text.split(" ").filter(Boolean);
  return {
    change,
    bookmarks: words(bookmarks),
    parentBookmarks: words(parents),
    workspace: words(copies)[0]?.replace(/@$/, ""),
    conflict: conflict === "conflict",
  };
}

const jjLabel = (jj, worktree) =>
  worktree && jj.workspace ? branchLabel(jj.workspace, true) : jj.bookmarks[0] ?? jj.parentBookmarks[0] ?? jj.change;

function execAsync(file, args, options) {
  return new Promise((resolvePromise) => {
    execFile(file, args, { timeout: VCS_TIMEOUT_MS, encoding: "utf8", maxBuffer: 4 * 1024 * 1024, ...options }, (err, stdout) => {
      resolvePromise(err ? undefined : stdout);
    });
  });
}

function readVcsCache(cachePath) {
  try {
    const raw = JSON.parse(readFileSync(cachePath, "utf8"));
    if (raw && typeof raw.ts === "number" && Date.now() - raw.ts < VCS_CACHE_MS) return raw;
  } catch {}
  return undefined;
}

function writeVcsCache(cachePath, data) {
  try {
    const tmp = `${cachePath}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify({ ts: Date.now(), ...data }), { mode: 0o600 });
    renameSync(tmp, cachePath);
  } catch {}
}

async function inspectVcs(cwd, layout) {
  if (!layout) return { git: undefined, jj: undefined };
  const key = createHash("sha256").update(`${layout.workTree}\0${layout.gitDir}\0${layout.jj ?? ""}`).digest("hex").slice(0, 16);
  const cachePath = join(tmpdir(), `fleet-statusline-vcs-${process.getuid?.() ?? "u"}-${key}.json`);
  const cached = readVcsCache(cachePath);
  if (cached) return { git: cached.git, jj: cached.jj };

  const [gitOut, jjOut] = await Promise.all([
    execAsync("git", ["--no-optional-locks", "status", "--ignore-submodules=dirty", "--porcelain=v2", "--branch"], {
      cwd,
      env: gitEnv(layout),
    }),
    jjSafe(layout)
      ? execAsync("jj", ["--no-pager", "--color=never", "--ignore-working-copy", "-R", layout.workTree, "log", "--no-graph", "-r", "@", "-T", JJ_TEMPLATE], { cwd })
      : Promise.resolve(undefined),
  ]);

  const result = {
    git: gitOut === undefined ? undefined : parseGitStatus(gitOut),
    jj: jjOut === undefined ? undefined : parseJj(jjOut),
  };
  writeVcsCache(cachePath, result);
  return result;
}

const joined = (left, right) => measure.width(left) + measure.width(right) + (left && right ? GAP : 0);

function fitSegments(segments, separator, width) {
  const parts = segments.map((segment) => ({ ...segment }));
  const side = (name) => parts.filter((part) => (part.side ?? "left") === name).map((part) => part.text).join(separator);
  const span = () => joined(side("left"), side("right"));
  const order = [...parts].sort((a, b) => a.priority - b.priority);
  for (const part of order) {
    if (span() <= width) break;
    if (part.compact !== undefined) part.text = part.compact;
  }
  for (const part of order) {
    if (parts.length <= 1 || span() <= width) break;
    parts.splice(parts.indexOf(part), 1);
  }
  const right = measure.truncate(side("right"), width);
  const room = width - measure.width(right) - (right ? GAP : 0);
  return { left: room > 0 ? measure.truncate(side("left"), room) : "", right };
}

function layoutLines({ left, right }, statuses, name, width) {
  const line = (middle) => {
    const end = [middle, right].filter(Boolean).join("  ");
    return end ? left + " ".repeat(Math.max(0, width - measure.width(left) - measure.width(end))) + end : left;
  };
  const fits = (middle) => joined(left, [middle, right].filter(Boolean).join("  ")) <= width;
  const all = [...statuses, ...(name ? [name] : [])].join("  ");
  if (!all) return [line("")];
  if (fits(all)) return [line(all)];
  if (statuses.length && name && fits(statuses.join("  "))) return [line(statuses.join("  ")), measure.truncate(name, width)];
  return [line(""), measure.truncate(all, width)];
}

function agyEffort(model) {
  const direct = typeof model?.effort === "string" ? model.effort.toLowerCase().trim() : "";
  if (direct && THINKING_ICONS[direct]) return direct;
  const name = model?.display_name || model?.id || "";
  const match = /\((off|minimal|low|medium|high|xhigh|max)\)$/i.exec(name);
  return match ? match[1].toLowerCase() : undefined;
}

const positive = (n) => (Number.isInteger(n) && n > 0 ? n : undefined);
const nonEmpty = (text) => (typeof text === "string" && text.trim() ? text.trim() : undefined);

// The two harnesses send different payloads; map each to the fields the line draws.
// Claude Code passes no width in JSON but sets $COLUMNS, and its docs ask for a
// 4-column margin. A subscription shows up as rate_limits windows.
function readState(payload, harness) {
  const claude = harness === "claude";
  const level = claude ? payload.effort?.level : agyEffort(payload.model);
  return {
    cwd: payload.workspace?.current_dir || payload.cwd || process.cwd(),
    width: (claude ? positive(Number(process.env.COLUMNS) - 4) : positive(payload.terminal_width)) ?? (process.stdout.columns || 120),
    model: payload.model?.display_name ?? payload.model?.id ?? "no model",
    effort: THINKING_ICONS[level] ? level : undefined,
    cost: (claude ? payload.cost?.total_cost_usd : payload.cost?.total_usd) ?? 0,
    subscription: claude ? Boolean(payload.rate_limits?.five_hour || payload.rate_limits?.seven_day) : Boolean(payload.plan_tier),
    title: nonEmpty(claude ? payload.session_name : payload.conversation_title),
  };
}

function buildStatuses(payload) {
  const statuses = [];
  if (payload.vim?.mode) {
    const modeColor = payload.vim.mode === "INSERT" ? "success" : payload.vim.mode.startsWith("VISUAL") ? "warning" : "blue";
    statuses.push(fg(modeColor, payload.vim.mode));
  }
  if (payload.cycle_mode) {
    const modeColor = payload.cycle_mode === "plan" ? "blue" : payload.cycle_mode === "auto" ? "warning" : "teal";
    statuses.push(fg(modeColor, payload.cycle_mode));
  }
  if (payload.agent?.name) statuses.push(fg("accent", `@${payload.agent.name}`));
  if (payload.sandbox?.enabled) statuses.push(fg("teal", "sandbox"));
  if (payload.tool_confirmation_pending) statuses.push(fg("warning", "confirm"));
  const runningSubagents = Array.isArray(payload.subagents)
    ? payload.subagents.filter((s) => s?.status === "running").length
    : 0;
  if (runningSubagents > 0) statuses.push(fg("accent", `sub:${runningSubagents}`));
  if (payload.task_count > 0) statuses.push(fg("muted", `tasks:${payload.task_count}`));
  if (payload.pending_input_count > 0) statuses.push(dim(`queued:${payload.pending_input_count}`));
  if (payload.artifact_count > 0) statuses.push(dim(`art:${payload.artifact_count}`));
  return statuses;
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8").trim();
}

async function main() {
  const raw = await readStdin();
  if (!raw) return;
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    return;
  }

  const harness = process.argv[process.argv.indexOf("--harness") + 1] === "claude" ? "claude" : "agy";
  const { cwd, width, model, effort, cost, subscription, title } = readState(payload, harness);

  const layout = findLayout(cwd);
  const home = worktreeHome(cwd, layout);
  const { git, jj } = await inspectVcs(cwd, layout);

  const segments = [];

  // Path (priority 3, left)
  const shownPath = displayPath(home ?? cwd, process.env.HOME);
  const base = shownPath.split("/").pop() || shownPath;
  const wtMark = home ? dim(" (wt)") : "";
  segments.push({
    priority: 3,
    text: fg("muted", `${ICONS.folder} ${shownPath}`) + wtMark,
    compact: fg("muted", `${ICONS.folder} ${base}`) + wtMark,
  });

  // VCS: jj or git (priority 4, left)
  const branch = git?.branch ?? (git?.oid ? `@${git.oid.slice(0, 7)}` : undefined);
  if (jj) {
    const marks = [];
    if (jj.conflict) marks.push(fg("error", "!"));
    if (git?.changed) marks.push(fg("warning", `*${git.changed}`));
    const head = fg(git?.changed ? "warning" : "success", `${ICONS.branch} ${jjLabel(jj, Boolean(home))}`);
    segments.push({ priority: 4, text: [head, ...marks].join(" "), compact: head });
  } else if (branch) {
    const marks = [];
    if (git?.conflicts) marks.push(fg("error", `!${git.conflicts}`));
    if (git?.staged) marks.push(fg("success", `+${git.staged}`));
    if (git?.unstaged) marks.push(fg("warning", `*${git.unstaged}`));
    if (git?.untracked) marks.push(fg("muted", `?${git.untracked}`));
    if (git?.ahead) marks.push(fg("accent", `⇡${git.ahead}`));
    if (git?.behind) marks.push(fg("accent", `⇣${git.behind}`));
    const dirty = Boolean(git && (git.conflicts || git.staged || git.unstaged || git.untracked));
    const head = fg(dirty ? "warning" : "success", `${ICONS.branch} ${branchLabel(branch, Boolean(home))}`);
    segments.push({ priority: 4, text: [head, ...marks].join(" "), compact: head });
  }

  // Model + thinking/effort icon (priority 7, right)
  const modelIcon = effort
    ? fg(THINKING_COLORS[effort] ?? "accent", THINKING_ICONS[effort] ?? THINKING_ICONS.medium)
    : fg("text", ICONS.model);
  segments.push({
    priority: 7,
    side: "right",
    text: `${modelIcon} ${fg("text", modelLabel(model, effort))}`,
  });

  // Context usage (priority 5, right)
  const cw = payload.context_window;
  const ctxWindow = cw?.context_window_size || 0;
  const hasUsage = cw && (cw.current_usage != null || (typeof cw.used_percentage === "number" && cw.used_percentage > 0));
  const percent = hasUsage && typeof cw.used_percentage === "number" ? cw.used_percentage : null;
  const ctxLevel = (percent ?? 0) > 90 ? "error" : (percent ?? 0) > 70 ? "warning" : "muted";
  const used = `${ICONS.context} ${percent == null ? "?" : `${Math.round(percent)}%`}`;
  const fullCtx = ctxWindow > 0 ? `${used}/${formatTokens(ctxWindow)}` : used;
  segments.push({
    priority: 5,
    side: "right",
    text: fg(ctxLevel, fullCtx),
    compact: fg(ctxLevel, used),
  });

  // Cache hit rate when below threshold (priority 2, right)
  const cur = cw?.current_usage;
  if (cur) {
    const prompt = (cur.input_tokens || 0) + (cur.cache_read_input_tokens || 0) + (cur.cache_creation_input_tokens || 0);
    if (prompt > 0) {
      const cacheHit = ((cur.cache_read_input_tokens || 0) / prompt) * 100;
      if (cacheHit < CACHE_SHOWN_BELOW) {
        segments.push({
          priority: 2,
          side: "right",
          text: fg(cacheHit < 50 ? "warning" : "muted", `${ICONS.cache} ${Math.round(cacheHit)}%`),
        });
      }
    }
  }

  // Cost / subscription (priority 1, right)
  if (cost > 0 || subscription) {
    segments.push({
      priority: 1,
      side: "right",
      text: fg("muted", formatCost(cost, subscription)),
    });
  }

  const sides = fitSegments(segments, dim(" · "), width);
  const statuses = buildStatuses(payload);
  process.stdout.write(`${layoutLines(sides, statuses, title && dim(title), width).join("\n")}\n`);
}

await main();
