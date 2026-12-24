#!/usr/bin/env bash
# shellcheck shell=bash disable=SC2016
# Tests for conf.d/shell/bash/abbr.bash and abbreviations.bash (Bash 5.0+).

set -uo pipefail

if ((BASH_VERSINFO[0] < 5)); then
  printf 'abbr.test.bash requires Bash 5.0+ (got %s)\n' "$BASH_VERSION" >&2
  exit 1
fi

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=/dev/null
source "$SCRIPT_DIR/abbr.bash"

PASS=0
FAIL=0

pass() {
  PASS=$((PASS + 1))
}

fail() {
  FAIL=$((FAIL + 1))
  printf 'FAIL: %s\n' "$1" >&2
}

assert_eq() {
  local label=$1 got=$2 want=$3
  if [[ "$got" == "$want" ]]; then
    pass
  else
    fail "$label: got [${got}] want [${want}]"
  fi
}

assert_rc() {
  local label=$1 got=$2 want=$3
  if ((got == want)); then
    pass
  else
    fail "$label: rc=$got want=$want"
  fi
}

reset_abbrs() {
  _abbr_exp=()
  _abbr_any=()
  _abbr_fn=()
  _abbr_mark=()
  _abbr_re=()
  _abbr_hot=()
  _abbr_res=()
}

