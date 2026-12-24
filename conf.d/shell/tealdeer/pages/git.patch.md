- Sign outgoing local commits using the configured SSH signing key:

`git sign`

- Sign outgoing commits and push immediately:

`git sp`

- Create and switch to a new branch:

`git switch -c {{branch}}`

- Unstage a file without discarding working-tree changes:

`git restore --staged {{path/to/file}}`

- Interactively rebase local commits with autosquash:

`git rebase -i --autosquash {{main}}`

- Inspect reference history to recover dropped or reset commits:

`git reflog`
