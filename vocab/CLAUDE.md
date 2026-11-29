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

## A gap is a kind of problem, never an instance of one

`ccda-gaps.ttl` is the scheme the crate names as `bridge:gapScheme`, and the
only place a findings query may take a body from.

- A `skos:prefLabel` says what the source carries and that nothing carries it
  across. It names no value read from a record, no id, no date and no list: a
  value the rule fired on is the finding's `sh:value`, and which node it is
  about is the finding's selector.
- Two sentences that differ only by a value are one gap.
- Every `skos:broader` names a concept of the specification's `bridge:gapKinds`.

A body a findings query constructs is a gap of this scheme, so a findings query
and the `fixtures/findings/` files change in the same commit. A gap no query names is dead, and goes.

## The list of carried fields says what the adapter carries

`ccda-carried.txt` is the file the crate names as `bridge:carriedFields`. How a line is written and when a change
edits it: [`CONTRIBUTING.md`](../CONTRIBUTING.md#say-what-the-adapter-carries).
