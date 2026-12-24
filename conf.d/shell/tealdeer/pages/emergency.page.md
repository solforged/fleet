# emergency

> Offline triage and recovery reference for fleet hosts.
> Lookup keys: `Alt-T` (inline tldr), `Ctrl-G` (navi), `Ctrl-R` (atuin), `hlp <cmd>`.

- Open an offline fleet reference page:

`tldr --no-auto-update {{fleet-update|fleet-ssh|fleet-signing|fnox|hk}}`

- Preview or check managed dotfile drift:

`mise dot status && mise dot diff`

- Check active mise configuration files and environments:

`mise cfg && mise doctor`

- Find which process holds a listening TCP port:

`lsof -iTCP:{{port}} -sTCP:LISTEN -P -n`

- Inspect or restart a user LaunchAgent on macOS:

`launchctl print gui/$(id -u)/{{label}}; launchctl kickstart -k gui/$(id -u)/{{label}}`

- Check Tailscale status and published TCP services:

`tailscale status && tailscale serve status`

- Diagnose a failing SSH connection with verbose auth/key trace:

`ssh -vvv {{host}}`

- Recover lost Git commits or undo a Jujutsu mistake:

`git reflog; jj op log && jj undo`

- Decrypt fleet secrets using an explicit age identity file:

`FNOX_AGE_KEY_FILE=~/.config/fnox/age.txt fnox exec -- {{command}}`

- Verify an unattended signed-pull check on `sigil` without applying:

`~/.local/bin/fleet-signed-pull --check-only`
