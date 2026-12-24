# fleet-signing

> Local commits stay unsigned until push. Sign only the outgoing work you reviewed.

- Inspect outgoing commits and signature status on a tracking branch:

`git log --format='%h %G? %s' '@{upstream}..HEAD'`

- Sign outgoing commits, then verify the new tip:

`git sign && git verify-commit HEAD`

- Sign outgoing commits and push in one step:

`git sp`

- Check for a signed update on `sigil` without applying it:

`~/.local/bin/fleet-signed-pull --check-only`

- Run pre-push checks locally with `hk`:

`hk check --all`
