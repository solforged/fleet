# shellcheck shell=bash
# Login-shell setup sourced from `~/.bash_profile` (cross-OS; essential on macOS
# where terminal login shells read `~/.bash_profile` instead of `~/.bashrc`).

_fleet_path_prepend() {
  local dir="$1"
  [[ -d "$dir" ]] || return 0
  case ":$PATH:" in
  *":$dir:"*) ;;
  *) PATH="$dir${PATH:+:$PATH}" ;;
  esac
}

if [[ "$OSTYPE" == darwin* ]]; then
  if [[ -x /opt/homebrew/bin/brew ]]; then
    eval "$(/opt/homebrew/bin/brew shellenv)"
  fi
  _fleet_path_prepend "/Applications/Tern.app/Contents/MacOS"
fi

# On Omarchy, /usr/share/omarchy/default/bash/env-bootstrap (via /etc/profile.d/omarchy.sh)
# already orders PATH as agent-accounts/bin -> mise/shims -> ~/.local/bin -> system paths;
# avoid prepending ahead of agent-accounts/bin or mise/shims.
if [[ -z "${_OMARCHY_ENV_BOOTSTRAPPED:-}" ]]; then
  _fleet_path_prepend "${XDG_DATA_HOME:-$HOME/.local/share}/mise/shims"
  _fleet_path_prepend "$HOME/.local/bin"
fi
export PATH

unset -f _fleet_path_prepend

# Load shared XDG/editor/pager environment for non-interactive login shells too.
_fleet_env="${XDG_CONFIG_HOME:-$HOME/.config}/bash/env.bash"
if [[ -r "$_fleet_env" ]]; then
  # shellcheck source=/dev/null
  source "$_fleet_env"
fi
unset _fleet_env

# Hand off interactive login shells to `~/.bashrc`.
if [[ $- == *i* && -r "$HOME/.bashrc" ]]; then
  # shellcheck source=/dev/null
  source "$HOME/.bashrc"
fi
