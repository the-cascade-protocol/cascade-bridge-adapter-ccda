# cascade-bridge-adapter-ccda — Agent Context

The contract is the **Cascade Bridge Specification**, [cascade-bridge-spec](https://github.com/the-cascade-protocol/cascade-bridge-spec).
Dependencies point one way: an adapter knows about the specification, and the
specification knows nothing about any adapter.
## The rules

- **No code but the small tests.** Markdown, JSON, JSON-LD, YAML, Turtle, SPARQL, XML Schema,
  and in `tests/` one `<kind>.test.mjs` per kind of record, run by `node --test` on the Node
  host's `small-tests.mjs`. An adapter is data; the thing that runs it is a Bridge. If
  something else seems to need code, it is a finding for the specification.
- **A change that carries a field adds its line to `vocab/ccda-carried.txt` and a small test whose name
  starts with that line; `compatibility.json` names the engines and the runtime that must pass the
  adapter, and CI runs those.**
- **No copy of the specification.** The `bridge:` vocabulary and its SHACL shapes
  live in `cascade-bridge-spec`. To change one, change it there.
- **No Cascade terms are minted here.** The terms this adapter writes are
  [cascade-vocabulary](https://github.com/the-cascade-protocol/cascade-vocabulary)'s, the
  repository the crate's `bridge:cascadeVocabularyRepository` names. A value with no term
  there goes in the adapter's own namespace (`vocab/`) or is reported as a
  finding; a missing term is added in that repository.
- **A record is a clinical statement, never the act wrapping it,** and its
  name is one of the vocabulary's naming rules, picked as
  [`in/sparql/record.rq`](in/sparql/record.rq) says; the fingerprints are this
  adapter's, defined there. The key fields and member exclusions of each class are declared once, in
  `in/sparql/document-table.rq`.

## Conventions

- Conventional commits: `feat(adapter): ...`, `docs: ...`, `fix(fixtures): ...`.
- Impersonal: findings and decisions, not promises by a person.
- **Say it once.** A fact in the crate, the vocabulary or the specification is
  linked, never restated: two statements of one contract can disagree, and have.
- **No archaeology.** What a file used to be, and what changed in a move, is
  git's job. Not a header, not a comment.
- Every fact copied from HL7 or a sibling repository names its source and date.
