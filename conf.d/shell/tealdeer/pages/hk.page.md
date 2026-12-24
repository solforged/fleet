# hk

> Git hook manager and parallel linter runner configured via `hk.pkl`.
> More information: <https://hk.jdx.dev>.

- Run all checks across every file in the repository:

`hk check --all`

- Auto-format and apply fixable lints across the repository:

`hk fix --all`

- Run checks only on changed files:

`hk check`

- Validate `hk.pkl` configuration:

`hk validate`

- List available built-in linters:

`hk builtins`

- Install Git hooks for the current repository:

`hk install`
