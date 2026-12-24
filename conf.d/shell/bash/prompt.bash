# shellcheck shell=bash
# Starship-inspired Bash 5 prompt: zero external subprocesses outside repos,
# bounded-timeout read-only Git/JJ status inside repos so Readline never stalls.
#
# _fp[] slot map (rendered literally in PS1; untrusted values never expand):
#  1 Git branch/@sha or JJ change prefix  11 JJ bookmark(s)
#  2 command duration (>= 2s)             12 VCS conflicts (=N)
#  3 VCS op/alert (REBASING, CONFLICT)    13 VCS staged (+N)
#  4 Python virtualenv                    14 VCS modified (!N or ~N)
#  5 read-only flag (ro)                  15 VCS untracked (?N)
#  6 exit code or signal name             16 Git stash (≡)
#  7 repo parent path prefix              17 Git ahead/behind (⇡N⇣M)
#  8 bold repo root name                  18 direnv / MISE_ENV badge
#  9 repo-relative path suffix            19 stale flag (1 while timed out)
# 10 JJ change_id dimmed tail             20 non-repo display path (%3~)
# 21 background job count (✦N)

((BASH_VERSINFO[0] >= 5)) || return 0

# Detach any Starship DEBUG trap immediately before sourcing the rest of the file
# (avoids spurious DEBUG trap triggers during init when functrace is active).
_fleet_prompt_dbg_trap="$(trap -p DEBUG)"
if [[ $_fleet_prompt_dbg_trap == *starship_preexec* && $_fleet_prompt_dbg_trap != *__bp_preexec_invoke_exec* ]]; then
  trap - DEBUG
fi
unset _fleet_prompt_dbg_trap

typeset -gi _fleet_prompt_osc133=0
typeset -gi _fleet_prompt_cmd_ran=0
typeset -gi _fleet_prompt_shown=0
typeset -gi _fleet_prompt_req=0
typeset -gi _fleet_prompt_started_ms=0
typeset -gi _fleet_prompt_container=0
typeset -g _fleet_prompt_last_root=""
typeset -g _fleet_prompt_jj_op=""
typeset -g _fleet_prompt_git_op=""
typeset -ga _fleet_prompt_last_vcs=()
typeset -ga _fleet_prompt_jj_val=()
typeset -ga _fleet_prompt_signals=()
typeset -ga _fleet_prompt_noop=("")
typeset -ga _fp=()

if [[ $- == *i* && -t 1 && -z ${GHOSTTY_SHELL_FEATURES-} && ${TERM:-dumb} != dumb ]]; then
  _fleet_prompt_osc133=1
fi
if [[ -f /.dockerenv || -f /run/.containerenv || -n ${container-} ]]; then
  _fleet_prompt_container=1
fi

