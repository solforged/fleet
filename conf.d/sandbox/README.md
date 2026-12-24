# fleet-box

Runs a coding agent in a [Gondolin](https://github.com/earendil-works/gondolin) microVM. This is a
prototype: no trait enables it, so `fleet:apply` ignores this folder.

```sh
fleet-box claude               # work on a copy of the current project, land the result on exit
fleet-box --no-memory claude   # the same, without ~/wiki
fleet-box --keep claude        # leave the result in its checkout for review
```

## What the agent gets

| | In the VM |
| --- | --- |
| Current project | A writable ovnfs checkout at the project's own path, without untracked secret files |
| `~/src` | Read-only, with secret files hidden |
| `~/wiki` | Writable, with `.obsidian` hidden. Absent with `--no-memory` |
| Rest of the home folder | Absent |
| Network | Only the hosts in `config.json`. Private addresses are refused |
| Tokens | A placeholder. The host swaps in the real value for the allowed host only |
| Permission prompts | Off, because the VM is the boundary |

On exit, commits and uncommitted changes land in the project. They stay in the checkout instead if
they touch a file that tools on the host run or load, such as `mise.toml` or `.claude/`, or if they
conflict. The launcher then prints the commands to review and land them.

Never run git on the host inside a checkout that an agent has used, because git runs programs that a
repository's own settings name. `ovnfs` reads the checkout without them.

## Setup

It needs Node, `ovnfs`, Gondolin 0.15.0, and QEMU or KVM. Point `FLEET_BOX_GONDOLIN` at the
`@earendil-works/gondolin` package folder if mise did not install it.

Pass the token through the environment: `fnox exec -- fleet-box claude`, with
`CLAUDE_CODE_OAUTH_TOKEN` from `claude setup-token`.

The stock Gondolin image has no git and no agent. Put these in `~/.config/fleet-box/config.json`:

- `image`: the tag of an image built with git and ripgrep. `trial.mjs` shows the build.
- `mounts`: read-only folders to add, as `{ "host": ..., "guest": ... }`.
- `allowedHosts` and `secrets`: added to the defaults in `config.json`.
- `allowedInternalHosts`: private hosts to allow. A name listed here is reachable without being in
  `allowedHosts` too.

## Test a machine

`trial.mjs` measures VM start and file speed, then runs the real Claude Code through the launcher
against a fake model. It needs no account and no sudo. Everything it writes is in one folder under
`~/.cache`, which it removes at the end.

```sh
node conf.d/sandbox/trial.mjs
```

## Known gaps

- `claude --continue` finds earlier sandboxed sessions, but not ones you ran outside the sandbox.
- Commits made in the VM are not signed.
- Docker in the VM is untested.
- Only Claude Code is supported so far.
