# workflows — Agent Context

`adapter` and `ready-to-merge` are required status checks on `main`, matched by
name: renaming either silently drops it from the merge gate, and `ready-to-merge`
is the job of `ready.yml`, not of `validate.yml`. No job `needs:` another; a job skipped
because its dependency failed counts as passing.

`validate.yml` runs `check.sh` and nothing else: a step added to the workflow and not to the
script is a check nobody can run before pushing.
