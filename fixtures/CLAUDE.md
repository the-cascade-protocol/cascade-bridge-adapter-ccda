# fixtures — Agent Context

The cases a Bridge's harness runs, and the inputs and expected outputs they name.
Nothing here executes; `manifest.ttl` declares the cases and the rule each is
judged by, and the crate records where every file came from.

## A copied input carries its checksum and is never edited

`.gitattributes` and `.editorconfig` keep every file under `in/`, `facts/`, `expected/` and
`findings/` from normalisation. The crate records a checksum and size for a copied input and
for nothing else under `fixtures/`: the lint recomputes it, so a copy that changed fails. A file
written here has none, because git holds it.

No input is ever edited, copied or authored: a different input is a new file under a new name.
An input is one of two kinds, and the crate says which:

- **Copied**: byte for byte from `../../conformance`, `fixtures/ccda/` at the commit the
  crate's `isBasedOn` names, under the same file name, with a `sameAs` to its blob and its
  checksum. An input without a `sameAs` is not copied, whatever its description says ("Copied and
  trimmed" is authored). None names a custodian or an author, so each fails the CDA schema, and
  its rows file says where.
- **Authored here**: written for a case the conformance corpus does not hold,
  with the date it was written, and no checksum. Each validates against the CDA schema, bar a
  malformed value a case is about.

An input is committed once. A case that needs the same bytes twice names one
file in both of its entries.

An expected graph is a Bridge's own `convert --out` output over the input beside it,
committed unedited, never written by hand, and compared as a graph, never as bytes;
each record's name in it is recomputed outside SPARQL from its inputs with
cascade-vocabulary's `tests/naming.py`.

## A case names a rows file only for a reason

A conversion writes a note beside the graph for each place the document says something
the graph cannot. A case compares notes only when it names a rows file,
`bridge:expectedFindingRows <findings/NAME.tsv>`, and it does so in exactly these cases:

- its input breaks the CDA schema on purpose, whatever else the case is about: the rows
  list the broken rules, and `inputs.py` in the specification's profile accepts the input
  only where they do;
- the case is about a note, by its name and `rdfs:comment`: a gap, something reported and
  not carried, a lookup that found nothing, a note's count or value, or that there is none;
- it is the only case that holds a note a findings query writes (a body of one query), or a
  note the accounting's entry for a source path writes with its gap, that no other kept case
  holds. A new findings query, gap or accounting entry comes with a case that holds its note:
  an input that makes it write, and a rows file. Six notes no input draws today are
  [issue 108](https://github.com/the-cascade-protocol/cascade-bridge-adapter-ccda/issues/108).

A rows file holds every note its case's conversion writes, so a mapping that gains a note
changes each rows file whose input draws that note: many for a note every document has
(`documentId` is in nearly all of them), a few for a note one construct draws. A case that
names no rows file is not touched. It still fails on a census note
(`cascade:SourcePathNotAccounted`) at a path it does not name by
`bridge:testsUnaccountedSourcePath`, a source-schema violation, an output-validation result at
`sh:Violation`, an undeclared predicate, an address that selects other than one node, and a
conversion that does not write what the accounting says is carried
(`bridge:conversionWritesWhatTheAccountingCarries`). A case about the census names its paths
and needs no file.

A rows file is a Bridge's own `convert --finding-rows` output over the input beside it,
committed unedited, one line for each note, and compared as a multiset of rows. Write it
as [`CONTRIBUTING.md`](../CONTRIBUTING.md) says, then read it: it says what the conversion
writes, not what it should. The grammar is the specification's
[`adapter/fixtures/README.md`](https://github.com/the-cascade-protocol/cascade-bridge-spec/blob/main/adapter/fixtures/README.md).
Each rows file is an entity of the crate with the media type `text/tab-separated-values`.

An identity relation names a record by its arrival's selector, the clinical
statement's XPath from the document element.

## A test shows a carried field arriving

`../vocab/ccda-carried.txt` lists what the adapter carries
([the rule](https://github.com/the-cascade-protocol/cascade-bridge-spec/blob/main/adapter/README.md#saying-what-the-adapter-carries)).
A change that makes the adapter carry a field adds its line and a test whose expected result shows the value arriving;
a change that stops carrying one removes the line.

## Checks CI cannot run

- Each `sameAs` copy is byte-identical to conformance. Compare against the
  **blobs**, never the worktree: a clone with `core.autocrlf=true` holds those
  files as CRLF, and "fixing" that would break each copy's recorded checksum.

  ```
  git -C ../../conformance show <commit>:fixtures/ccda/X.xml | cmp - in/X.xml
  ```
- Each authored input validates against `../schema/infrastructure/cda/CDA_SDTC.xsd`, bar the
  value a case is about: an input for a malformed `ID` says in the crate which it breaks.
