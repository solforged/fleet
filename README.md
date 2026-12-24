# fleet

Multi-OS fleet configuration built on **`mise`** (`mise bootstrap`, `mise dot`, `mise.lock`), **`packslip`**, **`fnox`**, and **`hk`** across macOS (`macos-arm64`) and Arch/Omarchy 4.6+ (`linux-x64`), structured for Omarchy Cinque.

See [Omarchy Runbook](conf.d/os/omarchy/README.md) for Omarchy ownership boundaries, `amarna` hardware setup, and Cinque cutover notes.

## Fleet Inventory

| Host | OS / Arch | Role | Trait Set (`miserc.toml`) | Highlights |
| --- | --- | --- | --- | --- |
| `hyperion` | macOS (`macos-arm64`) | Primary workstation (controller) | `controller`, `workstation`, `macos-desktop`, `tailnet-sshd`, `personal`, `agents`, `omp`, `agy`, `claude-code`, `hermes`, `local-models`, `gaming`, `hyperion` | Standalone `mise` (`self_update.auto = "1d"`), CapsLock→F13 + `skhd`, Metal Glimmer, Hermes |
| `amarna` | Arch / Omarchy (`linux-x64`) | Bare-metal desktop (controller) | `controller`, `workstation`, `tailnet-sshd`, `personal`, `agents`, `omp`, `agy`, `claude-code`, `local-models`, `gaming`, `omarchy`, `amarna` | `pacman`/`omarchy update` owns `mise`, Hyprland Lua, 4K@1.25x, CUDA 12.0, `tern-remote` |
| `aster` | macOS (`macos-arm64`) | Secondary laptop (leaf) | `workstation`, `macos-desktop`, `personal`, `agents`, `omp`, `agy`, `claude-code`, `local-models`, `aster` | Leaf isolation: no `tailnet-sshd`, no fleet SSH aliases |
| `sigil` | macOS (`macos-arm64`) | Headless Mac Studio (leaf) | `headless`, `tailnet-sshd`, `personal`, `agents`, `omp`, `agy`, `claude-code`, `auto-pull`, `sigil` | 1Password CLI only, headless `pmset`, 30-min boot-safe signed pull |

## Fresh-Machine Bootstrap

