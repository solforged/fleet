---
name: pr
description: "Audits a branch for boundary and footprint quality, rebases onto its base, runs checks, pushes, and opens a pull request with auto-merge."
disable-model-invocation: true
argument-hint: "[draft | #issue | base | focus]"
---

# Open a pull request

Prepare and open a pull request for the current branch. Honor any trailing arguments (`draft`, `#issue`, explicit base branch, or review focus).

## Prepare and audit

1. Read the repository's `AGENTS.md` for base branch, commit and PR title rules, and verification commands. Default base to `origin/dev` when it exists, otherwise the remote default branch.
2. Check `git status --short` and `git log --oneline origin/<base>..HEAD`. Include only committed task work; stop if unrelated dirty files remain or if `HEAD` is detached.
3. Review `git diff origin/<base>...HEAD` against the boundary and design rules in `AGENTS.md`. Load `reviewing-change-complexity` for large or structural changes. Fix real issues before pushing.
4. Fetch and rebase onto `origin/<base>`, then run the repository's targeted verification checks. Stop if checks fail.

## Push and open

1. Push the branch without ever using `--no-verify`. If `pre-push` rejects unsigned commits or a sandbox blocks signing or `gh` credentials, stop cleanly and print the exact `git sign && git push` and `gh pr create` commands with the drafted title and body.
2. Open the PR with `gh pr create` using an imperative title (at most 72 characters, no type prefix or trailing period) and a concise body: issue link, 2 to 4 sentences on why, bullets only for non-obvious choices, net hand-written lines, `Verified`, and `Not covered` (add a diagram for multi-component changes).
3. Unless `draft` was requested, the PR targets a stacked non-default base, or the repository's `README.md` or `AGENTS.md` says to land pull requests locally, enable auto-merge (`gh pr merge --auto --rebase --delete-branch <url>`) when supported.
4. Report the PR URL (or handoff commands), auto-merge state, checks run, and next steps.
