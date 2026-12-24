-- Personal session autostart hooks for amarna on Omarchy 4.6+.
-- Note: `dev.mise.tern-remote.service` runs via systemd --user (conf.d/terminals/mise.omarchy.toml)
-- with lingering enabled so it survives logouts and stays reachable before graphical login.

-- Start KDE Connect daemon for Tailscale-scoped phone pairing when installed.
o.exec_on_start("sh -c 'if command -v kdeconnectd >/dev/null 2>&1 && ! pgrep -u \"$USER\" -x kdeconnectd >/dev/null 2>&1; then exec kdeconnectd; fi'")
