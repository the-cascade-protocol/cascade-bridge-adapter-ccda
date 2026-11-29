# cascade-bridge-adapter-ccda — Agent Context

The Cascade Bridge Adapter for C-CDA R2.1 XML: a package of data a **Cascade
Bridge** runs to turn a C-CDA `ClinicalDocument` into Cascade records.
Import-only. Its mapping is SPARQL queries in `in/sparql/`, which a Bridge runs
over the whole document, the one source record a C-CDA is.

The contract is the **Cascade Bridge Specification**, [cascade-bridge-spec](https://github.com/the-cascade-protocol/cascade-bridge-spec).
Dependencies point one way: an adapter knows about the specification, and the
specification knows nothing about any adapter. The scope of the first release is
[issue #1](https://github.com/the-cascade-protocol/cascade-bridge-adapter-ccda/issues/1),
the layout the README's. Do not re-derive them.

## The rules

- **No code but the small tests.** Markdown, JSON, JSON-LD, YAML, Turtle, SPARQL, XML Schema,
  and in `tests/` one `<kind>.test.mjs` per kind of record, run by `node --test` on the Node
  host's `small-tests.mjs`. An adapter is data; the thing that runs it is a Bridge. If
  something else seems to need code, it is a finding for the specification.
- **The manifest is the crate.** `ro-crate-metadata.json` has an entry for a file a Bridge
  finds by its role, a file copied from elsewhere (its source, licence and digest) and a
  dataset it declares, and for no other file. A test's files are named in
  `fixtures/manifest.ttl`.
- **A change that carries a field adds its line to `vocab/ccda-carried.txt` and a small test whose name
  starts with that line; `compatibility.json` names the engines and the runtime that must pass the
  adapter, and CI runs those.** The whole-result fixtures and how to judge them are declared as
  data in `fixtures/manifest.ttl`; a Bridge's harness executes them. A change to
  what an adapter writes that a vocabulary kit's saved output no longer matches
  needs a pull request there that saves it again, named on a `Depends-On:` line.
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

## Before pushing

CI runs the specification's lint at the version it picks when it starts;
`adapter/validation.md` there says what it checks. By hand, what
`in/CLAUDE.md`, `fixtures/CLAUDE.md` and `schema/CLAUDE.md` say CI cannot run. A commit says
which ran.

## Where a rule goes

This file holds what has to be known *before* choosing a directory to open.
Everything else belongs in a `CLAUDE.md` in the directory it governs, which loads
only when that directory is touched. Keep this file under 80 lines.

## Conventions

- Conventional commits: `feat(adapter): ...`, `docs: ...`, `fix(fixtures): ...`.
- Impersonal: findings and decisions, not promises by a person.
- **Say it once.** A fact in the crate, the vocabulary or the specification is
  linked, never restated: two statements of one contract can disagree, and have.
- **No archaeology.** What a file used to be, and what changed in a move, is
  git's job. Not a header, not a comment.
- **Why, never what.** A comment restating the line below it goes. A reason that
  belongs to a term goes in its `rdfs:comment` or `sh:description`, where it is
  machine-readable, not in a header block above it.
- Every fact copied from HL7 or a sibling repository names its source and date.
