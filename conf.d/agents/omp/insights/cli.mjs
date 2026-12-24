#!/usr/bin/env node
// Cross-harness session insights CLI:
//   fleet-insights extract [--days 14] [--model tiny] [--concurrency 4] [--skip-active] [--max-new 40] [--dry-run] [--json]
//   fleet-insights digest  [--days 14] [--cwd <dir>] [--extract] [--model tiny] [--concurrency 4] [--max-new 30] [--json]
//   fleet-insights decide  --id <slug> --status <accepted|dismissed|graduated|pruned> [--kind <kind>] [--name <name>] [--reason <text>]
//   fleet-insights report  --save [--html] [--date YYYY-MM-DD]
//   fleet-insights status  [--days 14] [--cwd <dir>] [--json]
import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_SCHEMA_PATH,
  aggregateDigest,
  extractFacets,
  formatDigestMarkdown,
  recordDecision,
  resolveStateDir,
  saveReport,
} from "./extract.mjs";

export function parseArgs(argv) {
  const [cmd, ...rest] = argv;
  const flags = {};
  const positional = [];
  for (let i = 0; i < rest.length; i++) {
    const tok = rest[i];
    if (!tok.startsWith("--")) {
      positional.push(tok);
      continue;
    }
    const eq = tok.indexOf("=");
    if (eq >= 0) {
      flags[tok.slice(2, eq)] = tok.slice(eq + 1);
      continue;
    }
    const key = tok.slice(2);
    const next = rest[i + 1];
    if (next !== undefined && !next.startsWith("--")) {
      flags[key] = next;
      i++;
    } else {
      flags[key] = true;
    }
  }
  return { cmd, flags, positional };
}

function numFlag(value, fallback, name, min = 1) {
  if (value === undefined || value === true) return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || n < min) throw new Error(`${name} must be >= ${min}, got ${value}`);
  return n;
}

function defaultsFromEnv(env = process.env) {
  return {
    days: Number(env.INSIGHTS_DEFAULT_DAYS || 14) || 14,
    model: env.INSIGHTS_DEFAULT_MODEL || "tiny",
    concurrency: Number(env.INSIGHTS_DEFAULT_CONCURRENCY || 4) || 4,
    schemaPath: env.INSIGHTS_SCHEMA_PATH || DEFAULT_SCHEMA_PATH,
    ompBin: env.INSIGHTS_OMP_BIN || "omp",
  };
}

