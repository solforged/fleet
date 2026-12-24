# shellcheck shell=bash
# Shared setup for `tasks/fleet/*`: moves to the repository root and points mise
# at this checkout when it is not the global config. Sets `repo_root` and
# `default_mise_config_dir`. Not executable, so mise does not list it as a task.

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$repo_root" || exit

default_mise_config_dir="${XDG_CONFIG_HOME:-${HOME}/.config}/mise"
if [[ -z "${MISE_CONFIG_DIR:-}" && "$repo_root" != "$default_mise_config_dir" ]]; then
  export MISE_CONFIG_DIR="$repo_root"
fi
