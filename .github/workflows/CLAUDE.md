# workflows — Agent Context

`validate.yml` and `ready.yml` pick no version and judge no report, and must not start to.
The checks live in the Cascade Bridge Specification and are published from it as
the `start` action, which picks the version of each repository when the run
starts and runs the specification's checks at it. A check that needs writing is
a change to the specification, made there; no file here names a version of it.

`adapter` and `ready-to-merge` are required status checks on `main`, matched by
name: renaming either silently drops it from the merge gate, and `ready-to-merge`
is the job of `ready.yml`, not of `validate.yml`. `rerun-when-edited` is not
required, and must not be. No job `needs:` another; a job skipped
because its dependency failed counts as passing.

`validate.yml` does not run on `edited`: `ready.yml` does, and its
`rerun-when-edited` job re-runs `validate.yml` only when the edit changed a
`Depends-On:` line or the base. Keep it a job of its own, with no checkout and no
`concurrency`.

The `adapter` job lints the package, then runs each engine `compatibility.json`
names on it and judges the report, then runs the small tests in `tests/` on the Bridge `start` placed beside the adapter.
Executing the fixtures stays a Bridge's job: nothing here compares a graph.

`perf.yml` calls the specification's `perf` action; its `perf-data` job is
the only one that holds `contents: write`, and it writes only to the `perf-data` branch.