# Helper: run _abbr_expand on line with cursor at optional point (default end).
# Populates EXP_LINE, EXP_POINT, EXP_RC.
run_expand() {
  READLINE_LINE=$1
  READLINE_POINT=${2:-${#1}}
  EXP_RC=0
  _abbr_expand || EXP_RC=$?
  EXP_LINE=$READLINE_LINE
  EXP_POINT=$READLINE_POINT
}

# Helper: run _abbr_expand_and_insert on line with trigger char and optional point.
run_trigger() {
  READLINE_LINE=$1
  local trig=$2
  READLINE_POINT=${3:-${#1}}
  _abbr_expand_and_insert "$trig"
  EXP_LINE=$READLINE_LINE
  EXP_POINT=$READLINE_POINT
}

# ---------------------------------------------------------------------------
# 1. CLI: add, list, query, show, erase, rename, validation
# ---------------------------------------------------------------------------
reset_abbrs

out="$(abbr -h)"
assert_rc "help rc" $? 0
if [[ "$out" == *"usage: abbr"* ]]; then
  pass
else
  fail "help usage text"
fi

abbr gs 'git status' -sb
abbr -a gd='git diff' gl='git log --oneline'
abbr -g L='| less'
abbr -c git -c hg co=checkout
abbr --set-cursor gm='git commit -m "%"'
abbr --set-cursor=HERE fz='fzf --query="HERE" --preview'

assert_eq "list sorted unique" "$(abbr -l)" $'L\nco\nfz\ngd\ngl\ngm\ngs'

abbr -q gs
assert_rc "query existing" $? 0
abbr -q co
assert_rc "query scoped existing" $? 0
abbr -q -c git co
assert_rc "query scoped -c git" $? 0
abbr -q -c svn co
assert_rc "query scoped -c svn missing" $? 1
abbr -q nope
assert_rc "query missing" $? 1

# Erase scoped vs unscoped
abbr -e -c hg co
assert_rc "erase -c hg co" $? 0
abbr -q -c hg co
assert_rc "hg co gone" $? 1
abbr -q -c git co
assert_rc "git co still exists" $? 0
abbr -e -c hg co 2>/dev/null
assert_rc "erase missing returns 1" $? 1
abbr -e 2>/dev/null
assert_rc "erase without name returns 2" $? 2

# Rename unscoped & scoped, preserving flags
abbr --rename gm gcm
assert_rc "rename gm -> gcm" $? 0
abbr -q gm
assert_rc "old name gone" $? 1
abbr -q gcm
assert_rc "new name exists" $? 0
run_expand "gcm"
assert_rc "renamed --set-cursor rc=2" "$EXP_RC" 2
assert_eq "renamed --set-cursor line" "$EXP_LINE" 'git commit -m ""'
assert_eq "renamed --set-cursor point" "$EXP_POINT" "15"

abbr --rename -c git co ch
assert_rc "rename scoped co -> ch" $? 0
abbr --rename -c git ch ch 2>/dev/null
assert_rc "rename onto existing returns 1" $? 1
abbr --rename nope bar 2>/dev/null
assert_rc "rename missing returns 1" $? 1
abbr --rename gcm "bad name" 2>/dev/null
assert_rc "rename invalid new returns 2" $? 2

# Show round-trip (including regex ordering oldest-first)
_dot_up() {
  local n=${#1} out=".."
  local i
  for ((i = 2; i < n; i += 1)); do
    out+="/.."
  done
  REPLY=$out
}
abbr -r '\.\.+' -f _dot_up -- dotdot
abbr -r '\.\.\.' -- triple 'cd ../..'
# Rename older regex and verify it keeps its earlier slot (newer still wins!)
abbr --rename dotdot dots
assert_rc "rename regex keeps order rc" $? 0
run_expand "..."
assert_eq "newer regex still beats renamed older" "$EXP_LINE" "cd ../.."

saved="$(abbr -s)"
reset_abbrs
eval "$saved"
assert_eq "round-trip show identical" "$(abbr -s)" "$saved"
run_expand "..."
assert_eq "round-trip regex priority preserved" "$EXP_LINE" "cd ../.."
run_expand "...."
assert_eq "round-trip function regex works" "$EXP_LINE" "../../.."

# Validation error cases (exit 2)
for bad_cmd in \
  "abbr 'a b' foo" \
  "abbr 'a;b' foo" \
  "abbr '=foo'" \
  "abbr 'foo='" \
  "abbr onlyname" \
  "abbr -p bogus x y" \
  "abbr -p command -c git x y" \
  "abbr --set-cursor= x y" \
  "abbr -f '' x" \
  "abbr -f _dot_up a b" \
  "abbr -r '[unclosed' x y" \
  "abbr -c 'bad cmd' x y" \
  "abbr --unknown x y" \
  "abbr -z x y"; do
  rc=0
  eval "$bad_cmd" 2>/dev/null || rc=$?
  assert_rc "invalid CLI ($bad_cmd)" "$rc" 2
done

# Nasty associative-array metacharacter keys (must never inject or fail)
reset_abbrs
_last_bang() { REPLY="echo bang"; }
abbr -f _last_bang -- '!!'
abbr "a]b[c" "bracket-ok"
abbr "a'b" "squote-ok"
abbr 'a"b' "dquote-ok"
abbr 'a$b' "dollar-ok"
run_expand '!!'
assert_eq "metachar key !!" "$EXP_LINE" "echo bang"
run_expand "a]b[c"
assert_eq "metachar key brackets" "$EXP_LINE" "bracket-ok"
run_expand 'a$b'
assert_eq "metachar key dollar" "$EXP_LINE" "dollar-ok"
# Unclosed quote keys are safely stored/queried/shown/erased, and rejected by the lexer.
abbr -q "a'b"
assert_rc "metachar key squote stored" $? 0
abbr -q 'a"b'
assert_rc "metachar key dquote stored" $? 0
run_expand "a'b"
assert_rc "unclosed squote key rejected by lexer" "$EXP_RC" 1
run_expand 'a"b'
assert_rc "unclosed dquote key rejected by lexer" "$EXP_RC" 1
abbr -e '!!' "a]b[c" "a'b" 'a"b' 'a$b'
assert_rc "erase metachar keys" $? 0
assert_eq "metachar keys all erased" "$(abbr -l)" ""

# ---------------------------------------------------------------------------
# 2. Fast-path, triggers, mid-line cursor, --set-cursor, UTF-8, functions, regex
# ---------------------------------------------------------------------------
reset_abbrs
abbr gs='git status -sb'
abbr -g L='| less'
abbr -c git co=checkout
abbr -g co=global-co
abbr --set-cursor gm='git commit -m "%"'
abbr --set-cursor=HERE nomark='echo plain'

# Fast path must NOT call _abbr_where when word is unknown
(
  # shellcheck disable=SC2329
  _abbr_where() {
    printf 'SHOULD NOT CALL _abbr_where\n' >&2
    return 99
  }
  READLINE_LINE="echo hello world"
  READLINE_POINT=${#READLINE_LINE}
  rc=0
  _abbr_expand || rc=$?
  exit "$rc"
)
assert_rc "fast-path skips _abbr_where on non-match" $? 1

# Mid-line expansion preserves trailing text and updates point
run_expand "gs && echo done" 2
assert_rc "mid-line expand rc" "$EXP_RC" 0
assert_eq "mid-line expand line" "$EXP_LINE" "git status -sb && echo done"
assert_eq "mid-line expand point" "$EXP_POINT" "14"

# Mid-word cursor does NOT expand
run_expand "gsfoo" 2
assert_rc "mid-word no expand" "$EXP_RC" 1
assert_eq "mid-word line unchanged" "$EXP_LINE" "gsfoo"

# Trigger character insertion vs --set-cursor suppression
run_trigger "gs" " "
assert_eq "space trigger expands + inserts space" "$EXP_LINE" "git status -sb "
assert_eq "space trigger point" "$EXP_POINT" "15"

run_trigger "gs" ";"
assert_eq "semicolon trigger expands + inserts ;" "$EXP_LINE" "git status -sb;"

run_trigger "gs" "|"
assert_eq "pipe trigger expands + inserts |" "$EXP_LINE" "git status -sb|"

run_trigger "gm" " "
assert_eq "--set-cursor suppresses space trigger" "$EXP_LINE" 'git commit -m ""'
assert_eq "--set-cursor point inside quotes" "$EXP_POINT" "15"

run_trigger "nomark" " "
assert_eq "--set-cursor without marker in exp inserts space" "$EXP_LINE" "echo plain "
assert_eq "--set-cursor without marker point" "$EXP_POINT" "11"

# Ctrl-Space literal space without expanding
READLINE_LINE="gs"
READLINE_POINT=2
_abbr_insert_space
assert_eq "Ctrl-Space inserts literal space" "$READLINE_LINE" "gs "
assert_eq "Ctrl-Space point" "$READLINE_POINT" "3"

# Scoped (-c git) beats global (-g) for git args, while -g wins elsewhere
run_expand "git co"
assert_eq "-c git beats -g" "$EXP_LINE" "git checkout"
run_expand "echo co"
assert_eq "-g expands for other commands" "$EXP_LINE" "echo global-co"
run_expand "co"
assert_eq "-g expands in command position" "$EXP_LINE" "global-co"

# Function abbreviation failing leaves buffer intact
_fail_fn() { return 1; }
abbr -f _fail_fn -- nope
run_expand "nope"
assert_rc "failing function abbr returns 1" "$EXP_RC" 1
assert_eq "failing function abbr preserves line" "$EXP_LINE" "nope"

# Regex scoping: command-only vs -g vs -c git
abbr -r 'fix[0-9]+' -- fixcmd 'echo fix'
abbr -g -r 'BUG-[0-9]+' -- bugref 'https://bugs.example/x'
abbr -c git -r 'pr[0-9]+' -- gitpr 'fetch origin'
run_expand "fix42"
assert_eq "cmd regex in cmd pos" "$EXP_LINE" "echo fix"
run_expand "echo fix42"
assert_rc "cmd regex rejected in arg pos" "$EXP_RC" 1
run_expand "echo BUG-9"
assert_eq "-g regex in arg pos" "$EXP_LINE" "echo https://bugs.example/x"
run_expand "git pr7"
assert_eq "-c git regex in git arg" "$EXP_LINE" "git fetch origin"
run_expand "echo pr7"
assert_rc "-c git regex rejected in echo arg" "$EXP_RC" 1

# UTF-8 multibyte text before cursor keeps READLINE_POINT character-accurate
run_expand "echo café L"
assert_rc "UTF-8 expand rc" "$EXP_RC" 0
assert_eq "UTF-8 expand line" "$EXP_LINE" "echo café | less"
assert_eq "UTF-8 expand point (chars)" "$EXP_POINT" "16"

# ---------------------------------------------------------------------------
# 3. Lexer & shell-context edge cases
# ---------------------------------------------------------------------------
reset_abbrs
abbr gs='git status -sb'
abbr -g L='| less'
abbr -c git co=checkout

# Positive command-position contexts
for ctx in \
  "gs" \
  "echo hi; gs" \
  "echo hi | gs" \
  "echo hi |& gs" \
  "echo hi && gs" \
  "echo hi || gs" \
  "echo hi & gs" \
  $'echo hi\ngs' \
  $'echo hi # comment\ngs' \
  "if gs" \
  "if true; then gs" \
  "if true; then echo a; else gs" \
  "while gs" \
  "until gs" \
  "! gs" \
  "{ gs" \
  "(gs" \
  "coproc gs" \
  "f() { gs" \
  "FOO=1 gs" \
  'A=1 B="x y" gs' \
  "arr=(a b) gs" \
  ">out gs" \
  "2>/dev/null gs" \
  "&>out gs" \
  "exec {fd}>out && gs" \
  $'cat <<EOF\nhello\nEOF\ngs' \
  $'cat <<\'EOF\'\ndoesn\'t break\nEOF\ngs' \
  $'cat <<-EOF\n\tEOF\ngs' \
  'echo $(gs' \
  'echo "$(gs' \
  'echo `gs' \
  'echo "`gs' \
  'diff <(gs' \
  'tee >(gs' \
  'arr=(a $(gs' \
  'echo $(echo hi) && gs' \
  'echo $((1 + 2)) && gs' \
  'echo "a \" b" && gs' \
  "for x in a b; do gs" \
  "for ((i=0; i<3; i++)); do gs" \
  "select x in a b; do gs" \
  'case $x in a) gs' \
  'case $x in (a|b) gs' \
  'case $x in a) echo hi;; b) gs' \
  'case $x in a) echo hi;; esac; gs' \
  "sudo gs" \
  "sudo -E gs" \
  "sudo -u root gs" \
  "sudo -iu root gs" \
  "sudo -uroot gs" \
  "sudo --user=root gs" \
  "sudo -- gs" \
  "env FOO=1 -u BAR gs" \
  "sudo env -u BAR gs" \
  "time -p gs" \
  "command -p gs" \
  "nohup gs" \
  "exec -a myname gs"; do
  run_expand "$ctx"
  want="${ctx%gs}git status -sb"
  assert_eq "cmd pos expands [$ctx]" "$EXP_LINE" "$want"
done

# Positive command-argument contexts inside substitutions & prefixes
for pair in \
  'git co::git checkout' \
  'sudo git co::sudo git checkout' \
  'sudo -u root git co::sudo -u root git checkout' \
  'echo "pre $(git co::echo "pre $(git checkout' \
  'echo "$(echo "hi" && $(git co::echo "$(echo "hi" && $(git checkout' \
  'echo hi L::echo hi | less' \
  'echo $(date) L::echo $(date) | less' \
  'echo foo\\ L::echo foo\\ | less'; do
  in_s=${pair%%::*}
  want_s=${pair#*::}
  run_expand "$in_s"
  assert_eq "arg pos expands [$in_s]" "$EXP_LINE" "$want_s"
done

# Negative contexts where `gs` (and `L`) MUST NOT expand
for neg in \
  "echo gs" \
  "echo 'gs" \
  "echo 'foo gs" \
  'echo "gs' \
  'echo "foo gs' \
  'echo "a \" gs' \
  "echo \$'foo\\'gs" \
  'echo $(echo '\''gs' \
  'echo $((gs' \
  'echo "$((gs' \
  '\gs' \
  'echo foo\ L' \
  "echo 'a)'L" \
  'echo $(echo hi)L' \
  "# gs" \
  "echo hi # gs" \
  "echo hi # L" \
  'echo $(# gs' \
  "arr=(gs" \
  "arr=(a L" \
  "echo hi >gs" \
  "echo hi > L" \
  "echo hi 2>L" \
  "echo hi &>L" \
  "cat <<L" \
  "cat <<< L" \
  $'cat <<EOF\nL' \
  $'cat <<EOF\ndoesn\'t close\ngs' \
  "sudo -u gs" \
  "sudo -iu gs" \
  "sudo -u L" \
  "env -u L" \
  "for x in L" \
  "select x in L" \
  'case $x in L' \
  'case $x in a|L' \
  'case $x in a) echo hi;; L'; do
  run_expand "$neg"
  assert_rc "must NOT expand [$neg]" "$EXP_RC" 1
  assert_eq "line untouched [$neg]" "$EXP_LINE" "$neg"
done

# Custom ABBR_PREFIXES set before sourcing is respected
custom_out="$(
  bash -c '
    declare -gA ABBR_PREFIXES=([mywrap]="x")
    source "$1"
    abbr gs="git status -sb"
    READLINE_LINE="mywrap -x foo gs"
    READLINE_POINT=${#READLINE_LINE}
    _abbr_expand
    printf "%s" "$READLINE_LINE"
  ' _ "$SCRIPT_DIR/abbr.bash"
)"
assert_eq "custom ABBR_PREFIXES respected" "$custom_out" "mywrap -x foo git status -sb"

# ---------------------------------------------------------------------------
# 4. Personal abbreviations (abbreviations.bash)
# ---------------------------------------------------------------------------
reset_abbrs
# shellcheck source=/dev/null
source "$SCRIPT_DIR/abbreviations.bash"

run_expand "cdd"
assert_eq "abbreviations: cdd" "$EXP_LINE" "cd ~/src/dotfiles"
run_expand "cdw"
assert_eq "abbreviations: cdw" "$EXP_LINE" "cd ~/wiki"
run_expand "gs"
assert_eq "abbreviations: gs" "$EXP_LINE" "git status -sb"
run_expand "fx"
assert_eq "abbreviations: fx" "$EXP_LINE" "fnox exec --"
run_expand "gm"
assert_rc "abbreviations: gm cursor rc=2" "$EXP_RC" 2
assert_eq "abbreviations: gm line" "$EXP_LINE" 'git commit -m ""'
assert_eq "abbreviations: gm point" "$EXP_POINT" "15"
run_expand "jd"
assert_rc "abbreviations: jd cursor rc=2" "$EXP_RC" 2
assert_eq "abbreviations: jd line" "$EXP_LINE" 'jj describe -m ""'
assert_eq "abbreviations: jd point" "$EXP_POINT" "16"

# ---------------------------------------------------------------------------
# 5. Bash 3.2 graceful no-op guard (when /bin/bash is < 5)
# ---------------------------------------------------------------------------
if [[ -x /bin/bash ]] && /bin/bash -c '((BASH_VERSINFO[0] < 5))' 2>/dev/null; then
  err32="$(/bin/bash -c 'source "$1" && source "$2"' _ "$SCRIPT_DIR/abbr.bash" "$SCRIPT_DIR/abbreviations.bash" 2>&1)"
  assert_rc "Bash 3.2 guard exit 0" $? 0
  assert_eq "Bash 3.2 guard zero stderr" "$err32" ""
fi

printf 'abbr.test.bash: %d passed, %d failed\n' "$PASS" "$FAIL"
((FAIL == 0))
