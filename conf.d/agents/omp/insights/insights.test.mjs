import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { parseArgs } from "./cli.mjs";
import {
  aggregateDigest,
  buildCommandScorecard,
  extractFacets,
  formatDigestMarkdown,
  loadDecisions,
  parseJsonOutput,
  recordDecision,
  renderReportHtml,
  saveReport,
} from "./extract.mjs";
import {
  INSIGHTS_MARKER,
  collectInventory,
  isEligibleSession,
  parseAgyTranscript,
  parseClaudeTranscript,
  parseOmpTranscript,
  redactSecrets,
} from "./parse.mjs";
import { classifyAnomalies, readOmpCommandHistory, readOmpStatsAnomalies } from "./stats.mjs";

const INSIGHTS_DIR = dirname(fileURLToPath(import.meta.url));

const FAKE_FACET = {
  summary: "Investigated a mise lock failure and updated module wiring.",
  category: "ops-config",
  outcome: "achieved",
  friction: [{ kind: "tool_error_loop", detail: "Retried bash quoting twice." }],
  prompt_candidates: [
    {
      slug: "check-fleet-diff",
      intent: "Audit uncommitted fleet changes and summarize impact.",
      side_question: true,
      sample_prompt: "review my current dotfiles diff without editing",
      suggested_keywords: ["chillax"],
    },
  ],
  rule_candidates: [],
  skill_or_agent_candidates: [],
  ergonomic_gaps: ["Could have used a side:true command for read-only diff review."],
  corrections: ["Keep changes minimal and avoid extra wrapper layers."],
};

test("redactSecrets strips private keys, API tokens, and bearer credentials", () => {
  // Construct synthetic fixtures dynamically so gitleaks does not flag test literals.
  const ghTok = `ghp_${"a".repeat(28)}`;
  const antTok = `sk-ant-${"b".repeat(28)}`;
  const ageTok = `AGE-SECRET-KEY-${"C".repeat(28)}`;
  const bearerTok = "d".repeat(30);
  const input = [
    ["-----BEGIN OPENSSH ", "PRIVATE KEY-----\nsecret-body\n-----END OPENSSH ", "PRIVATE KEY-----"].join(""),
    `token=${ghTok}`,
    `key=${antTok}`,
    `age=${ageTok}`,
    `Authorization: Bearer ${bearerTok}`,
  ].join("\n");
  const out = redactSecrets(input);
  assert.doesNotMatch(out, new RegExp(`secret-body|${ghTok}|${antTok}|${ageTok}|${bearerTok}`));
  assert.match(out, /\[REDACTED_PRIVATE_KEY\]/);
  assert.match(out, /\[REDACTED_SECRET\]/);
  assert.match(out, /Bearer \[REDACTED_TOKEN\]/);
});

test("parseOmpTranscript extracts turns, tool errors, bash heads, and opt-out rules", () => {
  const lines = [
    { type: "session", id: "omp-1", cwd: "/Users/admin/src/dotfiles", timestamp: "2026-12-20T10:00:00Z" },
    { type: "title", title: "Fix lock check" },
    {
      type: "message",
      timestamp: "2026-12-20T10:00:05Z",
      message: { role: "user", content: [{ type: "text", text: "/grill-me check my mise module" }] },
    },
    {
      type: "message",
      timestamp: "2026-12-20T10:01:00Z",
      message: {
        role: "assistant",
        content: [
          { type: "text", text: "Checking plan." },
          { type: "toolCall", name: "bash", arguments: { command: "ls -la && mise bootstrap plan" } },
        ],
      },
    },
    {
      type: "message",
      timestamp: "2026-12-20T10:01:30Z",
      message: {
        role: "toolResult",
        toolName: "bash",
        isError: true,
        content: [{ type: "text", text: "error: syntax error in mise.toml" }],
      },
    },
    {
      type: "message",
      timestamp: "2026-12-20T10:02:10Z",
      message: { role: "user", content: [{ type: "text", text: "fix the quote and rerun" }] },
    },
  ]
    .map((o) => JSON.stringify(o))
    .join("\n");

  const rec = parseOmpTranscript(lines, { sourcePath: "/tmp/omp-1.jsonl", mtimeMs: 1000, size: 500 });
  assert.equal(rec.project, "dotfiles");
  assert.equal(rec.userTurns, 2);
  assert.equal(rec.toolCalls, 1);
  assert.equal(rec.toolErrors, 1);
  assert.equal(rec.bashCommands["mise bootstrap"], 1);
  assert.equal(rec.bashCommands.ls, undefined);
  assert.equal(rec.slashCommands["grill-me"], 1);
  assert.equal(rec.optedOut, false);
  assert.equal(isEligibleSession(rec).ok, true);

  // First-turn /insights or marker opts out; #noinsights opts out anywhere.
  const selfRun = parseOmpTranscript(
    JSON.stringify({
      type: "message",
      timestamp: "2026-12-20T10:00:00Z",
      message: { role: "user", content: `${INSIGHTS_MARKER}\n# Workflow insights` },
    }),
  );
  assert.equal(selfRun.optedOut, true);
  assert.equal(isEligibleSession(selfRun).reason, "opted-out");

  const optedOut = parseOmpTranscript(
    JSON.stringify({
      type: "message",
      timestamp: "2026-12-20T10:00:00Z",
      message: { role: "user", content: "Private scratch #noinsights" },
    }),
  );
  assert.equal(optedOut.optedOut, true);
});

