- Show revision graph (default command):

`jj log`

- Fold changes from the working copy into its parent commit:

`jj squash`

- Point a bookmark at a revision and push it to Git remote:

`jj bookmark set {{main}} -r {{@}} && jj git push`

- Rebase a branch onto a new destination revision:

`jj rebase -b {{@}} -d {{main}}`

- Inspect operation history and restore the repo to a prior state:

`jj op log && jj op restore {{operation_id}}`
