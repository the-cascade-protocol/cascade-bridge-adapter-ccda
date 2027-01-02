# Sources

Where each file copied or transcribed from HL7 or a sibling repository came from. A file under `schema/` is a
byte-for-byte copy, never edited: to change one, replace it from its source and update its row in the same commit.
A file under `vocab/` is transcribed from the source named, row for row. A file under `tests/audit/` that HL7 wrote is
a byte-for-byte copy too.

## schema/

Read on 2026-10-07. Licence: [BSD-4-Clause](https://spdx.org/licenses/BSD-4-Clause).

| File | Source | Bytes | SHA-256 |
| --- | --- | --- | --- |
| `infrastructure/cda/CDA_SDTC.xsd` | <https://github.com/HL7/CDA-core-2.0/blob/e922fc35586fd2629f0c8a021080bca9ab424e18/schema/extensions/SDTC/infrastructure/cda/CDA_SDTC.xsd> | 2439 | `d596141f0a457b7b31c1a5b4e97ae55d16bedf8c08356e644475c339263d76e7` |
| `infrastructure/cda/POCD_MT000040_SDTC.xsd` | <https://github.com/HL7/CDA-core-2.0/blob/e922fc35586fd2629f0c8a021080bca9ab424e18/schema/extensions/SDTC/infrastructure/cda/POCD_MT000040_SDTC.xsd> | 103074 | `a9d1169721efe71124f2c5f7a7d53441a2129424742336e8324f27bce80e1eaf` |
| `infrastructure/cda/SDTC.xsd` | <https://github.com/HL7/CDA-core-2.0/blob/e922fc35586fd2629f0c8a021080bca9ab424e18/schema/extensions/SDTC/infrastructure/cda/SDTC.xsd> | 20795 | `3a16dbaa0526005850eaf32f4f061ba4db63ee1f9e1267783c8f734feaf73a58` |
| `processable/coreschemas/NarrativeBlock.xsd` | <https://github.com/HL7/CDA-core-2.0/blob/e922fc35586fd2629f0c8a021080bca9ab424e18/schema/extensions/SDTC/processable/coreschemas/NarrativeBlock.xsd> | 23929 | `92a9ec2c6c00d10cd40a9afdf4d70f18c823bdec15db9e8b116cb5076d11f66e` |
| `processable/coreschemas/datatypes-base_SDTC.xsd` | <https://github.com/HL7/CDA-core-2.0/blob/e922fc35586fd2629f0c8a021080bca9ab424e18/schema/extensions/SDTC/processable/coreschemas/datatypes-base_SDTC.xsd> | 78891 | `832527e03eac5cb671880b87c9515e55c2089e8ef3fc82634e69c7337adb440f` |
| `processable/coreschemas/datatypes.xsd` | <https://github.com/HL7/CDA-core-2.0/blob/e922fc35586fd2629f0c8a021080bca9ab424e18/schema/extensions/SDTC/processable/coreschemas/datatypes.xsd> | 65795 | `0238ba379eec458d9989ff2c2d9012da2964c9d29d5177cf2d74d4c17a7a6be2` |
| `processable/coreschemas/infrastructureRoot.xsd` | <https://github.com/HL7/CDA-core-2.0/blob/e922fc35586fd2629f0c8a021080bca9ab424e18/schema/extensions/SDTC/processable/coreschemas/infrastructureRoot.xsd> | 1554 | `dff44f710386745645ffe96c1d46629062e07d4f03b82ef26e9ba180082432c9` |
| `processable/coreschemas/voc.xsd` | <https://github.com/HL7/CDA-core-2.0/blob/e922fc35586fd2629f0c8a021080bca9ab424e18/schema/extensions/SDTC/processable/coreschemas/voc.xsd> | 84321 | `63bacc8e6c0a662fe630b3377950a1bad8fa659242021a5db0d4778762ae8099` |

## vocab/

| File | Transcribed from |
| --- | --- |
| `ccda-code-systems.ttl` | <https://terminology.hl7.org/><br><https://terminology.hl7.org/CodeSystem-observation-category.html><br><https://terminology.hl7.org/CodeSystem-v2-0074.html><br><https://oid-base.com/get/2.16.840.1.113883.12.74><br><https://terminology.hl7.org/SNOMEDCT.html><br><https://github.com/HL7/UTG/blob/18bfa0662fbf6c9f6f51922e46c534b00d987848/input/sourceOfTruth/external/v3/namingSystems/v3-loinc.xml><br><https://hl7.org/fhir/R4/terminologies-systems.html><br><https://hl7.org/fhir/R4/ndc.html><br><https://github.com/the-cascade-protocol/cascade-vocabulary/issues/111><br><https://github.com/the-cascade-protocol/cascade-vocabulary/issues/104><br><https://github.com/the-cascade-protocol/cascade-vocabulary/issues/290><br><https://github.com/the-cascade-protocol/cascade-vocabulary/issues/298><br><https://oid-base.com/get/2.16.840.1.113883.6.59><br><https://terminology.hl7.org/CodeSystem-v3-AdministrativeGender.html><br><https://terminology.hl7.org/CodeSystem-v3-MaritalStatus.html><br><https://terminology.hl7.org/CodeSystem-v3-RoleCode.html><br><https://terminology.hl7.org/CodeSystem-v3-TribalEntityUS.html><br><https://terminology.hl7.org/NUCC.html><br><https://terminology.hl7.org/CodeSystem-v3-ActCode.html><br><https://terminology.hl7.org/CodeSystem-v3-ParticipationType.html><br><https://terminology.hl7.org/CodeSystem-v3-ParticipationFunction.html><br><https://terminology.hl7.org/CodeSystem-v2-0443.html><br><https://github.com/HL7/CDA-ccda-2.1/blob/6d3ed96160b45a111895da4df5510c7fad9de01f/examples/C-CDA_R2-1_CCD.xml> |
| `ccda-problem-statuses.ttl` | <https://github.com/HL7/ccda-on-fhir/blob/2ecc324bb9225a76f321b2df01e6515dec9bcc3a/input/maps/ConceptMap-CF-ProblemStatus.xml> |
| `ccda-concern-statuses.ttl` | <https://github.com/HL7/ccda-on-fhir/blob/2ecc324bb9225a76f321b2df01e6515dec9bcc3a/input/maps/ConceptMap-CF-ConditionClinicalStatus.xml><br><https://build.fhir.org/ig/HL7/CDA-ccda-2.1-sd/StructureDefinition-ProblemConcernAct.html><br>HL7's map reads `completed`, `aborted` and `suspended` as `inactive`, each `wider`. Its rows for them are left out: the template says the act's status is "the definitive indication of the status of the concern" and the problem's effectiveTime that of whether it is resolved |
| `ccda-allergy-concern-statuses.ttl` | <https://github.com/HL7/ccda-on-fhir/blob/2ecc324bb9225a76f321b2df01e6515dec9bcc3a/input/maps/ConceptMap-CF-ConditionClinicalStatus.xml> |
| `ccda-problem-categories.ttl` | <https://github.com/HL7/ccda-on-fhir/blob/2ecc324bb9225a76f321b2df01e6515dec9bcc3a/input/maps/ConceptMap-CF-ProblemCategory.xml> |
| `ccda-immunization-statuses.ttl` | <https://github.com/HL7/ccda-on-fhir/blob/2ecc324bb9225a76f321b2df01e6515dec9bcc3a/input/maps/ConceptMap-CF-ImmunizationStatus.xml><br><https://terminology.hl7.org/CodeSystem-v3-ActStatus.html><br><https://hl7.org/fhir/R4/codesystem-event-status.html><br>HL7's map reads `suspended`, `aborted` and `obsolete` as `not-done`, each `wider`, for FHIR's Immunization has no other status for them. Those rows are left out: ActStatus says of `suspended` that "actions could or have been performed against it", and of `aborted` that it was "terminated prior to the originally intended completion", so neither says that nothing was given. The three are read as its maps for other acts read them: `aborted`, and `active`, which this map has no row for, as the procedure map does, and `suspended` as the medication map does |
| `ccda-procedure-statuses.ttl` | <https://github.com/HL7/ccda-on-fhir/blob/2ecc324bb9225a76f321b2df01e6515dec9bcc3a/input/maps/ConceptMap-CF-ProcedureStatus.xml><br>HL7's map has no `nullified` row: it is added, to `entered-in-error`, as the medication and immunization maps read CDA's word<br><https://terminology.hl7.org/CodeSystem-v3-ActStatus.html><br><https://hl7.org/fhir/R4/codesystem-event-status.html><br>Nor has it rows for `held`, `new` and `suspended`. `held` and `new`, which ActStatus puts "in the preparatory stages", are `not-done`, as HL7's immunization map reads them into the same EventStatus: "The 'main' activity has not yet begun." `suspended`, "temporarily disabled", is `on-hold`, "temporarily stopped", as HL7's medication map reads it |
| `ccda-encounter-statuses.ttl` | <https://github.com/HL7/ccda-on-fhir/blob/2ecc324bb9225a76f321b2df01e6515dec9bcc3a/input/maps/ConceptMap-CF-EncounterStatus.json> |
| `ccda-allergy-statuses.ttl` | <https://github.com/HL7/ccda-on-fhir/blob/2ecc324bb9225a76f321b2df01e6515dec9bcc3a/input/maps/ConceptMap-CF-AllergyStatus.xml> |
| `ccda-allergy-intolerance-types.ttl` | <https://github.com/HL7/ccda-on-fhir/blob/2ecc324bb9225a76f321b2df01e6515dec9bcc3a/input/maps/ConceptMap-CF-AllergyIntoleranceType.xml> |
| `ccda-allergy-intolerance-categories.ttl` | <https://github.com/HL7/ccda-on-fhir/blob/2ecc324bb9225a76f321b2df01e6515dec9bcc3a/input/maps/ConceptMap-CF-AllergyIntoleranceCategory.xml> |
| `ccda-no-known-allergies.ttl` | <https://github.com/HL7/ccda-on-fhir/blob/2ecc324bb9225a76f321b2df01e6515dec9bcc3a/input/maps/ConceptMap-CF-NoKnownAllergies.xml> |
| `ccda-criticalities.ttl` | <https://github.com/HL7/ccda-on-fhir/blob/2ecc324bb9225a76f321b2df01e6515dec9bcc3a/input/maps/ConceptMap-CF-Criticality.xml> |
| `ccda-severities.ttl` | <https://github.com/HL7/ccda-on-fhir/blob/2ecc324bb9225a76f321b2df01e6515dec9bcc3a/input/maps/ConceptMap-CF-Severity.xml> |
| `ccda-administrative-genders.ttl` | <https://hl7.org/fhir/us/ccda/ConceptMap-CF-AdministrativeGender.json> |
| `ccda-medication-statuses.ttl` | <https://github.com/HL7/ccda-on-fhir/blob/2ecc324bb9225a76f321b2df01e6515dec9bcc3a/input/maps/ConceptMap-CF-MedicationStatus.xml> |
| `ccda-dispense-statuses.ttl` | <https://github.com/HL7/ccda-on-fhir/blob/2ecc324bb9225a76f321b2df01e6515dec9bcc3a/input/maps/ConceptMap-CF-MedicationStatus.xml><br>C-CDA on FHIR maps no dispense: its rows but `active`, to the same codes of FHIR R4's MedicationDispense.status (<https://hl7.org/fhir/R4/valueset-medicationdispense-status.html>) |
| `ccda-result-statuses.ttl` | <https://github.com/HL7/ccda-on-fhir/blob/2ecc324bb9225a76f321b2df01e6515dec9bcc3a/input/maps/ConceptMap-CF-ResultStatus.xml><br>HL7's map has no `nullified` row: it is added, to `entered-in-error`, as the medication and immunization maps read CDA's word |
| `ccda-report-statuses.ttl` | <https://github.com/HL7/ccda-on-fhir/blob/2ecc324bb9225a76f321b2df01e6515dec9bcc3a/input/maps/ConceptMap-CF-ResultReportStatus.xml> |
| `ccda-note-statuses.ttl` | <https://build.fhir.org/ig/HL7/CDA-ccda-2.1-sd/StructureDefinition-NoteActivity.html><br><https://hl7.org/fhir/R4/valueset-composition-status.html><br>C-CDA on FHIR maps no note status: the one row is the template's "completed indicating the note is signed and finalized" to CompositionStatus's `final` |
| `ccda-null-flavors.ttl` | <https://terminology.hl7.org/CodeSystem-v3-NullFlavor.html> |

## tests/audit/

Read on 2026-12-28. HL7's published example of a CCD, the document `tests/audit.test.mjs` reads. HL7's repository states no licence file
for it; HL7 publishes it as an implementer sample.

| File | Source | Bytes | SHA-256 |
| --- | --- | --- | --- |
| `C-CDA_R2-1_CCD.xml` | <https://github.com/HL7/CDA-ccda-2.1/blob/6d3ed96160b45a111895da4df5510c7fad9de01f/examples/C-CDA_R2-1_CCD.xml> | 153230 | `e5d6d575f2441ffad00abfc993af786e66d079b3f09fe0db01b069b77bd0c1ff` |
