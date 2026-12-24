# Omarchy 4.6+ ("Quattro") & Cinque Runbook (`amarna`)

This runbook documents how this repository layers onto **Omarchy 4.6.3 ("Quattro")** without clashing with Omarchy updates, and how the overlay stays ready for **Omarchy Cinque (v5.0)**.

## 1. Status Baseline & Module Map

- **Shipping baseline:** Omarchy 4.6.3 ("Quattro") under the Omacom Foundation (`omacom/omarchy`), using native `pacman` packages from the Omarchy Package Repository (OPR, `[omarchy]`) alongside `[core]`, `[extra]`, and pre-enabled `[multilib]` in `/etc/pacman.conf`, a unified Quickshell desktop (`omarchy-shell`), native Lua Hyprland configs (`~/.config/hypr/*.lua`), `systemd-boot` with Secure Boot (`omarchy setup security secure-boot`), and `/etc/mise/conf.d/omarchy.toml` (`upgrade.auto_prune = false`, `hook_env.cache_ttl = "5s"`).
- **Empty `/etc/mise/conf.d/omarchy-tools.toml` & zero AUR packages:** Omarchy 4.6.3 moved its former lazy tools to system `pacman` packages, so `/etc/mise/conf.d/omarchy-tools.toml` is now empty and no `disable_tools` overrides are needed. Every additive package in `conf.d/os/mise.omarchy.toml` installs directly via `pacman:` with zero AUR packages (`brave-bin` is in `[omarchy]`, `protontricks` in `[extra]`, and `umu-launcher` in `[multilib]`). OPR (`[omarchy]`) also ships stable `1password` and `1password-cli` (not just `1password-beta`), and `btop` stays on Omarchy's dynamically linked `pacman` package (`/usr/bin/btop`, not static `aqua:btop`) so NVML GPU monitoring works on `amarna`'s RTX PRO 6000.
- **Omarchy Cinque (v5.0):** Not yet announced or released as of December 2026. Active upstream discussions focus on package sovereignty / reducing AUR exposure (`omacom/omarchy#13155`, Flatpak vs. AppImage/Snap/Homebrew, experimental `pacvamp`/`praeco`/`packslip` tooling) and native `mise dot` history/sync (`omacom/omarchy#13022`, `#12709`).
- **Repository files for Omarchy & `amarna`:**
  - `conf.d/os/mise.omarchy.toml` — Omarchy `mise` settings (`self_update.auto = false`, `tool_update.self_update_first = false`, `tool_update.global_auto = false`), exclusively `pacman:` additive packages (zero AUR tail; `personal` and `gaming` trait gating), Hyprland Lua symlinks (`conf.d/os/omarchy/hypr/`), lifecycle hooks (`symlink-each` from `conf.d/os/omarchy/hooks/`), Orrery themes (`conf.d/os/omarchy/themes/`, with wallpapers symlinked into `~/.config/omarchy/backgrounds/{orrery,orrery-light}` from a pinned `solforge-theme` clone), `shell.json` (`track-local`), and `xdg-terminals.list`.
  - `conf.d/media/mise.omarchy.toml` — single owner of Omarchy media CLI/viewer packages (`beets`, `python-pyacoustid`, `yt-dlp`, `ffmpeg`, `flac`, `chromaprint`, `mpv`, `mpv-mpris`, `imv`, `zathura`, `zathura-pdf-mupdf`), Orrery Dark viewer configs, and INI-merged media MIME defaults (`~/.config/mimeapps.list`); templated cross-OS `beets` config lives in `conf.d/media/mise.workstation.toml`.
  - `conf.d/terminals/mise.omarchy.toml` — `dev.mise.tern-remote.service` (Plane 2 UDP 8376) plus its `KillMode=process` drop-in (`conf.d/terminals/tern/systemd/tern-remote-killmode.conf`).
  - `conf.d/security/mise.tailnet-sshd.toml` — Plane 1 tailnet-only OpenSSH (`/etc/fleet/tailnet-ssh-authorized-keys`, Linux drop-in `/etc/ssh/sshd_config.d/10-fleet-tailnet.conf`, `sshd.service`, and `tailscale0`-scoped inbound TCP 22 firewall rule).
  - `conf.d/hosts/mise.amarna.toml` + `conf.d/hosts/amarna/` — `amarna` hardware overrides: symlinked 4K@1.25x `monitors.lua` fallback defaults, UWSM desktop env drop-in (`~/.config/uwsm/env.d/20-amarna`), Ghostty `host.conf`, WirePlumber Razer soft-mixer, `fnox` Codex NAS credentials (`0600`), udev rules (`70-keychron.rules`, `99-razer-leviathan-v2-x.rules`), and `i2c-dev` module load.
  - `conf.d/local-models/mise.{local-models,amarna}.toml` — `omp` local Parakeet dictation (`models`), NVIDIA CUDA Muse Glimmer 1.5 (`fleet-muse`), and `llama.cpp` GGUF (`fleet-llama`).

