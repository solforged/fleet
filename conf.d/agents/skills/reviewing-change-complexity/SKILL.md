---
name: reviewing-change-complexity
description: "Audits a branch or working tree for code footprint, bifurcated logic, and complexity vs. payoff before opening a PR or landing. Advisory; outputs keep, simplify, or drop/re-scope."
---

# Reviewing change complexity

Run this skill before opening a pull request or landing a branch when a change is large, introduces a new mechanism, or grew beyond its initial scope. Prefer running it in a fresh read-only context without attachment to the implementation.

## Measure the footprint

1. Run `git diff --numstat --find-renames <base>` against the target branch (or `HEAD` for uncommitted work), excluding lockfiles and generated or vendored files.
2. Separate production code lines from test lines and documentation lines. Note net production lines added (`+added/-deleted`) and the largest changed files.

## Inventory added mechanisms

Read the changed production files and list each new:

- Execution branch, mode, flag, or fallback path added alongside an existing path.
- Persistent state field, retry/recovery loop, cache, or coordination layer.
- Helper, wrapper, trait, or abstraction layer and how many call sites use it.

## Audit complexity against payoff

Evaluate three questions with exact `file:line` citations:

- **Payoff vs. weight:** What concrete failure rate or requirement does each new mechanism buy, and what happens if you ship a smaller cut or accept a weaker guarantee?
- **Bifurcations:** Where did the change stack special cases onto an existing flow when reshaping one data structure or invariant would collapse the branch?
- **Over-abstraction:** Did the change add a generic layer, interface, or indirection that serves only one caller?

Keep real correctness invariants and explicit user requirements. A shorter diff is not better if it drops a required contract or hides failure modes.

## Report verdict

All findings are advisory. Return:

1. **Footprint:** `prod +A/-D (net N)`, `test +A/-D`, and the top files.
2. **Findings:** Each citing `file:line`, the added mechanism or branch, why its cost outweighs its payoff (or where a unified shape collapses it), and the concrete cut or simplification.
3. **Verdict:** One of `keep`, `simplify` (with an ordered cut list), or `drop/re-scope` (naming the smaller alternative and why the current approach is not worth landing).