function latestReportDate(stateDir) {
  const dir = join(stateDir, "reports");
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir)
    .filter((f) => /^\d{4}-\d{2}-\d{2}.*\.md$/.test(f))
    .sort();
  return files.length ? files.at(-1).slice(0, 10) : null;
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  const { cmd, flags } = parseArgs(argv);
  const homeDir = typeof flags.home === "string" ? flags.home : homedir();
  const stateDir = typeof flags["state-dir"] === "string" ? flags["state-dir"] : resolveStateDir(homeDir, env);
  const defs = defaultsFromEnv(env);

  if (!cmd || cmd === "help" || cmd === "--help" || cmd === "-h") {
    process.stdout.write(
      [
        "Usage: fleet-insights <extract|digest|decide|report|status> [flags]",
        "  extract  [--days N] [--model M] [--concurrency N] [--skip-active] [--max-new N] [--dry-run] [--json]",
        "  digest   [--days N] [--cwd DIR] [--extract] [--model M] [--concurrency N] [--max-new N] [--json]",
        "  decide   --id SLUG --status accepted|dismissed|graduated|pruned [--kind K] [--name N] [--reason TEXT]",
        "  report   --save [--html] [--date YYYY-MM-DD]   (reads Markdown from stdin)",
        "  status   [--days N] [--cwd DIR] [--json]",
      ].join("\n") + "\n",
    );
    return 0;
  }

  if (cmd === "extract") {
    const res = await extractFacets({
      homeDir,
      stateDir,
      days: numFlag(flags.days, defs.days, "days"),
      model: typeof flags.model === "string" ? flags.model : defs.model,
      concurrency: numFlag(flags.concurrency, defs.concurrency, "concurrency"),
      skipActive: Boolean(flags["skip-active"]),
      maxNew: flags["max-new"] !== undefined ? numFlag(flags["max-new"], 40, "max-new", 0) : 40,
      dryRun: Boolean(flags["dry-run"]),
      schemaPath: defs.schemaPath,
      ompBin: defs.ompBin,
      onProgress: flags.json ? null : (msg) => process.stderr.write(`insights: ${msg}\n`),
    });
    if (flags.json) {
      process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    } else {
      process.stdout.write(
        `insights extract: scanned=${res.scanned} eligible=${res.eligible} cached=${res.cached} extracted=${res.extracted} failed=${res.failed} capped=${res.capped}\n`,
      );
      for (const e of res.errors) process.stderr.write(`insights error: ${e}\n`);
    }
    return res.failed > 0 && res.extracted === 0 && res.cached === 0 ? 1 : 0;
  }

  if (cmd === "digest") {
    const days = numFlag(flags.days, defs.days, "days");
    const cwd = typeof flags.cwd === "string" ? flags.cwd : process.cwd();
    if (flags.extract) {
      const ext = await extractFacets({
        homeDir,
        stateDir,
        days,
        model: typeof flags.model === "string" ? flags.model : defs.model,
        concurrency: numFlag(flags.concurrency, defs.concurrency, "concurrency"),
        skipActive: false,
        maxNew: flags["max-new"] !== undefined ? numFlag(flags["max-new"], 30, "max-new", 0) : 30,
        schemaPath: defs.schemaPath,
        ompBin: defs.ompBin,
        onProgress: (msg) => process.stderr.write(`insights: ${msg}\n`),
      });
      if (ext.extracted > 0 || ext.failed > 0 || ext.capped > 0) {
        process.stderr.write(
          `insights catch-up: extracted=${ext.extracted} cached=${ext.cached} failed=${ext.failed} capped=${ext.capped}\n`,
        );
      }
    }
    const digest = aggregateDigest({ homeDir, stateDir, cwd, days });
    process.stdout.write(flags.json ? `${JSON.stringify(digest, null, 2)}\n` : `${formatDigestMarkdown(digest)}\n`);
    return 0;
  }

  if (cmd === "decide") {
    const id = typeof flags.id === "string" ? flags.id.trim() : "";
    const status = typeof flags.status === "string" ? flags.status.trim() : "";
    const entry = recordDecision(stateDir, {
      id,
      status,
      kind: typeof flags.kind === "string" ? flags.kind : "",
      name: typeof flags.name === "string" ? flags.name : "",
      reason: typeof flags.reason === "string" ? flags.reason : "",
    });
    process.stdout.write(`${JSON.stringify({ id, ...entry }, null, 2)}\n`);
    return 0;
  }

  if (cmd === "report") {
    if (!flags.save) throw new Error("report requires --save and Markdown input on stdin");
    const saved = saveReport(stateDir, readFileSync(0, "utf8"), {
      html: Boolean(flags.html),
      date: typeof flags.date === "string" ? flags.date : "",
    });
    process.stdout.write(`${JSON.stringify(saved, null, 2)}\n`);
    return 0;
  }

  if (cmd === "status") {
    const days = numFlag(flags.days, defs.days, "days");
    const cwd = typeof flags.cwd === "string" ? flags.cwd : process.cwd();
    const dry = await extractFacets({ homeDir, stateDir, days, dryRun: true });
    const digest = aggregateDigest({ homeDir, stateDir, cwd, days });
    const drafts = digest.scorecard.commands.filter((c) => c.status === "draft");
    const out = {
      windowDays: days,
      cachedSessions: dry.cached,
      uncachedEligible: dry.toExtract,
      draftCommands: drafts.length,
      graduateReady: drafts.filter((c) => c.recommendation === "graduate").map((c) => c.name),
      pruneReady: drafts.filter((c) => c.recommendation === "prune").map((c) => c.name),
      lastReportDate: latestReportDate(stateDir),
    };
    process.stdout.write(
      flags.json
        ? `${JSON.stringify(out, null, 2)}\n`
        : [
            `Insights status (${days}d): ${out.cachedSessions} cached, ${out.uncachedEligible} uncached eligible`,
            `Draft omp commands: ${out.draftCommands} (graduate: ${out.graduateReady.join(", ") || "none"}; prune: ${out.pruneReady.join(", ") || "none"})`,
            `Last report: ${out.lastReportDate ?? "never"}`,
          ].join("\n") + "\n",
    );
    return 0;
  }

  throw new Error(`unknown subcommand: ${cmd}`);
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
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (err) => {
      process.stderr.write(`fleet-insights: ${err.message}\n`);
      process.exitCode = 1;
    },
  );
}