## 2. Ownership Boundaries

Never manage, symlink, or mirror Omarchy-owned paths in this repository.

| Path | Owner | Fleet Repo Policy |
| --- | --- | --- |
| `/usr/share/omarchy/` (`$OMARCHY_PATH`) | Omarchy (`pacman`) | **Hands off.** System scripts, default Bash chain (`default/bash/*`), built-in themes, built-in Quickshell plugins. |
| `/etc/skel/` | `omarchy-settings` | **Hands off.** Seed tree for new users and `omarchy reinstall configs`. |
| `/etc/mise/conf.d/{omarchy.toml,omarchy-tools.toml}` | Omarchy (`pacman` / `omarchy-settings`) | **Hands off.** Lowest-precedence `mise` layer; `omarchy.toml` sets `upgrade.auto_prune = false` and `hook_env.cache_ttl = "5s"`, while `omarchy-tools.toml` is an empty migration placeholder on Omarchy 4.6.3 (no lazy shims). Override in `~/.config/mise/`. |
| `~/.local/share/omarchy/` | Omarchy (`dev` channel) | **Hands off.** Local checkout / runtime helper area. |
| `~/.local/state/omarchy/` | Omarchy runtime state | **Hands off.** Migration markers (`migrations/`), active theme fragments (`current/theme/*`), Display panel monitor overrides (`monitors/settings`), and dynamic Hyprland toggles (`toggles/hypr/`). |
| `/usr/bin/btop` | Omarchy (`pacman`) | **Hands off.** Keep Omarchy's dynamically linked `pacman` package (not static `aqua:btop`) so NVML GPU monitoring works on the RTX PRO 6000; `conf.d/shell/` manages only `~/.config/btop/`. |
| `~/.config/hypr/{hyprland,bindings,input,looknfeel,autostart,summon,gaming}.lua` | **Fleet repo** | Symlinked from `conf.d/os/omarchy/hypr/`. `hyprland.lua` loads Omarchy defaults first, then user modules, then `default.hypr.toggles`. `bindings.lua`, `looknfeel.lua`, `autostart.lua`, `summon.lua`, `input.lua`, and `gaming.lua` stay strictly additive over Omarchy defaults (using `o.rebind`, `o.window`, `o.exec_on_start`, Folio instead of Nautilus, and leaving Right Alt free for Superwhisper push-to-talk). |
| `~/.config/hypr/monitors.lua` | **Fleet repo (fallback defaults)** | Symlinked from `conf.d/hosts/amarna/monitors.lua`. Omarchy's Display panel writes `~/.local/state/omarchy/monitors/settings` (loaded via `default.hypr.toggles` -> `default.hypr.monitor-settings`, winning over `monitors.lua` unless `omarchy_monitor_panel_settings = false`) — it does **not** edit `monitors.lua`. |
| `~/.config/uwsm/env.d/20-amarna` | **Fleet repo (`amarna`)** | Symlinked UWSM drop-in (`conf.d/hosts/amarna/uwsm-env`) for GUI/desktop env vars such as `STEAM_FORCE_DESKTOPUI_SCALING=1.25` (since `mise` `[env]` does not reach desktop-launched apps). |
| `~/.config/omarchy/shell.json` | **Shared (GUI-mutated)** | Managed via `mode = "track-local"` in `conf.d/os/mise.omarchy.toml`. |
| `~/.config/omarchy/hooks/{post-update.d,theme-set.d}/` | **Shared directory** | Managed via `mode = "symlink-each"` so fleet hooks coexist with local hooks. `50-fleet-theme` leaves Ghostty reloading to Omarchy's `omarchy-restart-terminal` (`--require-handler`). |
| `~/.config/omarchy/themes/{orrery,orrery-light}/` | **Fleet repo** | Symlinked via `mode = "symlink-each"`; `colors.toml` is copied from `solforge-theme/palettes/`. No `backgrounds` symlink is written inside the theme directories, keeping the git checkout clean. |
| `~/.config/omarchy/backgrounds/{orrery,orrery-light}` | **Fleet repo** | Symlinked to `~/.local/share/solforge-theme/wallpapers/{orrery-dark,orrery-light}` using Omarchy's native user-backgrounds path (read by `omarchy-theme-set` via `find -L`) rather than inside `~/.config/omarchy/themes/<slug>/backgrounds`. |
| `~/.gemini/config/{AGENTS.md,skills/}` | **Shared (`agy` trait)** | `conf.d/agents/mise.agy.toml` symlinks `AGENTS.md` and manages `skills/` with `mode = "symlink-each"` so fleet instructions and skills coexist with Omarchy's agent instructions/skills (linked via `omarchy agent instructions` / `omarchy agent skills link`). |
| `~/.config/nvim/` | **Omarchy seed, then user** | **Hands off.** Keep the `omarchy-nvim` LazyVim config; `conf.d/editors/` is macOS only. |
| `~/.bashrc` | **Shared** | Preserve Omarchy's `/etc/skel/.bashrc` (`$OMARCHY_PATH/default/bash/rc` and `env-bootstrap`); `conf.d/shell/` appends a clean `# >>> mise:fleet` block afterward. |
| `~/.config/mimeapps.list` | **Shared** | `conf.d/media/mise.omarchy.toml` INI-merges only PDF/image/video/audio keys (`merge = true`, `format = "ini"`), leaving Omarchy browser/editor defaults intact. |
| `/etc/pam.d/*` | Omarchy (`pacman`) | **Hands off.** Never overwrite Omarchy PAM files automatically; opt into YubiKey `pam_u2f` via `omarchy setup security fido2` or manually (see Section 4). |
| `/etc/ssh/sshd_config.d/10-fleet-tailnet.conf` | **Fleet repo (`tailnet-sshd`)** | Clean `/etc` drop-in via `conf.d/security/mise.tailnet-sshd.toml`, numbered ahead of `20-systemd-userdb.conf` so Plane 1 key-only auth takes precedence. |
| `/etc/udev/rules.d/{70-keychron,99-razer-leviathan-v2-x}.rules` | **Fleet repo (`amarna`)** | Clean `/etc` drop-ins via `[bootstrap.files]` in `conf.d/hosts/mise.amarna.toml`. |

