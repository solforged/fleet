# shellcheck shell=bash
# Interactive Bash 5 configuration layered via `~/.bashrc/fleet`.
# On Omarchy, `/etc/skel/.bashrc` sources `$OMARCHY_PATH/default/bash/rc` first,
# so tools Omarchy initializes (`mise`, `zoxide`, `fzf`, `bash-completion`) are
# guarded behind `[[ ! -d /usr/share/omarchy ]]`; `prompt.bash` detaches
# Omarchy's Starship hooks cleanly so both OSes share one fast Bash 5 prompt.

[[ $- == *i* ]] || return 0

_fleet_bash_cfg="${XDG_CONFIG_HOME:-$HOME/.config}/bash"
_fleet_bash_state="${XDG_STATE_HOME:-$HOME/.local/state}/bash"
mkdir -p "$_fleet_bash_state"

if [[ -r "$_fleet_bash_cfg/env.bash" ]]; then
  # shellcheck source=/dev/null
  source "$_fleet_bash_cfg/env.bash"
fi

# Interactive Bash 5 options, history, and unexported CDPATH (never leak CDPATH
# into non-interactive child scripts where it breaks `cd subdir && pwd`).
shopt -s histappend checkwinsize autocd cdspell dirspell globstar cmdhist 2>/dev/null || true
CDPATH=".:$HOME/src"
export HISTFILE="$_fleet_bash_state/history"
export HISTSIZE=120000
export HISTFILESIZE=100000
export HISTCONTROL="ignoreboth:erasedups"

# 1. Non-Omarchy hosts (macOS and standard Linux): base completion, mise, fzf, zoxide.
# Omarchy's `$OMARCHY_PATH/default/bash/init` already initializes these.
if [[ ! -d /usr/share/omarchy ]]; then
  for _fleet_comp in \
    /opt/homebrew/etc/profile.d/bash_completion.sh \
    /usr/share/bash-completion/bash_completion; do
    if [[ -r "$_fleet_comp" ]]; then
      # shellcheck source=/dev/null
      source "$_fleet_comp"
      break
    fi
  done
  unset _fleet_comp

  # Activate mise before prompt/navigation hooks so PROMPT_COMMAND chains cleanly.
  if command -v mise >/dev/null 2>&1; then
    eval "$(mise activate bash)"
  fi

  if command -v fzf >/dev/null 2>&1; then
    eval "$(fzf --bash)"
  fi

  if command -v zoxide >/dev/null 2>&1; then
    eval "$(zoxide init bash)"
  fi
fi

# 2. Cross-OS tools not initialized by Omarchy + shared bash-preexec loader.
# Load bash-preexec BEFORE `prompt.bash` and `atuin` so both register cleanly
# into `preexec_functions` / `precmd_functions`.
if command -v direnv >/dev/null 2>&1; then
  export DIRENV_LOG_FORMAT=""
  eval "$(direnv hook bash)"
fi

if command -v navi >/dev/null 2>&1; then
  eval "$(navi widget bash)"
fi

for _fleet_preexec in \
  /usr/share/bash-preexec/bash-preexec.sh \
  /opt/homebrew/etc/profile.d/bash-preexec.sh; do
  if [[ -r "$_fleet_preexec" ]]; then
    # shellcheck source=/dev/null
    source "$_fleet_preexec"
    break
  fi
done
unset _fleet_preexec

# 3. Fleet Bash 5 prompt (zero-subprocess outside repos, bounded Git/JJ status).
# Detaches any Omarchy Starship hooks cleanly without touching mise/zoxide/direnv.
if [[ -r "$_fleet_bash_cfg/prompt.bash" ]]; then
  # shellcheck source=/dev/null
  source "$_fleet_bash_cfg/prompt.bash"
else
  PS1='\[\e[36m\]\w\[\e[0m\] \[\e[32m\]❯\[\e[0m\] '
fi

# 4. Atuin history search on Ctrl-R (runs after prompt; leaves fzf on Ctrl-T/Alt-C).
if command -v atuin >/dev/null 2>&1; then
  eval "$(atuin init bash --disable-up-arrow)"
fi

# 5. Layer fleet readline settings BEFORE lookup/abbr so `inputrc` never clobbers
# custom `bind -x` widgets or abbreviation trigger bindings.
if [[ -r "$_fleet_bash_cfg/inputrc" ]]; then
  bind -f "$_fleet_bash_cfg/inputrc"
fi

# 6. Interactive wrappers, lookup widget, Fish-style abbr, 1Password, local overrides.
for _fleet_mod in \
  aliases.bash \
  lookup.bash \
  abbr.bash \
  abbreviations.bash \
  1password-plugins.bash \
  local.bash; do
  if [[ -r "$_fleet_bash_cfg/$_fleet_mod" ]]; then
    # shellcheck source=/dev/null
    source "$_fleet_bash_cfg/$_fleet_mod"
  fi
done
unset _fleet_mod

unset _fleet_bash_cfg _fleet_bash_state
