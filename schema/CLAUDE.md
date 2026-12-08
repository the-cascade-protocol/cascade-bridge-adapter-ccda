# schema — Agent Context

The eight XSDs here are HL7's CDA R2 schema with the SDTC extensions, from
HL7/CDA-core-2.0 `schema/extensions/SDTC/`, pinned byte for byte under the
layout HL7 publishes, so each `xs:include` and `xs:import` resolves as written.
`infrastructure/cda/CDA_SDTC.xsd` is the entry point.

They are verbatim copies under HL7's 4-clause BSD licence, notices intact. Three
files, `NarrativeBlock.xsd`, `infrastructureRoot.xsd` and `voc.xsd`, carry no
notice and are taken under the same distribution. To change one, replace it from
the commit `../SOURCES.md` names and update its row there
in the same commit.
