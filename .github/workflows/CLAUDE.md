# workflows — Agent Context

`validate.yml` and `ready.yml` pick no version and judge no report, and must not start to.

`adapter` and `ready-to-merge` are required status checks on `main`, matched by
name: renaming either silently drops it from the merge gate, and `ready-to-merge`
is the job of `ready.yml`, not of `validate.yml`. `rerun-when-edited` is not
required, and must not be. No job `needs:` another; a job skipped
because its dependency failed counts as passing.

`validate.yml` does not run on `edited`: `ready.yml` does, and its
`rerun-when-edited` job re-runs `validate.yml` only when the edit changed a
`Depends-On:` line or the base. Keep it a job of its own, with no checkout and no
`concurrency`.