test("parseAgyTranscript and parseClaudeTranscript capture slash commands and tool errors", () => {
  const agyRaw = [
    {
      source: "USER_EXPLICIT",
      type: "USER_INPUT",
      created_at: "2026-12-21T10:00:00Z",
      content: "<USER_REQUEST>\n/grill-me design insights for /Users/admin/src/dotfiles\n</USER_REQUEST>",
    },
    {
      source: "MODEL",
      type: "PLANNER_RESPONSE",
      created_at: "2026-12-21T10:01:00Z",
      content: "Let us inspect modules.",
      tool_calls: [{ name: "run_command", args: { CommandLine: '"git status && mise run fleet:plan"' } }],
    },
    {
      source: "MODEL",
      type: "GENERIC",
      exit_code: 1,
      created_at: "2026-12-21T10:01:10Z",
      content: "Command exited with code 1.",
    },
    {
      source: "USER_EXPLICIT",
      type: "USER_INPUT",
      created_at: "2026-12-21T10:02:00Z",
      content: "<USER_REQUEST>\nSounds good, go ahead.\n</USER_REQUEST>",
    },
  ]
    .map((o) => JSON.stringify(o))
    .join("\n");

  const agy = parseAgyTranscript(agyRaw, { sessionId: "agy-1" });
  assert.equal(agy.project, "dotfiles");
  assert.equal(agy.slashCommands["grill-me"], 1);
  assert.equal(agy.toolErrors, 1);
  assert.equal(agy.bashCommands["git status"], 1);
  assert.equal(agy.bashCommands["mise run"], 1);

  const claudeRaw = [
    {
      type: "user",
      sessionId: "cl-1",
      cwd: "/Users/admin/src/glossa",
      timestamp: "2026-12-20T09:00:00Z",
      message: { role: "user", content: "<command-name>/review</command-name><command-args>7</command-args>" },
    },
    {
      type: "assistant",
      sessionId: "cl-1",
      timestamp: "2026-12-20T09:00:30Z",
      message: {
        role: "assistant",
        content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "hk check" } }],
      },
    },
    {
      type: "user",
      sessionId: "cl-1",
      timestamp: "2026-12-20T09:00:40Z",
      message: {
        role: "user",
        content: [{ type: "tool_result", tool_use_id: "t1", is_error: true, content: "lint failed" }],
      },
    },
    {
      type: "user",
      sessionId: "cl-1",
      timestamp: "2026-12-20T09:02:00Z",
      message: { role: "user", content: "Fix the heading case and re-run." },
    },
  ]
    .map((o) => JSON.stringify(o))
    .join("\n");

  const claude = parseClaudeTranscript(claudeRaw);
  assert.equal(claude.project, "glossa");
  assert.equal(claude.slashCommands.review, 1);
  assert.equal(claude.toolErrors, 1);
  assert.equal(claude.errorSamples[0].tool, "Bash");
  assert.equal(claude.bashCommands["hk check"], 1);
});