> **Warning on `omarchy reinstall configs`:** That command runs `cp -af /etc/skel/. ~/` and destroys symlinks in `~/.config/` and `~/.bashrc`. After any config reset, re-run `mise bootstrap` to restore fleet symlinks and the `~/.bashrc/fleet` block.

## 3. `omarchy update` vs. `mise` Lockfile Interaction & Shell

Omarchy guards against raw `pacman -Syu` / `yay -Syu` because direct upgrades skip Btrfs snapshots, per-user migrations (`omarchy-migrate`), and post-update hooks. Always upgrade Omarchy via `omarchy update` (or `mise run -g fleet:sync`, which dispatches `omarchy update` on Omarchy hosts).

### Critical Gotchas & Mitigations

1. **`MISE_MINIMUM_RELEASE_AGE=0 mise up`:** Near the end of `omarchy update`, `omarchy-update-mise` still runs `MISE_MINIMUM_RELEASE_AGE=0 mise up` across global tools on Omarchy 4.6.3. That bypasses `minimum_release_age = "24h"`, can bump unpinned globals, and rewrites `mise.lock` and `.mise/locks/` to match.
   - **Mitigation:** Root `config.toml` sets `lockfile = true` and `minimum_release_age = "24h"`, and `conf.d/os/mise.omarchy.toml` sets `tool_update.global_auto = false`, `tool_update.self_update_first = false`, and `self_update.auto = false`. `mise run -g fleet:sync` restores the lockfiles after `omarchy update`, then installs the locked versions. It stops before updating if the lockfiles have uncommitted changes. After running `omarchy update` directly, restore them first, or `mise install --locked` keeps the bumped versions:

     ```bash
     cd ~/.config/mise
     git restore -- mise.lock .mise/locks
     git clean -fd -- .mise/locks
     mise install --locked --include-task-tools
     ```

     `conf.d/os/omarchy/hooks/post-update.d/50-fleet-reconcile` runs immediately before `omarchy-update-mise` to verify hygiene, preview `mise bootstrap plan` and `mise bootstrap linux systemd-units status`, and print this reminder.
