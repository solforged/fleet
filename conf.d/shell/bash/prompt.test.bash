#!/usr/bin/env bash
# Behavioral test suite for conf.d/shell/bash/prompt.bash (requires Bash 5+).
set -euo pipefail

if ((BASH_VERSINFO[0] < 5)); then
  printf 'SKIP: prompt.test.bash requires Bash 5+ (found %s)\n' "$BASH_VERSION" >&2
  exit 1
fi

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
prompt_file="$script_dir/prompt.bash"

declare -i pass=0 fail=0

assert_eq() {
  local name=$1 got=$2 want=$3
  if [[ $got == "$want" ]]; then
    ((pass += 1))
  else
    printf "FAIL [%s]: got '%s', want '%s'\n" "$name" "$got" "$want" >&2
    ((fail += 1))
  fi
}

assert_match() {
  local name=$1 got=$2 pat=$3
  if [[ $got =~ $pat ]]; then
    ((pass += 1))
  else
    printf "FAIL [%s]: '%s' did not match /%s/\n" "$name" "$got" "$pat" >&2
    ((fail += 1))
  fi
}

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

# Hermetic Git and JJ identity inside temp directories.
export HOME="$tmp/home"
mkdir -p "$HOME/src"
export XDG_CONFIG_HOME="$tmp/xdg"
mkdir -p "$XDG_CONFIG_HOME/jj"
cat >"$XDG_CONFIG_HOME/jj/config.toml" <<'EOF'
[user]
name = "Test User"
email = "test@example.com"
EOF
export GIT_AUTHOR_NAME="Test User" GIT_AUTHOR_EMAIL="test@example.com"
export GIT_COMMITTER_NAME="Test User" GIT_COMMITTER_EMAIL="test@example.com"
export GIT_CONFIG_NOSYSTEM=1
export GIT_CONFIG_GLOBAL=/dev/null

# Generous timeout for deterministic non-timeout tests.
export FLEET_PROMPT_TIMEOUT_MS=2000
unset DIRENV_DIR MISE_ENV VIRTUAL_ENV VIRTUAL_ENV_PROMPT container SSH_CONNECTION SSH_TTY

# shellcheck source=/dev/null
source "$prompt_file"

run_precmd() {
  local -i rc=${1:-0}
  if ((rc == 0)); then
    _fleet_prompt_precmd
  else
    (exit "$rc") || _fleet_prompt_precmd
  fi
}

