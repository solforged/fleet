---
name: insights
description: "Analyzes recent Antigravity, Claude Code, and omp sessions for workflow friction, draft usage, and reusable prompt templates, rules, or skills."
disable-model-invocation: true
argument-hint: "[days or focus]"
---

<!-- insights-run -->

# Workflow insights

Analyze recent Antigravity, Claude Code, and omp sessions on this host to surface recurring friction, underused ergonomics, draft command usage, and high-value reusable prompts or guardrails.

Window: days given in the argument, default `14`. If the argument includes `html` or `--html`, also render an HTML copy alongside the archived Markdown report. If it names a project or focus area, emphasize that area.

## Collect digest

1. Run `fleet-insights digest --extract --days <days> --cwd "$PWD"`. This warms any uncached sessions from today in parallel and prints aggregated facets, `stats.db` anomaly highlights, current inventory (fleet-managed symlinks vs. local drafts), the Command and Draft Scorecard, and prior triage decisions.
2. Read the digest carefully before proposing anything. Never duplicate an existing command, rule, or skill, and do not re-suggest items marked `dismissed` in prior triage decisions unless fresh evidence across multiple sessions clearly overrides the earlier rejection.

## Synthesize report

Draft a concise Markdown report with four sections:

1. Workflow snapshot: session counts across harnesses and projects, outcome mix, recurring friction modes, and any `stats.db` anomaly highlights (skip raw spend tables already covered by `/stats`).

2. Command and draft scorecard: actual usage of existing omp commands and local drafts. Flag local drafts with 3 or more uses to graduate into `~/src/dotfiles`, drafts with 0 uses after 14 or more days to prune, and managed commands that repeatedly needed follow-up corrections.

3. Actionable proposals: at most 8 ranked rows (`#`, pattern, evidence with counts and harnesses, target form, proposed name), keeping patterns backed by at least two sessions or clear repeated friction. Route each proposal to its lightest form:

   | Pattern | Target form |
   | --- | --- |
   | Repeated user-triggered request or read-only check | Global `~/.omp/agent/commands/<name>.md` draft (with `argument-hint`, Jinja defaults, `side: true` for read-only checks, and omp magic keywords where useful) or repo `.omp/commands/<name>.md` |
   | Recurring mechanical tool or shell footgun | Global `~/.omp/agent/rules/<name>.md` draft (regex `condition` and `scope`) |
   | Multi-step workflow the model should invoke on its own | Shared skill in `conf.d/agents/skills/<name>/SKILL.md` or repo `.agents/skills/` |
   | Deterministic command sequence | Helper script in a skill's `scripts/` or a `mise` task (`tasks/`) |
   | Recurring style, design, or policy correction | One bullet in global `conf.d/agents/shared/AGENTS.md` or repo `AGENTS.md` |
   | Underused harness feature or model-role mismatch | Short workflow or config adjustment note |

4. Archive the report by piping it into `fleet-insights report --save` (adding `--html` when requested). Include the saved file path (and HTML path if rendered) in your response so Tern displays clickable file chips or a browser block.

## Interactive triage

Present the concise report and wait for the user's picks (in omp under Tern, use `ask` multi-select for concrete apply, graduate, prune, and dismiss actions; otherwise accept numbered picks). Do not edit files until the user chooses.

For each chosen action:

1. Record the outcome with `fleet-insights decide --id <slug> --status <accepted|dismissed|graduated|pruned> --kind <kind> --name <name> [--reason <note>]`.
2. For picked global omp commands or rules, write mutable draft Markdown files directly into `~/.omp/agent/commands/<name>.md` or `~/.omp/agent/rules/<name>.md`, list the written paths, and remind the user to run `/reload-plugins` in omp for immediate trial.
3. For graduated drafts, shared skills, or global `AGENTS.md` bullets, update `~/src/dotfiles` (`conf.d/agents/omp/commands/`, `conf.d/agents/omp/rules/`, `conf.d/agents/skills/<name>/SKILL.md`, or `conf.d/agents/shared/AGENTS.md`), remove any superseded local draft file once ready to switch, stage new files with `git add`, verify with `mise run -g fleet:plan` and `hk check`, and apply with `mise run -g fleet:sync`.
4. For pruned local drafts, delete the unused file in `~/.omp/agent/commands/` or `~/.omp/agent/rules/`.
5. For repo-local commands, skills, or `AGENTS.md` bullets, write directly inside that repository.
