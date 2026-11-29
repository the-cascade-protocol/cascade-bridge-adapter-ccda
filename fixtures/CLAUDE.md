# fixtures — Agent Context

The cases a Bridge's harness runs, and the inputs they name.
Nothing here executes; `manifest.ttl` declares the cases and the rule each is
judged by.

## An input is never edited

`.gitattributes` and `.editorconfig` keep every file under `in/` and `facts/` from normalisation.

No input is ever edited: a different input is a new file under a new name. An input is written here, for a case the
conformance corpus does not hold, and validates against the CDA schema, bar a malformed value a case is about. An input
is committed once. A case that needs the same bytes twice names one file in both of its entries.

Every case is an identity relation: it names a record by its arrival's selector, the clinical statement's XPath from
the document element, in two conversions, and says whether they name one record.

## A test shows a carried field arriving

A change that makes the adapter carry a field adds its line to `../vocab/ccda-carried.txt` and a test that shows the value
arriving: a small test of [`../tests/`](../tests) whose name starts with the line.
[`CONTRIBUTING.md`](../CONTRIBUTING.md#say-what-the-adapter-carries) says how. A case here holds what a small test
cannot: the identity of records across documents.

## Checks CI cannot run

- Each input validates against `../schema/infrastructure/cda/CDA_SDTC.xsd`, bar the
  value a case is about.
