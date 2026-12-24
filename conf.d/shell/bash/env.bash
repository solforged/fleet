# shellcheck shell=bash
# Cross-OS environment variables loaded by both login and interactive Bash shells.

export XDG_CONFIG_HOME="${XDG_CONFIG_HOME:-$HOME/.config}"
export XDG_DATA_HOME="${XDG_DATA_HOME:-$HOME/.local/share}"
export XDG_STATE_HOME="${XDG_STATE_HOME:-$HOME/.local/state}"
export XDG_CACHE_HOME="${XDG_CACHE_HOME:-$HOME/.cache}"

# On Omarchy, EDITOR defaults to `omarchy-launch-editor --inline` (set Neovim
# via `omarchy default editor nvim` so GUI and terminal defaults stay unified).
# Default VISUAL to EDITOR so both stay consistent on Omarchy and macOS.
export EDITOR="${EDITOR:-nvim}"
export VISUAL="${VISUAL:-${EDITOR:-nvim}}"
export PAGER="${PAGER:-moor}"
# Override Omarchy's `bat`-based MANPAGER/MANROFFOPT defaults so `moor` renders
# man pages directly with native ANSI formatting.
export MANPAGER="moor"
unset MANROFFOPT
# Use the terminal's 16-color palette and fg/bg for moor's own highlighting
# while passing through ANSI escapes from bat/delta.
export MOOR="-colors 16 -terminal-fg"

export ATUIN_CONFIG_DIR="$XDG_CONFIG_HOME/atuin"
export ATUIN_HOME="$XDG_DATA_HOME/atuin"
export TEALDEER_CONFIG_DIR="$XDG_CONFIG_HOME/tealdeer"
export NAVI_CONFIG="$XDG_CONFIG_HOME/navi/config.yaml"
export NAVI_PATH="$XDG_CONFIG_HOME/navi/cheats"

export FZF_DEFAULT_OPTS="--color=16 --color=bg:-1,bg+:-1,border:8,fg:-1,fg+:-1:bold,gutter:-1,header:4,hl:4,hl+:6:bold,info:8,marker:2,pointer:6,prompt:4,spinner:6"
