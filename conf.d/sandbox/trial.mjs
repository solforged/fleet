#!/usr/bin/env node
// Measure whether this machine runs agents in a Gondolin microVM well enough.
// Everything happens in one scratch folder, removed at the end. No sudo, no real credentials.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { cpus, homedir, hostname, networkInterfaces, platform, arch, release } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { fakeModel } from "./fake-model.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repo = process.env.FLEET_TRIAL_REPO || "https://github.com/nodejs/node";
const cache = join(homedir(), ".cache");
mkdirSync(cache, { recursive: true });
const work = mkdtempSync(join(cache, "fleet-box-trial."));
const home = join(work, "home");
const env = { ...process.env, HOME: home, XDG_CACHE_HOME: join(work, "cache"), XDG_STATE_HOME: join(home, ".local/state"), TMPDIR: work };
for (const name of ["XDG_CONFIG_HOME", "XDG_DATA_HOME", "OVNFS_STATE", "OVNFS_MOUNT"]) delete env[name];

const limit = (seconds) => ({ signal: AbortSignal.timeout(seconds * 1000) });
const report = (name, value) => console.log(`- ${name}: ${value}`);
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const run = (command, args, options = {}) =>
  execFileSync(command, args, { encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"], ...options }).trim();

async function step(name, action) {
  try {
    return await action();
  } catch (error) {
    report(name, `FAILED: ${String(error.stderr || error.message).trim().slice(0, 600)}`);
  }
}

function environment() {
  report("machine", `${hostname()} ${platform()} ${arch()} ${release()}, ${cpus().length} CPUs, Node ${process.version}`);
  if (platform() === "linux") {
    let access = "usable";
    try {
      accessSync("/dev/kvm", constants.R_OK | constants.W_OK);
    } catch (error) {
      access = `not usable (${error.code})`;
    }
    report("/dev/kvm", access);
  }
  for (const tool of ["git", "ovnfs", "qemu-system-x86_64", "podman", "docker", "lz4", "cpio", "mke2fs"]) {
    report(tool, spawnSync("sh", ["-c", `command -v ${tool}`]).status === 0 ? "installed" : "missing");
  }
  for (const folder of ["wiki", "checkouts"]) {
    report(`~/${folder}`, existsSync(join(homedir(), folder)) ? "exists" : "missing");
  }
}

function install() {
  writeFileSync(join(work, "package.json"), '{"private":true}');
  const musl = `@anthropic-ai/claude-code-linux-${arch()}-musl`;
  run("npm", ["install", "--no-audit", "--no-fund", "@earendil-works/gondolin@0.15.0"], { cwd: work });
  mkdirSync(join(work, "claude"));
  const tarball = run("npm", ["pack", "--silent", musl], { cwd: work }).split("\n").at(-1);
  run("tar", ["xzf", join(work, tarball), "-C", join(work, "claude"), "--strip-components=1"]);
  return join(work, "node_modules/@earendil-works/gondolin");
}

function buildImage(gondolin) {
  const cli = join(gondolin, "bin/gondolin.js");
  const config = JSON.parse(run(process.execPath, [cli, "build", "--init-config"], { cwd: work }));
  config.alpine.rootfsPackages.push("git", "ripgrep");
  writeFileSync(join(work, "image.json"), JSON.stringify(config));
  run(process.execPath, [cli, "build", "--config", join(work, "image.json"), "--tag", "fleet-box-trial:latest"], { cwd: work });
  return "fleet-box-trial:latest";
}

async function boot({ VM }, image) {
  const times = [];
  for (let index = 0; index < 6; index++) {
    const start = performance.now();
    const vm = await VM.create({ sandbox: { imagePath: image } });
    await vm.exec("true", limit(30));
    times.push(performance.now() - start);
    await vm.close();
  }
  report("VM start to first command", `${Math.round(median(times.slice(1)))} ms (median of 5)`);
}

async function files({ VM, nativeMounts }, image) {
  const tree = join(work, "tree");
  run("git", ["clone", "--quiet", "--depth", "1", repo, tree], { env: process.env });
  const vm = await VM.create({
    sandbox: { imagePath: image, cpus: 4, memory: "4G" },
    vfs: { mounts: { "/tree": nativeMounts.host(tree) } },
  });
  try {
    report("mount type", (await vm.exec("cut -d' ' -f3 /proc/mounts | grep -E 'fuse|virtiofs|9p' | sort -u", limit(30))).stdout.trim());
    const tests = {
      "git status": "git -c safe.directory='*' status --short",
      "list all files": "find . -type f",
      "search all files": "grep -r fleet-box-needle . || true",
      "write 2000 files": "rm -rf .trial; mkdir .trial; i=0; while [ $i -lt 2000 ]; do echo $i >.trial/$i; i=$((i+1)); done",
      "write 200 MB": "dd if=/dev/zero of=.trial-big bs=1M count=200 2>/dev/null",
    };
    for (const [name, script] of Object.entries(tests)) {
      const host = [];
      const guest = [];
      let failure = "";
      const deadline = performance.now() + 8000;
      for (let index = 0; index < 3 && !failure && (index === 0 || performance.now() < deadline); index++) {
        let start = performance.now();
        execFileSync("sh", ["-c", `${script} >/dev/null`], { cwd: tree, stdio: "ignore" });
        host.push(performance.now() - start);
        start = performance.now();
        const result = await vm.exec(`{ ${script}; } >/dev/null`, { cwd: "/tree", ...limit(30) });
        guest.push(performance.now() - start);
        if (!result.ok) failure = result.stderr.trim();
      }
      report(name, failure ? `FAILED in the VM: ${failure}` : `host ${Math.round(median(host))} ms, VM ${Math.round(median(guest))} ms (median of ${guest.length})`);
    }
  } finally {
    await vm.close();
  }
}

function lanAddress() {
  const found = Object.values(networkInterfaces()).flat().find(({ family, internal }) => family === "IPv4" && !internal);
  if (!found) throw new Error("no network address to serve the fake model on");
  return found.address;
}

// Runs real Claude Code through fleet-box, against a fake model that asks for one command.
async function agent(gondolin, image) {
  const app = join(home, "src/app");
  mkdirSync(app, { recursive: true });
  mkdirSync(join(home, "src/other"), { recursive: true });
  mkdirSync(join(home, "wiki"), { recursive: true });
  mkdirSync(join(home, ".config/fleet-box"), { recursive: true });
  writeFileSync(join(home, "src/other/.env"), "SECRET=1\n");
  writeFileSync(join(app, "file"), "one\n");
  const git = (...args) => run("git", args, { cwd: app });
  run("git", ["config", "--global", "user.name", "Trial"]);
  run("git", ["config", "--global", "user.email", "trial@example.invalid"]);
  git("init", "--quiet");
  git("add", "file");
  git("commit", "--quiet", "-m", "One");

  const command = [
    "echo user=$(id -u)",
    "echo two >>file",
    "echo memory >~/wiki/note",
    "echo x >~/src/other/no || echo src-is-read-only",
    "[ -e ~/src/other/.env ] || echo env-is-hidden",
    "git commit -qam Two && echo committed",
  ].join("; ");
  const address = lanAddress();
  const model = await fakeModel({ command, address });
  writeFileSync(join(home, ".config/fleet-box/config.json"), JSON.stringify({
    image,
    allowedHosts: [address],
    allowedInternalHosts: [address],
    secrets: { CLAUDE_CODE_OAUTH_TOKEN: [address] },
    env: { ANTHROPIC_BASE_URL: model.url, PATH: "/opt/claude:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin" },
    mounts: [{ host: join(work, "claude"), guest: "/opt/claude" }],
  }));
  try {
    const claude = (...args) => new Promise((resolve, reject) => {
      let text = "";
      const child = spawn(process.execPath, [join(here, "fleet-box"), "claude", "-p", ...args], {
        cwd: app,
        env: { ...env, FLEET_BOX_GONDOLIN: gondolin, CLAUDE_CODE_OAUTH_TOKEN: "trial-real-value" },
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 90_000,
      });
      for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => (text += chunk));
      child.on("error", reject).on("close", () => resolve(text.trim()));
    });
    const start = performance.now();
    const output = await claude("run the trial");
    report("Claude Code in the VM", `${Math.round(performance.now() - start)} ms, said: ${output.replaceAll("\n", " | ")}`);
    report("command output", (model.seen.result ?? "none").replaceAll("\n", " | "));
    report("token swapped in by the host", [...model.seen.tokens].some((token) => token.includes("trial-real-value")));
    report("host project after landing", readFileSync(join(app, "file"), "utf8").trim().replaceAll("\n", ","));
    report("host commits", git("log", "--format=%s").replaceAll("\n", ","));
    await claude("--continue", "again");
    report("--continue finds the first session", model.seen.history.includes("run the trial") && model.seen.history.includes("again"));
  } finally {
    model.close();
    spawnSync("ovnfs", ["stop"], { env, stdio: "ignore" });
  }
}

console.log(`# fleet-box trial\n`);
environment();
const gondolin = await step("install", install);
if (gondolin) {
  // The SDK reads its cache location from this process's environment.
  process.env.XDG_CACHE_HOME = env.XDG_CACHE_HOME;
  const sdk = await import(pathToFileURL(join(gondolin, "dist/src/index.js")).href);
  let image = await step("image with git", () => buildImage(gondolin));
  report("image", image ?? "stock Alpine, without git");
  image ??= "alpine-base:latest";
  await step("VM start", () => boot(sdk, image));
  await step("file speed", () => files(sdk, image));
  await step("agent run", () => agent(gondolin, image));
}
const mounted = existsSync("/proc/mounts") ? readFileSync("/proc/mounts", "utf8") : spawnSync("mount", { encoding: "utf8" }).stdout;
if (mounted.includes(work)) {
  console.log(`\nLeft ${work} in place: something is still mounted in it.`);
} else {
  rmSync(work, { recursive: true, force: true });
  console.log("\nScratch folder removed.");
}
