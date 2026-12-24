# fleet-ssh

> Plane 1 (OpenSSH TCP 22) serves controllers and YubiKey break-glass keys over Tailscale. Plane 2 (Tern remote UDP 8376) serves `neos` and controllers via `~/.ssh/authorized_keys`. Leave Tailscale SSH and macOS Remote Login off.

- Check the tailnet and published TCP services:

`tailscale status; tailscale serve status`

- Check the SSH agent on a controller, then trace a connection:

`ssh-add -L; ssh -vvv {{sigil}}`

- Inspect the macOS tailnet OpenSSH listener behind Tailscale Serve:

`sudo launchctl print system/dev.mise.tailnet-sshd`

- Sync the managed Plane 2 Tern key block in `~/.ssh/authorized_keys`:

`~/.local/bin/fleet-sync-tern-keys`

- Inspect the Linux/Omarchy OpenSSH listener and Tern remote user service:

`systemctl status sshd; systemctl --user status dev.mise.tern-remote`
