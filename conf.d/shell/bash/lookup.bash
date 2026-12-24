# shellcheck shell=bash
# Inline command lookup helpers: Alt-T (offline tldr / emergency cheatsheet
# without clearing the typed line) and `hlp` (syntax-highlighted --help in moor).

_fleet_lookup_pager() {
  if [[ ! -t 1 ]]; then
    command cat
  elif command -v moor >/dev/null 2>&1; then
    command moor -quit-if-one-screen
  else
    "${PAGER:-less}"
  fi
}

# Read-only lookup: tries offline tldr (subcommand then base command) and falls
# back to man without executing the target binary. Empty input opens `emergency`.
_fleet_lookup_show() {
  local cmd="${1:-emergency}" sub="${2-}" out="" color="never"
  [[ -t 1 ]] && color="always"

  if command -v tldr >/dev/null 2>&1; then
    if [[ -n "$sub" ]] && out="$(command tldr --no-auto-update --color="$color" -- "$cmd" "$sub" 2>/dev/null)"; then
      :
    elif out="$(command tldr --no-auto-update --color="$color" -- "$cmd" 2>/dev/null)"; then
      :
    else
      out=""
    fi
  fi

  if [[ -n "$out" ]]; then
    printf '%s\n' "$out" | _fleet_lookup_pager
    return 0
  fi

  if command man -w "$cmd" >/dev/null 2>&1; then
    command man "$cmd"
    return $?
  fi

  printf "lookup: no tldr or man page for '%s'\n" "$cmd" >&2
  return 1
}

# Display `<cmd> [subcommand...] --help` with bat highlighting in moor.
hlp() {
  if (($# == 0)); then
    printf 'usage: hlp <command> [subcommand...]\n' >&2
    return 2
  fi
  if command -v bat >/dev/null 2>&1 && [[ -t 1 ]]; then
    "$@" --help 2>&1 | command bat --language=help --color=always --style=plain | _fleet_lookup_pager
  else
    "$@" --help 2>&1 | _fleet_lookup_pager
  fi
}

# Extract the active command (and optional subcommand) from READLINE_LINE.
_fleet_tldr_widget() {
  local line="${READLINE_LINE:-}" cmd="" sub="" tok=""
  local -a words=()

  # Focus on the last pipeline/list segment.
  line="${line##*[;|&]}"
  read -r -a words <<<"$line"

  for tok in "${words[@]}"; do
    # Skip leading env assignments and common precommands.
    if [[ -z "$cmd" ]]; then
      case "$tok" in
      *=* | sudo | doas | env | exec | nohup | time | builtin | command | -*)
        continue
        ;;
      *)
        cmd="${tok##*/}"
        ;;
      esac
    elif [[ -z "$sub" ]]; then
      case "$tok" in
      [[:alnum:]]*)
        sub="$tok"
        break
        ;;
      *)
        break
        ;;
      esac
    fi
  done

  printf '\n'
  _fleet_lookup_show "$cmd" "$sub"
}

bind -x '"\et": _fleet_tldr_widget'
