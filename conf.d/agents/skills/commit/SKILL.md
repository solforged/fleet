---
name: commit
description: "Reviews working-tree changes, runs targeted checks, and creates clean local commits following repository and AGENTS.md conventions."
disable-model-invocation: true
argument-hint: "[scope or hint]"
---

# Commit changes

Turn pending task changes into clean, logical local commits. Honor any trailing scope, file selection, or message hint. If the repository uses colocated `jj`, stop and use `jj` directly rather than `git commit`.

## Steps

1. Inspect `git status --short`, staged changes (`git diff --cached`), and unstaged changes (`git diff`). If some hunks are already staged, respect that selection unless asked to stage everything. Leave unrelated edits untouched.
2. Group changes into logical commits (code alongside its tests and docs; split unrelated or independently revertible work). Stop and flag if the diff mixes concerns or looks disproportionate to the task.
3. Run the narrowest checks defined by the repository's `AGENTS.md` or manifest (`hk`, `pre-commit`, linter, or targeted tests) for the files being committed if they have not already passed on these edits. Stop if checks fail.
4. Stage intentionally and commit unsigned locally (`git commit`), following the repository's `AGENTS.md` first and global `AGENTS.md` defaults otherwise. Never use `--no-verify`, never amend pushed or shared commits, and never add AI attribution trailers.
5. Report each commit SHA, subject, scope committed, checks run, and any dirty or untracked files left behind.