# Populate OS signal names once at source time (zero forks per prompt).
_fleet_prompt_init_signals() {
  local raw tok num name
  raw="$(builtin kill -l 2>/dev/null)" || return 0
  local -a tokens=()
  read -r -a tokens <<<"${raw//$'\n'/ }"
  local -i i=0 n=${#tokens[@]}
  while ((i + 1 < n)); do
    tok=${tokens[i]}
    if [[ $tok == *')' ]]; then
      num=${tok%')'}
      name=${tokens[i + 1]#SIG}
      if [[ $num =~ ^[0-9]+$ && $name =~ ^[A-Z][A-Z0-9+_-]*$ ]]; then
        _fleet_prompt_signals[num]=$name
      fi
      ((i += 2))
    else
      ((i += 1))
    fi
  done
}
_fleet_prompt_init_signals

# Milliseconds since epoch via Bash 5 EPOCHREALTIME (pure builtin, locale-safe).
_fleet_prompt_now_ms() {
  local rt=${EPOCHREALTIME/,/.} sec frac
  sec=${rt%.*}
  frac="${rt#*.}000"
  REPLY=$((10#$sec * 1000 + 10#${frac:0:3}))
}

# Strip ASCII control characters (0x00-0x1f, 0x7f) into REPLY.
_fleet_prompt_sanitize() {
  local s=$1
  s=${s//$'\x7f'/}
  local out="" ch
  if [[ $s =~ [[:cntrl:]] ]]; then
    local -i i len=${#s}
    for ((i = 0; i < len; i++)); do
      ch=${s:i:1}
      [[ $ch == [[:cntrl:]] ]] || out+=$ch
    done
    REPLY=$out
  else
    REPLY=$s
  fi
}

# Truncate $1 to at most $2 characters with trailing ellipsis into REPLY.
_fleet_prompt_trunc() {
  local s=$1
  local -i max=$2
  if ((${#s} > max && max > 1)); then
    REPLY="${s:0:max-1}…"
  else
    REPLY=$s
  fi
}

# Normalize a path containing `.` or `..` segments into REPLY (pure Bash).
_fleet_prompt_normpath() {
  local path=$1
  local -a parts=() stack=()
  local IFS=/
  read -r -a parts <<<"$path"
  local seg
  for seg in "${parts[@]}"; do
    case $seg in
    "" | .) ;;
    ..)
      ((${#stack[@]} > 0)) && unset 'stack[-1]'
      ;;
    *)
      stack+=("$seg")
      ;;
    esac
  done
  if ((${#stack[@]} == 0)); then
    REPLY="/"
  else
    local joined
    printf -v joined '/%s' "${stack[@]}"
    REPLY=$joined
  fi
}

# Bounded single-line metadata read (rejects files >= 4096 bytes).
_fleet_prompt_read_file() {
  REPLY=""
  [[ -f $1 && -r $1 ]] || return 1
  IFS= read -r -n 4096 REPLY <"$1" 2>/dev/null || [[ -n $REPLY ]] || return 1
  ((${#REPLY} < 4096)) || return 1
  REPLY=${REPLY%%$'\n'*}
  REPLY=${REPLY%$'\r'}
}

_fleet_prompt_git_cli() {
  local head rc=0
  head="$(command git symbolic-ref --quiet HEAD 2>/dev/null)" || rc=$?
  if ((rc == 0)); then
    _fleet_prompt_sanitize "${head#refs/heads/}"
    _fp[1]=$REPLY
  elif ((rc == 1)) && head="$(command git rev-parse --short=7 HEAD 2>/dev/null)"; then
    _fleet_prompt_sanitize "@$head"
    _fp[1]=$REPLY
  fi
}

# $1 is the worktree's own Git directory where operation-in-progress state lives.
_fleet_prompt_git_state() {
  local g=$1 state="" dir="" step="" total="" REPLY=""
  if [[ -d $g/rebase-apply ]]; then
    dir=$g/rebase-apply step=next total=last
    if [[ -f $dir/rebasing ]]; then
      state=REBASING
    elif [[ -f $dir/applying ]]; then
      state=AM
    else
      state=AM/REBASE
    fi
  elif [[ -d $g/rebase-merge ]]; then
    dir=$g/rebase-merge step=msgnum total=end state=REBASING
  elif [[ -f $g/CHERRY_PICK_HEAD ]]; then
    state=CHERRY-PICKING
  elif [[ -f $g/MERGE_HEAD ]]; then
    state=MERGING
  elif [[ -f $g/BISECT_LOG ]]; then
    state=BISECTING
  elif [[ -f $g/REVERT_HEAD ]]; then
    state=REVERTING
  elif [[ -f $g/sequencer/todo ]] && IFS= read -r REPLY <"$g/sequencer/todo" 2>/dev/null &&
    [[ $REPLY =~ ^(p|pick|revert)[[:space:]] ]]; then
    if [[ $REPLY == revert* ]]; then
      state=REVERTING
    else
      state=CHERRY-PICKING
    fi
  else
    return 0
  fi

  if [[ -n $dir ]]; then
    if _fleet_prompt_read_file "$dir/$step" && [[ $REPLY =~ ^[0-9]+$ ]]; then
      step=$REPLY
      if _fleet_prompt_read_file "$dir/$total" && [[ $REPLY =~ ^[0-9]+$ ]]; then
        state+=" $step/$REPLY"
      fi
    fi
    if [[ $state == REBASING* ]] && _fleet_prompt_read_file "$dir/head-name" && [[ $REPLY == refs/heads/?* ]]; then
      _fleet_prompt_sanitize "${REPLY#refs/heads/}"
      _fp[1]=$REPLY
    fi
  fi
  _fp[3]=$state
}

# Populate Git operation state and stash marker (handling worktree commondir).
# Returns 0 if $2 ($PWD) is outside $1 so `git status` is valid.
_fleet_prompt_git_meta() {
  local g=$1 pwd_dir=$2 commondir=$1 REPLY=""
  _fleet_prompt_git_state "$g"
  _fleet_prompt_git_op=${_fp[3]-}
  if _fleet_prompt_read_file "$g/commondir" && [[ -n $REPLY ]]; then
    if [[ $REPLY == /* ]]; then
      commondir=$REPLY
    else
      _fleet_prompt_normpath "$g/$REPLY"
      commondir=$REPLY
    fi
  fi
  [[ -s $commondir/logs/refs/stash ]] && _fp[16]='≡'
  [[ $pwd_dir != "$g" && $pwd_dir != "$g"/* ]]
}

_fleet_prompt_git_head() {
  local gitdir=$1 REPLY=""
  if [[ -L $gitdir/HEAD ]]; then
    _fleet_prompt_git_cli
  elif _fleet_prompt_read_file "$gitdir/HEAD"; then
    if [[ $REPLY == 'ref: refs/heads/.invalid' ]]; then
      _fleet_prompt_git_cli
    elif [[ $REPLY == 'ref: refs/heads/'?* ]]; then
      _fleet_prompt_sanitize "${REPLY#ref: refs/heads/}"
      _fp[1]=$REPLY
    elif ((${#REPLY} == 40 || ${#REPLY} == 64)) && [[ $REPLY =~ ^[0-9a-fA-F]+$ ]]; then
      _fp[1]="@${REPLY:0:7}"
    fi
  fi
}

_fleet_prompt_short_path() {
  local p=$1 home=${HOME%/}
  if [[ -n $home && $home != / ]]; then
    if [[ $p == "$home" ]]; then
      p='~'
    elif [[ $p == "$home"/* ]]; then
      # shellcheck disable=SC2088
      p="~/${p#"$home"/}"
    fi
  fi
  # Keep up to the last 3 path components (matching %3~).
  local -a parts=()
  local IFS=/
  read -r -a parts <<<"$p"
  local -i n=${#parts[@]}
  if [[ $p == '~' || $p == / ]]; then
    _fleet_prompt_sanitize "$p"
    return 0
  fi
  if ((n <= 4)); then
    _fleet_prompt_sanitize "$p"
  else
    _fleet_prompt_sanitize "…/${parts[n - 3]}/${parts[n - 2]}/${parts[n - 1]}"
  fi
}

_fleet_prompt_set_dir() {
  local root=$1 pwd_dir=$2 home=${HOME%/} parent rel
  [[ -n $root && $root != / ]] || return 0
  if [[ $pwd_dir == "$root" ]]; then
    _fleet_prompt_sanitize "${root##*/}"
    _fp[8]=$REPLY
    parent=${root%/*}
    [[ -n $parent ]] || parent=/
    if [[ -n $home && $home != / ]]; then
      [[ $parent == "$home" ]] && parent='~'
      # shellcheck disable=SC2088
      [[ $parent == "$home"/* ]] && parent="~/${parent#"$home"/}"
    fi
    if [[ $parent == / ]]; then
      _fp[7]="/"
    elif [[ $parent == '~' || ${parent#'~/'} != */* || ${parent#/} != */* ]]; then
      _fleet_prompt_sanitize "$parent"
      _fp[7]="${REPLY}/"
    else
      _fleet_prompt_sanitize "${parent##*/}"
      _fp[7]="…/${REPLY}/"
    fi
  elif [[ $pwd_dir == "$root"/* ]]; then
    _fleet_prompt_sanitize "${root##*/}"
    _fp[8]=$REPLY
    rel=${pwd_dir#"$root"/}
    if [[ $rel != */*/* ]]; then
      _fleet_prompt_sanitize "$rel"
      _fp[9]="/$REPLY"
    else
      local head=${rel%/*}
      _fleet_prompt_sanitize "${head##*/}/${rel##*/}"
      _fp[9]="/…/$REPLY"
    fi
  fi
}

_fleet_prompt_resolve_gitdir() {
  local base=${1%/} g
  g="${base}/.git"
  if [[ -d $g ]]; then
    [[ -d $g/objects || -f $g/commondir ]] || return 1
  elif [[ -f $g ]] && _fleet_prompt_read_file "$g" && [[ $REPLY == 'gitdir: '?* ]]; then
    g=${REPLY#gitdir: }
    if [[ $g != /* ]]; then
      _fleet_prompt_normpath "${base}/$g"
      g=$REPLY
    fi
    [[ -d $g/objects || -f $g/commondir ]] || return 1
  else
    return 1
  fi
  REPLY=$g
}

_fleet_prompt_resolve_jj() {
  local base=${1%/} j
  j="${base}/.jj/repo"
  if [[ -f $j ]] && _fleet_prompt_read_file "$j" && [[ -n $REPLY ]]; then
    if [[ $REPLY == /* ]]; then
      j=$REPLY
    else
      _fleet_prompt_normpath "${base}/.jj/$REPLY"
      j=$REPLY
    fi
  fi
  [[ -d $j ]] || return 1
  REPLY=$j
}

_fleet_prompt_set_jj() {
  _fleet_prompt_sanitize "$1"
  _fp[1]=$REPLY
  _fleet_prompt_sanitize "$2"
  _fp[10]=$REPLY
  _fleet_prompt_sanitize "$3"
  _fp[11]=$REPLY
  _fleet_prompt_sanitize "${4:-$_fleet_prompt_git_op}"
  _fp[3]=$REPLY
}

# Read-only worker (job: git | jj-git | jj+git | jj).
# Emits its BASHPID on line 1, then one atomic \x1f-delimited summary line:
#   req conflict staged dirty untracked ab jj_prefix jj_tail jj_bm jj_state .
_fleet_prompt_vcs_worker() {
  local req=$1 job=$2 us=$'\x1f'
  printf '%s\n' "$BASHPID"

  local -i gfd=0 jfd=0 gpid=0 jpid=0
  if [[ $job == *git* ]]; then
    local -a git_args=(--no-optional-locks status --porcelain=v2)
    [[ $job == git ]] && git_args+=(--branch)
    exec {gfd}< <(
      printf '%s\n' "$BASHPID"
      exec git "${git_args[@]}" 2>/dev/null
    )
    IFS= read -r -u "$gfd" gpid 2>/dev/null || gpid=0
  fi

  if [[ $job == jj || $job == jj+git ]]; then
    # shellcheck disable=SC2016
    local jj_tmpl='if(current_working_copy,"@","B") ++ "\x1f" ++ change_id.shortest() ++ "\x1f" ++ change_id.short(8) ++ "\x1f" ++ bookmarks.join(",") ++ "\x1f" ++ separate(" ",if(conflict,"CONFLICT"),if(divergent,"DIVERGENT"),if(hidden,"HIDDEN")) ++ "\x1f" ++ if(current_working_copy,if(empty,"0",diff.files().len()),"") ++ "\n"'
    exec {jfd}< <(
      printf '%s\n' "$BASHPID"
      exec jj --ignore-working-copy --no-pager --color=never log --no-graph -r '@ | heads(::@ & bookmarks())' -T "$jj_tmpl" 2>/dev/null
    )
    IFS= read -r -u "$jfd" jpid 2>/dev/null || jpid=0
  fi

  # shellcheck disable=SC2064
  trap "((gpid > 0)) && kill -TERM $gpid 2>/dev/null; ((jpid > 0)) && kill -TERM $jpid 2>/dev/null; exit 0" TERM INT

  local -i conflict=0 staged=0 dirty=0 untracked=0 ahead=0 behind=0
  local line="" ab="" ab_raw=""
  if ((gfd > 0)); then
    while IFS= read -r -u "$gfd" line; do
      case $line in
      '# branch.ab '*)
        ab_raw=${line#'# branch.ab '}
        ahead=${ab_raw%% *}
        ahead=${ahead#+}
        behind=${ab_raw##* }
        behind=${behind#-}
        ;;
      [12]' '*)
        [[ ${line:2:1} != . ]] && ((staged += 1))
        [[ ${line:3:1} != . ]] && ((dirty += 1))
        ;;
      'u '*) ((conflict += 1)) ;;
      '? '*) ((untracked += 1)) ;;
      esac
    done
    { exec {gfd}<&-; } 2>/dev/null
    ((ahead > 0)) && ab+="⇡$ahead"
    ((behind > 0)) && ab+="⇣$behind"
  fi

  local jj_prefix="" jj_tail="" jj_bm="" jj_anc_bm="" jj_state="" jj_files=""
  local kind="" short="" s8="" bm="" state="" files=""
  if ((jfd > 0)); then
    while IFS=$us read -r -u "$jfd" kind short s8 bm state files; do
      if [[ $kind == @ ]]; then
        jj_prefix=$short jj_bm=$bm jj_state=$state jj_files=$files
        [[ $s8 == "${short}"* ]] && jj_tail=${s8#"$short"}
      elif [[ $kind == B && -n $bm && ",$jj_anc_bm," != *",$bm,"* ]]; then
        jj_anc_bm+="${jj_anc_bm:+,}$bm"
      fi
    done
    { exec {jfd}<&-; } 2>/dev/null
    [[ -z $jj_bm && -n $jj_anc_bm ]] && jj_bm="${jj_anc_bm}~"
  fi

  local c_s="" s_s="" d_s="" u_s=""
  ((conflict > 0)) && c_s="=$conflict"
  ((staged > 0)) && s_s="+$staged"
  ((dirty > 0)) && d_s="!$dirty"
  ((untracked > 0)) && u_s="?$untracked"
  if [[ $job == jj && -n $jj_prefix && $jj_files =~ ^[1-9][0-9]*$ ]]; then
    d_s="~$jj_files"
  fi
  jj_bm=${jj_bm//$us/}
  printf '%s\n' "${req}${us}${c_s}${us}${s_s}${us}${d_s}${us}${u_s}${us}${ab}${us}${jj_prefix}${us}${jj_tail}${us}${jj_bm}${us}${jj_state}${us}."
}

_fleet_prompt_apply_summary() {
  local us=$'\x1f' req="" c_s="" s_s="" d_s="" u_s="" ab="" jj_prefix="" jj_tail="" jj_bm="" jj_state="" _end=""
  local jj_op=$2
  IFS=$us read -r req c_s s_s d_s u_s ab jj_prefix jj_tail jj_bm jj_state _end <<<"$1"
  [[ $req == "$_fleet_prompt_req" ]] || return 1

  _fp[12]=$c_s _fp[13]=$s_s _fp[14]=$d_s _fp[15]=$u_s _fp[17]=$ab _fp[19]=""
  _fleet_prompt_last_vcs=("$c_s" "$s_s" "$d_s" "$u_s" "$ab")
  if [[ -n $jj_prefix ]]; then
    if [[ -n $jj_op ]]; then
      _fleet_prompt_jj_op=$jj_op
      _fleet_prompt_jj_val=("$jj_prefix" "$jj_tail" "$jj_bm" "$jj_state" "$d_s")
    fi
    _fleet_prompt_set_jj "$jj_prefix" "$jj_tail" "$jj_bm" "$jj_state"
  fi
  return 0
}

# Bounded synchronous VCS collection (no GNU timeout dependency).
_fleet_prompt_run_vcs() {
  local job=$1 jj_op=$2 repo_root=$3
  ((_fleet_prompt_req += 1))

  local -i ms=${FLEET_PROMPT_TIMEOUT_MS:-150}
  ((ms < 1)) && ms=1
  local frac=$((ms % 1000 + 1000))
  local timeout_s="$((ms / 1000)).${frac:1}"

  local -i fd=0 pid=0
  local line=""
  exec {fd}< <(_fleet_prompt_vcs_worker "$_fleet_prompt_req" "$job")
  if IFS= read -r -t "$timeout_s" -u "$fd" pid 2>/dev/null; then
    IFS= read -r -t "$timeout_s" -u "$fd" line 2>/dev/null || line=""
  fi
  { exec {fd}<&-; } 2>/dev/null

  if [[ -n $line ]] && _fleet_prompt_apply_summary "$line" "$jj_op"; then
    _fleet_prompt_last_root=$repo_root
    return 0
  fi

  # Timed out or failed: terminate worker/children cleanly and degrade gracefully.
  ((pid > 0)) && kill -TERM "$pid" 2>/dev/null || true
  if [[ -n $repo_root && $repo_root == "$_fleet_prompt_last_root" && ${#_fleet_prompt_last_vcs[@]} -ge 5 ]]; then
    _fp[12]=${_fleet_prompt_last_vcs[0]}
    _fp[13]=${_fleet_prompt_last_vcs[1]}
    _fp[14]=${_fleet_prompt_last_vcs[2]}
    _fp[15]=${_fleet_prompt_last_vcs[3]}
    _fp[17]=${_fleet_prompt_last_vcs[4]}
    _fp[19]=1
  else
    _fleet_prompt_last_root=$repo_root
    _fleet_prompt_last_vcs=()
  fi
  return 0
}

_fleet_prompt_vcs() {
  local pwd_dir=$PWD REPLY=""
  _fleet_prompt_git_op=""

  if [[ -n ${GIT_DIR-}${GIT_COMMON_DIR-}${GIT_WORK_TREE-}${GIT_OBJECT_DIRECTORY-}${GIT_CEILING_DIRECTORIES-}${GIT_DISCOVERY_ACROSS_FILESYSTEM-} ]]; then
    _fleet_prompt_git_cli
    local g pwd_phys
    pwd_phys="$(builtin pwd -P)"
    if g="$(command git rev-parse --absolute-git-dir 2>/dev/null)"; then
      _fleet_prompt_git_meta "$g" "$pwd_phys" && _fleet_prompt_run_vcs git "" "$g"
    else
      _fleet_prompt_last_root=""
      _fleet_prompt_last_vcs=()
    fi
    return 0
  fi

  # Single pure-Bash upward walk locating the closest JJ or Git root.
  local dir=$pwd_dir vcs="" repo_root="" jj_repo="" gitdir=""
  local -i has_jj=0
  type -P jj >/dev/null 2>&1 && has_jj=1
  while true; do
    if ((has_jj)) && _fleet_prompt_resolve_jj "$dir"; then
      vcs=jj repo_root=$dir jj_repo=$REPLY
      _fleet_prompt_resolve_gitdir "$dir" && gitdir=$REPLY
      break
    elif _fleet_prompt_resolve_gitdir "$dir"; then
      vcs=git repo_root=$dir gitdir=$REPLY
      break
    fi
    [[ $dir != / ]] || break
    dir=${dir%/*}
    [[ -n $dir ]] || dir=/
  done

  if [[ -z $vcs ]]; then
    _fleet_prompt_last_root=""
    _fleet_prompt_last_vcs=()
    _fleet_prompt_short_path "$pwd_dir"
    _fp[20]=$REPLY
    return 0
  fi

  _fleet_prompt_set_dir "$repo_root" "$pwd_dir"

  if [[ $vcs == git ]]; then
    _fleet_prompt_git_head "$gitdir"
    if _fleet_prompt_git_meta "$gitdir" "$pwd_dir"; then
      _fleet_prompt_run_vcs git "" "$repo_root"
    fi
    return 0
  fi

  # Jujutsu repository: cache read-only metadata by workspace root + sorted op_heads.
  local -i had_nullglob=0
  shopt -q nullglob && had_nullglob=1
  shopt -s nullglob
  local -a ops=("$jj_repo"/op_heads/heads/*)
  ((had_nullglob)) || shopt -u nullglob

  local op_id="${repo_root}:" op_path sep=""
  for op_path in "${ops[@]}"; do
    op_id+="${sep}${op_path##*/}"
    sep=","
  done

  local -i can_git=0 jj_hit=0
  [[ -n $gitdir ]] && _fleet_prompt_git_meta "$gitdir" "$pwd_dir" && can_git=1

  if [[ -n $op_id && $op_id == "$_fleet_prompt_jj_op" && ${#_fleet_prompt_jj_val[@]} -ge 5 ]]; then
    jj_hit=1
    _fleet_prompt_set_jj "${_fleet_prompt_jj_val[0]}" "${_fleet_prompt_jj_val[1]}" "${_fleet_prompt_jj_val[2]}" "${_fleet_prompt_jj_val[3]}"
    if [[ -z $gitdir ]]; then
      _fp[14]=${_fleet_prompt_jj_val[4]}
      _fleet_prompt_last_vcs=("" "" "${_fp[14]-}" "" "")
    fi
  elif [[ $_fleet_prompt_jj_op == "${repo_root}:"* && ${#_fleet_prompt_jj_val[@]} -ge 4 ]]; then
    _fleet_prompt_set_jj "${_fleet_prompt_jj_val[0]}" "${_fleet_prompt_jj_val[1]}" "${_fleet_prompt_jj_val[2]}" "${_fleet_prompt_jj_val[3]}"
  fi

  if ((can_git && jj_hit)); then
    _fleet_prompt_run_vcs jj-git "" "$repo_root"
  elif ((can_git)); then
    _fleet_prompt_run_vcs jj+git "$op_id" "$repo_root"
  elif ((! jj_hit)); then
    _fleet_prompt_run_vcs jj "$op_id" "$repo_root"
  else
    _fleet_prompt_last_root=$repo_root
  fi
  return 0
}

# Append slot $1 to PS1 safely without expanding untrusted text.
_fleet_prompt_slot_ref() {
  local -i idx=$1
  if shopt -q promptvars; then
    REPLY="\${_fp[$idx]}"
  else
    # With promptvars disabled, only backslashes expand in PS1.
    REPLY=${_fp[idx]//\\/\\\\}
  fi
}

_fleet_prompt_build_ps1() {
  local c_reset='\[\e[0m\]'
  local c_bold='\[\e[1m\]'
  local c_dim='\[\e[90m\]'
  local c_red='\[\e[31m\]'
  local c_green='\[\e[32m\]'
  local c_yellow='\[\e[33m\]'
  local c_blue='\[\e[34m\]'
  local c_magenta='\[\e[35m\]'
  local c_cyan='\[\e[36m\]'
  local ps="" REPLY=""

  ((_fleet_prompt_osc133)) && ps+='\[\e]133;A\a\]'
  ((_fleet_prompt_container)) && ps+="${c_yellow}⬢${c_reset} "

  if [[ -n ${SSH_CONNECTION-}${SSH_TTY-} || $EUID -eq 0 ]]; then
    ps+="${c_yellow}\\u@\\h${c_reset} "
  fi

  # Directory segment
  if [[ -n ${_fp[8]-} ]]; then
    if [[ -n ${_fp[7]-} ]]; then
      _fleet_prompt_slot_ref 7
      ps+="${c_cyan}${REPLY}${c_reset}"
    fi
    _fleet_prompt_slot_ref 8
    ps+="${c_bold}${c_cyan}${REPLY}${c_reset}"
    if [[ -n ${_fp[9]-} ]]; then
      _fleet_prompt_slot_ref 9
      ps+="${c_cyan}${REPLY}${c_reset}"
    fi
  elif [[ -n ${_fp[20]-} ]]; then
    _fleet_prompt_slot_ref 20
    ps+="${c_cyan}${REPLY}${c_reset}"
  fi

  if [[ -n ${_fp[5]-} ]]; then
    _fleet_prompt_slot_ref 5
    ps+=" ${c_red}${REPLY}${c_reset}"
  fi

  # VCS head: JJ change prefix + dim tail, or Git branch/@sha (truncated)
  if [[ -n ${_fp[10]-} ]]; then
    _fleet_prompt_slot_ref 1
    ps+=" ${c_bold}${c_magenta}${REPLY}${c_reset}"
    _fleet_prompt_slot_ref 10
    ps+="${c_dim}${REPLY}${c_reset}"
  elif [[ -n ${_fp[1]-} ]]; then
    _fleet_prompt_trunc "${_fp[1]}" 40
    _fp[1]=$REPLY
    _fleet_prompt_slot_ref 1
    ps+=" ${c_magenta}${REPLY}${c_reset}"
  fi

  if [[ -n ${_fp[11]-} ]]; then
    _fleet_prompt_trunc "${_fp[11]}" 30
    _fp[11]=$REPLY
    _fleet_prompt_slot_ref 11
    ps+=" ${c_magenta}${REPLY}${c_reset}"
  fi

  if [[ -n ${_fp[3]-} ]]; then
    _fleet_prompt_slot_ref 3
    ps+=" ${c_red}${REPLY}${c_reset}"
  fi

  # VCS status counts (dimmed if stale fallback after timeout)
  local -i stale=0
  [[ -n ${_fp[19]-} ]] && stale=1
  local c_conflict=$c_bold$c_red c_staged=$c_green c_dirty=$c_yellow c_untracked=$c_blue c_ab=$c_cyan
  if ((stale)); then
    c_conflict=$c_dim c_staged=$c_dim c_dirty=$c_dim c_untracked=$c_dim c_ab=$c_dim
  fi
  if [[ -n ${_fp[12]-} ]]; then
    _fleet_prompt_slot_ref 12
    ps+=" ${c_conflict}${REPLY}${c_reset}"
  fi
  if [[ -n ${_fp[13]-} ]]; then
    _fleet_prompt_slot_ref 13
    ps+=" ${c_staged}${REPLY}${c_reset}"
  fi
  if [[ -n ${_fp[14]-} ]]; then
    _fleet_prompt_slot_ref 14
    ps+=" ${c_dirty}${REPLY}${c_reset}"
  fi
  if [[ -n ${_fp[15]-} ]]; then
    _fleet_prompt_slot_ref 15
    ps+=" ${c_untracked}${REPLY}${c_reset}"
  fi
  if [[ -n ${_fp[16]-} ]]; then
    _fleet_prompt_slot_ref 16
    ps+=" ${c_blue}${REPLY}${c_reset}"
  fi
  if [[ -n ${_fp[17]-} ]]; then
    _fleet_prompt_slot_ref 17
    ps+=" ${c_ab}${REPLY}${c_reset}"
  fi

  # Background jobs
  if [[ -n ${_fp[21]-} ]]; then
    _fleet_prompt_slot_ref 21
    ps+=" ${c_blue}${REPLY}${c_reset}"
  fi

  # Compact metadata badges folded cleanly before chevron (resize-safe in Readline)
  if [[ -n ${_fp[18]-} ]]; then
    _fleet_prompt_slot_ref 18
    ps+=" ${c_blue}${REPLY}${c_reset}"
  fi
  if [[ -n ${_fp[4]-} ]]; then
    _fleet_prompt_trunc "${_fp[4]}" 20
    _fp[4]=$REPLY
    _fleet_prompt_slot_ref 4
    ps+=" ${c_blue}(${REPLY})${c_reset}"
  fi
  if [[ -n ${_fp[2]-} ]]; then
    _fleet_prompt_slot_ref 2
    ps+=" ${c_yellow}${REPLY}${c_reset}"
  fi

  # Exit status + prompt chevron
  local glyph='❯'
  ((EUID == 0)) && glyph='#'
  if [[ -n ${_fp[6]-} ]]; then
    _fleet_prompt_slot_ref 6
    ps+=" ${c_red}${REPLY} ${glyph}${c_reset} "
  else
    ps+=" ${c_green}${glyph}${c_reset} "
  fi

  ((_fleet_prompt_osc133)) && ps+='\[\e]133;B\a\]'
  PS1=$ps
}

_fleet_prompt_preexec() {
  local REPLY=""
  _fleet_prompt_now_ms
  _fleet_prompt_started_ms=$REPLY
  _fleet_prompt_cmd_ran=1
  if ((_fleet_prompt_osc133)); then
    printf '\e]133;C\a'
  fi
  return 0
}

_fleet_prompt_precmd() {
  local -i code=$?

  if ((_fleet_prompt_osc133)); then
    if ((_fleet_prompt_cmd_ran)); then
      _fleet_prompt_cmd_ran=0
      printf '\e]133;D;%d\a' "$code"
    elif ((_fleet_prompt_shown)); then
      printf '\e]133;D\a'
    fi
    _fleet_prompt_shown=1
  fi

  _fp=()
  local REPLY=""
  local -i elapsed_s=0
  if ((_fleet_prompt_started_ms > 0)); then
    _fleet_prompt_now_ms
    elapsed_s=$(((REPLY - _fleet_prompt_started_ms) / 1000))
    _fleet_prompt_started_ms=0
  fi
  if ((elapsed_s >= 60)); then
    _fp[2]="$((elapsed_s / 60))m$((elapsed_s % 60))s"
  elif ((elapsed_s >= 2)); then
    _fp[2]="${elapsed_s}s"
  fi

  if ((code > 128 && code <= 192)) && [[ -n ${_fleet_prompt_signals[code - 128]-} ]]; then
    _fp[6]=${_fleet_prompt_signals[code - 128]}
  elif ((code != 0)); then
    _fp[6]=$code
  fi

  [[ -w $PWD ]] || _fp[5]=ro

  if [[ -n ${VIRTUAL_ENV-} ]]; then
    local venv=${VIRTUAL_ENV_PROMPT:-${VIRTUAL_ENV##*/}}
    if [[ $venv == "("*") " ]]; then
      venv=${venv:1:${#venv}-3}
    elif [[ $venv == "("*")" ]]; then
      venv=${venv:1:${#venv}-2}
    fi
    _fleet_prompt_sanitize "$venv"
    _fp[4]=$REPLY
  fi

  if [[ -n ${DIRENV_DIR-} && -n ${MISE_ENV-} ]]; then
    _fleet_prompt_sanitize "env:${MISE_ENV}"
    _fp[18]=$REPLY
  elif [[ -n ${DIRENV_DIR-} ]]; then
    _fp[18]="env"
  elif [[ -n ${MISE_ENV-} ]]; then
    _fleet_prompt_sanitize "mise:${MISE_ENV}"
    _fp[18]=$REPLY
  fi

  # Background job count via Bash builtin only (zero external commands).
  local job_pids=""
  job_pids="$(builtin jobs -p 2>/dev/null)" || job_pids=""
  if [[ -n $job_pids ]]; then
    local -a job_list=()
    mapfile -t job_list <<<"$job_pids"
    ((${#job_list[@]} > 0)) && _fp[21]="✦${#job_list[@]}"
  fi

  _fleet_prompt_vcs
  _fleet_prompt_build_ps1
  return 0
}

# Remove any Omarchy/pre-existing Starship hooks without disturbing mise/direnv/zoxide/atuin.
_fleet_prompt_detach_starship() {
  local item kept=()
  if [[ $(declare -p precmd_functions 2>/dev/null || true) == "declare -a"* ]]; then
    kept=()
    for item in "${precmd_functions[@]}"; do
      case $item in
      starship_precmd | starship_precmd_user_func) ;;
      *) kept+=("$item") ;;
      esac
    done
    precmd_functions=("${kept[@]}")
  fi

  if [[ $(declare -p preexec_functions 2>/dev/null || true) == "declare -a"* ]]; then
    kept=()
    for item in "${preexec_functions[@]}"; do
      case $item in
      starship_preexec | starship_preexec_all) ;;
      *) kept+=("$item") ;;
      esac
    done
    preexec_functions=("${kept[@]}")
  fi

  local restored_pc=""
  if [[ -n ${STARSHIP_PROMPT_COMMAND-} && $STARSHIP_PROMPT_COMMAND != *starship_precmd* ]]; then
    restored_pc=${STARSHIP_PROMPT_COMMAND//$'\n'/';'}
    restored_pc="${restored_pc#"${restored_pc%%[![:space:];]*}"}"
    restored_pc="${restored_pc%"${restored_pc##*[![:space:];]}"}"
  fi

  if [[ $(declare -p PROMPT_COMMAND 2>/dev/null || true) == "declare -a"* ]]; then
    kept=()
    local part cleaned
    for item in "${PROMPT_COMMAND[@]}"; do
      if [[ $item == *starship_precmd* ]]; then
        cleaned=""
        local -a parts=()
        IFS=';' read -r -a parts <<<"$item"
        for part in "${parts[@]}"; do
          if [[ $part == *starship_precmd* ]]; then
            if [[ -n $restored_pc ]]; then
              cleaned+="${cleaned:+; }$restored_pc"
              restored_pc=""
            fi
            continue
          fi
          part="${part#"${part%%[![:space:]]*}"}"
          part="${part%"${part##*[![:space:]]}"}"
          [[ -n $part ]] && cleaned+="${cleaned:+; }$part"
        done
        [[ -n $cleaned ]] && kept+=("$cleaned")
      else
        kept+=("$item")
      fi
    done
    PROMPT_COMMAND=("${kept[@]}")
  elif [[ -n ${PROMPT_COMMAND-} && $PROMPT_COMMAND == *starship_precmd* ]]; then
    local normalized=${PROMPT_COMMAND//$'\n'/';'}
    local -a parts=()
    IFS=';' read -r -a parts <<<"$normalized"
    local part cleaned=""
    for part in "${parts[@]}"; do
      if [[ $part == *starship_precmd* ]]; then
        if [[ -n $restored_pc ]]; then
          cleaned+="${cleaned:+; }$restored_pc"
          restored_pc=""
        fi
        continue
      fi
      part="${part#"${part%%[![:space:]]*}"}"
      part="${part%"${part##*[![:space:]]}"}"
      [[ -n $part ]] && cleaned+="${cleaned:+; }$part"
    done
    PROMPT_COMMAND=$cleaned
  fi
  unset STARSHIP_PROMPT_COMMAND

  # Strip any Starship PS0 timer injection (upstream `starship_preexec_ps0` or
  # Omarchy-transformed `STARSHIP_START_TIME` arithmetic) while preserving
  # unrelated PS0 fragments such as Omarchy's `${| _omarchy_set_title; }`.
  if [[ -n ${PS0-} && ($PS0 == *STARSHIP_START_TIME* || $PS0 == *starship_preexec_ps0*) ]]; then
    local ps0_prefix ps0_rest
    # shellcheck disable=SC2016
    while [[ $PS0 == *'${STARSHIP_START_TIME:$(('*')):'*'}'* ]]; do
      # shellcheck disable=SC2016
      ps0_prefix=${PS0%%'${STARSHIP_START_TIME:$(('*}
      # shellcheck disable=SC2016
      ps0_rest=${PS0#*'${STARSHIP_START_TIME:$(('}
      ps0_rest=${ps0_rest#*')):'}
      ps0_rest=${ps0_rest#*'}'}
      PS0="${ps0_prefix}${ps0_rest}"
    done
    # shellcheck disable=SC2016
    while [[ $PS0 == *'${STARSHIP_START_TIME:'*'}'* ]]; do
      # shellcheck disable=SC2016
      ps0_prefix=${PS0%%'${STARSHIP_START_TIME:'*}
      # shellcheck disable=SC2016
      ps0_rest=${PS0#*'${STARSHIP_START_TIME:'}
      PS0="${ps0_prefix}${ps0_rest#*'}'}"
    done
    # shellcheck disable=SC2016
    PS0=${PS0//'$(starship_preexec_ps0)'/}
  fi

  # If sourced without functrace, Bash restores parent DEBUG traps on return;
  # neutralizing Starship hook functions ensures zero Starship execution either way.
  if declare -F starship_preexec >/dev/null 2>&1; then
    starship_preexec() { :; }
  fi
  if declare -F starship_preexec_all >/dev/null 2>&1; then
    starship_preexec_all() { :; }
  fi
  if declare -F starship_preexec_ps0 >/dev/null 2>&1; then
    starship_preexec_ps0() { :; }
  fi
  if declare -F starship_precmd >/dev/null 2>&1; then
    starship_precmd() { :; }
  fi
}

_fleet_prompt_register() {
  _fleet_prompt_detach_starship

  if declare -F __bp_install >/dev/null 2>&1 || [[ -n ${__bp_imported-} ]]; then
    local fn found=0
    for fn in "${preexec_functions[@]:-}"; do
      [[ $fn == _fleet_prompt_preexec ]] && found=1 && break
    done
    ((found)) || preexec_functions+=(_fleet_prompt_preexec)

    found=0
    for fn in "${precmd_functions[@]:-}"; do
      [[ $fn == _fleet_prompt_precmd ]] && found=1 && break
    done
    ((found)) || precmd_functions+=(_fleet_prompt_precmd)
  else
    if [[ $(declare -p PROMPT_COMMAND 2>/dev/null || true) == "declare -a"* ]]; then
      local entry found=0
      for entry in "${PROMPT_COMMAND[@]}"; do
        [[ $entry == _fleet_prompt_precmd ]] && found=1 && break
      done
      ((found)) || PROMPT_COMMAND+=(_fleet_prompt_precmd)
    elif [[ ";${PROMPT_COMMAND-};" != *"_fleet_prompt_precmd"* ]]; then
      # shellcheck disable=SC2178,SC2128
      PROMPT_COMMAND="${PROMPT_COMMAND:+${PROMPT_COMMAND}; }_fleet_prompt_precmd"
    fi

    # Fallback command-start marker via PS0 when bash-preexec is absent.
    # Append idempotently so existing PS0 hooks (e.g. Omarchy's _omarchy_set_title) stay intact.
    # shellcheck disable=SC2016
    local ps0_mark='${_fleet_prompt_noop[(_fleet_prompt_cmd_ran=1, _fleet_prompt_started_ms=EPOCHSECONDS*1000, 0)]}'
    if [[ ${PS0-} != *"_fleet_prompt_noop"* ]]; then
      if ((_fleet_prompt_osc133)); then
        PS0+=$'\e]133;C\a'"$ps0_mark"
      else
        PS0+="$ps0_mark"
      fi
    fi
  fi
}

export VIRTUAL_ENV_DISABLE_PROMPT=1
_fleet_prompt_register
