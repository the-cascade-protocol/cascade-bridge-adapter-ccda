# workflows — Agent Context

`adapter` and `ready-to-merge` are required status checks on `main`, matched by
name: renaming either silently drops it from the merge gate, and `ready-to-merge`
is the job of `ready.yml`, not of `validate.yml`. Neither `needs:` another job; a job skipped
because its dependency failed counts as passing. `release` does need `adapter` and `build`: it
is no required check, and a commit whose check failed must get no build.

The `adapter` job runs `sh adapter.sh check` and nothing else: a step added to the workflow and
not to the check is one nobody can run before pushing. The steps are cascade-bridge-rs's, at the
commit `Cargo.toml` names: change the two together.
