// Pure transcript parsing, secret redaction, session normalization, and local
// command/rule/skill inventory for cross-harness workflow insights.
import { existsSync, lstatSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";

export const INSIGHTS_MARKER = "<!-- insights-run -->";

// Shell commands whose leading token says little about reusable workflows.
const SKIP_SHELL =
  /^(awk|cat|cd|cut|date|do|done|echo|else|fi|find|for|grep|head|if|jq|ls|mkdir|nl|printf|rg|rm|sed|set|sleep|sort|tail|test|then|tr|uniq|wc|while)$/;

const OPT_OUT_RE = /(?:^|[\s(])#noinsights(?:\b|$)/i;
const PEM_BLOCK_RE = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g;
const SECRET_TOKEN_RE =
  /\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-ant-[A-Za-z0-9_-]{20,}|sk-proj-[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9]{24,}|ops_[A-Za-z0-9_-]{20,}|AGE-SECRET-KEY-[A-Z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{16,}|AKIA[0-9A-Z]{16})\b/g;
const BEARER_RE = /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{24,}\b/g;
const CLAUDE_CMD_RE = /<command-name>(.*?)<\/command-name>[\s\S]*?<command-args>([\s\S]*?)<\/command-args>/;
const SLASH_CMD_RE = /^\/([a-z][a-z0-9:_-]*)(?:\s|$)/i;

const MAX_TURN_CHARS = 1200;
const MAX_ASSISTANT_CHARS = 500;
const MAX_ERROR_CHARS = 320;
const MAX_DIGEST_CHARS = 14000;
const MAX_ERROR_SAMPLES = 10;

export function redactSecrets(text) {
  if (!text) return "";
  return String(text)
    .replace(PEM_BLOCK_RE, "[REDACTED_PRIVATE_KEY]")
    .replace(SECRET_TOKEN_RE, "[REDACTED_SECRET]")
    .replace(BEARER_RE, "$1[REDACTED_TOKEN]");
}

export function cleanText(text, maxChars = MAX_TURN_CHARS) {
  const redacted = redactSecrets(text ?? "")
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return redacted.length <= maxChars ? redacted : `${redacted.slice(0, maxChars - 1)}…`;
}

export function extractBlockText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((b) => b && b.type === "text" && typeof b.text === "string")
    .map((b) => b.text)
    .join("\n");
}

export function extractLeadingSlashCommand(text) {
  const m = String(text ?? "").trim().match(SLASH_CMD_RE);
  return m ? m[1].toLowerCase() : null;
}

export function collectShellCommands(cmd, counts) {
  if (Array.isArray(cmd)) cmd = cmd.at(-1);
  for (const step of String(cmd ?? "").split("\n")[0].split(/&&|\|\||;/)) {
    const words = step
      .split("|")[0]
      .trim()
      .split(/\s+/)
      .filter((w) => w && !/^\w+=/.test(w));
    if (!words[0] || SKIP_SHELL.test(words[0]) || !/^[\w.~/-]+$/.test(words[0])) continue;
    const head = words.slice(0, words[1] && /^[a-z][\w:-]*$/.test(words[1]) ? 2 : 1).join(" ");
    counts[head] = (counts[head] ?? 0) + 1;
  }
}

const bump = (obj, key, n = 1) => {
  if (key) obj[key] = (obj[key] ?? 0) + n;
};

function parseTs(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value > 1e12 ? value : value * 1000;
  if (typeof value === "string" && value.trim()) {
    const ms = Date.parse(value);
    if (Number.isFinite(ms)) return ms;
  }
  return null;
}

function parseJsonLines(raw) {
  const out = [];
  for (const line of String(raw ?? "").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      out.push(JSON.parse(trimmed));
    } catch {
      // Ignore partial or malformed lines.
    }
  }
  return out;
}

const hasOptOut = (text) => Boolean(text && OPT_OUT_RE.test(text));

function inferProject(cwd, fallback = "?") {
  if (cwd && typeof cwd === "string") {
    const base = basename(cwd.replace(/\/+$/, ""));
    if (base) return base;
  }
  return fallback;
}

