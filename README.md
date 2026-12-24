# dotfiles

Clean-slate, multi-OS fleet configuration built on **`mise`** (`mise bootstrap`, `mise dot`, `mise.lock`), **`packslip`**, **`fnox`**, and **`hk`** across macOS (`macos-arm64`) and Arch/Omarchy 4.6+ (`linux-x64`), structured for a clean Omarchy Cinque transition.

See [Omarchy Runbook](docs/omarchy.md) for Omarchy 4.6+ ownership boundaries, hardware setup, and Cinque readiness on `amarna`.

## Fleet Inventory

| Host | OS / Arch | Role | Opt-in Trait Set (`miserc.toml`) | Notable Traits |
| --- | --- | --- | --- | --- |
| `hyperion` | macOS (`macos-arm64`) | Primary workstation (controller) | `controller`, `workstation`, `macos-desktop`, `tailnet-sshd`, `personal`, `agents`, `omp`, `agy`, `claude-code`, `hermes`, `local-models`, `gaming`, `hyperion` | Standalone `mise` (`self_update.auto = "1d"`), CapsLock→F13 + `skhd`, host casks (`calibre`, `iina`, `tinycast`) |
| `amarna` | Arch / Omarchy (`linux-x64`) | Bare-metal desktop (controller) | `controller`, `workstation`, `tailnet-sshd`, `personal`, `agents`, `omp`, `agy`, `claude-code`, `local-models`, `gaming`, `omarchy`, `amarna` | `pacman`/`omarchy update` owns `mise`, Hyprland Lua, 4K@1.25x, NVIDIA CUDA 12.0, `tern-remote` |
| `aster` | macOS (`macos-arm64`) | Secondary laptop (leaf) | `workstation`, `macos-desktop`, `personal`, `agents`, `omp`, `agy`, `claude-code`, `local-models`, `aster` | Leaf isolation: no `tailnet-sshd`, no fleet SSH aliases (`GitHub` key only) |
| `sigil` | macOS (`macos-arm64`) | Headless Mac Studio (leaf) | `headless`, `tailnet-sshd`, `personal`, `agents`, `omp`, `agy`, `claude-code`, `auto-pull`, `sigil` | 1Password CLI only, headless `pmset`, 30-min boot-safe signed pull |

## Repository Layout

```text
.
├── miserc.toml                 # auto_env, env_conf_d, flat host [env_sets] (host last)
├── miserc.local.toml.example   # Copy to gitignored miserc.local.toml per host
├── config.toml                 # Single root config: lockfile, 24h cooldown, [task_config], [vars]
├── mise.lock                   # Multi-platform global lockfile (macos-arm64, linux-x64)
├── conf.d/                     # 11 unnumbered, 1-level-deep folder fragments
│   ├── agents/                 # Shared agent base (~/.agents/, fleet-* hooks, ovnfs) + opt-in harness slices (`omp` + `/insights`, `agy`, `claude-code`, `hermes`)
│   ├── editors/                # Neovim (nvim/init.lua, colorschemes)
│   ├── hosts/                  # Purely additive host deltas (mise.{hyperion,amarna,aster,sigil}.toml + amarna/)
│   ├── local-models/           # Opt-in local speech & LLM runtimes (Parakeet dictation, Muse Glimmer, amarna llama.cpp GGUF)
│   ├── media/                  # beets, yt-dlp, and Linux viewers (mpv, imv, zathura, mimeapps.list)
│   ├── os/                     # OS slices: macos/ (update policy, Homebrew, Touch ID sudo_local, Tailscale, skhd, defaults) & omarchy/ (pacman/aur, Hyprland, hooks)
│   ├── security/               # Two-plane SSH/Tern, 1Password agent, fnox merge, auto-pull
│   ├── shell/                  # Bash 5 (custom prompt, Fish-style abbr), atuin, bat, btop, navi, tealdeer
│   ├── terminals/              # ghostty/ (config, themes) & tern/ (themes, settings merges, Omarchy systemd unit)
│   ├── tools/                  # Cross-OS portable CLIs (packslip -> aqua -> github -> cargo), deno, XDG vale + LLMTics
│   └── vcs/                    # git/, jj/, lazygit/, gh/ (desktop, linux, headless variants)
├── tasks/fleet/                # Executable #MISE + #USAGE fleet tasks
├── scripts/
│   └── signed-pull             # Fail-closed signed auto-pull runner for sigil
├── fnox.toml                   # Managed fnox defaults, MCP broker, providers, [forward]
├── hk.pkl                      # Pre-commit (taplo, shellcheck, shfmt, gitleaks) & pre-push
└── docs/
    └── omarchy.md              # Omarchy 4.6+ ownership boundaries & Cinque runbook
```

