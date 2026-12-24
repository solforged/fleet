# shellcheck shell=bash
# Fish-style abbreviations for Bash 5.0+: a word expands to its definition when
# Space, Enter, or one of ; | & < > ) follows it. Ctrl-Space inserts a space
# without expanding. Emacs and vi-insert keymaps.
#
#   abbr gst='git status -sb'            first word of a command
#   abbr -g L='| less'                   any word (--position anywhere)
#   abbr -c git co=checkout              argument of git (--command git)
#   abbr --set-cursor gcm='git commit -m "%"'
#                                        cursor goes to %, Space isn't typed
#   abbr -f _abbr_last -- '!!'           _abbr_last '!!' sets REPLY; failure
#                                        leaves the word alone
#   abbr -r '\.\.+' -f _abbr_up -- dotdot
#                                        regex names the words, not NAME
#
# The options match Fish (`abbr -h`), with NAME=EXPANSION also supported; bare
# `abbr` prints every definition as an `abbr` command. Regexes are POSIX
# extended and must match the whole word. Command position is the first word of
# a command, after assignments, redirections, and ABBR_PREFIXES words.
# ABBR_PREFIXES maps each prefix command to the short option letters that take a
# separate argument, so `sudo -u root gst` finds `gst`; define it before
# sourcing to customize.
#
# Cost: a trigger whose word names no abbreviation is one associative-array
# lookup (plus one match per regex abbreviation). Only a matching word invokes
# the shell tokenizer, keeping normal typing and long lines fast.

if ((BASH_VERSINFO[0] < 5)); then
  if [[ "${BASH_SOURCE[0]}" != "$0" ]]; then
    return 0
  fi
  exit 0
fi

if ! declare -p ABBR_PREFIXES >/dev/null 2>&1; then
  declare -gA ABBR_PREFIXES=(
    [sudo]='CDghpRrTtUu'
    [doas]='Cu'
    [env]='CPSu'
    [exec]='a'
    [nohup]=''
    [time]=''
    [builtin]=''
    [command]=''
  )
fi

# Definitions are keyed by "COMMAND NAME", where COMMAND is empty unless the
# abbreviation belongs to arguments of one command. Expansion text or function
# name lives in _abbr_exp; optional flags live in the other maps. _abbr_hot
# counts literal (non-regex) definitions of each NAME for the O(1) fast path;
# _abbr_res lists regex keys oldest first.
declare -gA _abbr_exp _abbr_any _abbr_fn _abbr_mark _abbr_re _abbr_hot
declare -ga _abbr_res

_abbr_usage() {
  printf '%s\n' \
    'usage: abbr [-a] [options] NAME EXPANSION...' \
    '       abbr [-a] [options] NAME=EXPANSION...' \
    '       abbr [-a] [options] -f FUNCTION NAME' \
    '       abbr -e|--erase [-c COMMAND]... NAME...' \
    '       abbr --rename [-c COMMAND] OLD NEW' \
    '       abbr [-s|--show] | -l|--list | -q|--query NAME...' \
    'options:' \
    '  -p, --position command|anywhere   where the word must be (default command)' \
    '  -g                                same as --position anywhere' \
    '  -c, --command COMMAND             only as an argument of COMMAND; repeatable' \
    '  -r, --regex REGEX                 words matching REGEX expand, not NAME' \
    '  -f, --function FUNCTION           FUNCTION WORD sets REPLY to the expansion' \
    '      --set-cursor[=MARKER]         leave the cursor at MARKER (default %)'
}

# Formats $1 as a shell-safe word for `abbr --show` and error messages.
_abbr_quote() {
  if [[ "$1" =~ ^[[:alnum:]_./:@%+-]+$ ]]; then
    printf '%s' "$1"
  else
    printf '%s' "${1@Q}"
  fi
}

