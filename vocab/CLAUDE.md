# vocab — Agent Context

This adapter's own namespace, `https://ns.cascadeprotocol.org/adapter/ccda/v1-draft#`,
prefix `ccda:`. No Cascade term is minted here.

## A lookup table is a concept map, and its rows are transcribed

The form a `skos:notation` key is written in is
[`shapes/concept-map.shapes.ttl`](https://github.com/the-cascade-protocol/cascade-bridge-spec/blob/main/shapes/concept-map.shapes.ttl)'s
to say, and a failing run prints it.

- A row leads to the FHIR code as a node holding the code as its
  `skos:notation` and its FHIR code system as `skos:inScheme`, the system's
  canonical URL as an IRI: SKOS's own idiom for a code in a scheme, so no term
  of this namespace stands where the standard has one. No registry defines an
  IRI for these systems' codes, so none is made up for the node. A row is
  `skos:exactMatch` its target where it alone leads there, and `skos:broadMatch`
  where several rows of its map do or where HL7 marks the row `wider`, since
  each then means less than the target. A mapping reads both.
  The mapping writes the code alone, as the vocabulary's shapes take it.
- A code system's FHIR URI is its `cascade:codingSystemUri`, never a
  `skos:exactMatch`, which would make the system a concept.
- **A row is transcribed, never invented.** Adding one, removing one or changing
  what a code maps to changes what this adapter carries; the crate's
  `schema:isBasedOn` for the file says where the rows came from, HL7's C-CDA on
  FHIR concept maps for the statuses and HL7 Terminology for the code systems.
- **No accounting entry names a map.** A C-CDA path holds the values of every
  observation nested at that depth, a status, a severity and a reaction alike,
  so a `bridge:lookupIn` on it would report each as outside the others' maps. A
  findings query names the map instead, by the nested observation's template.

## A gap is a kind of problem, never an instance of one

`ccda-gaps.ttl` is the scheme the crate names as `bridge:gapScheme`, and the
only place a findings query may take a body from.

- A `skos:prefLabel` says what the source carries and that nothing carries it
  across. It names no value read from a record, no id, no date and no list: a
  value the rule fired on is the finding's `sh:value`, and which node it is
  about is the finding's selector.
- Two sentences that differ only by a value are one gap.
- Every `skos:broader` names a concept of the specification's `bridge:gapKinds`.

A body a findings query constructs is a gap of this scheme, so a findings query,
the `fixtures/findings/` files and `ro-crate-metadata.json` change in the same
commit. A gap nothing names at all, no query and no entry, is dead, and goes.

## The list of carried fields says what the adapter carries

`ccda-carried.txt` is the file the crate names as `bridge:carriedFields`, one line for each place the adapter carries
([the rule](https://github.com/the-cascade-protocol/cascade-bridge-spec/blob/main/adapter/README.md#saying-what-the-adapter-carries)).
A change that makes the adapter carry a field adds its line and a test whose expected result shows the value arriving;
a change that stops carrying one removes the line.

## A verdict on a path is read, never inferred from its name

The source accounting holds one `bridge:PathEntry` for each path a mapping
reads and each path the judged inputs carry. A path runs from the
`ClinicalDocument` down, each step in its namespace, and carries no position and
no section: one path holds an allergy's value and a problem's alike, so a
verdict is settled against `../in/sparql/`, and a section this release does not
map is a finding of `section-findings.rq`, not of the accounting.

- **A loss is reported where it happened.** An element whose content no predicate carries
  (`/author`, an `addr`, a `telecom`) is `bridge:noHome` and names its gap, and every path under it is
  `bridge:ignored`, held under it, unless a mapping reads it for some record. An element a note carries in
  part (the document's `id`, `code` and `effectiveTime`, a section's `text`) is `bridge:carriedInPart`; it
  names a `bridge:carriedWithLoss` gap, which an entry cannot report, so a findings query does, only where a
  loss happened. Only `effectiveTime/@value` reaches a section's note; `id` and `code` reach only the
  unstructured document's note.
- **A path a later release maps is left to it**, not given a verdict ahead of the mapping.
- **The narrative is open-ended.** A section's `text` holds any tree of
  NarrativeBlock elements, and only those the inputs carry have an entry; a
  new one is a `cascade:SourcePathNotAccounted` until it is added, as no verdict covers
  a path and all below it.
