# shellcheck shell=bash
# 1Password shell plugins for interactive local workstation sessions.
# Desktop approval prompts only appear locally, so SSH sessions skip wrapping.

if [[ -z "${SSH_CONNECTION:-}" ]] && command -v op >/dev/null 2>&1; then
  export OP_PLUGIN_ALIASES_SOURCED=1

  for _fleet_op_plugins in \
    "${XDG_CONFIG_HOME:-$HOME/.config}/op/plugins.sh" \
    "$HOME/.op/plugins.sh"; do
    if [[ -r "$_fleet_op_plugins" ]]; then
      # shellcheck source=/dev/null
      source "$_fleet_op_plugins"
      break
    fi
  done
  unset _fleet_op_plugins

  for _fleet_op_cmd in wrangler vercel aws fly; do
    if ! alias "$_fleet_op_cmd" >/dev/null 2>&1; then
      # shellcheck disable=SC2139
      alias "$_fleet_op_cmd"="op plugin run -- $_fleet_op_cmd"
    fi
  done
  unset _fleet_op_cmd
fi
