# Omarchy 4.6+ ("Quattro") & Cinque Runbook (`amarna`)

This runbook documents how this repository layers onto **Omarchy 4.6+ ("Quattro")** without clashing with Omarchy updates, and how the overlay stays ready for **Omarchy Cinque (v5.0)**.

## 1. Status Baseline & Module Map

- **Shipping baseline:** Omarchy 4.6.x ("Quattro") under the Omacom Foundation (`omacom/omarchy`), using native `pacman` packages from the Omarchy Package Repository (OPR), a unified Quickshell desktop (`omarchy-shell`), native Lua Hyprland configs (`~/.config/hypr/*.lua`), `systemd-boot` with opt-in Secure Boot, and system-level `mise` lazy shims at `/etc/mise/conf.d/omarchy-tools.toml`.
- **Omarchy Cinque (v5.0):** Not yet announced or released as of December 2026. Active upstream discussions focus on package sovereignty / reducing AUR exposure (`omacom/omarchy#13155`, Flatpak vs. AppImage/Snap/Homebrew, experimental `pacvamp`/`praeco`/`packslip` tooling) and native `mise dot` history/sync (`omacom/omarchy#13022`, `#12709`).
- **Repository files for Omarchy & `amarna`:**
  - `conf.d/os/mise.omarchy.toml` — Omarchy `mise` settings (`self_update.auto = false`, unused lazy shim suppression), additive `pacman:`/`aur:` packages (with `personal` and `gaming` trait gating), Hyprland Lua symlinks (`conf.d/os/omarchy/hypr/`), lifecycle hooks (`symlink-each` from `conf.d/os/omarchy/hooks/`), Orrery themes (`conf.d/os/omarchy/themes/`, wallpapers from a pinned `solforge-theme` clone), `shell.json` (`track-local`), and `xdg-terminals.list`.
  - `conf.d/media/mise.omarchy.toml` — single owner of Omarchy media CLI/viewer packages (`beets`, `python-pyacoustid`, `yt-dlp`, `ffmpeg`, `flac`, `chromaprint`, `mpv`, `mpv-mpris`, `imv`, `zathura`, `zathura-pdf-mupdf`), Orrery Dark viewer configs, and INI-merged media MIME defaults (`~/.config/mimeapps.list`); templated cross-OS `beets` config lives in `conf.d/media/mise.workstation.toml`.
  - `conf.d/terminals/mise.omarchy.toml` — `dev.mise.tern-remote.service` (Plane 2 UDP 8376) plus its `KillMode=process` drop-in (`conf.d/terminals/tern/systemd/tern-remote-killmode.conf`).
  - `conf.d/hosts/mise.amarna.toml` + `conf.d/hosts/amarna/` — `amarna` hardware overrides: 4K@1.25x `monitors.lua`, Ghostty `host.conf`, WirePlumber Razer soft-mixer, `fnox` Codex NAS credentials (`0600`), udev rules (`70-keychron.rules`, `99-razer-leviathan-v2-x.rules`), and `i2c-dev` module load.
  - `conf.d/local-models/mise.{local-models,amarna}.toml` — `omp` local Parakeet dictation (`models`), NVIDIA CUDA Muse Glimmer 1.5 (`fleet-muse`), and `llama.cpp` GGUF (`fleet-llama`).

## 2. Ownership Boundaries

Never manage, symlink, or mirror Omarchy-owned paths in this repository.

| Path | Owner | Fleet Repo Policy |
|---|---|---|
| `/usr/share/omarchy/` (`$OMARCHY_PATH`) | Omarchy (`pacman`) | **Hands off.** System scripts, default Bash chain (`default/bash/*`), built-in themes, built-in Quickshell plugins. |
| `/etc/skel/` | `omarchy-settings` | **Hands off.** Seed tree for new users and `omarchy reinstall configs`. |
| `/etc/mise/conf.d/omarchy-tools.toml` | Omarchy (`pacman`) | **Hands off.** Lowest-precedence `mise` layer; override in `~/.config/mise/`. |
| `~/.local/share/omarchy/` | Omarchy (`dev` channel) | **Hands off.** Local checkout / runtime helper area. |
| `~/.local/state/omarchy/` | Omarchy runtime state | **Hands off.** Migration markers (`migrations/`) and active theme fragments (`current/theme/*`). |
| `~/.config/hypr/{hyprland,bindings,input,looknfeel,autostart,summon,gaming}.lua` | **Fleet repo** | Symlinked from `conf.d/os/omarchy/hypr/`; `hyprland.lua` loads Omarchy defaults first. |
| `~/.config/hypr/monitors.lua` | **Shared (seed + GUI)** | Deployed via `mode = "copy"` from `conf.d/hosts/amarna/monitors.lua` so `omarchy-settings` Display UI can edit in place. |
| `~/.config/omarchy/shell.json` | **Shared (GUI-mutated)** | Managed via `mode = "track-local"` in `conf.d/os/mise.omarchy.toml`. |
| `~/.config/omarchy/hooks/{post-update.d,theme-set.d}/` | **Shared directory** | Managed via `mode = "symlink-each"` so fleet hooks coexist with local hooks. |
| `~/.config/omarchy/themes/{orrery,orrery-light}/` | **Fleet repo** | `colors.toml` is copied from `solforge-theme/palettes/`; `backgrounds` links into `~/.local/share/solforge-theme`. |
| `~/.config/nvim/` | **Omarchy seed, then user** | **Hands off.** Keep the `omarchy-nvim` LazyVim config; `conf.d/editors/` is macOS only. |
| `~/.bashrc` | **Shared** | Preserve Omarchy's `/etc/skel/.bashrc` (`$OMARCHY_PATH/default/bash/rc`); `conf.d/shell/` appends a clean `# >>> mise:fleet` block afterward. |
| `~/.config/mimeapps.list` | **Shared** | `conf.d/media/mise.omarchy.toml` INI-merges only PDF/image/video/audio keys (`merge = true`, `format = "ini"`), leaving Omarchy browser/editor defaults intact. |
| `/etc/pam.d/*` | Omarchy (`pacman`) | **Hands off.** Never overwrite Omarchy PAM files automatically; opt into YubiKey `pam_u2f` manually (see Section 4). |
| `/etc/udev/rules.d/{70-keychron,99-razer-leviathan-v2-x}.rules` | **Fleet repo (`amarna`)** | Clean `/etc` drop-ins via `[bootstrap.files]` in `conf.d/hosts/mise.amarna.toml`. |