2. **Never run `sudo omarchy update`:** Escalating the outer command makes `omarchy-update-mise` write root-owned files into `~/.local/share/mise` and `~/.cache/mise`, breaking subsequent unprivileged `mise` runs. Run `omarchy update` as your regular user; it prompts for `sudo` only for system steps.
3. **System `mise` config (`/etc/mise/conf.d/`):** On Omarchy 4.6.3, `/etc/mise/conf.d/omarchy.toml` sets `upgrade.auto_prune = false` (preventing `mise up` from deleting an active session's binary dir) and `hook_env.cache_ttl = "5s"`, while `/etc/mise/conf.d/omarchy-tools.toml` is empty because Omarchy moved tools to system `pacman` packages. No `disable_tools` workaround is needed; user config in `~/.config/mise/` continues to take precedence over `/etc/mise/`.
4. **Keep login shell as `/usr/bin/bash` (unified Bash 5, `env-bootstrap`, custom prompt & `abbr`):** Omarchy's display-manager / Wayland login bootstrap and default shell chain (`$OMARCHY_PATH/default/bash/rc`) are Bash-native. This fleet standardizes on modern Bash 5 across both macOS and Omarchy: `/etc/skel/.bashrc` sources Omarchy's `env-bootstrap` and defaults (`mise`, `zoxide`, `fzf`, `bash-completion`, `inputrc`), and `conf.d/shell/` appends a single additive `# >>> mise:fleet` block at the end of `~/.bashrc` without duplicating Omarchy initializers.
   - `conf.d/shell/bash/profile.bash` defers to Omarchy's `env-bootstrap` `PATH` ordering (`~/.local/state/omarchy/agent-accounts/bin` -> `~/.local/share/mise/shims` -> `~/.local/bin` -> system paths, guarded by `_OMARCHY_ENV_BOOTSTRAPPED`) so `omarchy agent account use` wrappers and `mise` shims stay in the intended order.
   - `conf.d/shell/bash/env.bash` unconditionally sets `MANPAGER=moor` (overriding Omarchy's `bat`-based man pager) while keeping `EDITOR`/`VISUAL` compatible with Omarchy's `omarchy-launch-editor --inline`. Switch the system default editor to Neovim with `omarchy default editor nvim` so desktop and terminal defaults stay aligned.
   - `conf.d/shell/bash/prompt.bash` cleanly detaches Omarchy's Starship hooks (including Starship's `PS0` fragment) while preserving `_omarchy_set_title`, `mise`, `direnv`, `zoxide`, and `atuin`, providing one consistent zero-subprocess prompt with bounded Git/JJ status alongside Fish-style `abbr` (`abbr.bash` + `abbreviations.bash`).

## 4. `amarna` Hardware & Platform Handoffs

### NVIDIA RTX PRO 6000 Blackwell & 32-bit Gaming

- Omarchy ships the NVIDIA open kernel module as `linux-omarchy-nvidia-open` (already installed alongside `nvidia-utils` and `lib32-nvidia-utils`), not stock Arch `nvidia-open`.

- `[multilib]` is already enabled in `/etc/pacman.conf` on Omarchy 4.6.3, so `steam`, `lib32-gamemode`, `lib32-mangohud`, `umu-launcher` (`[multilib]`), `protontricks` (`[extra]`), and `brave-bin` (`[omarchy]`) all resolve via `pacman:` with zero AUR packages.

- Keep Omarchy's dynamically linked `pacman` `btop` (`/usr/bin/btop`, not static `aqua:btop`) so NVML GPU monitoring works on the RTX PRO 6000.

- `conf.d/hosts/mise.amarna.toml` exports `TORCH_CUDA_ARCH_LIST=12.0` (Blackwell compute 12.0) in `[env]` and deploys `STEAM_FORCE_DESKTOPUI_SCALING=1.25` via the UWSM drop-in `~/.config/uwsm/env.d/20-amarna` (`conf.d/hosts/amarna/uwsm-env`) so desktop-launched Steam scales cleanly at 32" 4K @ 1.25x under `xwayland.force_zero_scaling = true` (already set in Omarchy's `default/hypr/envs.lua`).

- Add your user to the `gamemode` group once if required by Feral GameMode:

  ```bash
  sudo usermod -aG gamemode "$USER"
  ```

### Local Models (Parakeet, Muse Glimmer CUDA, and `llama-server` GGUF)

- `conf.d/local-models/mise.local-models.toml` and `conf.d/local-models/mise.amarna.toml` wire `models`, `fleet-muse`, and `fleet-llama` alongside `omp` extensions (see also **Native Omarchy 4.6.3 Overlaps** below for `omarchy models`).

- `fleet-muse` runs `muse-inference==0.1.0rc5` natively on CUDA via `uv` (installed by `conf.d/tools/mise.toml`), inheriting `TORCH_CUDA_ARCH_LIST=12.0` from `conf.d/hosts/mise.amarna.toml`.

- `fleet-llama` (`Muse-Glimmer-1.5-30B-Uncensored-Q8_0.gguf`) expects two out-of-band binaries (intentionally omitted from `[bootstrap.packages]`):
  1. **CUDA-enabled `llama-server`:** Install an Arch/AUR CUDA build (such as `llama.cpp-cuda`) or build `llama.cpp` from upstream with `-DGGML_CUDA=ON -DCMAKE_CUDA_ARCHITECTURES=120` and place `llama-server` on `PATH` (e.g., `~/.local/bin/llama-server`).

  2. **Hugging Face CLI (`hf`):** Install via `uv`:

     ```bash
     uv tool install huggingface-hub
     ```

- Pull and verify cached Parakeet and Muse Glimmer weights with:

  ```bash
  models status
  models pull
  ```

### Secure Boot (`omarchy setup security secure-boot`)

1. Check current status first with `bootctl status` — fresh Omarchy 4.6.3 installs using `systemd-boot` may already have Secure Boot enabled (`Secure Boot: enabled (user)`).

2. If Secure Boot is not yet enabled, confirm `systemd-boot` and TPM 2.0 are enabled in ProArt X870E UEFI, then run Omarchy's guided setup (backed by `omarchy-boot-sync`):

   ```bash
   omarchy setup security secure-boot
   ```

3. Follow the prompts to put UEFI Secure Boot into Setup Mode (clearing existing keys), enroll Omarchy's signing keys while preserving Microsoft UEFI CA keys so NVIDIA option ROMs initialize cleanly, and reboot with Secure Boot enabled.

### Udev, PipeWire Audio, and DDC/CI

After `mise bootstrap` writes the `/etc/udev/rules.d/` and `/etc/modules-load.d/` drop-ins from `conf.d/hosts/mise.amarna.toml`, reload udev and PipeWire/WirePlumber once:

```bash
sudo udevadm control --reload-rules && sudo udevadm trigger
sudo modprobe i2c-dev
systemctl --user restart wireplumber
```

- `conf.d/hosts/amarna/udev/70-keychron.rules` grants `uaccess` WebHID/WebUSB access to Keychron Q6 Max (`3434:*`) for wired VIA / Keychron Launcher access.
- `conf.d/hosts/amarna/udev/99-razer-leviathan-v2-x.rules` pins both hardware PCM controls (`PCM,0` and `PCM,1`) on the Razer Leviathan V2 X (`1532:054a`) to 100% so `conf.d/hosts/amarna/wireplumber-razer.conf` owns smooth volume scaling in PipeWire.

### Codex NAS Tailnet CIFS Automount (`/mnt/codex/data`)

1. Provision the SMB credential file through `fnox` (deployed `0600` by `conf.d/hosts/mise.amarna.toml`):

   ```bash
   fnox set --file ~/.config/codex/smb.cred
   mise dot apply
   ```

2. Create the mount point and add a non-blocking `x-systemd.automount` stanza to `/etc/fstab` (using `amarna`'s `admin` user matching `conf.d/security/mise.controller.toml`; adjust `username=` or store `username=` inside `smb.cred` if the NAS uses a different SMB account name):

   ```fstab
   //codex/data  /mnt/codex/data  cifs  x-systemd.automount,noauto,x-systemd.idle-timeout=10min,x-systemd.device-timeout=5s,x-systemd.mount-timeout=30s,x-systemd.after=network-online.target,x-systemd.after=tailscaled.service,_netdev,username=admin,domain=WORKGROUP,credentials=/home/admin/.config/codex/smb.cred,uid=admin,gid=admin,file_mode=0644,dir_mode=0755,iocharset=utf8,nosuid,nodev,noexec  0  0
   ```

3. Reload systemd mount units:

   ```bash
   sudo mkdir -p /mnt/codex/data
   sudo systemctl daemon-reload
   sudo systemctl restart mnt-codex-data.automount
   ```

### Plane 1 OpenSSH, Firewall, Services, Lingering, Tailscale, and YubiKey `sudo`

- **Plane 1 Linux OpenSSH & firewall (`conf.d/security/mise.tailnet-sshd.toml`):** Deploys root-owned `/etc/fleet/tailnet-ssh-authorized-keys` (`Fleet SSH` + two `verify-required` YubiKey break-glass keys; never `neos`) and `/etc/ssh/sshd_config.d/10-fleet-tailnet.conf` (numbered ahead of Arch's `20-systemd-userdb.conf` so key-only authentication, `AllowUsers admin`, `AuthorizedKeysFile none`, and `AuthorizedKeysCommand` win first-match in OpenSSH), enables `sshd.service`, and enforces a `tailscale0`-scoped inbound TCP `22` UFW firewall rule.
- **Do NOT run `omarchy setup security sshd`:** That helper opens port 22 globally (`ufw limit 22/tcp` across all interfaces, not scoped to `tailscale0`) and writes keys into `~/.ssh/authorized_keys`, breaking this fleet's two-plane separation and root-owned authorized-keys boundary.

Enable lingering and core host daemons once (keep **Tailscale SSH OFF** to preserve the two-plane boundary):

```bash
sudo loginctl enable-linger "$USER"
sudo systemctl enable --now tailscaled pcscd.socket
sudo tailscale set --ssh=false --operator="$USER"
```

Check user systemd unit drift (`dev.mise.tern-remote.service` and any other `[bootstrap.linux.systemd.units]` entries) with:

```bash
mise bootstrap linux systemd-units status
```

`mise run -g fleet:plan` includes this check automatically on Linux (and `50-fleet-reconcile` checks it during `omarchy update`).

Verify client routing features (loose reverse-path filtering if using Tailscale exit nodes) and scope inbound ports strictly to `tailscale0` (never public interfaces):

- **TCP `22`**: Plane 1 tailnet OpenSSH (`sshd.service` + `/etc/ssh/sshd_config.d/10-fleet-tailnet.conf`).
- **UDP `8376`**: Tern remote (`dev.mise.tern-remote.service`, Plane 2 direct sessions from `neos` and controllers).
- **TCP/UDP `1714-1764`**: KDE Connect phone pairing over Tailscale.

#### Optional YubiKey `pam_u2f` for `sudo` / `polkit`

This repository never overwrites Omarchy-owned `/etc/pam.d/` files automatically. You have two options for touch-to-authorize `sudo` / `polkit` with password fallback over SSH on `amarna`:

- **Omarchy native (`omarchy setup security fido2`):** Installs `libfido2` and `pam-u2f`, registers a FIDO2 key into `/etc/fido2/fido2`, and prepends `pam_u2f.so` to `/etc/pam.d/sudo` and `/etc/pam.d/polkit-1`.
- **Manual fleet-consistent origin (`/etc/u2f-mappings`, `origin=pam://fleet`):** Prefer this option if you want multiple YubiKeys registered under one shared `pam://fleet` origin across hosts:
  1. Install `pam-u2f` (`sudo pacman -S pam-u2f`) and register both YubiKeys into a root-owned mapping file (`/etc/u2f-mappings`, `0644`):

     ```bash
     pamu2fcfg -o pam://fleet -i pam://fleet | sudo tee /etc/u2f-mappings
     pamu2fcfg -n -o pam://fleet -i pam://fleet | sudo tee -a /etc/u2f-mappings
     ```

  2. Add the `pam_u2f.so` line above the password include in `/etc/pam.d/sudo` (and `/etc/pam.d/polkit-1` if desired), keeping a root shell open while testing:

     ```pam
     auth  sufficient  pam_u2f.so  authfile=/etc/u2f-mappings origin=pam://fleet appid=pam://fleet cue
     ```

  3. Optionally disable `sudo` credential caching via a clean `/etc/sudoers.d/90-fleet` drop-in (`visudo -f /etc/sudoers.d/90-fleet`):

     ```sudoers
     Defaults passwd_tries=3
     Defaults timestamp_timeout=0
     ```

### Native Omarchy 4.6.3 Overlaps

Omarchy 4.6.3 ships several native tools that overlap with parts of this fleet overlay; keep their roles clear:

- **Superwhisper (`superwhisper-bin`):** Omarchy's default dictation backend (`omarchy default dictation` -> `superwhisper`), bound to `Alt + Space` (toggle) and Right Alt (`Alt_R`, push-to-talk via `default/hypr/bindings/dictation.lua`). `conf.d/os/omarchy/hypr/input.lua` omits `compose:ralt` so Right Alt stays free for Superwhisper alongside `omp`'s local Parakeet dictation (`models`).
- **`omarchy models` (`omarchy-local-ai`):** Native local AI runner that automatically detects `amarna`'s RTX PRO 6000 (96 GB VRAM) and runs containerized CUDA-x86 `llama.cpp`, `sd.cpp`, and `acestep` recipes via Podman + `nvidia-container-toolkit`, with optional tailnet sharing (`omarchy models share` / `network` / `pair`). It complements `conf.d/local-models/` (`omp` Parakeet, `fleet-muse`, `fleet-llama`); keep Plane 1 `sshd.service` active before running `omarchy models share` so it does not invoke `omarchy setup security sshd`.
- **`herdr`:** Omarchy's native remote terminal workspace manager for AI coding agents. It coexists alongside Plane 2 `tern` (`dev.mise.tern-remote.service` on UDP 8376), which remains the fleet's non-shell remote terminal boundary.
- **Folio, Omaview, Papers, and Plain:** Omarchy's native desktop apps (`folio` file manager, `omaview` image/media viewer, `papers` PDF viewer, `plain` config editor). `conf.d/os/omarchy/hypr/summon.lua` launches **Folio** (`omarchy-launch-files` / `folio`) rather than Nautilus; `conf.d/media/mise.omarchy.toml` intentionally layers keyboard-driven `mpv`/`imv`/`zathura` for media/PDF MIME defaults; and `omarchy default editor nvim` switches `omarchy-launch-editor` from **Plain** to `omarchy-nvim`.
- **Claude Code Omarchy theme (`~/.claude/themes/omarchy.json`):** `omarchy theme set` runs `omarchy-theme-set-claude` to generate and hot-reload `~/.claude/themes/omarchy.json` from the active theme (including `orrery` / `orrery-light`). Because `conf.d/agents/mise.claude-code.toml` only merges fleet keys into `~/.claude/settings.json` (`merge = true`) and never touches `~/.claude/themes/`, native Claude Code theming coexists cleanly (run `omarchy theme set claude --activate` to select `"custom:omarchy"`).

## 5. Omarchy Cinque Cutover Checklist

When Omarchy Cinque ships, updates stay localized to this overlay:

- [ ] **Check packaging backend (`conf.d/os/mise.omarchy.toml`):** The overlay is already zero-AUR (`pacman:` only); if Cinque shifts desktop packages to `pacvamp` or Flatpak, update only `[bootstrap.packages]` in `conf.d/os/mise.omarchy.toml`. Cross-OS dev CLIs stay untouched in `conf.d/tools/mise.toml` (`packslip:` / `aqua:` / `github:`).
- [ ] **Re-verify Omarchy system paths:** Confirm whether `/usr/share/omarchy`, `/etc/mise/conf.d/omarchy*.toml`, `~/.config/omarchy/backgrounds/`, `~/.local/state/omarchy/{current/theme,monitors/settings}`, or hook event names (`post-update.d`, `theme-set.d`) changed.
- [ ] **Re-check `omarchy-update-mise` behavior:** If Cinque adopts native `mise.lock` respect or drops `MISE_MINIMUM_RELEASE_AGE=0`, simplify `conf.d/os/omarchy/hooks/post-update.d/50-fleet-reconcile`.
- [ ] **Evaluate native `mise dot` integration (`#13022`):** If Cinque wires `mise dot` into Omarchy's config menu, verify it does not conflict with this repo's `[dotfiles]` symlinks and `track-local` entries.
- [ ] **Verify Hyprland Lua & Quickshell schema:** Diff `/usr/share/omarchy/default/hypr/` against `conf.d/os/omarchy/hypr/hyprland.lua` and run `mise run -g fleet:plan` before cutting over.
