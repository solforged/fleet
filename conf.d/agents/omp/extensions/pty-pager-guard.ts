// Prevent interactive pager hangs inside `pty: true` bash calls.
//
// Non-pty omp bash sessions set GIT_PAGER=cat, GH_PAGER=cat, and PAGER=cat,
// but `pty: true` allocates an interactive TTY where `git log` / `git show` /
// `gh pr view` launch an interactive pager and hang until the command times out.

interface PagerGuardAPI {
  on(
    event: "tool_call",
    handler: (
      event: { toolName: string; input: unknown },
      ctx: {
        hasUI?: boolean;
        ui?: { notify(message: string, type?: "info" | "warning" | "error"): void };
      },
    ) => { block: boolean; reason: string } | void,
  ): void;
}

const GIT_PAGING_SUBCMDS: Record<string, true> = {
  log: true,
  show: true,
  diff: true,
  branch: true,
  tag: true,
  blame: true,
  reflog: true,
  shortlog: true,
  stash: true,
};

const GIT_VALUE_FLAGS: Record<string, true> = {
  "-C": true,
  "-c": true,
  "--git-dir": true,
  "--work-tree": true,
  "--namespace": true,
  "--config-env": true,
};

const GH_PAGING_TOPICS: Record<string, true> = {
  pr: true,
  issue: true,
  run: true,
  release: true,
  workflow: true,
  repo: true,
};

const GH_PAGING_VERBS: Record<string, true> = {
  view: true,
  list: true,
  diff: true,
  status: true,
  checks: true,
  log: true,
};

const ENV_ASSIGN = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/;

function stripHeredocBodies(command: string): string {
  const lines = command.split("\n");
  const out: string[] = [];
  let delim: string | null = null;
  for (const line of lines) {
    if (delim !== null) {
      if (line.replace(/^\t+/, "") === delim) delim = null;
      continue;
    }
    out.push(line);
    const m = /<<-?\s*['"]?([A-Za-z0-9_]+)['"]?/.exec(line);
    if (m) delim = m[1];
  }
  return out.join("\n");
}

function pagerDisabled(val: string | undefined): boolean {
  return val === "cat" || val === "" || val === "true";
}

export function findPtyPagerHazard(command: string): { tool: string; subcmd: string } | null {
  if (!command || !/\b(?:git|gh)\b/.test(command)) return null;

  const cleaned = stripHeredocBodies(command);
  const exported: Record<string, string> = {};

  // Split by command boundaries while tracking whether a segment is piped on stdout.
  const parts = cleaned.split(/(\|\||&&|[;\n|])/);
  for (let idx = 0; idx < parts.length; idx += 2) {
    const seg = parts[idx].trim();
    const sepAfter = parts[idx + 1] ?? "";
    if (!seg || seg.startsWith("#")) continue;

    // Stdout piped into another process is not a TTY, so git/gh do not page.
    const pipedOut = sepAfter === "|";

    const tokens = seg.replace(/^\(+\s*/, "").match(/(?:'[^']*'|"[^"]*"|\S+)/g) ?? [];
    if (tokens.length === 0) continue;

    if (tokens[0] === "export") {
      for (const tok of tokens.slice(1)) {
        const m = ENV_ASSIGN.exec(tok);
        if (m) exported[m[1]] = m[2].replace(/^['"]|['"]$/g, "");
      }
      continue;
    }

    const localEnv: Record<string, string> = { ...exported };
    let i = 0;
    while (i < tokens.length) {
      const m = ENV_ASSIGN.exec(tokens[i]);
      if (!m) break;
      localEnv[m[1]] = m[2].replace(/^['"]|['"]$/g, "");
      i++;
    }
    if (i >= tokens.length) continue;

    const head = tokens[i].replace(/^['"]|['"]$/g, "").split("/").pop();
    if (pipedOut) continue;

    if (head === "git") {
      let noPager = pagerDisabled(localEnv.GIT_PAGER) || pagerDisabled(localEnv.PAGER);
      let j = i + 1;
      while (j < tokens.length && tokens[j].startsWith("-")) {
        const flag = tokens[j];
        if (flag === "--no-pager" || flag === "-P") noPager = true;
        if (GIT_VALUE_FLAGS[flag]) j++;
        j++;
      }
      const subcmd = (tokens[j] ?? "").replace(/^['"]|['"]$/g, "");
      if (!noPager && GIT_PAGING_SUBCMDS[subcmd]) {
        return { tool: "git", subcmd };
      }
    } else if (head === "gh") {
      const noPager = pagerDisabled(localEnv.GH_PAGER) || pagerDisabled(localEnv.PAGER);
      const topic = (tokens[i + 1] ?? "").replace(/^['"]|['"]$/g, "");
      const verb = (tokens[i + 2] ?? "").replace(/^['"]|['"]$/g, "");
      if (!noPager && GH_PAGING_TOPICS[topic] && GH_PAGING_VERBS[verb]) {
        return { tool: "gh", subcmd: `${topic} ${verb}` };
      }
    }
  }
  return null;
}

export default function ptyPagerGuard(pi: PagerGuardAPI): void {
  pi.on("tool_call", (event, ctx) => {
    if (event.toolName !== "bash") return;
    const input = event.input as { command?: string; pty?: boolean } | null;
    if (!input?.pty) return;

    const hazard = findPtyPagerHazard(input.command ?? "");
    if (!hazard) return;

    if (ctx.hasUI) {
      ctx.ui?.notify(`blocked pty:true pager hazard (\`${hazard.tool} ${hazard.subcmd}\`)`, "warning");
    }
    return {
      block: true,
      reason:
        `Blocked \`${hazard.tool} ${hazard.subcmd}\` inside a \`pty: true\` bash call: ` +
        "interactive TTY stdout launches a pager and hangs until timeout. " +
        "Export `GIT_PAGER=cat GH_PAGER=cat PAGER=cat` first, or run inspection commands in a separate non-pty bash call.",
    };
  });
}
