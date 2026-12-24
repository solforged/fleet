// Pure policy for fleet-box: what the VM can see and which changes may land unasked.
import { basename, join, relative, sep } from "node:path";

export const agents = {
  claude: {
    // Managed settings outrank user and project settings, so the agent cannot change them.
    policyDir: "/etc/claude-code",
    policyFile: "managed-settings.json",
    policy: {
      permissions: { defaultMode: "bypassPermissions" },
      skipDangerousModePermissionPrompt: true,
      sandbox: { enabled: false },
    },
    // Answers the first-run and folder trust questions. Runs in the VM: the agent can write to
    // its state, and the host must not follow a link it left there.
    setup: `const fs = require("node:fs");
      const [file, folder] = process.argv.slice(1);
      let state = {};
      try { state = JSON.parse(fs.readFileSync(file, "utf8")); } catch {}
      if (!state.projects?.[folder]?.hasTrustDialogAccepted) {
        state.hasCompletedOnboarding = true;
        state.projects = { ...state.projects, [folder]: { hasTrustDialogAccepted: true } };
        fs.writeFileSync(file, JSON.stringify(state));
      }`,
    setupFile: ".claude.json",
    env: { DISABLE_AUTOUPDATER: "1" },
    stateEnv: "CLAUDE_CONFIG_DIR",
  },
};

const secretNames = new Set([
  ".netrc",
  ".npmrc",
  ".pypirc",
  ".git-credentials",
  "credentials",
  "credentials.json",
  "credentials.toml",
  "id_rsa",
  "id_dsa",
  "id_ecdsa",
  "id_ed25519",
  ".ssh",
  ".gnupg",
  ".aws",
  ".kube",
  ".docker",
]);

// Mirrors ovnfs's `secret` class, which covers checkouts but not the read-only ~/src mount.
export function isSecret(name) {
  if (secretNames.has(name)) return true;
  if (/^\.env($|\.)/.test(name)) return !/\.(example|sample|template|dist)$/.test(name);
  return /\.(pem|key|p12|pfx)$/.test(name);
}

const hostRunNames = new Set([
  ".envrc",
  ".git",
  ".gitattributes",
  ".gitmodules",
  ".mcp.json",
  ".tool-versions",
  "AGENTS.md",
  "CLAUDE.md",
  "fnox.toml",
  "hk.pkl",
]);
const hostRunDirs = new Set([
  ".agents",
  ".claude",
  ".gemini",
  ".git",
  ".github",
  ".husky",
  ".idea",
  ".mise",
  ".o2",
  ".omp",
  ".pi",
  ".vscode",
  "mise-tasks",
]);

// Files that tools on the host load without being asked. A change here waits for review.
export function runsOnHost(path) {
  const parts = path.split("/");
  const name = parts.at(-1);
  return (
    hostRunNames.has(name) ||
    /^\.?mise(\..+)?\.(toml|lock)$/.test(name) ||
    parts.some((part) => hostRunDirs.has(part)) ||
    /(^|\/)\.config\/mise(\/|$)/.test(path)
  );
}

export const alternatePath = (index) => `/run/fleet-box/objects/${index}`;

export function inside(root, path) {
  const rel = relative(root, path);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !rel.startsWith(sep));
}

// Host paths keep their location in the guest. The checkout takes the project's own place, so
// agents find their earlier sessions, which they file by path.
export function mounts({
  home, project, checkout, gitDir, objects, alternates = [], state, policy, policyDir, memory, srcSecrets, extra = [],
}) {
  const same = (path, options = {}) => ({ host: path, guest: path, ...options });
  return [
    same(join(home, "src"), { readonly: true, hide: srcSecrets }),
    ...(memory ? [same(join(home, "wiki"), { hide: ["/.obsidian"] })] : []),
    // After ~/src and ~/wiki, so that it wins when one of them is the project. git obeys
    // programs named in the hidden files. Keep the agent's versions in VM memory, so git on the
    // host never reads them.
    { host: checkout, guest: project, hide: gitDir ? ["/.git"] : [], hideWriteMode: "tmpfs" },
    ...(gitDir
      ? [
          same(gitDir, {
            hide: ["/config", "/config.lock", "/config.worktree", "/commondir", "/hooks", "/info"],
            hideWriteMode: "tmpfs",
          }),
          // It names the project's own objects by path, and the checkout covers that path.
          same(objects, { hide: ["/info/alternates"], hideWriteMode: "tmpfs" }),
          ...alternates.map((host, index) => ({ host, guest: alternatePath(index), readonly: true })),
        ]
      : []),
    same(state),
    { host: policy, guest: policyDir, readonly: true },
    ...extra.map(({ host, guest }) => ({ host, guest, readonly: true })),
  ];
}

export function parseArgs(argv) {
  const options = { memory: true, land: true };
  let index = 0;
  for (; index < argv.length && argv[index].startsWith("--"); index++) {
    if (argv[index] === "--no-memory") options.memory = false;
    else if (argv[index] === "--keep") options.land = false;
    else throw new Error(`unknown option ${argv[index]}`);
  }
  const [agent, ...args] = argv.slice(index);
  if (!Object.hasOwn(agents, agent ?? "")) {
    throw new Error(`usage: fleet-box [--no-memory] [--keep] ${Object.keys(agents).join("|")} [args...]`);
  }
  return { ...options, agent, args };
}

export function checkoutName(project, id) {
  return `${basename(project).replace(/[^A-Za-z0-9._-]/g, "-").replace(/^[.-]+/, "")}-box-${id}`;
}