## Configuration Discovery & Precedence

`mise` discovers bare `miserc.toml`, `miserc.local.toml`, `config.toml`, `conf.d/`, and global `tasks/` inside `$MISE_CONFIG_DIR` (`~/.config/mise`). Within `$MISE_CONFIG_DIR`, files evaluate from lowest to highest precedence:

1. `conf.d/<module>/mise.toml` → `mise.<env>.toml` (alphabetical by module; relative `source` resolves from `conf.d/<module>/`)
2. `config.toml` (shared fleet-wide defaults only; omits `self_update.auto`, `tool_update.*`, and `disable_tools` so OS modules never conflict with root)
3. Optional root `config.<env>.toml` (e.g., `config.<host>.toml`) and gitignored `config.local.toml` / `config.<env>.local.toml`

Opt-in traits (`macos-desktop`, `tailnet-sshd`, `controller`, `headless`, `auto-pull`, `omarchy`, `personal`, `agents`, `gaming`) keep modules strictly additive so `conf.d/hosts/` never overlaps alphabetically later modules; if a machine ever needs a last-writer override over `config.toml` or a later `conf.d/` module, drop it into root `config.<host>.toml` (tracked) or `config.local.toml` (gitignored) on demand.

## Policy & Trust Boundaries

- **Unified Bash 5, custom prompt & `abbr`:** All four hosts standardize on modern Bash 5 with a custom zero-subprocess prompt (`conf.d/shell/bash/prompt.bash`, with bounded Git/JJ status and JJ `op_heads` caching) and a pure-Bash Fish-style `abbr` engine (`abbr.bash` + `abbreviations.bash`), replacing Starship across both macOS and Omarchy. macOS installs `brew:bash`, `brew:bash-completion@2`, and `brew:bash-preexec` and sets `[bootstrap.user] login_shell = "/opt/homebrew/bin/bash"` in `conf.d/os/mise.macos.toml`; Omarchy keeps `/bin/bash`. `conf.d/shell/mise.toml` layers via additive `~/.bashrc/fleet` and `~/.bash_profile/fleet` blocks (`~/.config/bash/rc.bash`), guarding Omarchy-owned inits (`mise`, `zoxide`, `fzf`, `bash-completion`) behind `[[ ! -d /usr/share/omarchy ]]`, cleanly detaching Omarchy's Starship hooks inside `prompt.bash`, and running `atuin` + `bash-preexec`, `direnv`, `navi`, `inputrc`, `lookup.bash`, and `abbr` across every host.
- **Binary provenance (`packslip`):** Tools publishing signed `packslip.sigstore.json` release manifests (`fnox`, `hk`, `packslip`) install via `mise`'s built-in `packslip:` backend with TOFU signer pinning (`mise packslip pins`), cryptographic digest verification, and automatic completions/man pages. Other portable CLIs prefer `aqua:`, then `github:`, then `cargo:`.
- **Hybrid lockfile + self-update:** `config.toml` enforces `lockfile = true`, `lockfile_platforms = ["macos-arm64", "linux-x64"]`, and `minimum_release_age = "24h"`. Hosts reconcile deterministically via `mise install --locked`, while bumps flow through `mise run -g fleet:upgrade --bump --pr`. Standalone macOS enables `self_update.auto = "1d"` in `conf.d/os/mise.macos.toml`; Omarchy keeps it disabled in `conf.d/os/mise.omarchy.toml` so `pacman` / `omarchy update` owns `/usr/bin/mise`.
- **Secrets broker (`fnox`):** `fnox.toml` sets top-level `env = "exec"`, `[audit] enabled = true`, and `[mcp] tools = ["exec", "request_secret"]` (omitting `get_secret`), merged into `~/.config/fnox/config.toml` (`0600`) without clobbering host-local keys. macOS protects `OP_SERVICE_ACCOUNT_TOKEN` (`env = false`) with Secure Enclave (`age-plugin-se`), Linux uses a host `age` key on LUKS2, YubiKey 5C Nano PIV Slot 82 public keys provide break-glass recovery, and `fnox forward serve` handles whitelisted SSH forwarding to headless hosts.
- **Two-plane SSH & signed pushes:** Tailscale SSH stays disabled everywhere (`conf.d/os/` ships the macOS `~/.local/bin/tailscale` app shim on workstations and a `tailscaled` LaunchDaemon on `sigil`). Plane 1 (Tailnet OpenSSH TCP 22) serves `hyperion`, `amarna`, and `sigil` via `Fleet SSH` + YubiKey FIDO2 break-glass keys (forwarding disabled); `aster` has no inbound `tailnet-sshd` and no outbound fleet aliases. Plane 2 (Tern remote UDP 8376) serves `neos` and controllers without granting TCP 22 OpenSSH access. Local commits stay unsigned; `hk.pkl` and `git/pre-push` scan with `gitleaks` and require trusted `G` signatures before pushing `main`, and `sigil` verifies signatures fail-closed before pulling.
- **Shared agent base & opt-in harnesses (`conf.d/agents/`):** `mise.agents.toml` installs `ovnfs`, deploys global rules and reusable skills to `~/.agents/{AGENTS.md,skills/}`, and exposes portable Node/Bash hooks in `~/.local/bin/fleet-{vale-post-edit,diff-budget-stop,statusline,ovnfs-worktree-create,ovnfs-worktree-remove}` plus the reusable `fnox` MCP snippet (`conf.d/agents/shared/mcp-fnox.json`). Individual harnesses are opt-in traits under `conf.d/agents/`:
  - **`omp` (`mise.omp.toml`):** Installs `github:can1357/oh-my-pi`, deploys `~/.omp/agent/` (`AGENTS.md`, `merge = "missing"` `config.yml` defaults/presets, `0600` `mcp.json` fnox merge, skills, themes, commands, rules, extensions), and wires `fleet-insights` + nightly `03:35` `insights-extract` (`launchd` on macOS, `systemd` timer on Linux). To deactivate `omp` cleanly on a host, remove `"omp"` from `miserc.toml` (or override in `miserc.local.toml`), run `mise dot unapply ~/.omp/agent ~/.local/bin/fleet-insights ~/.local/bin/fleet-insights-extract`, run `mise prune`, and unload `dev.mise.insights-extract` (`launchctl bootout` on macOS, or `systemctl --user disable --now dev.mise.insights-extract-timer.timer` on Linux).
  - **`agy` (`mise.agy.toml`):** Installs `aqua:google-antigravity/antigravity-cli` (locked cross-platform in `mise.agy.lock`), exports `AGY_CLI_AUTO_COMPACT_OVERRIDE="500K"` and `AGY_CLI_DISABLE_AUTO_UPDATE="true"`, symlinks `~/.gemini/AGENTS.md` and `~/.gemini/antigravity-cli/skills/*`, and merges `0600` JSON configs into `~/.gemini/antigravity-cli/settings.json` (`defaults` + `fleet`), `~/.gemini/config/hooks.json` (`fleet-diff-budget-stop`), and `~/.gemini/config/mcp_config.json` (`fnox`). To deactivate cleanly, remove `"agy"` from `miserc.toml`, run `mise dot unapply ~/.gemini/AGENTS.md ~/.gemini/antigravity-cli/skills`, and run `mise prune`.
  - **`claude-code` (`mise.claude-code.toml`):** Passive by default (invoke on demand via `npx @anthropic-ai/claude-code` or uncomment `"npm:@anthropic-ai/claude-code" = "latest"` under `[tools]`). Keeps `~/.claude/` so GUI/IDE extensions and `/insights` stay aligned, symlinks `~/.claude/CLAUDE.md` and the 5 shared portable skills (`commit`, `land`, `pr`, `reviewing-change-complexity`, `socratic-tutor`), wires the `fnox` MCP server without touching `~/.claude.json` via the personal plugin directory `~/.claude/skills/fleet-mcp`, and merges OS-aware `0600` settings (`claude-code/settings.json.tmpl` rendered with Tera: status line, portable hooks, sandbox, and credential read-deny lists) into `~/.claude/settings.json`. To deactivate cleanly, remove `"claude-code"` from `miserc.toml` and run `mise dot unapply ~/.claude/CLAUDE.md ~/.claude/skills/commit ~/.claude/skills/land ~/.claude/skills/pr ~/.claude/skills/reviewing-change-complexity ~/.claude/skills/socratic-tutor ~/.claude/skills/fleet-mcp`.
  - **`hermes` (`mise.hermes.toml`, `hyperion` only):** Installs `brew-cask:hermes-desktop` (`/Applications/Hermes Agent.app`); install the CLI out of band via `curl -fsSL https://hermes-agent.nousresearch.com/install.sh | bash -s -- --non-interactive --no-gateway-service` (PyPI `0.19.0` and Homebrew formula `0.22.4` lag upstream `v1.1.0`, which manages `$HERMES_HOME/hermes-agent` and `hermes pm`; avoid `hermes gateway install`). Keeps `~/.hermes` so GUI launches match CLI/gateway state, writes locked-down system scope `/etc/hermes/config.yaml` (`root:wheel`, `0644`), merges `0600` 1Password CLI defaults into `~/.hermes/config.yaml`, and renders `~/Library/LaunchAgents/ai.hermes.gateway.plist` (`mode = "template"`, `0644`) with `Label = ai.hermes.gateway`. Activate with `launchctl bootstrap "gui/$(id -u)" ~/Library/LaunchAgents/ai.hermes.gateway.plist` (reload changes with `launchctl kickstart -k "gui/$(id -u)/ai.hermes.gateway"`). To deactivate cleanly, remove `"hermes"` from `miserc.toml`, run `launchctl bootout "gui/$(id -u)/ai.hermes.gateway"`, run `mise dot unapply ~/Library/LaunchAgents/ai.hermes.gateway.plist`, and remove `/etc/hermes/config.yaml` if no longer wanted.
