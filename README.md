# cascade-bridge-adapter-ccda

[![adapter](https://github.com/the-cascade-protocol/cascade-bridge-adapter-ccda/actions/workflows/validate.yml/badge.svg?branch=main)](https://github.com/the-cascade-protocol/cascade-bridge-adapter-ccda/actions/workflows/validate.yml?query=branch%3Amain)

The **Cascade adapter** for C-CDA R2.1 XML: it turns a C-CDA `ClinicalDocument`, as a patient portal hands one out, into Cascade records. Import-only.

An adapter is tables and the rules its format alone needs, built with the converter,
[cascade-bridge-rs](https://github.com/the-cascade-protocol/cascade-bridge-rs), into one WebAssembly module:
[its crosswalk and what it drops](https://reference.cascadeprotocol.org/adapters/ccda/).

[The Cascade hub](https://reference.cascadeprotocol.org/) says where to go for each thing, and lists every repository.

## The source format

C-CDA R2.1 is HL7's, under its own licence. [`SOURCES.md`](SOURCES.md) names each file copied or transcribed from
HL7's publications and the day it was read.

- **A C-CDA** is a CDA, one `ClinicalDocument` in the `urn:hl7-org:v3` namespace, whose header claims the US Realm
  Header template, `2.16.840.1.113883.10.20.22.1.1`. A CDA that claims none is not read, and neither is a package
  wrapping a C-CDA, an IHE XDM zip among them.
- **Schema.** HL7's CDA schema with the SDTC extensions, under `schema/`, `infrastructure/cda/CDA_SDTC.xsd` its entry
  point. It checks structure, data types and vocabulary domains, and no C-CDA template: Schematron is out of scope.

- **What nothing carries.** Asked, the adapter lists each place of a document that no rule reads. Inside a record
  a place is called by the statement's kind and its names, `allergy/priorityCode`. Beside the records it is a child
  of the document element the adapter reads nothing of, `ClinicalDocument/confidentialityCode`, a place
  `beside-records` reports, or a statement of an entry that is no record and holds none, `entry/encounter`. What an
  act around a record states is in no record, and is not listed.

How an id, a code, a time and a section's narrative are read is said once, on the rule that reads it in
`crates/adapter/src/`.

## Layout

```
tables/                  a table for each kind of record: each row a path in the source, a predicate and a rule
crates/adapter/          the rules C-CDA alone needs, and which parts of a document are records
crates/cli/              the adapter as a command, for a run outside a JavaScript host
crates/wasm/             the module a JavaScript host loads, which `sh adapter.sh build` builds into dist/
schema/                  HL7's schema, byte for byte, for the check a caller may ask for
vocab/                   this adapter's own namespace: its gap scheme and its lookup tables
tests/                   the small tests, a file for each kind of record, each test naming one carried field
SOURCES.md               where each file copied or transcribed from HL7 came from
adapter.sh               runs cascade-bridge-rs's scripts on this adapter: `check`, the whole check; `build`; `pack`
```

## Licence

Apache-2.0 for the package. HL7's CDA schema is under the 4-clause BSD licence,
its notices intact in each file; [`SOURCES.md`](SOURCES.md) names each file's source.

This product includes software developed by Health Level Seven.