test("defensive SQLite readers extract anomalies, filter builtin commands, and tolerate schema drift", () => {
  const dir = mkdtempSync(join(tmpdir(), "insights-sqlite-"));
  try {
    const statsDbPath = join(dir, "stats.db");
    const db = new DatabaseSync(statsDbPath);
    db.exec(`
      CREATE TABLE messages (session_file TEXT, timestamp INTEGER, input_tokens INTEGER, cache_read_tokens INTEGER, total_tokens INTEGER, model TEXT);
      CREATE TABLE tool_calls (session_file TEXT, timestamp INTEGER, tool_name TEXT, is_error INTEGER);
      CREATE TABLE user_messages (session_file TEXT, timestamp INTEGER, yelling INTEGER, profanity INTEGER, anguish INTEGER, negation INTEGER, repetition INTEGER, blame INTEGER);
    `);
    for (let i = 0; i < 6; i++) {
      db.prepare("INSERT INTO messages VALUES (?, ?, ?, ?, ?, ?)").run(
        "/tmp/s1.jsonl",
        10_000 + i,
        20_000,
        1_000,
        300_000,
        "gpt-6.3-astra",
      );
    }
    for (let i = 0; i < 8; i++) {
      db.prepare("INSERT INTO tool_calls VALUES (?, ?, ?, ?)").run(
        "/tmp/s1.jsonl",
        10_000 + i,
        "bash",
        i < 3 ? 1 : 0,
      );
    }
    db.prepare("INSERT INTO user_messages VALUES (?, ?, 0, 0, 0, 1, 0, 0)").run("/tmp/s1.jsonl", 10_001);
    db.prepare("INSERT INTO user_messages VALUES (?, ?, 0, 0, 0, 0, 1, 0)").run("/tmp/s1.jsonl", 10_002);
    db.close();

    const anomalies = readOmpStatsAnomalies(statsDbPath, 5_000);
    const s1 = anomalies.get("/tmp/s1.jsonl");
    assert.ok(s1);
    assert.ok(s1.anomalyFlags.some((f) => f.startsWith("high-tool-error-rate")));
    assert.ok(s1.anomalyFlags.some((f) => f.startsWith("frustration-signals")));
    assert.ok(s1.anomalyFlags.some((f) => f.startsWith("low-cache-hit")));
    assert.ok(s1.anomalyFlags.some((f) => f.startsWith("heavy-context")));
    assert.deepEqual(
      classifyAnomalies({ requests: 2, inputTokens: 1000, cacheReadTokens: 900, totalTokens: 2000, toolCalls: 2, toolErrors: 0, frustrationCount: 0 }),
      [],
    );

    const histDbPath = join(dir, "history.db");
    const hdb = new DatabaseSync(histDbPath);
    hdb.exec(`CREATE TABLE history (prompt TEXT, created_at INTEGER, session_id TEXT, use_count INTEGER);`);
    hdb.prepare("INSERT INTO history VALUES (?, ?, ?, ?)").run("/exit", 20_000, "s1", 5);
    hdb.prepare("INSERT INTO history VALUES (?, ?, ?, ?)").run("/grill-me auth flow", 20_001, "s1", 2);
    hdb.prepare("INSERT INTO history VALUES (?, ?, ?, ?)").run("/my-draft check", 20_002, "s2", 3);
    hdb.close();

    const hist = readOmpCommandHistory(histDbPath, 10_000 * 1000);
    assert.equal(hist.counts.exit, undefined);
    assert.equal(hist.counts["grill-me"].count, 2);
    assert.equal(hist.counts["my-draft"].count, 3);
    assert.deepEqual(hist.bySession.get("s2"), ["my-draft"]);

    // Incompatible schema returns empty gracefully.
    const weirdDbPath = join(dir, "weird.db");
    const wdb = new DatabaseSync(weirdDbPath);
    wdb.exec("CREATE TABLE other (x INTEGER);");
    wdb.close();
    assert.equal(readOmpStatsAnomalies(weirdDbPath, 0).size, 0);
    assert.deepEqual(readOmpCommandHistory(weirdDbPath, 0).counts, {});
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("extractFacets caches incrementally, re-extracts on growth, and builds draft scorecard", async () => {
  const dir = mkdtempSync(join(tmpdir(), "insights-e2e-"));
  try {
    const home = join(dir, "home");
    const stateDir = join(dir, "state");
    const ompSessionDir = join(home, ".omp/agent/sessions/-src-demo");
    const cmdDir = join(home, ".omp/agent/commands");
    const managedSrcDir = join(dir, "managed-src");
    mkdirSync(ompSessionDir, { recursive: true });
    mkdirSync(cmdDir, { recursive: true });
    mkdirSync(managedSrcDir, { recursive: true });

    const nowMs = Date.parse("2026-12-21T12:00:00Z");
    const s1Path = join(ompSessionDir, "sess-1.jsonl");
    const makeLines = (extra = "") =>
      [
        { type: "session", id: "sess-1", cwd: "/Users/admin/src/demo", timestamp: "2026-12-20T10:00:00Z" },
        { type: "message", timestamp: "2026-12-20T10:00:05Z", message: { role: "user", content: "review my diff" } },
        { type: "message", timestamp: "2026-12-20T10:01:30Z", message: { role: "user", content: "now summarize risks" + extra } },
      ]
        .map((o) => JSON.stringify(o))
        .join("\n") + "\n";

    writeFileSync(s1Path, makeLines());
    utimesSync(s1Path, new Date(nowMs - 3_600_000), new Date(nowMs - 3_600_000));

    // Create one managed symlink and two local draft files.
    const oldDraft = join(cmdDir, "stale-draft.md");
    const hotDraft = join(cmdDir, "hot-draft.md");
    const managedSrc = join(managedSrcDir, "grill-me.md");
    writeFileSync(oldDraft, "---\ndescription: Old unused draft\n---\nBody\n");
    writeFileSync(hotDraft, "---\ndescription: Frequent draft\nside: true\n---\nBody\n");
    writeFileSync(managedSrc, "---\ndescription: Managed command\n---\nBody\n");
    utimesSync(oldDraft, new Date(nowMs - 20 * 86_400_000), new Date(nowMs - 20 * 86_400_000));
    symlinkSync(managedSrc, join(cmdDir, "grill-me.md"));

    let calls = 0;
    const fakeExtractor = async () => {
      calls++;
      return FAKE_FACET;
    };

    const first = await extractFacets({ homeDir: home, stateDir, days: 14, nowMs, extractor: fakeExtractor });
    assert.equal(first.extracted, 1);
    assert.equal(first.cached, 0);
    assert.equal(calls, 1);

    // Second run with unchanged file is a cache hit.
    const second = await extractFacets({ homeDir: home, stateDir, days: 14, nowMs, extractor: fakeExtractor });
    assert.equal(second.extracted, 0);
    assert.equal(second.cached, 1);
    assert.equal(calls, 1);

    // Growing the session triggers re-extraction.
    writeFileSync(s1Path, makeLines(" plus tests"));
    utimesSync(s1Path, new Date(nowMs - 1_800_000), new Date(nowMs - 1_800_000));
    const third = await extractFacets({ homeDir: home, stateDir, days: 14, nowMs, extractor: fakeExtractor });
    assert.equal(third.extracted, 1);
    assert.equal(calls, 2);

    // Decisions ledger & digest formatting.
    recordDecision(stateDir, { id: "old-idea", status: "dismissed", kind: "command", reason: "too narrow" }, nowMs);
    assert.equal(loadDecisions(stateDir).items["old-idea"].status, "dismissed");

    const inv = collectInventory({ homeDir: home, nowMs });
    const scorecard = buildCommandScorecard({
      inventory: {
        ...inv,
        // Pin ageDays deterministically since APFS birthtime stays current on utimesSync.
        ompCommands: inv.ompCommands.map((c) =>
          c.name === "stale-draft" ? { ...c, ageDays: 20 } : c.status === "draft" ? { ...c, ageDays: 5 } : c,
        ),
      },
      historyCounts: { "hot-draft": { count: 4, sessionCount: 3, lastUsedAt: "2026-12-21T09:00:00Z" } },
      facets: [],
    });
    const byName = Object.fromEntries(scorecard.commands.map((c) => [c.name, c]));
    assert.equal(byName["hot-draft"].recommendation, "graduate");
    assert.equal(byName["stale-draft"].recommendation, "prune");
    assert.equal(byName["grill-me"].status, "managed");
    assert.equal(byName["grill-me"].recommendation, "managed");

    const digest = aggregateDigest({ homeDir: home, stateDir, days: 14, nowMs });
    const md = formatDigestMarkdown(digest);
    assert.match(md, /# Insights digest \(14d, 1 cached sessions\)/);
    assert.match(md, /check-fleet-diff/);
    assert.match(md, /old-idea: dismissed/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("parseJsonOutput, parseArgs, HTML report rendering, and symlinked wrappers work cleanly", () => {
  assert.deepEqual(parseJsonOutput('Working...\n{"ok":true}\n'), { ok: true });
  assert.deepEqual(parseArgs(["extract", "--days", "7", "--skip-active", "--max-new=0"]), {
    cmd: "extract",
    flags: { days: "7", "skip-active": true, "max-new": "0" },
    positional: [],
  });

  const dir = mkdtempSync(join(tmpdir(), "insights-report-"));
  try {
    const md = [
      "# Workflow insights",
      "",
      "| # | Pattern |",
      "| --- | --- |",
      "| 1 | Guard `<script>alert(1)</script>` |",
      "",
      "```sh",
      "echo 'hi'",
      "```",
    ].join("\n");
    const saved = saveReport(dir, md, { html: true, date: "2026-12-21" });
    assert.ok(saved.markdownPath.endsWith("2026-12-21.md"));
    assert.ok(saved.htmlPath.endsWith("2026-12-21.html"));
    assert.equal(statSync(saved.markdownPath).mode & 0o777, 0o600);
    assert.equal(statSync(dirname(saved.markdownPath)).mode & 0o777, 0o700);
    const html = readFileSync(saved.htmlPath, "utf8");
    assert.match(html, /<table><thead><tr>/);
    assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.doesNotMatch(html, /<script>alert/);
    assert.match(renderReportHtml("- item one\n- item two"), /<ul>\n<li>item one<\/li>/);

    // Symlinked fleet-insights wrapper resolves sibling cli.mjs cleanly.
    const binLink = join(dir, "fleet-insights");
    symlinkSync(join(INSIGHTS_DIR, "fleet-insights"), binLink);
    const helpRes = spawnSync(binLink, ["--help"], { encoding: "utf8" });
    assert.equal(helpRes.status, 0);
    assert.match(helpRes.stdout, /^Usage: fleet-insights /);

    // Symlinked fleet-insights-extract wrapper acquires and cleans up atomic PID lock.
    const extractLink = join(dir, "fleet-insights-extract");
    symlinkSync(join(INSIGHTS_DIR, "fleet-insights-extract"), extractLink);
    const stateHome = join(dir, "xdg-state");
    const lockDir = join(stateHome, "insights", "extract.lock");
    const extractRes = spawnSync(extractLink, ["--dry-run", "--home", join(dir, "empty-home")], {
      encoding: "utf8",
      env: { ...process.env, XDG_STATE_HOME: stateHome },
    });
    assert.equal(extractRes.status, 0);
    assert.match(extractRes.stdout, /insights extract: scanned=0/);
    assert.equal(existsSync(lockDir), false);

    // Live PID lock contention skips cleanly and preserves the active lock.
    mkdirSync(lockDir, { recursive: true });
    writeFileSync(join(lockDir, "pid"), `${process.pid}\n`);
    const contendedRes = spawnSync(extractLink, ["--dry-run", "--home", join(dir, "empty-home")], {
      encoding: "utf8",
      env: { ...process.env, XDG_STATE_HOME: stateHome },
    });
    assert.equal(contendedRes.status, 0);
    assert.match(contendedRes.stderr, /already active/);
    assert.equal(existsSync(lockDir), true);

    // Stale PID lock is reclaimed, extraction runs, and lock is removed on exit.
    writeFileSync(join(lockDir, "pid"), "999999\n");
    const staleRes = spawnSync(extractLink, ["--dry-run", "--home", join(dir, "empty-home")], {
      encoding: "utf8",
      env: { ...process.env, XDG_STATE_HOME: stateHome },
    });
    assert.equal(staleRes.status, 0);
    assert.match(staleRes.stdout, /insights extract: scanned=0/);
    assert.equal(existsSync(lockDir), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