> **Warning on `omarchy reinstall configs`:** That command runs `cp -af /etc/skel/. ~/` and destroys symlinks in `~/.config/` and `~/.bashrc`. After any config reset, re-run `mise bootstrap` to restore fleet symlinks and the `~/.bashrc/fleet` block.

## 3. `omarchy update` vs. `mise` Lockfile Interaction

Omarchy guards against raw `pacman -Syu` / `yay -Syu` because direct upgrades skip Btrfs snapshots, per-user migrations (`omarchy-migrate`), and post-update hooks. Always upgrade Omarchy via `omarchy update` (or `mise run -g fleet:sync`, which dispatches `omarchy update` on Omarchy hosts).

### Critical Gotchas & Mitigations

1. **`MISE_MINIMUM_RELEASE_AGE=0 mise up`:** Near the end of `omarchy update`, `omarchy-update-mise` runs `MISE_MINIMUM_RELEASE_AGE=0 mise up` across global tools. That bypasses `minimum_release_age = "24h"` and can bump unpinned globals.
   - **Mitigation:** Root `config.toml` sets `lockfile = true` and `minimum_release_age = "24h"`, and `conf.d/os/mise.omarchy.toml` sets `tool_update.global_auto = false` and `self_update.auto = false`. After `omarchy update` finishes, re-assert pinned versions from `mise.lock` with:
     ```bash
     mise install --locked
     ```
     `conf.d/os/omarchy/hooks/post-update.d/50-fleet-reconcile` runs immediately before `omarchy-update-mise` to verify hygiene, preview `mise bootstrap plan`, and print this reminder.
2. **Never run `sudo omarchy update`:** Escalating the outer command makes `omarchy-update-mise` write root-owned files into `~/.local/share/mise` and `~/.cache/mise`, breaking subsequent unprivileged `mise` runs. Run `omarchy update` as your regular user; it prompts for `sudo` only for system steps.
3. **Lazy shim shadowing (`/etc/mise/conf.d/omarchy-tools.toml`):** Unwanted lazy tools in Omarchy's system config create shims in `~/.local/share/mise/shims` early on `PATH`. Suppress unused shims via `disable_tools` in `conf.d/os/mise.omarchy.toml` and declare desired tool versions in `conf.d/tools/mise.toml` and `conf.d/agents/mise.agents.toml` (user config always beats `/etc/mise/`).
4. **Keep login shell as `/usr/bin/bash` (unified Bash 5, custom prompt & `abbr`):** Omarchy's display-manager / Wayland login bootstrap and default shell chain (`$OMARCHY_PATH/default/bash/rc`) are Bash-native. This fleet standardizes on modern Bash 5 across both macOS and Omarchy: `/etc/skel/.bashrc` sources Omarchy's defaults (`mise`, `zoxide`, `fzf`, `bash-completion`, `inputrc`), and `conf.d/shell/` appends a single additive `# >>> mise:fleet` block at the end of `~/.bashrc` without duplicating Omarchy initializers. `conf.d/shell/bash/prompt.bash` cleanly detaches Omarchy's `starship_precmd`/`starship_preexec` hooks (leaving `mise`, `direnv`, `zoxide`, and `atuin` intact) to provide one consistent zero-subprocess prompt with bounded Git/JJ status alongside Fish-style `abbr` (`abbr.bash` + `abbreviations.bash`).

## 4. `amarna` Hardware & Platform Handoffs

