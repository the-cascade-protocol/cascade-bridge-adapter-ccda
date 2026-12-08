# cascade-bridge-adapter-ccda — Agent Context

The adapter for C-CDA R2.1 XML: tables, and the rules the format alone needs, built with the converter
[cascade-bridge-rs](https://github.com/the-cascade-protocol/cascade-bridge-rs) into one module.

## The rules

- **A table first; code only for what a table cannot say.** A kind of record is a table in
  `tables/`: each row a path, a predicate and a rule by name. A rule the converter's shared ones
  do not cover is Rust in `crates/adapter`, its sentence on the rule. A rule another adapter
  needs too belongs in the converter.
- **A change that carries a field adds a small test in `tests/` whose name starts with the
  field's place.** The test's expected answer is written from the rule, never from what the
  module gave. A fact is tested once: what a rule does for every row is tested under the first
  kind that uses it, and each other kind tests its own row.
- **Every gap is named in the tables and defined in `vocab/ccda-gaps.ttl`.** A row names its
  rule's gap with `gap:`; a rule that reports more than one reports each under a name of its
  own, and the row's `gaps:`, else `tables/all.yaml`'s, gives the name its gap.
  `tests/gaps.test.mjs` holds the tables and the scheme together.
- **A rule says what it reads.** A rule that does not read the whole of the value its row gives
  it names the members it reads with `reads!`: what a document holds that nothing carries is
  worked out from that, so a rule that reads a new member says so.
- **No Cascade terms are minted here.** The terms this adapter writes are
  [cascade-vocabulary](https://github.com/the-cascade-protocol/cascade-vocabulary)'s. A value
  with no term there goes in the adapter's own namespace (`vocab/`) or is reported as a
  finding; a missing term is added in that repository.
- **A record is a clinical statement, never the act wrapping it,** and its name is one of the
  vocabulary's naming rules, picked in `crates/adapter/src/naming.rs`.
- **The source schema is HL7's, byte for byte**, and the check against it is the library's:
  what it says, at the place it says it. No rule here restates the schema.
- **Every dependency is pinned exactly**, and `Cargo.lock` is committed.

## Conventions

- `sh adapter.sh check` is the whole check, and what CI runs.
- Conventional commits: `feat(adapter): ...`, `docs: ...`, `fix(tables): ...`.
- Impersonal: findings and decisions, not promises by a person.
- **Say it once.** A fact in a table, the vocabulary or the converter is linked, never restated.
- **No archaeology.** What a file used to be, and what changed in a move, is
  git's job. Not a header, not a comment.
- Every fact copied from HL7 or a sibling repository names its source and date, in
  [`SOURCES.md`](SOURCES.md) where it is a file.