function createAccumulator(harness, meta = {}) {
  const state = {
    harness,
    sessionId: meta.sessionId ?? basename(meta.sourcePath ?? harness, ".jsonl"),
    sourcePath: meta.sourcePath ?? "",
    mtimeMs: meta.mtimeMs ?? 0,
    size: meta.size ?? 0,
    cwd: meta.cwd ?? "",
    projectFallback: meta.projectFallback ?? "?",
    title: "",
    optedOut: false,
    userTurns: 0,
    assistantTurns: 0,
    toolCalls: 0,
    toolErrors: 0,
    toolCounts: {},
    bashCommands: {},
    slashCommands: {},
    errorSamples: [],
    turns: [],
    timestamps: [],
  };

  return {
    state,
    addTs(raw) {
      const ts = parseTs(raw);
      if (ts != null) state.timestamps.push(ts);
    },
    addUser(rawText, rawEnvelope = rawText) {
      const slash = extractLeadingSlashCommand(rawText);
      const isBootstrapInsights =
        state.userTurns === 0 && (slash === "insights" || String(rawText ?? "").includes(INSIGHTS_MARKER));
      if (hasOptOut(rawEnvelope) || hasOptOut(rawText) || isBootstrapInsights) {
        state.optedOut = true;
      }
      if (slash) bump(state.slashCommands, slash);
      const cleaned = cleanText(rawText, MAX_TURN_CHARS);
      if (cleaned) {
        state.userTurns++;
        state.turns.push({ role: "user", text: cleaned });
      }
    },
    addAssistant(rawText) {
      const cleaned = cleanText(rawText, MAX_ASSISTANT_CHARS);
      if (cleaned) {
        state.assistantTurns++;
        state.turns.push({ role: "assistant", text: cleaned });
      }
    },
    addTool(name, bashCmd = null) {
      if (!name) return;
      state.toolCalls++;
      bump(state.toolCounts, name);
      if (bashCmd != null) collectShellCommands(bashCmd, state.bashCommands);
    },
    addError(tool, rawText) {
      state.toolErrors++;
      if (state.errorSamples.length < MAX_ERROR_SAMPLES) {
        const text = cleanText(rawText, MAX_ERROR_CHARS);
        if (text) state.errorSamples.push({ tool: tool || "tool", text });
      }
    },
    finalize() {
      const startedMs = state.timestamps.length ? Math.min(...state.timestamps) : null;
      const endedMs = state.timestamps.length ? Math.max(...state.timestamps) : null;
      const durationSec =
        startedMs != null && endedMs != null ? Math.max(0, Math.round((endedMs - startedMs) / 1000)) : 0;
      const rec = {
        harness: state.harness,
        sessionId: state.sessionId,
        sourcePath: state.sourcePath,
        mtimeMs: state.mtimeMs,
        size: state.size,
        project: inferProject(state.cwd, state.projectFallback),
        cwd: state.cwd,
        title: state.title,
        startedAt: startedMs != null ? new Date(startedMs).toISOString() : null,
        endedAt: endedMs != null ? new Date(endedMs).toISOString() : null,
        startedMs,
        endedMs,
        durationSec,
        optedOut: state.optedOut,
        userTurns: state.userTurns,
        assistantTurns: state.assistantTurns,
        toolCalls: state.toolCalls,
        toolErrors: state.toolErrors,
        toolCounts: state.toolCounts,
        bashCommands: state.bashCommands,
        slashCommands: state.slashCommands,
        errorSamples: state.errorSamples,
        turns: state.turns,
      };
      rec.digestText = buildSessionDigest(rec);
      return rec;
    },
  };
}

function fmtTop(counts, limit, prefix = "") {
  return Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([k, v]) => `${prefix}${k}(${v})`)
    .join(", ");
}