### NVIDIA RTX PRO 6000 Blackwell & 32-bit Gaming
- Use the NVIDIA open kernel module (`nvidia-open`) with `nvidia-utils` and `lib32-nvidia-utils` (enable `[multilib]` in `/etc/pacman.conf` before applying `conf.d/os/mise.omarchy.toml` so `lib32-gamemode`, `lib32-mangohud`, and `steam` resolve cleanly).
- `conf.d/hosts/mise.amarna.toml` exports `TORCH_CUDA_ARCH_LIST=12.0` (Blackwell compute 12.0) and `STEAM_FORCE_DESKTOPUI_SCALING=1.25` (keeps Steam's XWayland UI scaled cleanly at 32" 4K @ 1.25x with `xwayland.force_zero_scaling = true`).
- Add your user to the `gamemode` group once if required by Feral GameMode:
  ```bash
  sudo usermod -aG gamemode "$USER"
  ```

### Local Models (Parakeet, Muse Glimmer CUDA, and `llama-server` GGUF)
- `conf.d/local-models/mise.local-models.toml` and `conf.d/local-models/mise.amarna.toml` wire `models`, `fleet-muse`, and `fleet-llama` alongside `omp` extensions.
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

### Secure Boot (`omarchy-boot-secure`)
1. Confirm the Omarchy 4.6+ install uses `systemd-boot` and TPM 2.0 is enabled in ProArt X870E UEFI.
2. Put UEFI Secure Boot into **Setup Mode** (clear existing keys) and boot into Omarchy.
3. Enroll Omarchy's signing keys (preserving Microsoft UEFI CA keys so NVIDIA option ROMs initialize cleanly):
   ```bash
   sudo omarchy-boot-secure enable
   ```
4. Re-enter UEFI if needed to switch Secure Boot from Disabled to Enabled (Custom mode).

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
2. Create the mount point and add a non-blocking `x-systemd.automount` stanza to `/etc/fstab` (replace `sol` / `1000` with your UID/GID):
   ```fstab
   //codex/data  /mnt/codex/data  cifs  x-systemd.automount,noauto,x-systemd.idle-timeout=10min,x-systemd.device-timeout=5s,x-systemd.mount-timeout=30s,x-systemd.after=network-online.target,x-systemd.after=tailscaled.service,_netdev,username=sol,domain=WORKGROUP,credentials=/home/sol/.config/codex/smb.cred,uid=sol,gid=sol,file_mode=0644,dir_mode=0755,iocharset=utf8,nosuid,nodev,noexec  0  0
   ```
3. Reload systemd mount units:
   ```bash
   sudo mkdir -p /mnt/codex/data
   sudo systemctl daemon-reload
   sudo systemctl restart mnt-codex-data.automount
   ```

### Services, Lingering, Tailscale, and YubiKey `sudo`
Enable lingering and core host daemons once (keep **Tailscale SSH OFF** to preserve the two-plane boundary):
```bash
sudo loginctl enable-linger "$USER"
sudo systemctl enable --now tailscaled pcscd.socket
sudo tailscale set --ssh=false --operator="$USER"
```
Verify client routing features (loose reverse-path filtering if using Tailscale exit nodes) and scope inbound ports strictly to `tailscale0` (never public interfaces):
- **UDP `8376`**: Tern remote (`dev.mise.tern-remote.service`, Plane 2 direct sessions from `neos` and controllers).
- **TCP/UDP `1714-1764`**: KDE Connect phone pairing over Tailscale.

#### Optional YubiKey `pam_u2f` for `sudo` / `polkit`
This repository never overwrites Omarchy-owned `/etc/pam.d/` files automatically. To enable touch-to-authorize `sudo` with password fallback over SSH on `amarna`:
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

## 5. Omarchy Cinque Cutover Checklist

When Omarchy Cinque ships, updates stay localized to this overlay:

- [ ] **Check packaging backend (`conf.d/os/mise.omarchy.toml`):** If Cinque replaces AUR helpers with OPR additions, `pacvamp`, or Flatpak, update only `[bootstrap.packages]` in `conf.d/os/mise.omarchy.toml`. Cross-OS dev CLIs stay untouched in `conf.d/tools/mise.toml` (`packslip:` / `aqua:` / `github:`).
- [ ] **Re-verify Omarchy system paths:** Confirm whether `/usr/share/omarchy`, `/etc/mise/conf.d/omarchy-tools.toml`, and `~/.local/state/omarchy/current/theme/` paths or hook event names (`post-update.d`, `theme-set.d`) changed.
- [ ] **Re-check `omarchy-update-mise` behavior:** If Cinque adopts native `mise.lock` respect or drops `MISE_MINIMUM_RELEASE_AGE=0`, simplify `conf.d/os/omarchy/hooks/post-update.d/50-fleet-reconcile`.
- [ ] **Evaluate native `mise dot` integration (`#13022`):** If Cinque wires `mise dot` into Omarchy's config menu, verify it does not conflict with this repo's `[dotfiles]` symlinks and `track-local` entries.
- [ ] **Verify Hyprland Lua & Quickshell schema:** Diff `/usr/share/omarchy/default/hypr/` against `conf.d/os/omarchy/hypr/hyprland.lua` and run `mise bootstrap plan` before cutting over.
