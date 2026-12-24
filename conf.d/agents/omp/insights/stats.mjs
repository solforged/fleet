// Reads omp's own SQLite databases (stats.db and history.db). When one is missing,
// locked, or changed by an omp upgrade, /insights goes on without it.
import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { extractLeadingSlashCommand } from "./parse.mjs";

const BUILTIN_OMP_COMMANDS = new Set([
  "clear",
  "compact",
  "copy",
  "cost",
  "dictation",
  "diff",
  "exit",
  "export",
  "fast",
  "fork",
  "help",
  "hub",
  "jobs",
  "live",
  "login",
  "logout",
  "model",
  "modelpreset",
  "new",
  "plan",
  "quit",
  "reload",
  "reload-plugins",
  "resume",
  "rewind",
  "sessions",
  "settings",
  "share",
  "stats",
  "status",
  "theme",
  "thinking",
  "tree",
  "ultrafast",
  "usage",
]);

function tableColumns(db, tableName) {
  try {
    const rows = db.prepare(`PRAGMA table_info(${tableName})`).all();
    return new Set(rows.map((r) => r.name));
  } catch {
    return new Set();
  }
}

function hasCols(cols, required) {
  return required.every((c) => cols.has(c));
}

export function classifyAnomalies(entry) {
  const flags = [];
  if (entry.toolCalls >= 8 && entry.toolErrors / entry.toolCalls >= 0.25) {
    flags.push(`high-tool-error-rate(${entry.toolErrors}/${entry.toolCalls})`);
  }
  if (entry.frustrationCount >= 2) {
    flags.push(`frustration-signals(${entry.frustrationCount})`);
  }
  const cacheBase = entry.inputTokens + entry.cacheReadTokens;
  if (entry.requests >= 6 && cacheBase >= 50_000 && entry.cacheReadTokens / cacheBase < 0.35) {
    flags.push(`low-cache-hit(${Math.round((entry.cacheReadTokens / cacheBase) * 100)}%)`);
  }
  if (entry.totalTokens >= 1_500_000) {
    flags.push(`heavy-context(${Math.round(entry.totalTokens / 1000)}k-tok)`);
  }
  return flags;
}

export function readOmpStatsAnomalies(dbPath, sinceMs = 0) {
  const byFile = new Map();
  if (!dbPath || !existsSync(dbPath)) return byFile;

  let db;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    const ensure = (file) => {
      let cur = byFile.get(file);
      if (!cur) {
        cur = {
          requests: 0,
          inputTokens: 0,
          cacheReadTokens: 0,
          totalTokens: 0,
          toolCalls: 0,
          toolErrors: 0,
          errorTools: {},
          frustrationCount: 0,
          models: [],
          anomalyFlags: [],
        };
        byFile.set(file, cur);
      }
      return cur;
    };

    const msgCols = tableColumns(db, "messages");
    if (
      hasCols(msgCols, [
        "session_file",
        "timestamp",
        "input_tokens",
        "cache_read_tokens",
        "total_tokens",
        "model",
      ])
    ) {
      const rows = db
        .prepare(
          `SELECT session_file,
                  COUNT(*) AS requests,
                  SUM(input_tokens) AS input_tokens,
                  SUM(cache_read_tokens) AS cache_read_tokens,
                  SUM(total_tokens) AS total_tokens,
                  GROUP_CONCAT(DISTINCT model) AS models
             FROM messages
            WHERE timestamp >= ?
            GROUP BY session_file`,
        )
        .all(sinceMs);
      for (const r of rows) {
        const cur = ensure(r.session_file);
        cur.requests = Number(r.requests ?? 0);
        cur.inputTokens = Number(r.input_tokens ?? 0);
        cur.cacheReadTokens = Number(r.cache_read_tokens ?? 0);
        cur.totalTokens = Number(r.total_tokens ?? 0);
        cur.models = r.models ? String(r.models).split(",").filter(Boolean) : [];
      }
    }

    const tcCols = tableColumns(db, "tool_calls");
    if (hasCols(tcCols, ["session_file", "timestamp", "tool_name", "is_error"])) {
      const rows = db
        .prepare(
          `SELECT session_file,
                  tool_name,
                  COUNT(*) AS calls,
                  SUM(CASE WHEN is_error = 1 THEN 1 ELSE 0 END) AS errors
             FROM tool_calls
            WHERE timestamp >= ?
            GROUP BY session_file, tool_name`,
        )
        .all(sinceMs);
      for (const r of rows) {
        const cur = ensure(r.session_file);
        cur.toolCalls += Number(r.calls ?? 0);
        const errs = Number(r.errors ?? 0);
        cur.toolErrors += errs;
        if (errs > 0) cur.errorTools[r.tool_name] = errs;
      }
    }

    const umCols = tableColumns(db, "user_messages");
    if (
      hasCols(umCols, [
        "session_file",
        "timestamp",
        "yelling",
        "profanity",
        "anguish",
        "negation",
        "repetition",
        "blame",
      ])
    ) {
      const rows = db
        .prepare(
          `SELECT session_file,
                  SUM(CASE WHEN (yelling + profanity + anguish + negation + repetition + blame) > 0 THEN 1 ELSE 0 END) AS flagged
             FROM user_messages
            WHERE timestamp >= ?
            GROUP BY session_file`,
        )
        .all(sinceMs);
      for (const r of rows) {
        const cur = ensure(r.session_file);
        cur.frustrationCount = Number(r.flagged ?? 0);
      }
    }

    for (const cur of byFile.values()) {
      cur.anomalyFlags = classifyAnomalies(cur);
    }
  } catch {
    return new Map();
  } finally {
    try {
      db?.close();
    } catch {
      // Ignore close errors.
    }
  }

  return byFile;
}

