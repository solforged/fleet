import assert from "node:assert/strict";
import test from "node:test";
import { checkoutName, inside, isSecret, mounts, parseArgs, runsOnHost } from "./plan.mjs";

const base = {
  home: "/home/sol",
  checkout: "/home/sol/checkouts/app-box-1",
  gitDir: "/state/git/app-box-1",
  objects: "/state/bases/b/objects",
  state: "/state/claude/state",
  policy: "/state/claude/policy",
  policyDir: "/etc/claude-code",
  memory: true,
  srcSecrets: ["/other/.env"],
};

test("only the checkout, its git data, memory and agent state are writable", () => {
  const writable = mounts(base).filter(({ readonly }) => !readonly).map(({ guest }) => guest);
  assert.deepEqual(writable, [base.checkout, base.gitDir, base.objects, "/home/sol/wiki", base.state]);
});

test("--no-memory leaves the wiki out", () => {
  assert(!mounts({ ...base, memory: false }).some(({ host }) => host.endsWith("wiki")));
});

test("git settings the agent writes never reach the host", () => {
  const byHost = new Map(mounts(base).map((mount) => [mount.host, mount]));
  assert.deepEqual(byHost.get(base.checkout), {
    host: base.checkout, guest: base.checkout, hide: ["/.git"], hideWriteMode: "tmpfs",
  });
  assert.equal(byHost.get(base.gitDir).hideWriteMode, "tmpfs");
  for (const path of ["/config", "/commondir", "/hooks"]) assert(byHost.get(base.gitDir).hide.includes(path));
});

test("changes to files the host runs wait for review", () => {
  const held = ["mise.toml", "a/mise.local.toml", ".mise/tasks/x", ".envrc", "sub/.claude/settings.json", ".config/mise/config.toml"];
  for (const path of held) assert(runsOnHost(path), path);
  for (const path of ["src/main.ts", "docs/promise.toml", "claude.md.txt"]) assert(!runsOnHost(path), path);
});

test("secret names", () => {
  for (const name of [".env", ".env.local", "server.pem", ".aws"]) assert(isSecret(name), name);
  for (const name of [".env.example", "env.ts", ".environment"]) assert(!isSecret(name), name);
});

test("a project that contains the home folder is recognized", () => {
  assert(inside("/home", "/home/sol"));
  assert(inside("/", "/home/sol"));
  assert(inside("/home/sol", "/home/sol"));
  assert(!inside("/home/sol/src/app", "/home/sol"));
});

test("arguments after the agent belong to it", () => {
  assert.deepEqual(parseArgs(["--no-memory", "claude", "--keep"]), {
    memory: false, land: true, agent: "claude", args: ["--keep"],
  });
  assert.throws(() => parseArgs(["--off", "claude"]), /unknown option/);
  assert.throws(() => parseArgs(["constructor"]), /usage/);
});

test("checkout names are safe for ovnfs", () => {
  assert.equal(checkoutName("/home/sol/.config/my app", "1f"), "my-app-box-1f");
});