- **Local speech & LLM runtimes (`conf.d/local-models/`):** Requires `omp`; enabled on `aster`, `hyperion`, and `amarna` (omitted on headless `sigil`). `mise.local-models.toml` merges `speech.yml` into `~/.omp/agent/config.yml`, symlinks Parakeet/dictation extensions (`parakeet.ts`, `cache.mjs`, `dictation.ts`, `dictation/draft.mjs`), and exposes `~/.local/bin/models` (defaulting `FLEET_LOCAL_MODELS` to `"parakeet"` when unset). `mise.hyperion.toml` adds Apple Silicon Metal Muse Glimmer 1.5 (`FLEET_LOCAL_MODELS="parakeet glimmer"`, `glimmer-hyperion.yml`, `muse-glimmer.ts`, `~/.local/bin/fleet-muse`); `mise.amarna.toml` adds NVIDIA CUDA Muse Glimmer 1.5 and `llama.cpp` GGUF (`glimmer-amarna.yml`, `muse-glimmer.ts`, `llama-glimmer.ts`, `~/.local/bin/fleet-muse`, `~/.local/bin/fleet-llama`; see [Omarchy Runbook](docs/omarchy.md) for CUDA `llama-server` and `hf` prerequisites). Manage cached weights with `models status`, `models pull [parakeet|glimmer]`, and `models remove parakeet|glimmer`. To deactivate cleanly, remove cached weights via `models remove`, drop `"local-models"` from `miserc.toml` (and disable host Glimmer entries in `conf.d/local-models/mise.<host>.toml` if removing Glimmer on `hyperion`/`amarna`), and run `mise dot unapply` on `~/.omp/agent/extensions/{parakeet.ts,cache.mjs,dictation.ts,muse-glimmer.ts,llama-glimmer.ts}`, `~/.omp/agent/dictation/draft.mjs`, and `~/.local/bin/{models,fleet-muse,fleet-llama}`.
- **OS polish & XDG writing tools:** macOS provisions `/etc/pam.d/sudo_local` (`root:wheel`, `0644`) with `pam_reattach.so` before `pam_tid.so` so Touch ID `sudo` works inside Tern/tmux and survives OS updates. Prose linting (`vale` + `LLMTics` in `conf.d/tools/`) deploys strictly under XDG (`~/.config/vale/.vale.ini` and `~/.local/share/vale/styles/LLMTics`, with zero `~/.vale.ini` in `$HOME` and no global `VALE_CONFIG_PATH`), so project-local `.vale.ini` files always override cleanly.