This repository is a global `mise` config meant to live directly at `~/.config/mise` via [`mise bootstrap --adopt`](https://mise.jdx.dev/bootstrap/from-repository.html#global-mise-configuration).

### Vanilla macOS (before Xcode CLT, `git`, or Homebrew)

```sh
curl https://mise.run | sh
~/.local/bin/mise bootstrap macos command-line-tools apply
~/.local/bin/mise -E <host> bootstrap --adopt solforged/fleet --save-env --yes
```

- `command-line-tools apply` installs Xcode CLT and `git` headlessly via `softwareupdate` (no GUI dialog; safe over SSH), and `[bootstrap.macos] command_line_tools = true` keeps it enforced on future runs.
- `--adopt` clones the repo straight into `~/.config/mise`, `--save-env` writes `env = ["<host>"]` into gitignored `miserc.local.toml`, and `mise bootstrap` pours `brew:`/`brew-cask:` bottles directly into `/opt/homebrew`, writes `/etc/pam.d/sudo_local`, switches the login shell to Homebrew Bash 5, links dotfiles, and installs locked tools.
- For a private repository, pass an SSH URL or authenticate HTTPS first (or push from a controller via `mise run -g fleet:deploy --host <alias>`).

### Omarchy (`amarna`)

Omarchy already ships `/usr/bin/mise` and `git` via `pacman` (never install a second `~/.local/bin/mise`). Move any non-empty `~/.config/mise` aside, then adopt:

```sh
mise -E amarna bootstrap --adopt solforged/fleet --save-env --yes
```

### Post-Bootstrap Enrollment

1. **Enroll host-local `fnox` encryption and the 1Password `Agents` token (`env = false`):**

   ```sh
   # macOS (Secure Enclave):
   age-plugin-se keygen -o ~/.config/fnox/age-se.txt --access-control=any-biometry-or-passcode
   chmod 600 ~/.config/fnox/age-se.txt
   fnox set OP_SERVICE_ACCOUNT_TOKEN --provider age-se --env false -g

   # Linux (LUKS2 local age key):
   age-keygen -o ~/.config/fnox/age.txt && chmod 600 ~/.config/fnox/age.txt
   fnox set OP_SERVICE_ACCOUNT_TOKEN --provider age --env false -g
   ```

2. **Install Git hooks and verify host health:**

   ```sh
   cd ~/.config/mise && hk install && mise run -g fleet:doctor
   ```

3. **Host-specific one-timers (where enabled):**
   - **Interactive macOS:** grant Accessibility access to `/opt/homebrew/bin/skhd`, and install Ioskeley Mono Term out of band if desired.

   - **Hermes CLI (`hyperion`):** `Hermes Agent.app` installs via `brew-cask:hermes-desktop`; install the upstream CLI out of band (avoid `hermes gateway install`) and load the managed LaunchAgent:

     ```sh
     curl -fsSL https://hermes-agent.nousresearch.com/install.sh | bash -s -- --non-interactive --no-gateway-service
     launchctl bootstrap "gui/$(id -u)" ~/Library/LaunchAgents/ai.hermes.gateway.plist
     ```

   - **Local models (`hyperion`, `amarna`, `aster`):** run `models pull` to populate cached Parakeet/Glimmer weights (see [Omarchy Runbook](conf.d/os/omarchy/README.md) for `amarna` CUDA `llama-server`/`hf`).

## Repository Layout

```text
.
├── miserc.toml           # auto_env, env_conf_d, flat host [env_sets] (host last)
├── config.toml           # Shared root config: lockfile, 24h cooldown, [task_config], [vars]
├── mise.lock             # Multi-platform lockfile (macos-arm64, linux-x64)
├── .mise/locks/          # npm dependency graphs recorded by mise.lock
├── conf.d/               # 11 unnumbered, 1-level-deep folder fragments
│   ├── agents/           # Shared ~/.agents/ + hooks + opt-in harnesses (omp, agy, claude-code, hermes)
│   ├── editors/          # macOS Neovim (LazyVim + Orrery/Solforge); Omarchy uses omarchy-nvim
│   ├── hosts/            # Additive host deltas (hyperion, amarna, aster, sigil)
│   ├── local-models/     # Parakeet dictation, Muse Glimmer, amarna llama.cpp GGUF
│   ├── media/            # Cross-OS templated beets, yt-dlp, Linux viewers (mpv, imv, zathura)
│   ├── os/               # macos/ (CLT, Homebrew, Touch ID sudo, skhd, defaults) & omarchy/ (README, Hyprland, hooks, themes)
│   ├── security/         # Two-plane SSH/Tern, 1Password agent, fnox merge, sigil signed-pull
│   ├── shell/            # Unified Bash 5 (custom prompt + abbr), atuin, bat, btop, navi, tealdeer
│   ├── terminals/        # ghostty/ & tern/ (themes, settings merges, Omarchy systemd unit)
│   ├── tools/            # Cross-OS portable CLIs (packslip/aqua/github/cargo), deno, XDG vale + LLMTics
│   └── vcs/              # git/, jj/, lazygit/, gh/ (desktop, linux, headless variants)
├── tasks/fleet/          # Executable #MISE + #USAGE fleet tasks
├── fnox.toml             # Managed fnox defaults, MCP broker, providers, [forward]
└── hk.pkl                # Pre-commit (taplo, shellcheck, shfmt, gitleaks) & pre-push
```

## Architecture & Boundaries

- **Discovery & precedence:** `$MISE_CONFIG_DIR` (`~/.config/mise`) loads `conf.d/<module>/mise.toml` → `mise.<env>.toml` → `config.toml` → optional `config.<host>.toml` / gitignored `config.local.toml`. Trait modules stay strictly additive; OS update policies live under `conf.d/os/` rather than root `config.toml`.
- **Unified Bash 5 & XDG tools:** Every host runs Bash 5 with a zero-subprocess prompt (`prompt.bash`) and pure-Bash Fish-style `abbr` (`abbr.bash`), layered additively via `~/.bashrc/fleet`. `vale` + `LLMTics` stay strictly XDG (`~/.config/vale/.vale.ini`, `~/.local/share/vale/styles/LLMTics`, no `~/.vale.ini`) so project configs override cleanly.
- **Provenance & lockfiles:** `fnox`, `hk`, and `packslip` install via `packslip:` with Sigstore signer pinning (`mise packslip pins`); other CLIs prefer `aqua:` → `github:` → `cargo:`, locked for `macos-arm64` and `linux-x64` with `minimum_release_age = "24h"`. macOS self-updates standalone `mise` daily; Omarchy leaves `/usr/bin/mise` to `pacman` / `omarchy update`.
- **Two-plane SSH & secrets:** Tailscale SSH stays off everywhere. Plane 1 (tailnet OpenSSH TCP 22) serves `hyperion`, `amarna`, and `sigil` via `Fleet SSH` + YubiKey FIDO2 keys; Plane 2 (Tern UDP 8376) serves remote terminal sessions without shell access. Local commits stay unsigned; `hk.pkl` + `git/pre-push` require clean `gitleaks` and trusted `G` signatures before pushing `main`, and `sigil` verifies signatures fail-closed in `conf.d/security/ssh/signed-pull`. `fnox` merges `0600` config with `env = "exec"`, audit logging, and MCP `["exec", "request_secret"]`.

### Opt-In Agent Harnesses & Local Models

| Trait | Module | What It Manages |
| --- | --- | --- |
| `agents` | `conf.d/agents/mise.agents.toml` | Shared `~/.agents/{AGENTS.md,skills/}`, portable `fleet-*` hooks, reusable `fnox` MCP config |
| `omp` | `conf.d/agents/mise.omp.toml` | `~/.omp/agent/` configs/extensions/commands, `/insights` skill + nightly `03:35` extractor |
| `agy` | `conf.d/agents/mise.agy.toml` | `~/.gemini/config/{AGENTS.md,skills/}`, `0600` settings/hooks/MCP merges |
| `claude-code` | `conf.d/agents/mise.claude-code.toml` | Passive CLI, `~/.claude/` CLAUDE.md + shared skills, `fleet-mcp` plugin, Tera OS-aware `settings.json` |
| `hermes` | `conf.d/agents/mise.hermes.toml` | `hyperion` only: `brew-cask:hermes-desktop`, `/etc/hermes/config.yaml`, `~/.hermes/config.yaml`, gateway plist |
| `local-models` | `conf.d/local-models/` | Requires `omp`: Parakeet dictation + `models` CLI; Metal Glimmer (`hyperion`); CUDA Glimmer + GGUF (`amarna`) |

The agent CLIs (`ovnfs`, `ob`, `omp`, `agy`) are declared in `conf.d/agents/mise.toml` and install on every host, so they lock into the root `mise.lock`; toggling a trait off removes its configuration, not its CLI.

**To toggle a trait off on a host:** remove it from the host's set in `miserc.toml` (or override `env` in `miserc.local.toml`), run `mise dot unapply <paths>` for its deployed symlinks/plists, unload any user service (`launchctl bootout` / `systemctl --user disable --now`), and run `mise prune`.

## Day-2 Tasks

| Command | Purpose |
| --- | --- |
| `mise run -g fleet:plan` | Read-only `mise bootstrap plan`, Linux `systemd-units status`, and `mise outdated --global` drift report |
| `mise run -g fleet:sync` | Pull repo, run platform OS updater (`omarchy update` or `brew`), reconcile bootstrap, re-assert `mise install --locked` |
| `mise bootstrap --update` | Fast-forward `~/.config/mise` and reconcile directly via `mise` |
| `mise run -g fleet:lock` | Regenerate multi-platform `mise.lock` (`macos-arm64`, `linux-x64`) |
| `mise run -g fleet:upgrade --bump --pr` | Upgrade tools, relock both platforms, and open a reviewable GitHub PR |
| `mise run -g fleet:doctor` | Read-only audit (`mise` ownership, `~/.config/mise`, `packslip` pins, `fnox` `0600` + `env = false`, Bash 5, `hk`) |
| `mise run -g fleet:gc` | Prune unused `mise` tool versions, download caches, and Homebrew downloads |
| `mise run -g fleet:deploy --host <alias>` | Push bootstrap config over Plane 1 OpenSSH (`--tag`/`--all` require `[bootstrap.remote.hosts]`) |

### Landing Pull Requests

Don't use GitHub's merge button on this repository. `sigil` only updates to a tip signed with Sol's key, and a commit that GitHub merges or rebases doesn't have that signature. Land each pull request from a checkout with the signing key:

```sh
git switch main && git pull --ff-only
gh pr checkout <number> && git rebase main
git switch main && git merge --ff-only -
git sp                                   # sign the new commits, then push
gh pr close <number> --delete-branch
```

This includes the pull requests that `fleet:upgrade --pr` opens. The last step is needed because signing changes the commit hashes, so GitHub doesn't see the pull request as merged.
