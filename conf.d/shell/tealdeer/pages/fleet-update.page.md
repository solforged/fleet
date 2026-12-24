# fleet-update

> Day-to-day fleet maintenance from `~/src/dotfiles` (or adopted `~/.config/mise`).

- Preview planned host changes without applying:

`mise run fleet:plan`

- Pull, reconcile dotfiles/services, and install locked tools:

`mise run fleet:sync`

- Run fleet diagnostics (`mise`, `fnox`, Omarchy, SSH):

`mise run fleet:doctor`

- Refresh multi-platform `mise.lock` (`macos-arm64`, `linux-x64`):

`mise run fleet:lock`

- Bump tools and open an automated upgrade PR:

`mise run fleet:upgrade --pr`

- Prune stale `mise` downloads and unused tool installs:

`mise run fleet:gc`

- Sign outgoing commits and push after reviewing:

`git sp`

- Inspect `sigil` signed-pull daemon and check for pending signed updates:

`sudo launchctl print system/dev.mise.signed-pull && ~/.local/bin/fleet-signed-pull --check-only`
