# shellcheck shell=bash
# Personal abbreviations; abbr.bash defines `abbr` and is sourced first.
declare -F abbr >/dev/null 2>&1 || return 0

abbr g=git gg=lazygit gs='git status -sb' gd='git diff' gl='git log --oneline --graph'
abbr gb='git branch' gw='git switch' ga='git add' gf='git fetch' gsp='git sp'
abbr jl='jj log' js='jj status' jsq='jj squash' jp='jj git push'
abbr tl='tldr --no-auto-update' em='tldr --no-auto-update emergency'
abbr fx='fnox exec --'
abbr mk='mkdir -p' sz='du -sh'
abbr e='nvim'
abbr cdd='cd ~/.config/mise' cdw='cd ~/wiki'
abbr --set-cursor gm='git commit -m "%"'
abbr --set-cursor jd='jj describe -m "%"'