# Removes the definition with key $1.
_abbr_del() {
  local key=$1
  [[ -v '_abbr_exp[$key]' ]] || return 1
  if [[ -v '_abbr_re[$key]' ]]; then
    local -a next=()
    local item
    for item in "${_abbr_res[@]}"; do
      [[ "$item" == "$key" ]] || next+=("$item")
    done
    _abbr_res=(${next[@]+"${next[@]}"})
  else
    local name=${key#* }
    if ((_abbr_hot["$name"] > 1)); then
      _abbr_hot["$name"]=$((_abbr_hot["$name"] - 1))
    else
      unset '_abbr_hot[$name]'
    fi
  fi
  unset '_abbr_exp[$key]' '_abbr_any[$key]' '_abbr_fn[$key]' '_abbr_mark[$key]' '_abbr_re[$key]'
}

# Defines key $1 as expansion $2. $3 any position, $4 function, $5 cursor
# marker, and $6 regex are empty when unset. A regex definition becomes the
# newest, so it is tried first.
_abbr_put() {
  local key=$1 exp=$2 any=$3 fn=$4 mark=$5 re=$6
  _abbr_del "$key" || true
  _abbr_exp["$key"]=$exp
  [[ -n "$any" ]] && _abbr_any["$key"]=1
  [[ -n "$fn" ]] && _abbr_fn["$key"]=1
  [[ -n "$mark" ]] && _abbr_mark["$key"]=$mark
  if [[ -n "$re" ]]; then
    _abbr_re["$key"]=$re
    _abbr_res+=("$key")
  else
    local name=${key#* }
    _abbr_hot["$name"]=$((${_abbr_hot["$name"]-0} + 1))
  fi
}

# Fails for a name that cannot be typed as one word: empty, or containing
# whitespace, a separator the fast path splits on, or the = that ends NAME in
# NAME=EXPANSION.
_abbr_good_name() {
  [[ -n "$1" && "$1" != *[[:space:]\;\|\&\<\>\(\)\`=]* ]]
}

# Prints the definition with key $1 as the `abbr` command that recreates it.
_abbr_show() {
  local key=$1
  local scope=${key%% *}
  local name=${key#* }
  local -a parts=(abbr)
  if [[ -n "$scope" ]]; then
    parts+=(-c "$(_abbr_quote "$scope")")
  elif [[ -v '_abbr_any[$key]' ]]; then
    parts+=(-g)
  fi
  if [[ -v '_abbr_mark[$key]' ]]; then
    parts+=("--set-cursor=$(_abbr_quote "${_abbr_mark["$key"]}")")
  fi
  if [[ -v '_abbr_re[$key]' ]]; then
    parts+=(-r "$(_abbr_quote "${_abbr_re["$key"]}")")
  fi
  if [[ -v '_abbr_fn[$key]' ]]; then
    parts+=(-f "$(_abbr_quote "${_abbr_exp["$key"]}")" -- "$(_abbr_quote "$name")")
  else
    parts+=(-- "$(_abbr_quote "$name")" "$(_abbr_quote "${_abbr_exp["$key"]}")")
  fi
  local IFS=' '
  printf '%s\n' "${parts[*]}"
}

# Pure-Bash in-place lexicographic sort of a nameref array (no subprocesses).
_abbr_sort() {
  local LC_COLLATE=C
  local -n _arr=$1
  local n=${#_arr[@]} i j key
  for ((i = 1; i < n; i += 1)); do
    key=${_arr[i]}
    j=$((i - 1))
    while ((j >= 0)) && [[ "${_arr[j]}" > "$key" ]]; do
      _arr[j + 1]=${_arr[j]}
      j=$((j - 1))
    done
    _arr[j + 1]=$key
  done
}

abbr() {
  local o_pos="" o_g=0 o_re="" o_re_set=0 o_fn="" o_fn_set=0
  local o_cur=0 o_mark="" o_mark_set=0
  local o_erase=0 o_rename=0 o_show=0 o_list=0 o_query=0 o_help=0
  local -a o_cmds=() args=()

  while (($# > 0)); do
    case "$1" in
    --)
      shift
      while (($# > 0)); do
        args+=("$1")
        shift
      done
      break
      ;;
    -h | --help)
      o_help=1
      shift
      ;;
    -a | --add)
      shift
      ;;
    -g)
      o_g=1
      shift
      ;;
    -e | --erase)
      o_erase=1
      shift
      ;;
    --rename)
      o_rename=1
      shift
      ;;
    -s | --show)
      o_show=1
      shift
      ;;
    -l | --list)
      o_list=1
      shift
      ;;
    -q | --query)
      o_query=1
      shift
      ;;
    --set-cursor)
      o_cur=1
      shift
      ;;
    --set-cursor=*)
      o_mark=${1#--set-cursor=}
      o_mark_set=1
      shift
      ;;
    -p | --position)
      if (($# < 2)); then
        printf 'abbr: %s requires an argument\n' "$1" >&2
        return 2
      fi
      o_pos=$2
      shift 2
      ;;
    --position=*)
      o_pos=${1#--position=}
      shift
      ;;
    -c | --command)
      if (($# < 2)); then
        printf 'abbr: %s requires an argument\n' "$1" >&2
        return 2
      fi
      o_cmds+=("$2")
      shift 2
      ;;
    --command=*)
      o_cmds+=("${1#--command=}")
      shift
      ;;
    -r | --regex)
      if (($# < 2)); then
        printf 'abbr: %s requires an argument\n' "$1" >&2
        return 2
      fi
      o_re=$2
      o_re_set=1
      shift 2
      ;;
    --regex=*)
      o_re=${1#--regex=}
      o_re_set=1
      shift
      ;;
    -f | --function)
      if (($# < 2)); then
        printf 'abbr: %s requires an argument\n' "$1" >&2
        return 2
      fi
      o_fn=$2
      o_fn_set=1
      shift 2
      ;;
    --function=*)
      o_fn=${1#--function=}
      o_fn_set=1
      shift
      ;;
    --*)
      printf 'abbr: unknown option: %s\n' "$(_abbr_quote "$1")" >&2
      return 2
      ;;
    -?*)
      local cluster=${1#-}
      shift
      while [[ -n "$cluster" ]]; do
        local fl=${cluster:0:1}
        cluster=${cluster:1}
        case "$fl" in
        a) ;;
        g) o_g=1 ;;
        e) o_erase=1 ;;
        s) o_show=1 ;;
        l) o_list=1 ;;
        q) o_query=1 ;;
        h) o_help=1 ;;
        p | c | r | f)
          local val=""
          if [[ -n "$cluster" ]]; then
            val=$cluster
            cluster=""
          elif (($# > 0)); then
            val=$1
            shift
          else
            printf 'abbr: -%s requires an argument\n' "$fl" >&2
            return 2
          fi
          case "$fl" in
          p) o_pos=$val ;;
          c) o_cmds+=("$val") ;;
          r)
            o_re=$val
            o_re_set=1
            ;;
          f)
            o_fn=$val
            o_fn_set=1
            ;;
          esac
          ;;
        *)
          printf 'abbr: unknown option: -%s\n' "$fl" >&2
          return 2
          ;;
        esac
      done
      ;;
    *)
      args+=("$@")
      break
      ;;
    esac
  done

  set -- ${args[@]+"${args[@]}"}

  if ((o_help)); then
    _abbr_usage
    return 0
  fi

  local -a cmds=()
  local v k
  for v in ${o_cmds[@]+"${o_cmds[@]}"}; do
    if [[ -z "$v" || "$v" == *[[:space:]]* ]]; then
      printf 'abbr: invalid command: %s\n' "$(_abbr_quote "$v")" >&2
      return 2
    fi
    cmds+=("$v")
  done

  if ((o_list)); then
    local -A seen=()
    local -a names_out=()
    for k in "${!_abbr_exp[@]}"; do
      v=${k#* }
      if [[ ! -v 'seen[$v]' ]]; then
        seen["$v"]=1
        names_out+=("$v")
      fi
    done
    if ((${#names_out[@]} > 0)); then
      _abbr_sort names_out
      printf '%s\n' "${names_out[@]}"
    fi
    return 0
  fi

  if ((o_query)); then
    for v in "$@"; do
      if ((${#cmds[@]} > 0)); then
        local sc
        for sc in "${cmds[@]}"; do
          k="$sc $v"
          [[ -v '_abbr_exp[$k]' ]] && return 0
        done
      else
        for k in "${!_abbr_exp[@]}"; do
          [[ "${k#* }" == "$v" ]] && return 0
        done
      fi
    done
    return 1
  fi

  if ((o_erase)); then
    if (($# == 0)); then
      printf 'abbr: --erase needs a NAME\n' >&2
      return 2
    fi
    local ret=0
    for v in "$@"; do
      local -a keys=()
      if ((${#cmds[@]} > 0)); then
        local sc
        for sc in "${cmds[@]}"; do
          keys+=("$sc $v")
        done
      else
        for k in "${!_abbr_exp[@]}"; do
          [[ "${k#* }" == "$v" ]] && keys+=("$k")
        done
      fi
      local found=0
      for k in ${keys[@]+"${keys[@]}"}; do
        if _abbr_del "$k"; then
          found=1
        fi
      done
      if ((! found)); then
        printf 'abbr: no abbreviation named %s\n' "$(_abbr_quote "$v")" >&2
        ret=1
      fi
    done
    return "$ret"
  fi

  local -a scopes=()
  if ((${#cmds[@]} > 0)); then
    scopes=("${cmds[@]}")
  else
    scopes=('')
  fi
  local scope key

  if ((o_rename)); then
    if (($# != 2)) || ! _abbr_good_name "$2"; then
      printf 'abbr: --rename needs OLD and a valid NEW\n' >&2
      return 2
    fi
    for scope in "${scopes[@]}"; do
      key="$scope $1"
      if [[ ! -v '_abbr_exp[$key]' ]]; then
        printf 'abbr: no abbreviation named %s%s\n' "$(_abbr_quote "$1")" "${scope:+ for $scope}" >&2
        return 1
      fi
      local dst="$scope $2"
      if [[ -v '_abbr_exp[$dst]' ]]; then
        printf 'abbr: %s%s already exists\n' "$(_abbr_quote "$2")" "${scope:+ for $scope}" >&2
        return 1
      fi
    done
    local i slot
    for scope in "${scopes[@]}"; do
      key="$scope $1"
      local dst="$scope $2"
      slot=-1
      for ((i = 0; i < ${#_abbr_res[@]}; i += 1)); do
        if [[ "${_abbr_res[i]}" == "$key" ]]; then
          slot=$i
          break
        fi
      done
      _abbr_put "$dst" "${_abbr_exp["$key"]}" "${_abbr_any["$key"]-}" \
        "${_abbr_fn["$key"]-}" "${_abbr_mark["$key"]-}" "${_abbr_re["$key"]-}"
      _abbr_del "$key"
      # A renamed regex keeps its original place in the match order.
      if ((slot >= 0)); then
        local -a reordered=()
        local last=$((${#_abbr_res[@]} - 1))
        for ((i = 0; i < last; i += 1)); do
          ((i == slot)) && reordered+=("$dst")
          reordered+=("${_abbr_res[i]}")
        done
        ((slot >= last)) && reordered+=("$dst")
        _abbr_res=("${reordered[@]}")
      fi
    done
    return 0
  fi

  if ((o_show || $# == 0)); then
    # Regexes last and oldest first, so sourcing the output preserves match order.
    local -a lit_keys=()
    for key in "${!_abbr_exp[@]}"; do
      [[ -v '_abbr_re[$key]' ]] || lit_keys+=("$key")
    done
    if ((${#lit_keys[@]} > 0)); then
      _abbr_sort lit_keys
      for key in "${lit_keys[@]}"; do
        _abbr_show "$key"
      done
    fi
    for key in ${_abbr_res[@]+"${_abbr_res[@]}"}; do
      _abbr_show "$key"
    done
    return 0
  fi

  # Add.
  local any="" fn="" re="" mark=""
  if [[ -n "$o_pos" ]]; then
    case "$o_pos" in
    command) ;;
    anywhere) any=1 ;;
    *)
      printf 'abbr: --position must be command or anywhere\n' >&2
      return 2
      ;;
    esac
    if ((${#cmds[@]} > 0)) && [[ -z "$any" ]]; then
      printf 'abbr: --command abbreviations expand in argument position\n' >&2
      return 2
    fi
  fi
  ((o_g)) && any=1
  ((o_cur)) && mark='%'
  ((o_mark_set)) && mark=$o_mark
  if ((o_cur || o_mark_set)) && [[ -z "$mark" ]]; then
    printf 'abbr: --set-cursor marker is empty\n' >&2
    return 2
  fi
  if ((o_fn_set)); then
    fn=$o_fn
    if [[ -z "$fn" ]]; then
      printf 'abbr: --function needs a FUNCTION\n' >&2
      return 2
    fi
  fi
  if ((o_re_set)); then
    re=$o_re
    local rc=0
    if [[ -n "$re" ]]; then
      # Bash [[ =~ ]] returns 2 on invalid ERE syntax.
      # shellcheck disable=SC2319
      [[ "" =~ $re ]] 2>/dev/null || rc=$?
    else
      rc=2
    fi
    if ((rc == 2)); then
      printf 'abbr: invalid regex: %s\n' "$(_abbr_quote "$re")" >&2
      return 2
    fi
  fi

  local -a names=() exps=()
  if [[ -n "$fn" ]]; then
    if (($# != 1)); then
      printf 'abbr: --function takes only a NAME\n' >&2
      return 2
    fi
    names=("$1")
    exps=("$fn")
  elif [[ "$1" == *=* ]]; then
    for v in "$@"; do
      if [[ "$v" != ?*=?* ]]; then
        printf 'abbr: expected NAME=EXPANSION: %s\n' "$(_abbr_quote "$v")" >&2
        return 2
      fi
      names+=("${v%%=*}")
      exps+=("${v#*=}")
    done
  else
    if (($# < 2)); then
      printf 'abbr: %s needs an expansion\n' "$(_abbr_quote "${1-}")" >&2
      return 2
    fi
    names=("$1")
    shift
    local IFS=' '
    exps=("$*")
  fi

  for v in "${names[@]}"; do
    if ! _abbr_good_name "$v"; then
      printf 'abbr: invalid name: %s\n' "$(_abbr_quote "$v")" >&2
      return 2
    fi
  done

  local i
  for ((i = 0; i < ${#names[@]}; i += 1)); do
    for scope in "${scopes[@]}"; do
      _abbr_put "$scope ${names[i]}" "${exps[i]}" "${any:-$scope}" "$fn" "$mark" "$re"
    done
  done
}

# Strips shell quoting from a heredoc delimiter token into REPLY.
_abbr_unquote_delim() {
  local s=$1 out="" i=0 len=${#1} ch q=""
  while ((i < len)); do
    ch=${s:i:1}
    if [[ -z "$q" ]]; then
      case "$ch" in
      "\\")
        ((i += 1))
        ((i < len)) && out+=${s:i:1}
        ;;
      "'" | '"')
        q=$ch
        ;;
      *)
        out+=$ch
        ;;
      esac
    elif [[ "$ch" == "$q" ]]; then
      q=""
    elif [[ "$q" == '"' && "$ch" == "\\" && $((i + 1)) -lt len ]]; then
      local nxt=${s:i+1:1}
      if [[ "$nxt" == [\"\\\$'\`'] ]]; then
        out+=$nxt
        ((i += 1))
      else
        out+="\\"
      fi
    else
      out+=$ch
    fi
    ((i += 1))
  done
  REPLY=$out
}

# Scanner helpers share _s, _len, _p, _sub, and _unclosed from _abbr_tokenize.
_abbr_scan_squote() {
  ((_p += 1))
  local rest=${_s:_p}
  if [[ "$rest" != *"'"* ]]; then
    _unclosed=1
    _p=$_len
    return 1
  fi
  local body=${rest%%\'*}
  ((_p += ${#body} + 1))
  return 0
}

_abbr_scan_ansic() {
  ((_p += 2))
  local rest chunk
  while ((_p < _len)); do
    rest=${_s:_p}
    chunk=${rest%%[\\\']*}
    ((_p += ${#chunk}))
    if ((_p >= _len)); then
      _unclosed=1
      return 1
    fi
    if [[ "${_s:_p:1}" == "\\" ]]; then
      ((_p += 2))
      if ((_p > _len)); then
        _p=$_len
        _unclosed=1
        return 1
      fi
    else
      ((_p += 1))
      return 0
    fi
  done
  _unclosed=1
  return 1
}

_abbr_scan_arith() {
  ((_p += 3))
  local paren=0 rest chunk ch
  while ((_p < _len)); do
    rest=${_s:_p}
    chunk=${rest%%[\(\)\'\"\\]*}
    ((_p += ${#chunk}))
    if ((_p >= _len)); then
      _unclosed=1
      return 1
    fi
    ch=${_s:_p:1}
    case "$ch" in
    "\\")
      ((_p += 2))
      if ((_p > _len)); then
        _p=$_len
        _unclosed=1
        return 1
      fi
      ;;
    "'")
      _abbr_scan_squote || return 1
      ;;
    '"')
      _abbr_scan_dquote || return 1
      ;;
    '(')
      ((paren += 1))
      ((_p += 1))
      ;;
    ')')
      if ((paren > 0)); then
        paren=$((paren - 1))
        ((_p += 1))
      elif [[ "${_s:_p:2}" == '))' ]]; then
        ((_p += 2))
        return 0
      else
        ((_p += 1))
      fi
      ;;
    esac
  done
  _unclosed=1
  return 1
}

_abbr_scan_dquote() {
  ((_p += 1))
  local rest chunk ch
  while ((_p < _len)); do
    rest=${_s:_p}
    chunk=${rest%%[\"\\\$\`]*}
    ((_p += ${#chunk}))
    if ((_p >= _len)); then
      _unclosed=1
      return 1
    fi
    ch=${_s:_p:1}
    case "$ch" in
    '"')
      ((_p += 1))
      return 0
      ;;
    "\\")
      ((_p += 2))
      if ((_p > _len)); then
        _p=$_len
        _unclosed=1
        return 1
      fi
      ;;
    '$')
      if [[ "${_s:_p:3}" == "\$((" ]]; then
        _abbr_scan_arith || return 1
      elif [[ "${_s:_p:2}" == "\$(" ]]; then
        _abbr_scan_cmdsub || return 1
      else
        ((_p += 1))
      fi
      ;;
    '`')
      _abbr_scan_backtick || return 1
      ;;
    esac
  done
  _unclosed=1
  return 1
}

_abbr_scan_cmdsub() {
  local inner_start=$((_p + 2))
  ((_p += 2))
  local depth=1 rest chunk ch prev
  while ((_p < _len)); do
    rest=${_s:_p}
    chunk=${rest%%[\'\"\\\$\`\(\)\#]*}
    ((_p += ${#chunk}))
    if ((_p >= _len)); then
      _sub=${_s:inner_start}
      return 1
    fi
    ch=${_s:_p:1}
    case "$ch" in
    '#')
      prev=""
      ((_p > inner_start)) && prev=${_s:_p-1:1}
      if [[ -z "$prev" || "$prev" == [[:space:]\;\|\&\(\)] ]]; then
        rest=${_s:_p}
        chunk=${rest%%$'\n'*}
        ((_p += ${#chunk}))
      else
        ((_p += 1))
      fi
      ;;
    "\\")
      ((_p += 2))
      if ((_p > _len)); then
        _p=$_len
        _unclosed=1
        return 1
      fi
      ;;
    "'")
      _abbr_scan_squote || return 1
      ;;
    '"')
      _abbr_scan_dquote || return 1
      ;;
    '`')
      _abbr_scan_backtick || return 1
      ;;
    '$')
      if [[ "${_s:_p:3}" == "\$((" ]]; then
        _abbr_scan_arith || return 1
      elif [[ "${_s:_p:2}" == "\$(" ]]; then
        _abbr_scan_cmdsub || return 1
      elif [[ "${_s:_p:2}" == "\$'" ]]; then
        _abbr_scan_ansic || return 1
      else
        ((_p += 1))
      fi
      ;;
    '(')
      ((depth += 1))
      ((_p += 1))
      ;;
    ')')
      depth=$((depth - 1))
      ((_p += 1))
      if ((depth == 0)); then
        return 0
      fi
      ;;
    esac
  done
  _sub=${_s:inner_start}
  return 1
}

_abbr_scan_backtick() {
  local inner_start=$((_p + 1))
  ((_p += 1))
  local rest chunk ch
  while ((_p < _len)); do
    rest=${_s:_p}
    chunk=${rest%%[\\\`\'\"\$]*}
    ((_p += ${#chunk}))
    if ((_p >= _len)); then
      _sub=${_s:inner_start}
      return 1
    fi
    ch=${_s:_p:1}
    case "$ch" in
    '`')
      ((_p += 1))
      return 0
      ;;
    "\\")
      ((_p += 2))
      if ((_p > _len)); then
        _p=$_len
        _unclosed=1
        return 1
      fi
      ;;
    "'")
      _abbr_scan_squote || return 1
      ;;
    '"')
      _abbr_scan_dquote || return 1
      ;;
    '$')
      if [[ "${_s:_p:3}" == "\$((" ]]; then
        _abbr_scan_arith || return 1
      elif [[ "${_s:_p:2}" == "\$(" ]]; then
        _abbr_scan_cmdsub || return 1
      elif [[ "${_s:_p:2}" == "\$'" ]]; then
        _abbr_scan_ansic || return 1
      else
        ((_p += 1))
      fi
      ;;
    esac
  done
  _sub=${_s:inner_start}
  return 1
}

# Lightweight pure-Bash shell tokenizer invoked only on fast-path/regex hits.
# Populates caller's _t (tokens), _sub (unterminated substitution body), and
# _unclosed (unclosed quote, arithmetic, backslash, or heredoc body).
_abbr_tokenize() {
  local _s=$1
  local _len=${#_s} _p=0
  local _tok="" _has_tok=0 _want_hdoc=0
  local -a _pending_hdocs=()
  _t=()
  _sub=""
  _unclosed=0

  local _rest _chunk _ch _two _three _start _h _htype _delim _hline _closed _op _is_redir _hdoc_mode

  while ((_p < _len)); do
    _ch=${_s:_p:1}

    if [[ "$_ch" == ' ' || "$_ch" == $'\t' ]]; then
      if ((_has_tok)); then
        _t+=("$_tok")
        if ((_want_hdoc)); then
          _abbr_unquote_delim "$_tok"
          _pending_hdocs+=("${_want_hdoc}:${REPLY}")
          _want_hdoc=0
        fi
        _tok=""
        _has_tok=0
      fi
      _rest=${_s:_p}
      _chunk=${_rest%%[^ $'\t']*}
      ((_p += ${#_chunk}))
      continue
    fi

    if [[ "$_ch" == $'\n' ]]; then
      if ((_has_tok)); then
        _t+=("$_tok")
        if ((_want_hdoc)); then
          _abbr_unquote_delim "$_tok"
          _pending_hdocs+=("${_want_hdoc}:${REPLY}")
          _want_hdoc=0
        fi
        _tok=""
        _has_tok=0
      fi
      _t+=($'\n')
      ((_p += 1))

      if ((${#_pending_hdocs[@]} > 0)); then
        for _h in "${_pending_hdocs[@]}"; do
          _htype=${_h%%:*}
          _delim=${_h#*:}
          _closed=0
          while ((_p < _len)); do
            _rest=${_s:_p}
            if [[ "$_rest" == *$'\n'* ]]; then
              _hline=${_rest%%$'\n'*}
              ((_p += ${#_hline} + 1))
            else
              _hline=$_rest
              _p=$_len
            fi
            if ((_htype == 2)); then
              while [[ "$_hline" == $'\t'* ]]; do
                _hline=${_hline#$'\t'}
              done
            fi
            if [[ "$_hline" == "$_delim" ]]; then
              _closed=1
              break
            fi
          done
          if ((! _closed)); then
            _unclosed=1
            return 0
          fi
        done
        _pending_hdocs=()
      fi
      continue
    fi

    if [[ "$_ch" == '#' ]] && ((! _has_tok)); then
      _rest=${_s:_p}
      _chunk=${_rest%%$'\n'*}
      _t+=("$_chunk")
      ((_p += ${#_chunk}))
      continue
    fi

    _two=${_s:_p:2}
    if [[ "$_two" == '<(' || "$_two" == '>(' ]]; then
      _start=$_p
      _abbr_scan_cmdsub || return 0
      _tok+=${_s:_start:_p-_start}
      _has_tok=1
      continue
    fi

    if [[ "$_ch" == [';|&<>()'] ]]; then
      _three=${_s:_p:3}
      _op=""
      _is_redir=0
      _hdoc_mode=0
      case "$_three" in
      '<<-')
        _op='<<-'
        _is_redir=1
        _hdoc_mode=2
        ;;
      '<<<')
        _op='<<<'
        _is_redir=1
        ;;
      '&>>')
        _op='&>>'
        _is_redir=1
        ;;
      ';;&')
        _op=';;&'
        ;;
      esac
      if [[ -z "$_op" ]]; then
        case "$_two" in
        '<<')
          _op='<<'
          _is_redir=1
          _hdoc_mode=1
          ;;
        '<>' | '<&' | '>>' | '>&' | '>|')
          _op=$_two
          _is_redir=1
          ;;
        '&>')
          _op='&>'
          _is_redir=1
          ;;
        ';;' | ';&' | '&&' | '||' | '|&')
          _op=$_two
          ;;
        esac
      fi
      if [[ -z "$_op" ]]; then
        _op=$_ch
        if [[ "$_ch" == '<' || "$_ch" == '>' ]]; then
          _is_redir=1
        fi
      fi

      if [[ "$_op" == '(' ]] && ((_has_tok)) &&
        [[ "$_tok" =~ ^[[:alpha:]_][[:alnum:]_]*(\[[^]]*\])?\+?=$ ]]; then
        _t+=("${_tok}(")
        _tok=""
        _has_tok=0
        ((_p += 1))
        continue
      fi

      if ((_is_redir && _has_tok)) && [[ "$_op" != '&>' && "$_op" != '&>>' ]] &&
        [[ "$_tok" =~ ^[0-9]+$ ]]; then
        _t+=("${_tok}${_op}")
        _tok=""
        _has_tok=0
      else
        if ((_has_tok)); then
          _t+=("$_tok")
          if ((_want_hdoc)); then
            _abbr_unquote_delim "$_tok"
            _pending_hdocs+=("${_want_hdoc}:${REPLY}")
            _want_hdoc=0
          fi
          _tok=""
          _has_tok=0
        fi
        _t+=("$_op")
      fi
      if ((_hdoc_mode)); then
        _want_hdoc=$_hdoc_mode
      fi
      ((_p += ${#_op}))
      continue
    fi

    case "$_ch" in
    "\\")
      if ((_p + 1 >= _len)); then
        _unclosed=1
        return 0
      fi
      _tok+=${_s:_p:2}
      _has_tok=1
      ((_p += 2))
      ;;
    "'")
      _start=$_p
      _abbr_scan_squote || return 0
      _tok+=${_s:_start:_p-_start}
      _has_tok=1
      ;;
    '"')
      _start=$_p
      _abbr_scan_dquote || return 0
      _tok+=${_s:_start:_p-_start}
      _has_tok=1
      ;;
    '`')
      _start=$_p
      _abbr_scan_backtick || return 0
      _tok+=${_s:_start:_p-_start}
      _has_tok=1
      ;;
    '$')
      if [[ "${_s:_p:3}" == "\$((" ]]; then
        _start=$_p
        _abbr_scan_arith || return 0
        _tok+=${_s:_start:_p-_start}
        _has_tok=1
      elif [[ "$_two" == "\$(" ]]; then
        _start=$_p
        _abbr_scan_cmdsub || return 0
        _tok+=${_s:_start:_p-_start}
        _has_tok=1
      elif [[ "$_two" == "\$'" ]]; then
        _start=$_p
        _abbr_scan_ansic || return 0
        _tok+=${_s:_start:_p-_start}
        _has_tok=1
      else
        _tok+='$'
        _has_tok=1
        ((_p += 1))
      fi
      ;;
    *)
      _rest=${_s:_p}
      _chunk=${_rest%%[[:space:]\'\"\\\$\`\;\|\&\<\>\(\)]*}
      if [[ -z "$_chunk" ]]; then
        _chunk=$_ch
      fi
      _tok+=$_chunk
      _has_tok=1
      ((_p += ${#_chunk}))
      ;;
    esac
  done

  if ((_has_tok)); then
    _t+=("$_tok")
  fi
}

# Where word $2 ends text $1: sets REPLY empty in command position, else the
# command whose argument it is. Returns 1 when $2 is not an expandable word
# there: inside quotes, comments, arithmetic, or heredoc bodies, escaped, an
# array element, a redirection target or heredoc delimiter, a prefix option
# argument, a for/select header, or a case word/pattern.
_abbr_where() {
  local -a _t=()
  local _sub="" _unclosed=0
  _abbr_tokenize "$1"
  if [[ -n "$_sub" ]]; then
    _abbr_where "$_sub" "$2"
    return
  fi
  ((! _unclosed)) || return 1
  local n=${#_t[@]}
  ((n > 0)) || return 1
  [[ "${_t[n - 1]}" == "$2" ]] || return 1

  # state: cmd before a command word, arg after it, head in a for/select list,
  # word before a case's `in`, pat in case patterns. cases holds one `c` per
  # open `case`.
  local state=cmd cmd="" opts="" cases="" tok
  local re_redir='^([0-9]*(<<-|<<<|<<|<>|<&|<|>>|>&|>\||>)|&>>|&>)$'
  local re_fd_redir='^(<<-|<<<|<<|<>|<&|<|>>|>&|>\||>)$'
  local re_fd_var='^\{[[:alpha:]_][[:alnum:]_]*\}$'
  local re_array='^[[:alpha:]_][[:alnum:]_]*(\[[^]]*\])?\+?=\($'
  local re_assign='^[[:alpha:]_][[:alnum:]_]*(\[[^]]*\])?\+?='
  local i skip=0 prefixed=0 last=$((n - 1))

  for ((i = 0; i < last; i += 1)); do
    tok=${_t[i]}
    if ((skip)); then
      skip=0
      continue
    fi
    if [[ "$tok" =~ $re_redir ]]; then
      skip=1
      continue
    fi
    if [[ "$tok" =~ $re_fd_var ]] && ((i + 1 < n)) && [[ "${_t[i + 1]}" =~ $re_fd_redir ]]; then
      continue
    fi
    case "$state" in
    head)
      [[ "$tok" == 'do' ]] && state=cmd
      continue
      ;;
    word)
      if [[ "$tok" == 'in' ]]; then
        cases="c$cases"
        state=pat
      fi
      continue
      ;;
    pat)
      if [[ "$tok" == 'esac' ]]; then
        cases=${cases#c}
        state=arg
        cmd=$tok
      elif [[ "$tok" == *')' ]]; then
        state=cmd
      fi
      continue
      ;;
    esac

    case "$tok" in
    ';;' | ';&' | ';;&')
      [[ -n "$cases" ]] && state=pat || state=cmd
      prefixed=0
      continue
      ;;
    ';' | '&' | '&&' | '||' | '|' | '|&' | $'\n')
      state=cmd
      prefixed=0
      continue
      ;;
    'esac')
      cases=${cases#c}
      ;;
    esac

    if [[ "$state" == arg ]]; then
      if [[ "$tok" == '{' ]]; then
        state=cmd
        prefixed=0
      fi
      continue
    fi

    case "$tok" in
    '!' | '{' | '(' | then | else | do | if | elif | while | until | coproc | '#'*)
      ;;
    for | select)
      state='head'
      prefixed=0
      ;;
    case)
      state=word
      prefixed=0
      ;;
    *)
      if [[ "$tok" =~ $re_array ]]; then
        # Array literal: skip until closing `)`; reject if still open.
        while ((i + 1 < last)); do
          ((i += 1))
          [[ "${_t[i]}" == ')' ]] && break
        done
        [[ "${_t[i]}" == ')' ]] || return 1
      elif [[ "$tok" =~ $re_assign ]]; then
        :
      elif ((prefixed)) && [[ "$tok" == '--' ]]; then
        prefixed=0
      elif ((prefixed)) && [[ "$tok" == --* ]]; then
        :
      elif ((prefixed)) && [[ "$tok" == -[^-]* ]]; then
        if [[ -n "$opts" ]]; then
          local j ch rest=${tok#-}
          for ((j = 0; j < ${#rest}; j += 1)); do
            ch=${rest:j:1}
            if [[ "$opts" == *"$ch"* ]]; then
              ((j == ${#rest} - 1)) && skip=1
              break
            fi
          done
        fi
      elif [[ -v 'ABBR_PREFIXES[$tok]' ]]; then
        prefixed=1
        opts=${ABBR_PREFIXES["$tok"]}
      else
        state=arg
        cmd=$tok
        prefixed=0
      fi
      ;;
    esac
  done

  ((! skip)) || return 1
  case "$state" in
  cmd) REPLY="" ;;
  arg) REPLY=$cmd ;;
  *) return 1 ;;
  esac
}

# Expands the word before READLINE_POINT in READLINE_LINE.
# Returns 0 when expanded, 2 when expanded and cursor was placed via
# --set-cursor, or 1 when nothing changed.
_abbr_expand() {
  local line=${READLINE_LINE-}
  local point=${READLINE_POINT:-0}
  local lbuf=${line:0:point}
  local rbuf=${line:point}

  local word=${lbuf##*[[:space:]\;\|\&\<\>\(\)\`]}
  [[ -n "$word" ]] || return 1
  [[ -z "$rbuf" || "$rbuf" == [[:space:]\;\|\&\<\>\)]* ]] || return 1

  # Fast path: check regexes (newest first) and O(1) literal table.
  local -a hits=()
  local i key pat
  for ((i = ${#_abbr_res[@]} - 1; i >= 0; i -= 1)); do
    key=${_abbr_res[i]}
    pat="^(${_abbr_re["$key"]})\$"
    [[ "$word" =~ $pat ]] && hits+=("$key")
  done
  if [[ ! -v '_abbr_hot[$word]' ]] && ((${#hits[@]} == 0)); then
    return 1
  fi

  local REPLY=""
  _abbr_where "$lbuf" "$word" || return 1
  local cmd=$REPLY

  key=""
  local cand="$cmd $word"
  local base=" $word"
  if [[ -n "$cmd" && -v '_abbr_exp[$cand]' && ! -v '_abbr_re[$cand]' ]]; then
    key=$cand
  elif [[ -v '_abbr_exp[$base]' && ! -v '_abbr_re[$base]' ]] &&
    [[ -z "$cmd" || -v '_abbr_any[$base]' ]]; then
    key=$base
  else
    local h scope
    for h in ${hits[@]+"${hits[@]}"}; do
      scope=${h%% *}
      if [[ "$scope" == "$cmd" ]] || [[ -z "$scope" && -v '_abbr_any[$h]' ]]; then
        key=$h
        break
      fi
    done
  fi
  [[ -n "$key" ]] || return 1

  local exp=${_abbr_exp["$key"]}
  if [[ -v '_abbr_fn[$key]' ]]; then
    REPLY=""
    "$exp" "$word" || return 1
    exp=$REPLY
  fi

  local prefix=${lbuf:0:${#lbuf}-${#word}}
  local mark=${_abbr_mark["$key"]-}
  if [[ -n "$mark" && "$exp" == *"$mark"* ]]; then
    local before=${exp%%"$mark"*}
    local after=${exp#*"$mark"}
    READLINE_LINE="${prefix}${before}${after}${rbuf}"
    READLINE_POINT=$((${#prefix} + ${#before}))
    return 2
  fi

  READLINE_LINE="${prefix}${exp}${rbuf}"
  READLINE_POINT=$((${#prefix} + ${#exp}))
  return 0
}

# Reports whether $1 expands in command position as a literal abbreviation.
_abbr_command_word() {
  local key=" $1"
  [[ -v '_abbr_exp[$key]' && ! -v '_abbr_re[$key]' ]]
}

_abbr_expand_and_insert() {
  local trigger=$1 rc=0
  _abbr_expand || rc=$?
  if ((rc != 2)); then
    local line=${READLINE_LINE-}
    local point=${READLINE_POINT:-0}
    READLINE_LINE="${line:0:point}${trigger}${line:point}"
    READLINE_POINT=$((point + ${#trigger}))
  fi
}

_abbr_expand_only() {
  _abbr_expand || true
}

_abbr_insert_space() {
  local line=${READLINE_LINE-}
  local point=${READLINE_POINT:-0}
  READLINE_LINE="${line:0:point} ${line:point}"
  READLINE_POINT=$((point + 1))
}

if [[ $- == *i* ]] && ((BASH_VERSINFO[0] >= 5)); then
  _abbr_bind_keys() {
    local km
    for km in emacs vi-insert; do
      bind -m "$km" -x '" ": _abbr_expand_and_insert " "'
      bind -m "$km" -x '";": _abbr_expand_and_insert ";"'
      bind -m "$km" -x '"|": _abbr_expand_and_insert "|"'
      bind -m "$km" -x '"&": _abbr_expand_and_insert "&"'
      bind -m "$km" -x '"<": _abbr_expand_and_insert "<"'
      bind -m "$km" -x '">": _abbr_expand_and_insert ">"'
      bind -m "$km" -x '")": _abbr_expand_and_insert ")"'
      # Route Ctrl-Space (\C-@, NUL) through a non-NUL hidden bind -x sequence
      # because Bash's bind -x table cannot index a raw NUL key sequence.
      bind -m "$km" -x '"\C-x\C-_AB3": _abbr_insert_space'
      bind -m "$km" '"\C-@": "\C-x\C-_AB3"'

      # Two-step macro for Enter: expand via a hidden bind -x sequence, then
      # invoke a separate hidden sequence bound to accept-line to avoid recursion.
      bind -m "$km" -x '"\C-x\C-_AB1": _abbr_expand_only'
      bind -m "$km" '"\C-x\C-_AB2": accept-line'
      bind -m "$km" '"\C-m": "\C-x\C-_AB1\C-x\C-_AB2"'
      bind -m "$km" '"\C-j": "\C-x\C-_AB1\C-x\C-_AB2"'
    done
  }
  _abbr_bind_keys
fi