// Build a bounded, human-readable transcript digest preserving early/late turns
// and every captured error sample within MAX_DIGEST_CHARS.
export function buildSessionDigest(record) {
  const header = [
    `harness: ${record.harness}`,
    `project: ${record.project}`,
    record.cwd ? `cwd: ${record.cwd}` : null,
    record.title ? `title: ${cleanText(record.title, 140)}` : null,
    `started: ${record.startedAt ?? "unknown"}`,
    `duration_sec: ${record.durationSec}`,
    `turns: user=${record.userTurns} assistant=${record.assistantTurns}`,
    `tools: calls=${record.toolCalls} errors=${record.toolErrors}`,
    Object.keys(record.toolCounts).length ? `top_tools: ${fmtTop(record.toolCounts, 8)}` : null,
    Object.keys(record.bashCommands).length ? `top_bash: ${fmtTop(record.bashCommands, 8)}` : null,
    Object.keys(record.slashCommands).length ? `slash_commands: ${fmtTop(record.slashCommands, 12, "/")}` : null,
  ].filter(Boolean);

  const parts = [header.join("\n"), ""];
  const errorBlock = record.errorSamples.length
    ? `\n--- tool errors ---\n${record.errorSamples.map((e) => `[${e.tool}] ${e.text}`).join("\n")}`
    : "";
  const turnBudget = Math.max(2000, MAX_DIGEST_CHARS - parts[0].length - 2 - errorBlock.length);
  const rendered = record.turns.map((t) => `${t.role === "user" ? "USER" : "ASSISTANT"}: ${t.text}`);

  if (rendered.reduce((n, s) => n + s.length + 2, 0) <= turnBudget) {
    parts.push(...rendered);
  } else {
    const headBudget = Math.floor(turnBudget * 0.45);
    const tailBudget = turnBudget - headBudget - 40;
    const head = [];
    const tail = [];
    let hi = 0;
    let headLen = 0;
    while (hi < rendered.length && headLen + rendered[hi].length + 2 <= headBudget) {
      head.push(rendered[hi]);
      headLen += rendered[hi].length + 2;
      hi++;
    }
    let ti = rendered.length - 1;
    let tailLen = 0;
    while (ti >= hi && tailLen + rendered[ti].length + 2 <= tailBudget) {
      tail.unshift(rendered[ti]);
      tailLen += rendered[ti].length + 2;
      ti--;
    }
    parts.push(...head);
    if (ti >= hi) parts.push(`[... ${ti - hi + 1} middle turns omitted ...]`);
    parts.push(...tail);
  }

  if (errorBlock) parts.push(errorBlock);
  return parts.join("\n").slice(0, MAX_DIGEST_CHARS);
}

export function parseOmpTranscript(raw, meta = {}) {
  const acc = createAccumulator("omp", meta);
  for (const ev of parseJsonLines(raw)) {
    acc.addTs(ev.timestamp);
    if (ev.type === "session") {
      if (ev.id) acc.state.sessionId = ev.id;
      if (ev.cwd) acc.state.cwd = ev.cwd;
    } else if ((ev.type === "title" || ev.type === "title_change") && typeof ev.title === "string") {
      acc.state.title = ev.title;
    } else if (ev.type === "message" && ev.message) {
      const { role, content } = ev.message;
      if (role === "user") {
        acc.addUser(extractBlockText(content));
      } else if (role === "assistant") {
        acc.addAssistant(extractBlockText(content));
        for (const b of Array.isArray(content) ? content : []) {
          if (b?.type === "toolCall") acc.addTool(b.name, b.name === "bash" ? b.arguments?.command : null);
        }
      } else if (role === "toolResult" && ev.message.isError) {
        acc.addError(ev.message.toolName, extractBlockText(content));
      }
    }
  }
  return acc.finalize();
}

function extractAgyUserRequest(raw) {
  const openTag = "<USER_REQUEST>";
  const start = raw.indexOf(openTag);
  if (start >= 0) {
    const body = raw.slice(start + openTag.length);
    const end = body.indexOf("</USER_REQUEST>");
    return (end >= 0 ? body.slice(0, end) : body).trim();
  }
  const cut = raw.indexOf("<ADDITIONAL_METADATA>");
  return (cut >= 0 ? raw.slice(0, cut) : raw).trim();
}

