# cascade-bridge-adapter-ccda

[![compatibility](https://github.com/the-cascade-protocol/cascade-bridge-adapter-ccda/actions/workflows/validate.yml/badge.svg?branch=main)](https://github.com/the-cascade-protocol/cascade-bridge-adapter-ccda/actions/workflows/validate.yml?query=branch%3Amain)

The **Cascade Bridge Adapter** for C-CDA R2.1 XML: the package of data a
**Cascade Bridge** runs to turn a C-CDA `ClinicalDocument`, as a patient portal
hands one out, into Cascade records. Import-only.

The contract it is written against is the
[Cascade Bridge Specification](https://github.com/the-cascade-protocol/cascade-bridge-spec),
and the terms it writes are
[cascade-vocabulary](https://github.com/the-cascade-protocol/cascade-vocabulary)'s. There is
no code here: an adapter is mappings, schemas, fixtures and a manifest, and the
thing that runs it is a Bridge.

## Docs

- [The Cascade hub](https://reference.cascadeprotocol.org/): where to go for each thing, and every repository.
- [This adapter's crosswalk](https://reference.cascadeprotocol.org/adapters/ccda/): this adapter's crosswalk and what it drops.

## The source format

Read on 2026-10-07 from HL7's publications: CDA R2's schema with the SDTC extensions (HL7/CDA-core-2.0, the commit the
crate names), the C-CDA R2.1 templates as HL7's C-CDA on FHIR guide cites them (HL7/ccda-on-fhir) and HL7's two example
CCDs (HL7/C-CDA-Examples). C-CDA is HL7's, under its own licence; nothing of its text is copied here but the titles of the
templates the accounting names and of the entry and section templates the queries read, read on 2026-11-13 from HL7's
C-CDA R2.1 guide (`build.fhir.org/ig/HL7/CDA-ccda-2.1-sd`), each concept naming its page. That guide publishes a section
only by its root ending `.1`; a section's bare root has no concept. What each mapping carries is the list in
`vocab/ccda-carried.txt`, the tests and the comments of the queries in `in/sparql/`.

- **A C-CDA** is a CDA, one `ClinicalDocument` in the `urn:hl7-org:v3` namespace, whose header claims the US Realm Header
  template: a `templateId` whose `root` is `2.16.840.1.113883.10.20.22.1.1`, with an `extension` naming the template's
  version from R2 on (`2015-08-01` in R2.1). A CDA that claims none is not a C-CDA, Apple's `export_cda.xml`, a CDA of
  HealthKit samples, among them. The media type is `application/cda+xml`, which HL7 registered at IANA in 2021.
- **The envelope** is one: the document element is `ClinicalDocument`, and it is the record. A package wrapping a C-CDA,
  an IHE XDM zip among them, is not read.
- **Ids.** An `id` is an HL7 instance identifier: a `root`, an OID or a UUID, and an optional `extension`. A statement may
  carry several, alternatives for one act. `<id nullFlavor="NI"/>` says the statement has none. An id is not kept unique:
  a portal's download repeats one across statements, restates one act in two places and leaves a statement with none.
- **Codes.** A code is its `code` and its `codeSystem`, an OID. A `translation` is the same concept in another code
  system, and a portal often codes a drug or a test in its own system and gives the RxNorm or LOINC code as a
  `translation`. Epic writes a code system as `urn:oid:` and the OID, which CDA's schema refuses.
- **Timestamps.** A `ts` is `YYYYMMDDHHMMSS.UUUU[+|-ZZzz]`, digits left off the right to state less precision, and each
  is typed by the precision it states: `xsd:gYear`, `xsd:gYearMonth`, `xsd:date`, `xsd:dateTime`. A time with no second has
  no XSD form.
- **Narrative.** A section's `text` is its narrative, whose elements may carry an `ID`; an entry points into it with a
  `reference` whose `value` is `#` and that `ID`. It is not only the human-readable copy of its entries: real downloads
  put text there no entry holds (a CT report beside the result rows, an Encounters table, a pharmacy's fill history),
  and an entry's typeCode `DRIV` is no promise that it does not. CDA makes an `ID` unique within a document, but a
  portal's next download of one document may number them afresh.
- **Schema.** HL7's CDA schema with the SDTC extensions, eight files under `schema/`, `infrastructure/cda/CDA_SDTC.xsd`
  its entry point. It checks structure, data types and vocabulary domains, and no C-CDA template: Schematron is out of
  scope. A Bridge checks a `ts` against only part of its pattern
  ([cascade-bridge-rs#75](https://github.com/the-cascade-protocol/cascade-bridge-rs/issues/75)).

## Layout

```
ro-crate-metadata.json   the adapter manifest (RO-Crate 1.2)
compatibility.json       the Bridges that must pass this adapter
schema/                  HL7's CDA schema with the SDTC extensions, byte for byte
in/sparql/               the detect rule, the mappings and the findings queries
vocab/                   this adapter's own namespace: its gap scheme, the list of what it carries and concept maps
views/                   the records-layer views the comparison with cascade-cli ran
fixtures/                the test manifest, its inputs, the expected graphs, and the rows of the notes some tests hold
bench/                   the inputs a benchmark harness runs on, and what it measures on each
.github/workflows/       runs the specification's checks; no logic of its own
```

How a Bridge runs an adapter, and what the lint checks, are the specification's:
[`engine/stages.md`](https://github.com/the-cascade-protocol/cascade-bridge-spec/blob/main/engine/stages.md)
and [`adapter/validation.md`](https://github.com/the-cascade-protocol/cascade-bridge-spec/blob/main/adapter/validation.md).

## Licence

Apache-2.0 for the package. HL7's CDA schema is under the 4-clause BSD licence,
its notices intact in each file; each file's licence is in
`ro-crate-metadata.json`.

This product includes software developed by Health Level Seven.