jj_ops() {
  printf '%s\n' .jj/repo/op_heads/heads/*
}

# --- 1. Non-repo zero-subprocess fast path, exit codes, signals, duration, badges ---
cd "$HOME/src"

# Prove zero external commands are executed outside repos by emptying PATH.
saved_path=$PATH
# shellcheck disable=SC2123
PATH=""
run_precmd 0
PATH=$saved_path
assert_eq "non-repo root empty" "${_fp[8]-}" ""
assert_eq "non-repo branch empty" "${_fp[1]-}" ""
# shellcheck disable=SC2088
assert_eq "non-repo short path" "${_fp[20]-}" "~/src"
assert_eq "exit 0 clears _fp[6]" "${_fp[6]-}" ""

run_precmd 42
assert_eq "exit 42" "${_fp[6]-}" "42"

run_precmd 130
assert_eq "signal INT" "${_fp[6]-}" "INT"

_fleet_prompt_now_ms
_fleet_prompt_started_ms=$((REPLY - 1200))
run_precmd 0
assert_eq "duration <2s hidden" "${_fp[2]-}" ""

_fleet_prompt_now_ms
_fleet_prompt_started_ms=$((REPLY - 65400))
run_precmd 0
assert_eq "duration 1m5s" "${_fp[2]-}" "1m5s"

DIRENV_DIR="-$HOME/src" VIRTUAL_ENV=/tmp/myvenv VIRTUAL_ENV_PROMPT="(custom) " run_precmd 0
assert_eq "direnv badge" "${_fp[18]-}" "env"
assert_eq "venv prompt strip" "${_fp[4]-}" "custom"

MISE_ENV=staging run_precmd 0
assert_eq "mise env badge" "${_fp[18]-}" "mise:staging"

DIRENV_DIR="-$HOME/src" MISE_ENV=prod run_precmd 0
assert_eq "direnv + mise badge" "${_fp[18]-}" "env:prod"

# Read-only directory flag
mkdir -p "$tmp/ro_dir"
chmod 555 "$tmp/ro_dir"
cd "$tmp/ro_dir"
run_precmd 0
assert_eq "read-only flag" "${_fp[5]-}" "ro"
chmod 755 "$tmp/ro_dir"

# Container badge evaluated at source time
container_ps1="$(container=podman bash -c "source '$prompt_file'; _fleet_prompt_precmd; printf '%s' \"\${PS1@P}\"")"
assert_match "container badge" "$container_ps1" '⬢'

# Background job badge (pure builtin jobs -p)
cd "$HOME/src"
sleep 5 &
bg_pid=$!
run_precmd 0
kill "$bg_pid" 2>/dev/null || true
wait "$bg_pid" 2>/dev/null || true
assert_eq "background job badge" "${_fp[21]-}" "✦1"

# --- 2. Omarchy coexistence: Starship hook detachment preserves mise/direnv/zoxide/atuin ---
starship_check="$(bash -c '
  set -T
  starship_preexec() { echo SHOULD_NOT_RUN; }
  __bp_imported=defined
  precmd_functions=(_mise_hook _direnv_hook starship_precmd __zoxide_hook _atuin_precmd)
  preexec_functions=(starship_preexec _atuin_preexec)
  PROMPT_COMMAND="_mise_hook; starship_precmd; __zoxide_hook"
  trap "starship_preexec" DEBUG
  source "'"$prompt_file"'"
  # Sourcing twice must stay idempotent
  source "'"$prompt_file"'"
  printf "precmd=%s\n" "${precmd_functions[*]}"
  printf "preexec=%s\n" "${preexec_functions[*]}"
  printf "pc=%s\n" "$PROMPT_COMMAND"
  printf "dbg=[%s]\n" "$(trap -p DEBUG)"
  printf "noop=[%s]\n" "$(starship_preexec)"
')"
assert_match "detach starship precmd" "$starship_check" 'precmd=_mise_hook _direnv_hook __zoxide_hook _atuin_precmd _fleet_prompt_precmd'
assert_match "detach starship preexec" "$starship_check" 'preexec=_atuin_preexec _fleet_prompt_preexec'
assert_match "detach starship PROMPT_COMMAND" "$starship_check" 'pc=_mise_hook; __zoxide_hook'
assert_match "detach starship DEBUG trap" "$starship_check" 'dbg=\[\]'
assert_match "neutralize starship_preexec" "$starship_check" 'noop=\[\]'

# Array PROMPT_COMMAND form (Bash 5.1+) without bash-preexec
array_pc_check="$(bash -c '
  PROMPT_COMMAND=(_mise_hook starship_precmd __zoxide_hook)
  source "'"$prompt_file"'"
  source "'"$prompt_file"'"
  printf "%s" "${PROMPT_COMMAND[*]}"
')"
assert_eq "array PROMPT_COMMAND detaches starship & registers once" "$array_pc_check" "_mise_hook __zoxide_hook _fleet_prompt_precmd"

# Omarchy PS0 coexistence: strip Omarchy-transformed Starship PS0 timer while
# preserving `${| _omarchy_set_title; }`, and append fallback marker idempotently.
omarchy_ps0_fallback="$(bash -c '
  starship_preexec_ps0() { echo SHOULD_NOT_RUN; }
  STARSHIP_PROMPT_COMMAND="_mise_hook_prompt_command"
  PROMPT_COMMAND="starship_precmd;__zoxide_hook"
  PS0='\''${STARSHIP_START_TIME:$((STARSHIP_START_TIME=${EPOCHREALTIME/[.,]/},STARSHIP_START_TIME/=1000,STARSHIP_PREEXEC_READY=0,0)):0}${| _omarchy_set_title; }'\''
  source "'"$prompt_file"'"
  source "'"$prompt_file"'"
  printf "ps0=%s\n" "$PS0"
  printf "pc=%s\n" "$PROMPT_COMMAND"
  printf "spc=[%s]\n" "${STARSHIP_PROMPT_COMMAND-}"
  printf "ps0fn=[%s]\n" "$(starship_preexec_ps0)"
')"
# shellcheck disable=SC2016
want_ps0_fallback='${| _omarchy_set_title; }${_fleet_prompt_noop[(_fleet_prompt_cmd_ran=1, _fleet_prompt_started_ms=EPOCHSECONDS*1000, 0)]}'
assert_eq "omarchy PS0 strips starship & keeps _omarchy_set_title (fallback, idempotent)" "$(printf '%s\n' "$omarchy_ps0_fallback" | sed -n 's/^ps0=//p')" "$want_ps0_fallback"
assert_eq "omarchy restores STARSHIP_PROMPT_COMMAND" "$(printf '%s\n' "$omarchy_ps0_fallback" | sed -n 's/^pc=//p')" "_mise_hook_prompt_command; __zoxide_hook; _fleet_prompt_precmd"
assert_eq "omarchy clears STARSHIP_PROMPT_COMMAND" "$(printf '%s\n' "$omarchy_ps0_fallback" | sed -n 's/^spc=//p')" "[]"
assert_eq "neutralize starship_preexec_ps0" "$(printf '%s\n' "$omarchy_ps0_fallback" | sed -n 's/^ps0fn=//p')" "[]"

# Upstream Starship PS0 form (`starship_preexec_ps0`) with bash-preexec loaded:
# strips Starship fragment and leaves `_omarchy_set_title` untouched.
upstream_ps0_preexec="$(bash -c '
  __bp_imported=defined
  preexec_functions=(starship_preexec_all _atuin_preexec)
  precmd_functions=(starship_precmd _atuin_precmd)
  PS0='\''${STARSHIP_START_TIME:$((STARSHIP_START_TIME="$(starship_preexec_ps0)",STARSHIP_PREEXEC_READY=0,0)):0}${| _omarchy_set_title; }'\''
  source "'"$prompt_file"'"
  printf "ps0=%s\n" "$PS0"
  printf "preexec=%s\n" "${preexec_functions[*]}"
')"
# shellcheck disable=SC2016
assert_eq "upstream PS0 strips starship_preexec_ps0 & keeps _omarchy_set_title" "$(printf '%s\n' "$upstream_ps0_preexec" | sed -n 's/^ps0=//p')" '${| _omarchy_set_title; }'
assert_eq "detach starship_preexec_all from preexec_functions" "$(printf '%s\n' "$upstream_ps0_preexec" | sed -n 's/^preexec=//p')" "_atuin_preexec _fleet_prompt_preexec"

# --- 3. Git repo: path, dirty counts, ahead/behind, stash, worktree, rebase, safety ---
remote="$tmp/remote.git"
git init -q --bare "$remote"
grepo="$HOME/src/demo"
mkdir -p "$grepo/a/b/c"
cd "$grepo"
git init -q -b main
git remote add origin "$remote"
echo "v1" >f.txt
git add f.txt
git commit -q -m "init"
git push -q -u origin main

run_precmd 0
# shellcheck disable=SC2088
assert_eq "git root prefix" "${_fp[7]-}" "~/src/"
assert_eq "git root name" "${_fp[8]-}" "demo"
assert_eq "git root suffix" "${_fp[9]-}" ""
assert_eq "git branch" "${_fp[1]-}" "main"
assert_eq "git clean staged" "${_fp[13]-}" ""
assert_eq "git clean dirty" "${_fp[14]-}" ""
assert_eq "git clean untracked" "${_fp[15]-}" ""
assert_eq "git clean ab" "${_fp[17]-}" ""

# Deep subdir preserves repo root
cd "$grepo/a/b/c"
run_precmd 0
assert_eq "git deep root" "${_fp[8]-}" "demo"
assert_eq "git deep suffix" "${_fp[9]-}" "/…/b/c"

# Inside .git/ does not error and clears dirty counts
cd "$grepo/.git"
run_precmd 0
assert_eq "inside .git branch" "${_fp[1]-}" "main"
assert_eq "inside .git no dirty" "${_fp[14]-}" ""

# Staged + modified (MM on same file counts both) + untracked
cd "$grepo"
echo "v2" >>f.txt
git add f.txt
echo "v3" >>f.txt
echo "new" >u.txt
run_precmd 0
assert_eq "git staged +1" "${_fp[13]-}" "+1"
assert_eq "git dirty !1" "${_fp[14]-}" "!1"
assert_eq "git untracked ?1" "${_fp[15]-}" "?1"

# Timeout cutoff: slow git shim exceeds FLEET_PROMPT_TIMEOUT_MS, falls back to dimmed cache
slowbin="$tmp/slowgit"
mkdir -p "$slowbin"
cat >"$slowbin/git" <<'EOF'
#!/bin/sh
sleep 5
EOF
chmod +x "$slowbin/git"
_fleet_prompt_now_ms
t0=$REPLY
PATH="$slowbin:$saved_path" FLEET_PROMPT_TIMEOUT_MS=80 run_precmd 0
_fleet_prompt_now_ms
elapsed_ms=$((REPLY - t0))
assert_eq "timeout did not stall (<1000ms)" "$((elapsed_ms < 1000))" "1"
assert_eq "timeout marks stale" "${_fp[19]-}" "1"
assert_eq "timeout preserves cached staged" "${_fp[13]-}" "+1"
assert_eq "timeout preserves cached dirty" "${_fp[14]-}" "!1"

# Stash indicator (zero-subprocess stat) and cleanup after pop
rm -f u.txt
git stash -q
run_precmd 0
assert_eq "git stash present" "${_fp[16]-}" "≡"
assert_eq "git clean after stash" "${_fp[14]-}" ""
assert_eq "stale flag cleared after fresh run" "${_fp[19]-}" ""
git stash pop -q
run_precmd 0
assert_eq "git stash cleared" "${_fp[16]-}" ""

# Ahead / behind against bare remote
git commit -q -am "ahead1"
run_precmd 0
assert_eq "git ahead ⇡1" "${_fp[17]-}" "⇡1"

# Linked worktree shares commondir stash and resolves branch
wt="$tmp/wt"
git worktree add -q -b topic "$wt"
echo "s" >>f.txt
git stash -q
cd "$wt"
run_precmd 0
assert_eq "worktree branch" "${_fp[1]-}" "topic"
assert_eq "worktree shared stash" "${_fp[16]-}" "≡"
cd "$grepo"
git stash drop -q

# Merge conflict + MERGING state
git checkout -q -b side HEAD~1
echo "side" >f.txt
git commit -q -am "side"
git merge --no-edit main >/dev/null 2>&1 || true
run_precmd 0
assert_eq "git merging state" "${_fp[3]-}" "MERGING"
assert_eq "git conflict =1" "${_fp[12]-}" "=1"
git merge --abort

# Rebase step counter + head-name override over detached HEAD
mkdir -p "$grepo/.git/rebase-merge"
printf '2\n' >"$grepo/.git/rebase-merge/msgnum"
printf '5\n' >"$grepo/.git/rebase-merge/end"
printf 'refs/heads/feature-x\n' >"$grepo/.git/rebase-merge/head-name"
run_precmd 0
assert_eq "git rebasing state" "${_fp[3]-}" "REBASING 2/5"
assert_eq "git rebasing branch" "${_fp[1]-}" "feature-x"
rm -rf "$grepo/.git/rebase-merge"

# Untrusted branch name must stay literal (zero command substitution under promptvars)
# shellcheck disable=SC2016
git checkout -q -b '$(touch${IFS}'"$tmp"'/pwned)'
run_precmd 0
shopt -s promptvars
expanded_ps1="${PS1@P}"
assert_eq "branch literal no exec" "$([[ -e $tmp/pwned ]] && echo bad || echo ok)" "ok"
assert_match "branch text preserved" "$expanded_ps1" '\$\(touch'

# Also safe with promptvars disabled
shopt -u promptvars
run_precmd 0
expanded_novars="${PS1@P}"
shopt -s promptvars
assert_eq "branch literal no exec (promptvars off)" "$([[ -e $tmp/pwned ]] && echo bad || echo ok)" "ok"
assert_match "branch text preserved (promptvars off)" "$expanded_novars" '\$\(touch'

# Closing worker fds must never redirect shell stderr to /dev/null
err_check="$({ printf 'stderr-ok' >&2; } 2>&1)"
assert_eq "stderr intact after precmd" "$err_check" "stderr-ok"

# --- 4. Colocated JJ repo: change ID, bookmark, live git, op_heads cache, conflict ---
if command -v jj >/dev/null 2>&1; then
  jjcolo="$HOME/src/jjcolo"
  mkdir -p "$jjcolo"
  cd "$jjcolo"
  git init -q -b main
  echo "base" >file.txt
  git add file.txt
  git commit -q -m "base"
  jj git init --colocate --quiet .

  op_before="$(jj_ops)"
  echo "unsnapshotted" >>file.txt
  echo "brandnew" >fresh.txt
  run_precmd 0
  op_after="$(jj_ops)"
  assert_eq "colocated jj read-only op_head unchanged" "$op_after" "$op_before"
  assert_match "colocated jj prefix non-empty" "${_fp[1]-}" '.+'
  assert_match "colocated jj tail non-empty" "${_fp[10]-}" '.+'
  assert_eq "colocated jj ancestor bookmark" "${_fp[11]-}" "main~"
  assert_eq "colocated jj live modified !1" "${_fp[14]-}" "!1"
  assert_eq "colocated jj live untracked ?1" "${_fp[15]-}" "?1"

  # Cache hit avoids calling jj (verified with failing jj shim on unchanged op_head)
  fakebin="$tmp/fakejj"
  mkdir -p "$fakebin"
  cat >"$fakebin/jj" <<EOF
#!/bin/sh
touch "$tmp/jj_called"
exit 1
EOF
  chmod +x "$fakebin/jj"
  cached_prefix=${_fp[1]}
  # shellcheck disable=SC2154
  cached_op=$_fleet_prompt_jj_op
  PATH="$fakebin:$saved_path"
  hash -r
  run_precmd 0
  PATH=$saved_path
  hash -r
  assert_eq "colocated jj cache hit skips jj exec" "$([[ -e $tmp/jj_called ]] && echo called || echo skipped)" "skipped"
  assert_eq "colocated jj cache op stable" "$_fleet_prompt_jj_op" "$cached_op"
  assert_eq "colocated jj cached prefix kept" "${_fp[1]-}" "$cached_prefix"

  # Direct bookmark on @ drops trailing ~
  rm -f fresh.txt
  jj bookmark set main -r @ --quiet >/dev/null 2>&1 || jj bookmark set main -r @ >/dev/null 2>&1
  run_precmd 0
  assert_eq "colocated jj direct bookmark" "${_fp[11]-}" "main"

  # Secondary JJ workspace gets distinct cache key and change ID
  jjws2="$tmp/jjws2"
  jj workspace add "$jjws2" >/dev/null 2>&1
  cd "$jjws2"
  run_precmd 0
  assert_eq "jj ws2 root name" "${_fp[8]-}" "jjws2"
  assert_match "jj ws2 own change id" "${_fp[1]-}${_fp[10]-}" '.+'
  assert_match "jj ws2 distinct cache op" "$_fleet_prompt_jj_op" 'jjws2:'

  # JJ conflict sets CONFLICT and resolving clears it cleanly
  cd "$jjcolo"
  jj new main -m "b1" >/dev/null 2>&1
  echo "one" >file.txt
  rev_b1="$(jj log --no-graph -r @ -T 'change_id.short(8)')"
  jj new main -m "b2" >/dev/null 2>&1
  echo "two" >file.txt
  jj rebase -r @ -d "$rev_b1" >/dev/null 2>&1 || true
  run_precmd 0
  assert_eq "jj conflict badge" "${_fp[3]-}" "CONFLICT"
  echo "resolved" >file.txt
  jj status >/dev/null 2>&1
  run_precmd 0
  assert_eq "jj conflict cleared" "${_fp[3]-}" ""

  # --- 5. Non-colocated JJ repo ---
  jjpure="$HOME/src/jjpure"
  mkdir -p "$jjpure"
  cd "$jjpure"
  jj git init --no-colocate --quiet .
  echo "alpha" >a.txt
  jj status >/dev/null 2>&1
  pure_op_before="$(jj_ops)"
  echo "beta" >b.txt
  run_precmd 0
  pure_op_after="$(jj_ops)"
  assert_eq "non-colocated jj read-only by default" "$pure_op_after" "$pure_op_before"
  assert_eq "non-colocated jj snapshotted count ~1" "${_fp[14]-}" "~1"
fi

# --- 6. Stale request ID rejection ---
# shellcheck disable=SC2154
cur_req=$_fleet_prompt_req
us=$'\x1f'
if _fleet_prompt_apply_summary "$((cur_req - 1))${us}=9${us}+9${us}!9${us}?9${us}⇡9${us}${us}${us}${us}${us}." ""; then
  printf 'FAIL [stale req]: accepted outdated request id\n' >&2
  ((fail += 1))
else
  ((pass += 1))
fi
assert_eq "stale req did not overwrite _fp[12]" "${_fp[12]-}" ""

printf 'prompt.test.bash: %d passed, %d failed\n' "$pass" "$fail"
((fail == 0))