function inferAgyCwdFromPaths(text) {
  const src = String(text ?? "").match(/\/(?:Users|home)\/[^/\s"'`]+\/src\/([A-Za-z0-9._-]+)/);
  if (src) return src[0];
  const wiki = String(text ?? "").match(/\/(?:Users|home)\/[^/\s"'`]+\/wiki\b/);
  return wiki ? wiki[0] : "";
}

function maybeUpdateAgyCwd(state, text) {
  if (state.cwd && state.cwd.includes("/src/")) return;
  const guessed = inferAgyCwdFromPaths(text);
  if (!guessed) return;
  if (!state.cwd || guessed.includes("/src/")) state.cwd = guessed;
}

export function parseAgyTranscript(raw, meta = {}) {
  const acc = createAccumulator("agy", meta);
  let lastToolName = "tool";
  for (const step of parseJsonLines(raw)) {
    acc.addTs(step.created_at);
    if (step.type === "SYSTEM_MESSAGE") {
      if (hasOptOut(step.content)) acc.state.optedOut = true;
    } else if (step.source === "USER_EXPLICIT" && step.type === "USER_INPUT") {
      const content = String(step.content ?? "");
      maybeUpdateAgyCwd(acc.state, content);
      acc.addUser(extractAgyUserRequest(content), content);
    } else if (step.source === "MODEL" && step.type === "PLANNER_RESPONSE") {
      acc.addAssistant(step.content);
      for (const tc of Array.isArray(step.tool_calls) ? step.tool_calls : []) {
        if (!tc?.name) continue;
        lastToolName = tc.name;
        const cmd =
          tc.name === "run_command" && tc.args?.CommandLine
            ? String(tc.args.CommandLine).replace(/^"(.*)"$/, "$1")
            : null;
        acc.addTool(tc.name, cmd);
        if (tc.args) maybeUpdateAgyCwd(acc.state, JSON.stringify(tc.args));
      }
    } else if (step.type === "GENERIC" && typeof step.exit_code === "number" && step.exit_code !== 0) {
      acc.addError(lastToolName, step.content);
    }
  }
  return acc.finalize();
}

export function parseClaudeTranscript(raw, meta = {}) {
  const acc = createAccumulator("claude", meta);
  const toolNamesById = new Map();
  for (const ev of parseJsonLines(raw)) {
    if (ev.isSidechain || ev.isMeta) continue;
    acc.addTs(ev.timestamp);
    if (ev.sessionId) acc.state.sessionId = ev.sessionId;
    if (ev.cwd && !acc.state.cwd) acc.state.cwd = ev.cwd;
    if (ev.type === "ai-title" && typeof ev.aiTitle === "string") {
      acc.state.title = ev.aiTitle;
      continue;
    }
    if (!ev.message) continue;
    const content = ev.message.content;
    if (ev.type === "user") {
      for (const b of Array.isArray(content) ? content : []) {
        if (b?.type === "tool_result" && b.is_error) {
          acc.addError(toolNamesById.get(b.tool_use_id), extractBlockText(b.content));
        }
      }
      let rawText = extractBlockText(content).trim();
      const cmdMatch = rawText.match(CLAUDE_CMD_RE);
      if (cmdMatch) rawText = `${cmdMatch[1]} ${cmdMatch[2]}`.trim();
      else if (rawText.startsWith("<")) continue;
      acc.addUser(rawText);
    } else if (ev.type === "assistant") {
      acc.addAssistant(extractBlockText(content));
      for (const b of Array.isArray(content) ? content : []) {
        if (b?.type === "tool_use" && b.name) {
          if (b.id) toolNamesById.set(b.id, b.name);
          acc.addTool(b.name, b.name === "Bash" ? b.input?.command : null);
        }
      }
    }
  }
  return acc.finalize();
}

export function isEligibleSession(record, opts = {}) {
  const minUserTurns = opts.minUserTurns ?? 2;
  const minDurationSec = opts.minDurationSec ?? 60;
  const activeGraceMs = opts.activeGraceMs ?? 120_000;
  const nowMs = opts.nowMs ?? Date.now();
  if (record.optedOut) return { ok: false, reason: "opted-out" };
  if (record.userTurns < minUserTurns) return { ok: false, reason: "too-short" };
  if (record.durationSec < minDurationSec && record.userTurns < 3) return { ok: false, reason: "brief-session" };
  if (opts.skipActive && record.mtimeMs && nowMs - record.mtimeMs < activeGraceMs) {
    return { ok: false, reason: "active" };
  }
  return { ok: true, reason: null };
}

function listDepth2Jsonl(root, sinceMs) {
  if (!existsSync(root)) return [];
  const out = [];
  for (const dirEntry of readdirSync(root, { withFileTypes: true })) {
    if (!dirEntry.isDirectory() || dirEntry.name.startsWith(".")) continue;
    const sub = join(root, dirEntry.name);
    for (const fileEntry of readdirSync(sub, { withFileTypes: true })) {
      if (!fileEntry.isFile() || fileEntry.name.startsWith(".") || !fileEntry.name.endsWith(".jsonl")) continue;
      const p = join(sub, fileEntry.name);
      try {
        const st = statSync(p);
        if (st.size > 0 && st.mtimeMs >= sinceMs) {
          out.push({ path: p, mtimeMs: st.mtimeMs, size: st.size, folder: dirEntry.name });
        }
      } catch {
        // Ignore vanished files.
      }
    }
  }
  return out;
}

export function discoverSessions({ homeDir, sinceMs = 0 }) {
  const candidates = [];
  for (const [harness, rel] of [
    ["omp", ".omp/agent/sessions"],
    ["claude", ".claude/projects"],
  ]) {
    for (const item of listDepth2Jsonl(join(homeDir, rel), sinceMs)) {
      candidates.push({
        harness,
        sessionId: basename(item.path, ".jsonl"),
        projectFallback: item.folder.replace(/^-+/, ""),
        ...item,
      });
    }
  }

  const agyBrain = join(homeDir, ".gemini/antigravity-cli/brain");
  if (existsSync(agyBrain)) {
    for (const dirEntry of readdirSync(agyBrain, { withFileTypes: true })) {
      if (!dirEntry.isDirectory() || dirEntry.name.startsWith(".")) continue;
      const p = join(agyBrain, dirEntry.name, ".system_generated/logs/transcript.jsonl");
      if (!existsSync(p)) continue;
      try {
        const st = statSync(p);
        if (st.size > 0 && st.mtimeMs >= sinceMs) {
          candidates.push({
            harness: "agy",
            sessionId: dirEntry.name,
            projectFallback: "?",
            path: p,
            mtimeMs: st.mtimeMs,
            size: st.size,
            folder: dirEntry.name,
          });
        }
      } catch {
        // Ignore unreadable files.
      }
    }
  }

  return candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

export function parseSessionCandidate(candidate) {
  const raw = readFileSync(candidate.path, "utf8");
  const meta = {
    sessionId: candidate.sessionId,
    sourcePath: candidate.path,
    mtimeMs: candidate.mtimeMs,
    size: candidate.size,
    projectFallback: candidate.projectFallback,
  };
  if (candidate.harness === "omp") return parseOmpTranscript(raw, meta);
  if (candidate.harness === "agy") return parseAgyTranscript(raw, meta);
  if (candidate.harness === "claude") return parseClaudeTranscript(raw, meta);
  throw new Error(`Unsupported harness: ${candidate.harness}`);
}

export function parseFrontmatter(text) {
  const m = String(text ?? "").match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return {};
  const meta = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!kv) continue;
    const val = kv[2].trim().replace(/^["']|["']$/g, "");
    meta[kv[1]] = val === "true" ? true : val === "false" ? false : val;
  }
  return meta;
}

function scanMarkdownArtifacts(dir, nowMs) {
  if (!existsSync(dir)) return [];
  const items = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.name.endsWith(".md") || entry.name.startsWith(".")) continue;
    const full = join(dir, entry.name);
    try {
      const lst = lstatSync(full);
      // Fleet-managed commands and rules are deployed as symlinks; local drafts are regular files.
      const managed = lst.isSymbolicLink();
      const st = statSync(full);
      const refMs = st.birthtimeMs > 0 ? st.birthtimeMs : st.mtimeMs;
      const fm = parseFrontmatter(readFileSync(full, "utf8"));
      items.push({
        name: basename(entry.name, ".md"),
        path: full,
        status: managed ? "managed" : "draft",
        ageDays: managed ? null : Math.max(0, Math.round(((nowMs - refMs) / 86_400_000) * 10) / 10),
        description: typeof fm.description === "string" ? fm.description : "",
        argumentHint: typeof fm["argument-hint"] === "string" ? fm["argument-hint"] : "",
        side: fm.side === true,
      });
    } catch {
      // Ignore unreadable files or dangling symlinks.
    }
  }
  return items.sort((a, b) => a.name.localeCompare(b.name));
}

function scanSkillNames(dir) {
  if (!existsSync(dir)) return [];
  const names = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    try {
      const full = join(dir, entry.name);
      if (statSync(full).isDirectory() && existsSync(join(full, "SKILL.md"))) names.push(entry.name);
    } catch {
      // Ignore broken symlinks.
    }
  }
  return names.sort();
}

export function collectInventory({ homeDir, cwd = "", nowMs = Date.now() }) {
  const globalSkills = new Set([
    ...scanSkillNames(join(homeDir, ".agents/skills")),
    ...scanSkillNames(join(homeDir, ".omp/agent/skills")),
    ...scanSkillNames(join(homeDir, ".claude/skills")),
    ...scanSkillNames(join(homeDir, ".gemini/antigravity-cli/skills")),
  ]);
  return {
    ompCommands: scanMarkdownArtifacts(join(homeDir, ".omp/agent/commands"), nowMs),
    ompRules: scanMarkdownArtifacts(join(homeDir, ".omp/agent/rules"), nowMs),
    globalSkills: [...globalSkills].sort(),
    repoCommands: cwd ? scanMarkdownArtifacts(join(cwd, ".omp/commands"), nowMs) : [],
    repoRules: cwd ? scanMarkdownArtifacts(join(cwd, ".omp/rules"), nowMs) : [],
    repoSkills: cwd ? scanSkillNames(join(cwd, ".agents/skills")) : [],
  };
}