export function isBuiltinOmpCommand(name) {
  return BUILTIN_OMP_COMMANDS.has(String(name ?? "").toLowerCase());
}

export function readOmpCommandHistory(historyDbPath, sinceMs = 0) {
  const bySession = new Map();
  const counts = {};
  if (!historyDbPath || !existsSync(historyDbPath)) {
    return { bySession, counts };
  }

  const sinceSec = Math.floor(sinceMs / 1000);
  let db;
  try {
    db = new DatabaseSync(historyDbPath, { readOnly: true });
    const cols = tableColumns(db, "history");
    if (!hasCols(cols, ["prompt", "created_at"])) {
      return { bySession, counts };
    }
    const hasSession = cols.has("session_id");
    const hasUseCount = cols.has("use_count");
    const sql = `SELECT prompt, created_at${hasSession ? ", session_id" : ""}${hasUseCount ? ", use_count" : ""}
                   FROM history
                  WHERE prompt LIKE '/%'
                    AND created_at >= ?`;
    const rows = db.prepare(sql).all(sinceSec);
    for (const r of rows) {
      const cmd = extractLeadingSlashCommand(r.prompt);
      if (!cmd || isBuiltinOmpCommand(cmd)) continue;
      const weight = hasUseCount ? Math.max(1, Number(r.use_count ?? 1)) : 1;
      const cur = counts[cmd] ?? { count: 0, sessions: new Set(), lastUsedAt: null };
      cur.count += weight;
      const iso = new Date(Number(r.created_at) * 1000).toISOString();
      if (!cur.lastUsedAt || iso > cur.lastUsedAt) cur.lastUsedAt = iso;
      if (hasSession && r.session_id) {
        cur.sessions.add(r.session_id);
        const list = bySession.get(r.session_id) ?? [];
        list.push(cmd);
        bySession.set(r.session_id, list);
      }
      counts[cmd] = cur;
    }
  } catch {
    return { bySession, counts: {} };
  } finally {
    try {
      db?.close();
    } catch {
      // Ignore close errors.
    }
  }

  const serialized = {};
  for (const [name, info] of Object.entries(counts)) {
    serialized[name] = {
      count: info.count,
      sessionCount: info.sessions.size,
      lastUsedAt: info.lastUsedAt,
    };
  }
  return { bySession, counts: serialized };
}
