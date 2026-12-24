# shellcheck shell=bash
# Personal cross-OS Bash aliases and short helpers.
# Runs after Omarchy defaults so personal shortcuts override cleanly without
# clobbering unrelated Omarchy helpers.

alias g='git'
alias gg='lazygit'
alias gs='git status -sb'
alias gd='git diff'
alias gl='git log --oneline --graph'
alias gb='git branch'
alias gw='git switch'
alias ga='git add'
alias gf='git fetch'
alias gsp='git sp'

alias jl='jj log'
alias js='jj status'
alias jsq='jj squash'
alias jp='jj git push'

alias tl='tldr --no-auto-update'
alias em='tldr --no-auto-update emergency'
alias fx='fnox exec --'
alias mk='mkdir -p'
alias sz='du -sh'
alias e='nvim'
alias cdd='cd ~/src/dotfiles'
alias cdw='cd ~/wiki'

if command -v eza >/dev/null 2>&1; then
  alias ls='eza --git --icons=auto'
  alias ll='eza -la --git --icons=auto'
  alias lt='eza --tree --git --icons=auto'
fi

if command -v bat >/dev/null 2>&1; then
  alias cat='bat'
fi

gm() {
  git commit -m "$*"
}

jd() {
  jj describe -m "$*"
}
