# shellcheck shell=bash
# Non-abbreviated interactive command wrappers.
# Personal shortcuts (`g`, `gs`, `cdd`, `cdw`, `gm`, `jd`, etc.) expand inline
# via Fish-style `abbr` in `abbreviations.bash`.

if command -v eza >/dev/null 2>&1; then
  alias ls='eza --git --icons=auto'
  alias ll='eza -la --git --icons=auto'
  alias lt='eza --tree --git --icons=auto'
fi

if command -v bat >/dev/null 2>&1; then
  alias cat='bat'
fi
