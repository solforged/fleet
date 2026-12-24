---
name: land
description: "Integrates linked Git worktrees or local topic branches onto the local target branch with checks and cleanup."
disable-model-invocation: true
argument-hint: "[branch | target]"
---

# Land work locally

Integrate local task work onto the destination branch without pushing, creating merge commits, rewriting shared history, or bypassing hooks (`--no-verify`). If the repository uses colocated `jj`, stop and use `jj` directly; inside an `ovnfs` checkout, inspect with `ovnfs diff` and integrate with `ovnfs land`.

## Identify trees and target

1. Check whether `cwd` is a linked Git worktree (`git rev-parse --git-dir` differs from `--git-common-dir`) or the primary checkout. Default the target to the branch checked out in the primary folder (fallback `main`).
2. If invoked from the primary checkout with multiple active linked worktrees and no specific target was passed, run `git worktree list`, summarize each tree's branch, ahead count, and dirty state, and ask which to land and in what order.

## Prepare and gate

1. For each selected tree, inspect uncommitted files, run targeted checks from `AGENTS.md`, and commit pending task changes following repository conventions. Leave unrelated changes alone.
2. Review the commits to land (`<target>..HEAD`) and report net production vs. test lines. Stop if checks fail, unrelated commits are present, or the footprint looks disproportionate to the payoff.

## Integrate and clean up

1. Stop if the primary checkout is dirty or not on `<target>`.
2. Rebase onto `<target>`, resolve conflicts and rerun checks, then fast-forward `<target>` (`git -C <primary> merge --ff-only <head>`).
3. Remove a clean linked worktree (`git worktree remove`) and delete the merged topic branch (`git branch -d`).
4. Report landed commit SHAs, target branch, checks run, cleaned-up worktrees, and anything left untouched.
