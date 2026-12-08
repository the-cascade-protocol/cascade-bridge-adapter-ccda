# cascade-bridge-adapter-ccda

[![adapter](https://github.com/the-cascade-protocol/cascade-bridge-adapter-ccda/actions/workflows/validate.yml/badge.svg?branch=main)](https://github.com/the-cascade-protocol/cascade-bridge-adapter-ccda/actions/workflows/validate.yml?query=branch%3Amain)

The **Cascade adapter** for C-CDA R2.1 XML: it turns a C-CDA `ClinicalDocument`, as a patient portal hands one out, into Cascade records. Import-only.

An adapter is tables and the rules its format alone needs, built with the converter,
[cascade-bridge-rs](https://github.com/the-cascade-protocol/cascade-bridge-rs), into one WebAssembly module:
[its crosswalk and what it drops](https://reference.cascadeprotocol.org/adapters/ccda/).

## The source format

Read on 2026-10-07 from HL7's publications: CDA R2's schema with the SDTC extensions (HL7/CDA-core-2.0, the commit
[`SOURCES.md`](SOURCES.md) names), the C-CDA R2.1 templates as HL7's C-CDA on FHIR guide cites them (HL7/ccda-on-fhir) and HL7's two example
CCDs (HL7/C-CDA-Examples). C-CDA is HL7's, under its own licence; nothing of its text is copied here but the names of the
templates the list gives, the end of the address of each one's page in HL7's C-CDA R2.1 guide
(`build.fhir.org/ig/HL7/CDA-ccda-2.1-sd`), read on 2026-11-13. That guide publishes a section
only by its root ending `.1`; a section's bare root has no name. What each mapping carries is the list in
`vocab/ccda-carried.txt`, the tests and the tables in `tables/`.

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
  scope.

## Layout

```
tables/                  a table for each kind of record: each row a path in the source, a predicate and a rule
crates/adapter/          the rules C-CDA alone needs, and which parts of a document are records
crates/wasm/             the module a JavaScript host loads, and build.sh, which builds it into dist/
vectors/                 what each of this adapter's rules is given and what it must write
schema/                  HL7's schema, byte for byte, for the check a caller may ask for
vocab/                   this adapter's own namespace: its gap scheme, the list of what it carries and its lookup tables
tests/                   the small tests, a file for each kind of record, each test naming one carried field
fixtures/facts/          facts a caller supplies with a document, for the tests
SOURCES.md               where each file copied or transcribed from HL7 came from
check.sh                 the whole check: format, lints, the Rust tests, the module and the small tests
```

## Licence

Apache-2.0 for the package. HL7's CDA schema is under the 4-clause BSD licence,
its notices intact in each file; [`SOURCES.md`](SOURCES.md) names each file's source.

This product includes software developed by Health Level Seven.
