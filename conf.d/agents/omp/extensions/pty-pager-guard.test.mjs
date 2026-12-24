import assert from "node:assert/strict";
import test from "node:test";
import { findPtyPagerHazard } from "./pty-pager-guard.ts";

test("blocks unguarded paging git and gh commands", () => {
  assert.deepEqual(findPtyPagerHazard("git log -n 5"), { tool: "git", subcmd: "log" });
  assert.deepEqual(findPtyPagerHazard("git -C /tmp/repo diff HEAD~1"), { tool: "git", subcmd: "diff" });
  assert.deepEqual(findPtyPagerHazard("gh pr view 42"), { tool: "gh", subcmd: "pr view" });
});

test("allows explicit pager overrides and non-paging subcommands", () => {
  assert.equal(findPtyPagerHazard("git --no-pager log -n 5"), null);
  assert.equal(findPtyPagerHazard("git -P show HEAD"), null);
  assert.equal(findPtyPagerHazard("GIT_PAGER=cat git diff"), null);
  assert.equal(findPtyPagerHazard("export PAGER=cat\ngit log"), null);
  assert.equal(findPtyPagerHazard("GH_PAGER=cat gh pr list"), null);
  assert.equal(findPtyPagerHazard("git status"), null);
  assert.equal(findPtyPagerHazard("gh pr create --fill"), null);
});

test("ignores piped stdout and heredoc bodies", () => {
  assert.equal(findPtyPagerHazard("git log | head -n 5"), null);
  assert.deepEqual(findPtyPagerHazard("git log | head -n 5 && git diff"), { tool: "git", subcmd: "diff" });
  assert.equal(findPtyPagerHazard("cat <<'EOF'\ngit log\ngh pr view 1\nEOF"), null);
});