## Fresh-Machine Bootstrap

1. **Install `mise`:**
   - **macOS (`hyperion`, `aster`, `sigil`):** install standalone via `curl https://mise.run | sh` so `self_update.auto = "1d"` owns `~/.local/bin/mise`.
   - **Omarchy (`amarna`):** use Omarchy's `pacman`-managed `/usr/bin/mise` (never install a second `~/.local/bin/mise`).
2. **Clone and wire `~/.config/mise`:**
   ```sh
   git clone https://github.com/solforged/dotfiles.git ~/src/dotfiles
   ln -s ~/src/dotfiles ~/.config/mise   # back up or remove any empty ~/.config/mise first
   cd ~/.config/mise
   cp miserc.local.toml.example miserc.local.toml
   # Uncomment `env = ["<host>"]` in miserc.local.toml
   ```
   *(Or adopt directly into `~/.config/mise` with `mise bootstrap --adopt solforged/dotfiles`.)*
3. **Preview and apply:**
   ```sh
   mise run -g fleet:bootstrap --dry-run
   mise run -g fleet:bootstrap --yes
   ```
4. **Enroll host-local `fnox` encryption and the 1Password `Agents` service account:**
   ```sh
   # macOS (Secure Enclave):
   age-plugin-se keygen -o ~/.config/fnox/age-se.txt --access-control=any-biometry-or-passcode
   chmod 600 ~/.config/fnox/age-se.txt
   fnox set OP_SERVICE_ACCOUNT_TOKEN --provider age-se --env false -g

   # Linux (LUKS2 local age key):
   age-keygen -o ~/.config/fnox/age.txt && chmod 600 ~/.config/fnox/age.txt
   fnox set OP_SERVICE_ACCOUNT_TOKEN --provider age --env false -g
   ```
5. **Install hooks and run diagnostics:**
   ```sh
   hk install
   mise run -g fleet:doctor
   ```

## Day-2 Tasks

| Task | Purpose |
| --- | --- |
| `mise run -g fleet:plan` | Read-only `mise bootstrap plan` + `mise outdated --global` drift report |
| `mise run -g fleet:sync` | Pull repo, run platform OS updater (`omarchy update` or `brew`), apply bootstrap, re-assert `mise install --locked` |
| `mise run -g fleet:lock` | Regenerate multi-platform global `mise.lock` (`macos-arm64`, `linux-x64`) |
| `mise run -g fleet:upgrade --bump --pr` | Upgrade tools, relock both platforms, and open a reviewable GitHub PR |
| `mise run -g fleet:doctor` | Read-only audit (`mise` ownership, `~/.config/mise` link, `packslip` pins, `fnox` `0600` + `env = false`, Bash 5 & Omarchy hygiene, `hk`) |
| `mise run -g fleet:gc` | Prune unused `mise` tool versions, download caches, and Homebrew downloads |
| `mise run -g fleet:deploy --host <alias>` | Push bootstrap config over Plane 1 OpenSSH (`--host` works ad hoc; `--tag`/`--all` require `[bootstrap.remote.hosts]`) |
