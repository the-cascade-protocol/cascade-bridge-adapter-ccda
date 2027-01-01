// How each field of a C-CDA allergy is carried: a test for each field that an allergy entry
// reaches, its name starting with the field's place. tests/allergy.xml is converted once; a test that needs the document to
// differ converts a copy with one place changed. Places are XPath, as `change` and `add` of
// small-tests.mjs take them, and a note's place is written relative to the allergy ("value/@code").
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { add, audit, change, convert, namesNothing, reported } from "./small-tests.mjs";

const source = readFileSync(new URL("./allergy.xml", import.meta.url), "utf8");
const at = "//entry/act/entryRelationship/observation";
const base = convert(source, { at });
const { version, record, notes } = base;
const converted = (path, value) => convert(change(source, path, value), { at });
const carried = (path, value, term) => converted(path, value).version[term];

// The elements of the sample that a test changes or removes.
const TEMPLATE = "2.16.840.1.113883.10.20.22";
const nested = (id) => `${at}/entryRelationship[observation/templateId/@root='${TEMPLATE}.${id}']`;
const STATUS = nested("4.28");
const CRITICALITY = nested("4.145");
const SEVERITY = nested("4.8");
const REACTION = nested("4.9");
const ENTITY = `${at}/participant/participantRole/playingEntity`;
const ENTRY = "/ClinicalDocument/component/structuredBody/component/section/entry";
const ACT = `${ENTRY}/act`;
const TIME = `${at}/effectiveTime`;
const TEXT = `${at}/text`;
const TRANSLATION = `${ENTITY}/code/translation`;
const CUSTODIAN_ID = "//custodian/assignedCustodian/representedCustodianOrganization/id";

// The places a test sets or removes, written once.
const ACT_STATUS = `${ACT}/statusCode/@code`;
const ACT_CODE = `${ACT}/code/@code`;
const ACT_CODE_SYSTEM = `${ACT}/code/@codeSystem`;
const ACT_TEMPLATE = `${ACT}/templateId/@root`;
const ACT_NEGATION = `${ACT}/@negationInd`;
const NEGATION = `${at}/@negationInd`;
const ID_ROOT = `${at}/id/@root`;
const ID_EXTENSION = `${at}/id/@extension`;
const OBSERVATION_STATUS = `${at}/statusCode/@code`;
const VALUE = `${at}/value/@code`;
const VALUE_SYSTEM = `${at}/value/@codeSystem`;
const ENTITY_CODE = `${ENTITY}/code/@code`;
const ENTITY_SYSTEM = `${ENTITY}/code/@codeSystem`;
const ENTITY_TEXT = `${ENTITY}/code/originalText`;
const ENTITY_NAME = `${ENTITY}/name`;
const TRANSLATION_SYSTEM = `${TRANSLATION}/@codeSystem`;
const ONSET = `${TIME}/@value`;
const LOW = `${TIME}/low/@value`;
const LOW_FLAVOR = `${TIME}/low/@nullFlavor`;
const STATUS_VALUE = `${STATUS}/observation/value/@code`;
const STATUS_SYSTEM = `${STATUS}/observation/value/@codeSystem`;
const STATUS_DISPLAY = `${STATUS}/observation/value/@displayName`;
const CRITICALITY_VALUE = `${CRITICALITY}/observation/value/@code`;
const CRITICALITY_SYSTEM = `${CRITICALITY}/observation/value/@codeSystem`;
const CRITICALITY_DISPLAY = `${CRITICALITY}/observation/value/@displayName`;
const SEVERITY_VALUE = `${SEVERITY}/observation/value/@code`;
const SEVERITY_SYSTEM = `${SEVERITY}/observation/value/@codeSystem`;
const SEVERITY_DISPLAY = `${SEVERITY}/observation/value/@displayName`;
const REACTION_VALUE = `${REACTION}/observation/value/@code`;
const REACTION_SYSTEM = `${REACTION}/observation/value/@codeSystem`;
const REACTION_SEVERITY = `${REACTION}/observation/entryRelationship/observation/value/@code`;
const REACTION_SEVERITY_SYSTEM = `${REACTION}/observation/entryRelationship/observation/value/@codeSystem`;

// A note's place, relative to the allergy.
const TYPE_NOTE = "value/@code";
const STATUS_NOTE = "entryRelationship/observation/value/@code";
const CRITICALITY_NOTE = "entryRelationship[2]/observation/value/@code";
const SEVERITY_NOTE = "entryRelationship[3]/observation/value/@code";
const REACTION_SEVERITY_NOTE = "entryRelationship[4]/observation/entryRelationship/observation/value/@code";
const REACTION_ONLY_NOTE = "entryRelationship[3]/observation/entryRelationship/observation/value/@code";
const REACTION_VALUE_NOTE = "entryRelationship[4]/observation/value";
const REACTION_TIME_NOTE = "entryRelationship[4]/observation/effectiveTime/low/@value";
const STATUS_DISPLAY_NOTE = "entryRelationship/observation/value/@displayName";
const CRITICALITY_DISPLAY_NOTE = "entryRelationship[2]/observation/value/@displayName";
const SEVERITY_DISPLAY_NOTE = "entryRelationship[3]/observation/value/@displayName";
const REACTION_ENTRY = "entryRelationship[4]/observation/entryRelationship[2]/observation/value/@code";

const VERY_BAD = { "ccda:observationValueDisplayNameNotCarried": "Very bad" };
const ALLERGY = ["cascade:AllergyOrIntolerance"];
const SOURCE_ID = "2.16.840.1.113883.19.5.99999.5";
const PATIENT_ROOT = "2.16.840.1.113883.19.5.99999.2";
const OTHER_ROOT = "2.16.840.1.113883.19.5.99999.9";
const SNOMED = "2.16.840.1.113883.6.96";
const LOINC = "2.16.840.1.113883.6.1";
const NDC = "2.16.840.1.113883.6.69";
const OTHER_SYSTEM = "2.16.840.1.113883.19.5";
const CODES = "https://ns.cascadeprotocol.org/codes";
const RXNORM_CODEINE = `${CODES}/rxnorm/2670`;
const SNOMED_CODEINE = "http://snomed.info/id/387494007";
const SNOMED_NAUSEA = "http://snomed.info/id/422587007";
const SNOMED_RASH = "http://snomed.info/id/271807003";
const NULL_FLAVORS = `${CODES}/nullflavor`;
const NULL_FLAVOR_CODES = [
  "NI", "NP", "NAV", "DER", "OTH", "UNC", "INV", "MSK", "NA",
  "UNK", "NINF", "PINF", "ASKU", "NASK", "NAVU", "QS", "TRC",
];

// Documents with one thing changed, used by several tests.
const noId = change(source, `${at}/id`, undefined);
const noStatus = change(source, STATUS, undefined);
const noOwnSeverity = change(source, SEVERITY, undefined);
const noReactionSeverity = change(source, `${REACTION}/observation/entryRelationship`, undefined);
const noLow = change(source, LOW, undefined);
const noTime = change(source, TIME, undefined);
const twoIds = add(source, at, `<id root="${OTHER_ROOT}"/>`);
const heldAct = change(noStatus, ACT_STATUS, "held");
const untemplatedAct = change(noStatus, ACT_TEMPLATE, "1.2.3");
const notConcernAct = change(untemplatedAct, ACT_CODE, "PCPR");
const unnamedId = convert(noId, { at }).record.id;
const unnamedWith = (path, value) => convert(change(noId, path, value), { at }).record.id;
const withId = (root, extension) => convert(change(change(source, ID_ROOT, root), ID_EXTENSION, extension), { at });
const withStatus = (value) => convert(change(noStatus, ACT_STATUS, value), { at }).version["cascade:clinicalStatus"];
const timeOf = (flavor) => convert(add(noTime, at, `<effectiveTime nullFlavor="${flavor}"/>`), { at });
const reasonOf = (flavor) => timeOf(flavor).absent;
const SECOND_PATIENT = `<recordTarget><patientRole><id root="2.16.840.1.113883.19.5.99999.8"/></patientRole></recordTarget>`;
const ENDED = `<high value="20200101"/>`;

// An allergen coded in one code system only, and a reaction coded in one only.
const alone = change(source, TRANSLATION, undefined);
const allergenCoded = (code, system) =>
  convert(change(change(alone, ENTITY_CODE, code), ENTITY_SYSTEM, system), { at });
const reactionCoded = (code, system) =>
  convert(change(change(source, REACTION_VALUE, code), REACTION_SYSTEM, system), { at });

// A nested observation of the sample's form, added to the allergy.
const nestedObservation = (id, value) =>
  `<entryRelationship><observation><templateId root="${TEMPLATE}.${id}"/>${value}</observation></entryRelationship>`;
const RASH = `<value xsi:type="CD" code="271807003" codeSystem="${SNOMED}" displayName="Rash"/>`;
const UNMAPPED = `<value xsi:type="CE" code="1" codeSystem="${SNOMED}"/>`;
const NAUSEA = `<value xsi:type="CD" code="422587007" codeSystem="${SNOMED}" displayName="Nausea"/>`;
const HIVES = `<value xsi:type="CD" code="247472004" codeSystem="${SNOMED}" displayName="Hives"/>`;
const WHEEZING = `<value xsi:type="CD" code="56018004" codeSystem="${SNOMED}" displayName="Wheezing"/>`;
const severityOf = (code) => nestedObservation("4.8", `<value xsi:type="CD" code="${code}" codeSystem="${SNOMED}"/>`);
const HIVES_TEXT = "Hives with severe itching";
const SNOMED_STEM = "http://snomed.info/id/";
const SNOMED_HIVES = `${SNOMED_STEM}247472004`;
const SNOMED_WHEEZING = `${SNOMED_STEM}56018004`;
const ICD10_PCS = "2.16.840.1.113883.6.4";
const ICD10_PCS_URI = "http://www.cms.gov/Medicare/Coding/ICD10";
const REACTION_TIME = `<effectiveTime><low value="200802260805-0800"/><high value="200802281205-0800"/></effectiveTime>`;
// The allergy with no Reaction Observation, to which a test adds the ones it needs.
const noReaction = change(source, REACTION, undefined);

// The reactions of a conversion, as the nodes they are, and the one that holds a manifestation text.
const reactionsOf = (made) => (made.version["cascade:reaction"] ?? []).map((id) => made.node(id));
const reactionWith = (made, text) =>
  reactionsOf(made).find((reaction) => reaction["cascade:reactionManifestationText"]?.includes(text));

// An allergy written as the conformance corpus writes it, an observation directly in the concern act.
const direct = readFileSync(new URL("./allergy-direct.xml", import.meta.url), "utf8");
const DIRECT = "//entry/act/observation";
const directHeld = convert(change(direct, ACT_STATUS, "held"), { at: DIRECT });
const directNotConcern = change(change(direct, ACT_TEMPLATE, "1.2.3"), ACT_CODE, "PCPR");

test(
  "AllergyIntoleranceObservation = 2.16.840.1.113883.10.20.22.4.7: an observation with this template is an allergy",
  () => {
    assert.deepEqual(record["rdf:type"], ALLERGY);
    const other = change(source, `${at}/templateId/@root`, `${TEMPLATE}.4.99`);
    assert.throws(() => convert(other, { at }), /no record/);
  },
);

test(
  "AllergiesAndIntolerancesSection = 2.16.840.1.113883.10.20.22.2.6.1: an allergy is a record in any section",
  () => {
    const elsewhere = change(source, "//section/templateId/@root", `${TEMPLATE}.2.5.1`);
    assert.deepEqual(convert(elsewhere, { at }).record["rdf:type"], ALLERGY);
  },
);

test(
  "AllergyConcernAct = 2.16.840.1.113883.10.20.22.4.30: an act with this template is a concern act, whatever its code",
  () => {
    const coded = convert(change(noStatus, ACT_CODE, "PCPR"), { at });
    assert.deepEqual(coded.version["cascade:clinicalStatus"], ["active"]);
    assert.equal(coded.notes[ACT_STATUS], undefined);
  },
);

test("AllergyIntoleranceObservation/id/@root is the start of the record's sourceRecordId", () => {
  assert.deepEqual(record["cascade:sourceRecordId"], [`${SOURCE_ID}:allergy-1`]);
});

test("AllergyIntoleranceObservation/id/@extension follows the root after a colon in the sourceRecordId", () => {
  assert.deepEqual(converted(ID_EXTENSION, "allergy-2").record["cascade:sourceRecordId"], [`${SOURCE_ID}:allergy-2`]);
});

test("AllergyIntoleranceObservation/id/@extension: with none, the root alone is the sourceRecordId", () => {
  assert.deepEqual(converted(ID_EXTENSION, undefined).record["cascade:sourceRecordId"], [SOURCE_ID]);
});

test("II/@root is what an id is read by: an id with no root names nothing", () => {
  assert.equal(converted(ID_ROOT, undefined).record["cascade:sourceRecordId"], undefined);
});

test("AllergyIntoleranceObservation/id/@root and /@extension are the sourceUrl, as an HL7 instance identifier", () => {
  assert.deepEqual(record["cascade:sourceUrl"], [`urn:hl7ii:${SOURCE_ID}:allergy-1`]);
});

test("AllergyIntoleranceObservation/id: the first id with a root names the record, a later one is not carried", () => {
  const named = convert(twoIds, { at }).record["cascade:sourceRecordId"];
  assert.deepEqual(named, record["cascade:sourceRecordId"]);
});

test("II/@nullFlavor: an id that is a null flavour names nothing, and the next id with a root does", () => {
  const nullFirst = change(twoIds, `${at}/id[1]/@nullFlavor`, "UNK");
  const named = convert(change(nullFirst, `${at}/id[1]/@root`, undefined), { at });
  assert.deepEqual(named.record["cascade:sourceRecordId"], [OTHER_ROOT]);
});

test(
  "AllergyIntoleranceObservation/id: another id, another record; the same id with other content, the same record",
  () => {
    assert.notEqual(converted(ID_EXTENSION, "allergy-2").record.id, record.id);
    assert.equal(converted(OBSERVATION_STATUS, "active").record.id, record.id);
  },
);

test("AllergyIntoleranceObservation/id that is another statement's id with other content has no sourceUrl", () => {
  assert.equal(withId(PATIENT_ROOT, "pat-1").record["cascade:sourceUrl"], undefined);
});

test("AllergyIntoleranceObservation/id that is another statement's id with other content is reported", () => {
  const repeated = withId(PATIENT_ROOT, "pat-1");
  assert.deepEqual(repeated.notes[""], { "ccda:entryIdRepeated": `${PATIENT_ROOT}:pat-1` });
});

test("AllergyIntoleranceObservation/id in a document whose custodian has no id: no sourceUrl", () => {
  assert.equal(converted(CUSTODIAN_ID, undefined).record["cascade:sourceUrl"], undefined);
});

test("AllergyIntoleranceObservation/id in a document whose custodian has no id: the scope is reported", () => {
  const unscoped = converted(CUSTODIAN_ID, undefined);
  assert.deepEqual(unscoped.notes[""], { "ccda:namingScopeNotStated": "AllergyIntolerance" });
});

test("AllergyIntoleranceObservation with no id has no sourceRecordId", () => {
  assert.equal(convert(noId, { at }).record["cascade:sourceRecordId"], undefined);
});

test("AllergyIntoleranceObservation with no id is not named by its severity", () => {
  assert.equal(unnamedWith(SEVERITY_VALUE, "255604002"), unnamedId);
});

test("AllergyIntoleranceObservation with no id is named by its allergen's code", () => {
  assert.notEqual(unnamedWith(ENTITY_CODE, "7980"), unnamedId);
});

test("AllergyIntoleranceObservation with no id is named by its allergen's code system", () => {
  assert.notEqual(unnamedWith(ENTITY_SYSTEM, "2.16.840.1.113883.6.96"), unnamedId);
});

test("AllergyIntoleranceObservation with no id is named by its allergen's name", () => {
  assert.notEqual(unnamedWith(ENTITY_NAME, "Codeine sulfate"), unnamedId);
});

test("AllergyIntoleranceObservation with no id is named by its type", () => {
  assert.notEqual(unnamedWith(VALUE, "414285001"), unnamedId);
});

test("AllergyIntoleranceObservation with no id is named by its negation only where it is true: a false or none keeps the name", () => {
  const without = convert(noId, { at }).record.id;
  assert.equal(convert(change(noId, NEGATION, "false"), { at }).record.id, without);
  assert.notEqual(convert(change(noId, NEGATION, "true"), { at }).record.id, without);
});
test("AllergyIntoleranceObservation with no id is named by its status", () => {
  assert.notEqual(unnamedWith(STATUS_VALUE, "73425007"), unnamedId);
});

test("AllergyIntoleranceObservation with no id is named by its negation", () => {
  assert.notEqual(unnamedWith(NEGATION, "true"), unnamedId);
});

// A negated allergy is kept. Naming an allergen, it is stated absent; naming none, it says none known, as the code C-CDA on
// FHIR's concept map CF-NoKnownAllergies maps its type to, and is not also stated absent. A negation states nothing about
// how sure anyone is: neither is a verificationStatus.
const ABSENT = ["true^^xsd:boolean"];
const statedAbsent = (read) => {
  assert.deepEqual(read["cascade:statedAbsent"], ABSENT);
  assert.equal(read["cascade:verificationStatus"], undefined);
};
const SNOMED_IRI = "http://snomed.info/id/";
const negated = change(source, NEGATION, "true");
// With no text of its own and no reaction: either can say that the type is of a real allergy.
const quiet = change(change(source, TEXT, undefined), REACTION, undefined);
const quietNegated = change(quiet, NEGATION, "true");
const noAllergen = change(quietNegated, `${at}/participant`, undefined);
// As HL7's C-CDA example of no known allergies writes its participant.
const NO_ALLERGEN = `<participant typeCode="CSM"><participantRole classCode="MANU">
    <playingEntity classCode="MMAT"><code nullFlavor="NA"/></playingEntity></participantRole></participant>`;
const noneKnown = (type) => convert(change(noAllergen, VALUE, type), { at });

test("AllergyIntoleranceObservation/@negationInd true naming an allergen is statedAbsent true, with its allergen", () => {
  const denied = convert(negated, { at }).version;
  statedAbsent(denied);
  assert.deepEqual(denied["cascade:allergenCode"], version["cascade:allergenCode"]);
  assert.deepEqual(denied["cascade:allergenName"], version["cascade:allergenName"]);
  assert.equal(denied["cascade:noneKnownCode"], undefined);
  assert.equal(version["cascade:statedAbsent"], undefined);
  assert.equal(version["cascade:verificationStatus"], undefined);
});

test("AllergyIntoleranceObservation/@negationInd true naming an allergen by a name or a text, with no code of its own, is statedAbsent", () => {
  const named = convert(change(negated, ENTITY_CODE, undefined), { at }).version;
  statedAbsent(named);
  assert.equal(named["cascade:noneKnownCode"], undefined);
  const worded = convert(change(change(negated, ENTITY_NAME, undefined), ENTITY_CODE, undefined), { at }).version;
  statedAbsent(worded);
  assert.equal(worded["cascade:noneKnownCode"], undefined);
});

test("AllergyIntoleranceObservation/@negationInd true naming no allergen is noneKnownCode, the code its type maps to, and no statedAbsent", () => {
  for (const [type, none] of [["419199007", "716186003"], ["416098002", "409137002"], ["414285001", "429625007"]]) {
    const { version: read, notes: noted } = noneKnown(type);
    assert.deepEqual(read["cascade:noneKnownCode"], [`${SNOMED_IRI}${none}`], type);
    assert.equal(read["cascade:verificationStatus"], undefined, type);
    assert.equal(read["cascade:allergenCode"], undefined, type);
    assert.equal(noted["value/@code"]?.["ccda:noKnownAllergyNotMapped"], undefined, type);
  }
});

test("AllergyIntoleranceObservation/@negationInd true naming no allergen states no reaction and no severity, and each is reported", () => {
  const worded = add(change(change(negated, TEXT, undefined), `${at}/participant`, undefined), at, NO_ALLERGEN.replace("</playingEntity>", "<name>No known drug allergies</name></playingEntity>"));
  const { version: read, notes: noted } = convert(worded, { at });
  assert.deepEqual(read["cascade:noneKnownCode"], [`${SNOMED_IRI}409137002`]);
  for (const term of ["reaction", "severityStatedForAllergy", "severityCodeStatedForAllergy", "allergenCodeInOtherSystem"]) {
    assert.equal(read[`cascade:${term}`], undefined, term);
  }
  const gap = "ccda:noneKnownAllergyDetailNotCarried";
  assert.ok(gap in (noted["entryRelationship[3]/observation"] ?? {}), "the severity is reported at its observation");
  assert.ok(gap in (noted["entryRelationship[4]/observation"] ?? {}), "the reaction is reported at its observation");
  const denied = convert(negated, { at });
  assert.equal(denied.version["cascade:reaction"].length, 1);
  assert.deepEqual(denied.version["cascade:severityStatedForAllergy"], ["severe"]);
  assert.equal(gap in (denied.notes["entryRelationship[4]/observation"] ?? {}), false);
});

test("AllergyIntoleranceObservation/@negationInd true with an allergen of a nullFlavor alone names none: noneKnownCode", () => {
  const read = convert(add(noAllergen, at, NO_ALLERGEN), { at }).version;
  assert.deepEqual(read["cascade:noneKnownCode"], [`${SNOMED_IRI}409137002`]);
  assert.equal(read["cascade:allergenCode"], undefined);
});

const unnamed = change(change(change(quietNegated, ENTITY_NAME, undefined), ENTITY_CODE, undefined), ENTITY_TEXT, undefined);
const codeless = change(change(change(quietNegated, ENTITY_NAME, undefined), `${ENTITY}/code`, undefined), ACT_STATUS, "active");
const entity = (inside) => add(codeless, ENTITY, inside);

test("AllergyIntoleranceObservation/@negationInd true with a name under a nullFlavor keeps it, statedAbsent, never none known", () => {
  for (const code of ['<code nullFlavor="OTH" displayName="Penicillin"/>', '<code nullFlavor="OTH"><originalText>Penicillin</originalText></code>']) {
    const read = convert(entity(code), { at }).version;
    statedAbsent(read);
    assert.deepEqual(read["cascade:allergenName"], ["Penicillin"], code);
    assert.equal(read["cascade:noneKnownCode"], undefined, code);
  }
});

test("AllergyIntoleranceObservation/@negationInd true whose words name nothing, or say no known, is noneKnownCode", () => {
  for (const inside of [
    '<code nullFlavor="UNK"/><name>Unknown</name>',
    '<code nullFlavor="UNK"><originalText>asked but unknown</originalText></code>',
    '<code nullFlavor="NI" displayName="No Information"/>',
    '<code code="UNK" codeSystem="2.16.840.1.113883.5.1008" displayName="Unknown"/>',
    '<code nullFlavor="NA"><originalText>No Known Allergies</originalText></code>',
    '<code nullFlavor="NA"/><name>no known drug allergies</name>',
  ]) {
    const read = convert(entity(inside), { at }).version;
    assert.deepEqual(read["cascade:noneKnownCode"], [`${SNOMED_IRI}409137002`], inside);
    assert.equal(read["cascade:statedAbsent"], undefined, inside);
    assert.equal(read["cascade:allergenName"], undefined, inside);
  }
});

// C-CDA on FHIR's map leaves these types out: "Best practices from CDA are not to have this as the negated value".
// It does not say what such a one means, so the adapter reads it as the others, of the kind the type names, and reports the type.
test("AllergyIntoleranceObservation/@negationInd true naming no allergen, of a type CF-NoKnownAllergies leaves unmapped, or of none, is noneKnownCode of that kind, the type reported", () => {
  const unmapped = "ccda:noKnownAllergyNotMapped";
  const typeless = change(change(noAllergen, VALUE, undefined), `${at}/value/@displayName`, undefined);
  for (const [type, none] of [["235719002", "429625007"], ["418038007", "716186003"], ["419511003", "409137002"], ["418471000", "429625007"], ["420134006", "716186003"], ["59037007", "409137002"]]) {
    const document = change(change(noAllergen, `${at}/value/@displayName`, undefined), VALUE, type);
    const { version: read, notes: noted } = convert(document, { at });
    assert.deepEqual(read["cascade:noneKnownCode"], [`${SNOMED_IRI}${none}`], type);
    assert.equal(read["cascade:statedAbsent"], undefined, type);
    assert.equal(noted["value/@code"][unmapped], type);
  }
  for (const [document, none] of [
    [change(noAllergen, VALUE_SYSTEM, "1.2.3"), "409137002"], // "Drug allergy"
    [typeless, "716186003"],
    [change(noAllergen, `${at}/value`, undefined), "716186003"],
    [add(change(noAllergen, `${at}/value`, undefined), at, '<value xsi:type="CD" nullFlavor="UNK"/>'), "716186003"],
  ]) {
    assert.deepEqual(convert(document, { at }).version["cascade:noneKnownCode"], [`${SNOMED_IRI}${none}`]);
    assert.equal(audit(document).findings.filter(({ gap }) => gap === unmapped).length, 1);
  }
});

test("AllergyIntoleranceObservation/@negationInd true saying no known allergies in words, of a type with no such code, is noneKnownCode 716186003, the type reported", () => {
  const worded = add(codeless, ENTITY, '<code nullFlavor="NA"/><name>No known allergies</name>');
  const typed = convert(change(worded, VALUE, "418038007"), { at });
  assert.deepEqual(typed.version["cascade:noneKnownCode"], [`${SNOMED_IRI}716186003`]);
  assert.equal(typed.notes["value/@code"]["ccda:noKnownAllergyNotMapped"], "418038007");
  const untyped = convert(change(worded, `${at}/value`, undefined), { at });
  assert.deepEqual(untyped.version["cascade:noneKnownCode"], [`${SNOMED_IRI}716186003`]);
});

test("AllergyIntoleranceObservation/playingEntity/code/translation/@code alone naming the allergen is statedAbsent with that allergen, never none known", () => {
  const onlyTranslated = change(change(change(negated, ENTITY_CODE, undefined), ENTITY_NAME, undefined), `${ENTITY}/code/originalText`, undefined);
  const named = convert(onlyTranslated, { at }).version;
  statedAbsent(named);
  assert.equal(named["cascade:noneKnownCode"], undefined);
  assert.ok(named["cascade:allergenCode"].includes(`${SNOMED_IRI}387494007`));
});

test("AllergyIntoleranceObservation/@negationInd true with an allergen text that only references the narrative names it where the reference reads", () => {
  const onlyText = change(change(change(change(quietNegated, ENTITY_NAME, undefined), TRANSLATION, undefined), ENTITY_CODE, undefined), `${ENTITY}/code/@displayName`, undefined);
  const referenced = (anchor) =>
    add(change(onlyText, ENTITY_TEXT, undefined), `${ENTITY}/code`, `<originalText><reference value="${anchor}"/></originalText>`);
  statedAbsent(convert(referenced("#reaction1"), { at }).version);
  assert.deepEqual(convert(referenced("#nowhere"), { at }).version["cascade:noneKnownCode"], [`${SNOMED_IRI}409137002`]);
});

test("AllergyIntoleranceObservation/@negationInd not true, from any hand, is no negation: a plain allergy", () => {
  for (const value of ["false", "1", "TRUE", ""]) {
    const read = convert(change(noAllergen, NEGATION, value), { at }).version;
    assert.equal(read["cascade:verificationStatus"], undefined, value);
    assert.equal(read["cascade:noneKnownCode"], undefined, value);
  }
  assert.equal(converted(ACT_NEGATION, "true").version["cascade:verificationStatus"], undefined);
  assert.equal(converted(`${REACTION}/observation/@negationInd`, "true").version["cascade:statedAbsent"], undefined);
  assert.equal(converted(`${at}/@nullFlavor`, "NI").version["cascade:verificationStatus"], undefined);
});

test("AllergyIntoleranceObservation/@negationInd true, of an observation directly in the act, is statedAbsent", () => {
  const denied = convert(change(direct, `${DIRECT}/@negationInd`, "true"), { at: DIRECT }).version;
  statedAbsent(denied);
  const none = convert(change(change(direct, `${DIRECT}/@negationInd`, "true"), `${DIRECT}/participant`, undefined), { at: DIRECT });
  assert.deepEqual(none.version["cascade:noneKnownCode"], [`${SNOMED_IRI}409137002`]);
});

const LOCAL = `code="NKA" codeSystem="1.2.3.4"`;

test("AllergyIntoleranceObservation/@negationInd true with a local code and a general none-known phrase is noneKnownCode, never an allergen", () => {
  for (const phrase of [
    "No Known Allergies", "no known allergy", "No known drug allergies", "No Known Medication Allergy",
    "No known food allergies", "No known environmental allergy.",
  ]) {
    const { version: read, notes: noted } = convert(entity(`<code ${LOCAL} displayName="${phrase}"/>`), { at });
    const none = /food/.test(phrase) ? "429625007" : /environmental/.test(phrase) ? "428607008" : "409137002";
    assert.deepEqual(read["cascade:noneKnownCode"], [`${SNOMED_IRI}${none}`], phrase);
    for (const term of ["statedAbsent", "allergenName", "allergenCode", "allergenCodeInOtherSystem"]) {
      assert.equal(read[`cascade:${term}`], undefined, `${phrase} ${term}`);
    }
    assert.ok(JSON.stringify(noted).includes("ccda:noneKnownAllergyDetailNotCarried"), phrase);
  }
});

// The words name the kind: a none-known phrase of a kind is that kind's code, whatever the type says, and a type of another
// kind is reported. A broader type, of a substance, is no other kind.
test("AllergyIntoleranceObservation/@negationInd true with a none-known phrase of a kind is that kind's code, not the type's", () => {
  const said = (type, ...phrases) => {
    const [first, second] = phrases;
    const inside = `<code nullFlavor="NA">${second ? `<originalText>${second}</originalText>` : ""}</code><name>${first}</name>`;
    return convert(change(entity(inside), VALUE, type), { at });
  };
  for (const [type, phrases, none, other] of [
    ["416098002", ["No known food allergies"], ["429625007"], true],
    ["59037007", ["No known food allergies"], ["429625007"], true],
    ["414285001", ["No known drug allergies"], ["409137002"], true],
    ["419199007", ["No known drug allergies"], ["409137002"], false],
    ["416098002", ["No known medication allergies"], ["409137002"], false],
    ["416098002", ["No known allergies"], ["409137002"], false],
    ["416098002", ["No known allergies", "No known food allergies"], ["429625007"], true],
    ["416098002", ["No known drug allergies", "No known food allergies"], ["409137002", "429625007"], false],
  ]) {
    const { version: read, notes: noted } = said(type, ...phrases);
    const told = `${type} ${phrases}`;
    assert.deepEqual(read["cascade:noneKnownCode"], none.map((code) => `${SNOMED_IRI}${code}`), told);
    assert.equal(noted["value/@code"]?.["ccda:noKnownAllergyTypeNotTheWords"], other ? type : undefined, told);
    assert.equal(noted["value/@code"]?.["ccda:noKnownAllergyNotMapped"], undefined, told);
  }
});

test("tables/allergy.yaml lists the allergen code systems that allergy.rs copies", () => {
  const text = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
  const row = text("../tables/allergy.yaml").split("rule: allergen-codes")[1];
  const listed = /systems: "([^"]*)"/.exec(row)[1].split(" ");
  const copied = /const ALLERGEN_SYSTEMS[^=]*= \[([^\]]*)\]/.exec(text("../crates/adapter/src/allergy.rs"))[1];
  assert.deepEqual([...copied.matchAll(/"([^"]+)"/g)].map((one) => one[1]), listed);
});

test("AllergyIntoleranceObservation/@negationInd true with a local code and words that name a substance keeps the allergen", () => {
  const read = convert(entity(`<code ${LOCAL} displayName="Penicillin"/>`), { at }).version;
  statedAbsent(read);
  assert.deepEqual(read["cascade:allergenName"], ["Penicillin"]);
  assert.equal(read["cascade:noneKnownCode"], undefined);
});

const NOT_NAMED = "ccda:allergenNotNamed";
const DENIES = "No known penicillin allergy";

test("AllergyIntoleranceObservation/@negationInd true whose words deny the thing is stated absent by another name of the same element, else by its code, else by its words", () => {
  const PENICILLIN = `code="764146007" codeSystem="${SNOMED}"`;
  for (const [inside, name, code] of [
    [`<code ${PENICILLIN} displayName="Penicillin"><originalText>${DENIES}</originalText></code>`, ["Penicillin"], [`${SNOMED_IRI}764146007`]],
    [`<code ${PENICILLIN} displayName="Penicillin"/><name>${DENIES}</name>`, ["Penicillin"], [`${SNOMED_IRI}764146007`]],
    [`<code ${PENICILLIN} displayName="${DENIES}"><translation displayName="Penicillin"/></code>`, ["Penicillin"], [`${SNOMED_IRI}764146007`]],
    [`<code ${PENICILLIN}/><name>${DENIES}</name>`, undefined, [`${SNOMED_IRI}764146007`]],
    [`<code nullFlavor="NA"/><name>${DENIES}</name>`, [DENIES], undefined],
    [`<code nullFlavor="OTH"><translation displayName="${DENIES}"/></code>`, [DENIES], undefined],
  ]) {
    const document = entity(inside);
    const read = convert(document, { at }).version;
    statedAbsent(read);
    assert.deepEqual(read["cascade:allergenName"], name, inside);
    assert.deepEqual(read["cascade:allergenCode"], code, inside);
    assert.deepEqual(reported(document, NOT_NAMED), [DENIES], inside);
  }
  const local = convert(entity(`<code ${LOCAL} displayName="${DENIES}"/>`), { at }).version;
  statedAbsent(local);
  assert.equal(local["cascade:allergenName"], undefined);
  assert.equal(local["cascade:allergenCodeInOtherSystem"].length, 1);
});

test("AllergyIntoleranceObservation/value whose words deny the thing, denied, is stated absent by its displayName, else by its code", () => {
  const value = (display) => add(change(noAllergen, `${at}/value`, undefined), at,
    `<value xsi:type="CD" code="91936005" codeSystem="${SNOMED}"${display}><originalText>${DENIES}</originalText></value>`);
  for (const [display, name] of [[' displayName="Allergy to penicillin"', ["Allergy to penicillin"]], ["", undefined]]) {
    const read = convert(value(display), { at }).version;
    statedAbsent(read);
    assert.deepEqual(read["cascade:allergenName"], name, display);
    assert.deepEqual(read["cascade:allergenCode"], [`${SNOMED_IRI}91936005`]);
    assert.deepEqual(reported(value(display), NOT_NAMED), [DENIES]);
  }
});

test("AllergyIntoleranceObservation/@negationInd true keeps its words as its name where the name left in their place does not hold the thing they deny, or is itself a negative", () => {
  for (const [display, other] of [
    ["Amoxicillin", "Penicillin"],
    ["Beta-lactam antibacterial"],
    ["Penicillin allergy excluded"],
    ["Penicillin allergy not present"],
  ]) {
    const translation = other === undefined ? "" : `<translation displayName="${other}"/>`;
    const inside = `code="764146007" codeSystem="${SNOMED}" displayName="${display}"><originalText>${DENIES}</originalText>${translation}`;
    for (const document of [
      entity(`<code ${inside}</code>`),
      add(change(noAllergen, `${at}/value`, undefined), at, `<value xsi:type="CD" ${inside}</value>`),
    ]) {
      const read = convert(document, { at }).version;
      statedAbsent(read);
      assert.deepEqual(read["cascade:allergenName"], [DENIES], display);
      assert.deepEqual(read["cascade:allergenCode"], [`${SNOMED_IRI}764146007`], display);
      assert.deepEqual(reported(document, NOT_NAMED), [], display);
    }
  }
});

test("AllergyIntoleranceObservation/@negationInd true whose words say more than a denial keeps them in full as its name", () => {
  for (const words of [
    "No penicillin - anaphylaxis",
    "Not to be given penicillin: anaphylaxis",
    "No known penicillin allergy, but amoxicillin caused hives",
    "No known penicillin allergy, but amoxicillin causes an allergy",
    "No alergico a penicilina",
  ]) {
    for (const display of [' displayName="Penicillin"', ""]) {
      const document = entity(`<code code="764146007" codeSystem="${SNOMED}"${display}><originalText>${words}</originalText></code>`);
      const read = convert(document, { at }).version;
      statedAbsent(read);
      assert.deepEqual(read["cascade:allergenName"], [words], display);
      assert.deepEqual(read["cascade:allergenCode"], [`${SNOMED_IRI}764146007`]);
      assert.deepEqual(reported(document, NOT_NAMED), [], words);
    }
  }
});

test("AllergyIntoleranceObservation whose words begin with a denial and that is not denied keeps them as its name", () => {
  const read = convert(change(entity(`<code ${LOCAL} displayName="${DENIES}"/>`), NEGATION, undefined), { at }).version;
  assert.equal(read["cascade:statedAbsent"], undefined);
  assert.deepEqual(read["cascade:allergenName"], [DENIES]);
});

// C-CDA puts the cause in a participant; a causative agent in a qualifier is read only where no participant names one.
test("AllergyIntoleranceObservation: a causative agent of a qualifier is named by its words, never by its code or by None, and keeps its code", () => {
  const CODE = `code="764146007" codeSystem="${SNOMED}"`;
  const IRI = [`${SNOMED_IRI}764146007`];
  const agent = (value) => `<qualifier><name code="246075003" codeSystem="${SNOMED}" displayName="Causative agent"/>${value}</qualifier>`;
  for (const [value, name, code, held] of [
    [`<value ${CODE} displayName="Penicillin"/>`, ["Penicillin"], undefined, []],
    [`<value ${CODE}><originalText>Penicillin</originalText></value>`, ["Penicillin"], undefined, []],
    [`<value ${CODE}><translation displayName="Penicillin"/></value>`, ["Penicillin"], undefined, []],
    [`<value ${CODE}/>`, undefined, IRI, ["764146007"]],
    [`<value ${CODE} displayName="764146007"/>`, undefined, IRI, ["764146007"]],
    [`<value ${CODE} displayName="None"/>`, undefined, IRI, ["None"]],
    ['<value nullFlavor="OTH" displayName="None"/>', undefined, undefined, ["None"]],
    ["", undefined, undefined, ["Causative agent"]],
  ]) {
    for (const denied of [undefined, "true"]) {
      const document = add(change(noAllergen, NEGATION, denied), `${at}/value`, agent(value));
      const read = convert(document, { at }).version;
      assert.deepEqual(read["cascade:statedAbsent"], denied && ["true^^xsd:boolean"], value);
      assert.equal(read["cascade:noneKnownCode"], undefined, value);
      // A record stated absent has to say of what: with no name and no code it keeps the words it has.
      assert.deepEqual(read["cascade:allergenName"], name ?? (denied && !code ? held : undefined), value);
      assert.deepEqual(read["cascade:allergenCode"], code, value);
      assert.deepEqual(reported(document, NOT_NAMED), held, value);
    }
  }
});

test("AllergyIntoleranceObservation/@negationInd true with a name only in a translation, under a nullFlavor, keeps it", () => {
  for (const code of [
    '<code nullFlavor="OTH"><translation displayName="Penicillin"/></code>',
    '<code nullFlavor="OTH"><translation><originalText>Penicillin</originalText></translation></code>',
    '<code nullFlavor="OTH" displayName="Other"><translation displayName="Penicillin"/></code>',
  ]) {
    const read = convert(entity(code), { at }).version;
    statedAbsent(read);
    assert.deepEqual(read["cascade:allergenName"], ["Penicillin"], code);
  }
});

test("AllergyIntoleranceObservation/@negationInd true naming an allergen only by what the record cannot write makes no record", () => {
  for (const inside of [
    `<code code="1" codeSystem="${NDC}"/>`,
    '<code code="X"/>',
    '<code nullFlavor="NA"><translation code="1" codeSystem="2.16.840.1.113883.6.69"/></code>',
  ]) {
    namesNothing(entity(inside), at);
  }
});

// A code that itself says none is known: C-CDA's guidance allows it. Negated, no standard says what the two say together.
const NO_KNOWN = ["716186003", "160244002", "409137002", "429625007", "428607008", "1003774007"];
const coded = (code, document = source) => change(change(change(document, ENTITY_CODE, code), ENTITY_SYSTEM, SNOMED), TRANSLATION, undefined);
const concept = (code) => change(change(change(coded(code, quiet), ENTITY_NAME, undefined), ENTITY_TEXT, undefined), `${ENTITY}/code/@displayName`, "No known allergy");
const valued = (code) => change(change(change(quiet, `${at}/participant`, undefined), VALUE, code), `${at}/value/@displayName`, "No known allergies (situation)");

test("AllergyIntoleranceObservation with a code that says none is known, of its allergen or its value, is that noneKnownCode, no allergen", () => {
  for (const code of NO_KNOWN) {
    for (const document of [concept(code), valued(code)]) {
      const { version: read, notes: noted } = convert(document, { at });
      assert.deepEqual(read["cascade:noneKnownCode"], [`${SNOMED_IRI}${code}`], code);
      for (const term of ["allergenCode", "allergenName", "statedAbsent", "verificationStatus", "reaction"]) {
        assert.equal(read[`cascade:${term}`], undefined, `${code} ${term}`);
      }
      assert.ok(Object.values(noted).some((here) => "ccda:noneKnownAllergyDetailNotCarried" in here), code);
      assert.equal("ccda:allergyTypeNotMapped" in (noted["value/@code"] ?? {}), false, code);
    }
  }
});

test("AllergyIntoleranceObservation with a code that says none is known beside an allergen keeps the allergen, and is not none known", () => {
  const codeine = source.match(/<participant[\s\S]*?<\/participant>/)[0];
  for (const document of [add(concept("716186003"), at, codeine), change(change(source, `${TRANSLATION}/@code`, "1003774007"), TRANSLATION_SYSTEM, SNOMED), change(source, VALUE, "716186003")]) {
    const read = convert(document, { at }).version;
    assert.equal(read["cascade:noneKnownCode"], undefined);
    assert.ok(read["cascade:allergenCode"].includes(RXNORM_CODEINE));
  }
});

test("AllergyIntoleranceObservation with a code that says none is known and words that say another thing is not none known: words and reaction are kept, the disagreement reported", () => {
  const disagree = "ccda:noneKnownCodeBesideOtherWords";
  const drug = convert(coded("716186003"), { at });
  assert.equal(drug.version["cascade:noneKnownCode"], undefined);
  assert.deepEqual(drug.version["cascade:allergenName"], version["cascade:allergenName"]);
  assert.equal(drug.version["cascade:reaction"].length, 1);
  assert.ok(drug.notes[""][disagree].includes("Codeine"));
  const worded = (text, document = concept("716186003")) => convert(add(document, `${ENTITY}/code`, `<originalText>${text}</originalText>`), { at });
  for (const text of ["Penicillin", "No known allergies except penicillin", "NKA except penicillin"]) {
    const read = worded(text);
    assert.equal(read.version["cascade:noneKnownCode"], undefined, text);
    assert.deepEqual(read.version["cascade:allergenName"], [text]);
    assert.equal(read.notes[""][disagree], text);
  }
  assert.deepEqual(worded("No known allergies").version["cascade:noneKnownCode"], [`${SNOMED_IRI}716186003`]);
  const value = convert(add(valued("716186003"), `${at}/value`, "<originalText>Penicillin</originalText>"), { at });
  assert.equal(value.version["cascade:noneKnownCode"], undefined);
  assert.deepEqual(value.version["cascade:allergenName"], ["Penicillin"]);
  assert.equal(value.notes[""][disagree], "Penicillin");
  assert.equal(value.notes["value/@code"][disagree], "716186003");
});

test("AllergyIntoleranceObservation/@negationInd true of a type whose text or translation names an allergen is that allergy statedAbsent, never none known, and is reported", () => {
  for (const [inside, term, held] of [["<originalText>Penicillin allergy</originalText>", "allergenName", "Penicillin allergy"], ['<translation code="Z88.0" codeSystem="2.16.840.1.113883.6.90"/>', "allergenCode", "Z88.0"]]) {
    const read = convert(add(noAllergen, `${at}/value`, inside), { at });
    statedAbsent(read.version);
    assert.ok(read.version[`cascade:${term}`][0].endsWith(held), inside);
    assert.equal(read.version["cascade:noneKnownCode"], undefined, inside);
    assert.equal(read.notes[""]["ccda:noneKnownCodeBesideOtherWords"], held, inside);
  }
  for (const text of ["Drug allergy", "No known drug allergies"]) {
    assert.deepEqual(convert(add(noAllergen, `${at}/value`, `<originalText>${text}</originalText>`), { at }).version["cascade:noneKnownCode"], [`${SNOMED_IRI}409137002`]);
  }
});

test("AllergyIntoleranceObservation/@negationInd true with a code that says none is known makes no record, and is reported", () => {
  for (const code of NO_KNOWN) {
    for (const document of [concept(code), valued(code)]) {
      const denied = change(document, NEGATION, "true");
      namesNothing(denied, at);
      assert.deepEqual(reported(denied, "ccda:negatedEntryNamesNothing"), [code]);
    }
  }
});

test("AllergyIntoleranceObservation/@negationInd true with a no-known value and a real allergen is statedAbsent, the allergen kept", () => {
  const both = convert(change(negated, VALUE, "716186003"), { at }).version;
  statedAbsent(both);
  assert.equal(both["cascade:noneKnownCode"], undefined);
  assert.deepEqual(both["cascade:allergenCode"], version["cascade:allergenCode"]);
});

// CF-allergies maps the earliest author/time to recordedDate, and recommends the concern act's where only it states one.
const author = (time) => `<author><time value="${time}"/><assignedAuthor><id root="1.2.3"/></assignedAuthor></author>`;
const recorded = (document) => convert(document, { at }).version["cascade:recordedDate"];

test("AllergyIntoleranceObservation/author/time is recordedDate, the earliest, whatever the document order", () => {
  const two = add(add(source, at, author("20200301")), at, author("201907"));
  assert.deepEqual(recorded(two), ["2019-07^^xsd:gYearMonth"]);
});

test("AllergyConcernAct/author/time is recordedDate only where the observation states no author", () => {
  const concern = add(source, ACT, author("20180505"));
  assert.deepEqual(recorded(concern), ["2018-05-05^^xsd:date"]);
  assert.deepEqual(recorded(add(concern, at, author("20200301"))), ["2020-03-01^^xsd:date"]);
  assert.equal(recorded(source), undefined);
});

test("AllergyIntoleranceObservation/@negationInd true states its negation as the plain booleans only: a hostile literal is text", () => {
  const hostile = 'true"^^<http://www.w3.org/2001/XMLSchema#boolean> . <urn:x:a> <urn:x:b> "c';
  const read = convert(change(source, NEGATION, hostile), { at }).version;
  assert.equal(read["cascade:verificationStatus"], undefined);
  const worded = add(codeless, ENTITY, '<code nullFlavor="NA"/><name>No known allergies</name>');
  const odd = convert(change(worded, VALUE, '416098002"^^<urn:x> . <urn:x:a> <urn:x:b> "c'), { at });
  assert.equal(odd.version["cascade:verificationStatus"], undefined);
  assert.deepEqual(odd.version["cascade:noneKnownCode"], [`${SNOMED_IRI}716186003`]);
  assert.equal(odd.notes["value/@code"]["ccda:noKnownAllergyNotMapped"], '416098002"^^<urn:x> . <urn:x:a> <urn:x:b> "c');
});

test("AllergyIntoleranceObservation/text is narrativeText: the narrative the text references", () => {
  assert.deepEqual(version["cascade:narrativeText"], ["Codeine\nNausea\nSevere"]);
});

test(
  "AllergyIntoleranceObservation/text written in the element, with no reference, is narrativeText as written",
  () => {
    assert.deepEqual(carried(TEXT, "Allergic to codeine", "cascade:narrativeText"), ["Allergic to codeine"]);
  },
);

test("AllergyIntoleranceObservation/text that is blank is not carried", () => {
  assert.equal(carried(TEXT, "  ", "cascade:narrativeText"), undefined);
});

test("AllergyIntoleranceObservation/value/@code is allergyType, through the concept map", () => {
  assert.deepEqual(version["cascade:allergyType"], ["allergy"]);
  assert.equal(notes[TYPE_NOTE], undefined);
});

test("AllergyIntoleranceObservation/value/@code is allergyCategory, through the concept map", () => {
  assert.deepEqual(version["cascade:allergyCategory"], ["medication"]);
});

test("AllergyIntoleranceObservation/value/@code of a food allergy is allergyType allergy, category food", () => {
  const food = converted(VALUE, "414285001").version;
  assert.deepEqual(food["cascade:allergyType"], ["allergy"]);
  assert.deepEqual(food["cascade:allergyCategory"], ["food"]);
});

test("AllergyIntoleranceObservation/participant/participantRole/playingEntity/code of CVX in HL7's other OID is an allergenCode", () => {
  const vaccine = change(change(alone, ENTITY_CODE, "2670"), ENTITY_SYSTEM, "2.16.840.1.113883.6.59");
  assert.deepEqual(convert(vaccine, { at }).version["cascade:allergenCode"], [`${CODES}/cvx/2670`]);
});

test("AllergyIntoleranceObservation/value/@code of an intolerance to a drug is allergyType intolerance", () => {
  assert.deepEqual(carried(VALUE, "59037007", "cascade:allergyType"), ["intolerance"]);
});

test("AllergyIntoleranceObservation/value/@code of an intolerance to a drug is allergyCategory medication", () => {
  assert.deepEqual(carried(VALUE, "59037007", "cascade:allergyCategory"), ["medication"]);
});

test(
  "AllergyIntoleranceObservation/value/@code of an intolerance to food is allergyType intolerance, category food",
  () => {
    const intolerance = converted(VALUE, "235719002").version;
    assert.deepEqual(intolerance["cascade:allergyType"], ["intolerance"]);
    assert.deepEqual(intolerance["cascade:allergyCategory"], ["food"]);
  },
);

test(
  "AllergyIntoleranceObservation/value/@code of an allergy to a substance is allergyType allergy, no category",
  () => {
    const substance = converted(VALUE, "419199007").version;
    assert.deepEqual(substance["cascade:allergyType"], ["allergy"]);
    assert.equal(substance["cascade:allergyCategory"], undefined);
  },
);

test("AllergyIntoleranceObservation/value/@code of a propensity to food is allergyCategory food, no type", () => {
  const propensity = converted(VALUE, "418471000").version;
  assert.deepEqual(propensity["cascade:allergyCategory"], ["food"]);
  assert.equal(propensity["cascade:allergyType"], undefined);
});

test(
  "AllergyIntoleranceObservation/value/@code of a propensity to a drug is allergyCategory medication, no type",
  () => {
    const propensity = converted(VALUE, "419511003").version;
    assert.deepEqual(propensity["cascade:allergyCategory"], ["medication"]);
    assert.equal(propensity["cascade:allergyType"], undefined);
  },
);

test("AllergyIntoleranceObservation/value/@code that the concept map does not hold is reported, not carried", () => {
  const unmapped = converted(VALUE, "1");
  assert.deepEqual(unmapped.notes[TYPE_NOTE], { "ccda:allergyTypeNotMapped": "1" });
  assert.equal(unmapped.version["cascade:allergyType"], undefined);
  assert.equal(unmapped.version["cascade:allergyCategory"], undefined);
});

test("AllergyIntoleranceObservation/value/@codeSystem: a code outside SNOMED CT is reported, not carried", () => {
  const loinc = converted(VALUE_SYSTEM, LOINC);
  assert.deepEqual(loinc.notes[TYPE_NOTE], { "ccda:allergyTypeNotMapped": "416098002" });
  assert.equal(loinc.version["cascade:allergyType"], undefined);
});

test(
  "AllergyIntoleranceObservation/participant/participantRole/playingEntity/code/originalText is allergenName",
  () => {
    assert.deepEqual(version["cascade:allergenName"], ["Codeine"]);
  },
);

test("AllergyIntoleranceObservation/participant/participantRole/playingEntity/code/originalText as written", () => {
  assert.deepEqual(carried(ENTITY_TEXT, "Codeine tablets", "cascade:allergenName"), ["Codeine tablets"]);
});

test(
  "AllergyIntoleranceObservation/participant/participantRole/playingEntity/name is allergenName without text",
  () => {
    assert.deepEqual(carried(ENTITY_TEXT, undefined, "cascade:allergenName"), ["Codeine phosphate"]);
  },
);

test(
  "AllergyIntoleranceObservation/participant/participantRole/playingEntity/code/@displayName is allergenName last",
  () => {
    const displayed = convert(change(change(source, ENTITY_TEXT, undefined), ENTITY_NAME, undefined), { at });
    assert.deepEqual(displayed.version["cascade:allergenName"], ["Codeine product"]);
  },
);

test("AllergyIntoleranceObservation/participant/participantRole/playingEntity/code/@code is an allergenCode", () => {
  assert.deepEqual(carried(TRANSLATION, undefined, "cascade:allergenCode"), [RXNORM_CODEINE]);
});

test(
  "AllergyIntoleranceObservation/participant/participantRole/playingEntity/code/@codeSystem: NDC is reported",
  () => {
    const ndc = converted(ENTITY_SYSTEM, NDC);
    assert.deepEqual(ndc.version["cascade:allergenCode"], [SNOMED_CODEINE]);
    assert.deepEqual(ndc.notes[""]["ccda:codeSystemNotMapped"], NDC);
  },
);

test("AllergyIntoleranceObservation/participant/participantRole/playingEntity/code/@code of spaces is reported", () => {
  const blank = allergenCoded("  ", "2.16.840.1.113883.6.88");
  assert.equal(blank.version["cascade:allergenCode"], undefined);
  assert.equal(blank.notes[""]["ccda:codeNotCarried"], "2.16.840.1.113883.6.88");
});

test(
  "AllergyIntoleranceObservation/participant/participantRole/playingEntity/code/@codeSystem: each the list holds is carried",
  () => {
    const systems = [
      ["804826J2HU", "2.16.840.1.113883.4.9", "https://identifiers.org/unii:804826J2HU"],
      ["2670", LOINC, "http://loinc.org/rdf/2670"],
      ["2670", "2.16.840.1.113883.6.90", `${CODES}/icd10cm/2670`],
      ["2670", "2.16.840.1.113883.6.103", `${CODES}/icd9cm/2670`],
      ["2670", "2.16.840.1.113883.6.12", `${CODES}/cpt/2670`],
      ["2670", "2.16.840.1.113883.12.292", `${CODES}/cvx/2670`],
    ];
    for (const [code, system, iri] of systems) {
      const coded = allergenCoded(code, system);
      assert.deepEqual([coded.version["cascade:allergenCode"], coded.notes[""]], [[iri], undefined]);
    }
  },
);

test(
  "AllergyIntoleranceObservation/participant/participantRole/playingEntity/code/translation/@code is an allergenCode",
  () => {
    assert.deepEqual(carried(ENTITY_CODE, undefined, "cascade:allergenCode"), [SNOMED_CODEINE]);
  },
);

test(
  "AllergyIntoleranceObservation/participant/participantRole/playingEntity/code/translation/@codeSystem: a system with no IRI form is allergenCodeInOtherSystem",
  () => {
    const other = converted(TRANSLATION_SYSTEM, OTHER_SYSTEM);
    assert.deepEqual(other.version["cascade:allergenCode"], [RXNORM_CODEINE]);
    assert.deepEqual(other.version["cascade:allergenCodeInOtherSystem"], [`387494007^^urn:oid:${OTHER_SYSTEM}`]);
    assert.equal(other.notes[""], undefined);
    const pcs = allergenCoded("0J9", ICD10_PCS);
    assert.deepEqual(pcs.version["cascade:allergenCodeInOtherSystem"], [`0J9^^${ICD10_PCS_URI}`]);
    assert.equal(pcs.version["cascade:allergenCode"], undefined);
  },
);

test(
  "AllergyIntoleranceObservation/participant/participantRole/playingEntity/code/translation/@codeSystem: an NDC is reported, a system with no IRI form carried",
  () => {
    const second = add(source, `${ENTITY}/code`, `<translation code="1" codeSystem="${NDC}"/>`);
    const both = convert(change(second, `${TRANSLATION}[1]/@codeSystem`, OTHER_SYSTEM), { at });
    assert.deepEqual(both.notes[""]["ccda:codeSystemNotMapped"], NDC);
    assert.deepEqual(both.version["cascade:allergenCode"], [RXNORM_CODEINE]);
    assert.deepEqual(both.version["cascade:allergenCodeInOtherSystem"], [`387494007^^urn:oid:${OTHER_SYSTEM}`]);
  },
);

test("AllergyIntoleranceObservation/effectiveTime/@value is onsetDate, typed by how precisely it was written", () => {
  assert.deepEqual(carried(ONSET, "2018", "cascade:onsetDate"), ["2018^^xsd:gYear"]);
  assert.deepEqual(carried(ONSET, "201803", "cascade:onsetDate"), ["2018-03^^xsd:gYearMonth"]);
});

test("IVL_TS/low/@value is onsetDate where the time has no value of its own", () => {
  assert.deepEqual(version["cascade:onsetDate"], ["2019-03-14^^xsd:date"]);
});

test("IVL_TS/@value is onsetDate, before a low", () => {
  assert.deepEqual(carried(ONSET, "20180101", "cascade:onsetDate"), ["2018-01-01^^xsd:date"]);
});

test("IVL_TS/low/@value written to the minute is onsetDate padded to the second, the time as written kept", () => {
  const minute = converted(LOW, "201903140930");
  assert.deepEqual(minute.version["cascade:onsetDate"], ["2019-03-14T09:30:00^^xsd:dateTime"]);
  const padded = minute.node(minute.version["cascade:paddedDateTime"]);
  assert.deepEqual(padded["cascade:timeAsWritten"], ["201903140930"]);
});

test("IVL_TS/low/@value written to the hour is onsetDate padded to the second", () => {
  const hour = carried(LOW, "2019031409-0500", "cascade:onsetDate");
  assert.deepEqual(hour, ["2019-03-14T09:00:00-05:00^^xsd:dateTime"]);
});

test("IVL_TS/low/@value written to the second, with an offset, is onsetDate with its offset", () => {
  const second = carried(LOW, "20190314093015-0500", "cascade:onsetDate");
  assert.deepEqual(second, ["2019-03-14T09:30:15-05:00^^xsd:dateTime"]);
});

test("IVL_TS/low/@value written in no form of an HL7 time is no onsetDate, and is reported at the value", () => {
  const dashed = converted(LOW, "2019-03-14");
  assert.equal(dashed.version["cascade:onsetDate"], undefined);
  assert.deepEqual(dashed.notes["effectiveTime/low/@value"], { "ccda:timeNotRead": "2019-03-14" });
});

test("IVL_TS/low/@value naming a month that does not exist is no onsetDate, and is reported at the value", () => {
  const thirteenth = converted(LOW, "20231301");
  assert.equal(thirteenth.version["cascade:onsetDate"], undefined);
  assert.deepEqual(thirteenth.notes["effectiveTime/low/@value"], { "ccda:timeNotRead": "20231301" });
});

test("IVL_TS/low/@value naming a day that does not exist is no onsetDate, and is reported at the value", () => {
  const fortyFifth = converted(LOW, "20230145");
  assert.equal(fortyFifth.version["cascade:onsetDate"], undefined);
  assert.deepEqual(fortyFifth.notes["effectiveTime/low/@value"], { "ccda:timeNotRead": "20230145" });
});

test("IVL_TS/@value that is no time is reported, and the low is onsetDate", () => {
  const odd = converted(ONSET, "20231345");
  assert.deepEqual(odd.version["cascade:onsetDate"], ["2019-03-14^^xsd:date"]);
  assert.deepEqual(odd.notes["effectiveTime/@value"], { "ccda:timeNotRead": "20231345" });
});

test("IVL_TS/high/@value is not an onset", () => {
  assert.deepEqual(convert(add(source, TIME, ENDED), { at }).version["cascade:onsetDate"], ["2019-03-14^^xsd:date"]);
});

test("IVL_TS/high/@value is part of what names an allergy that has no id", () => {
  assert.notEqual(convert(add(noId, TIME, ENDED), { at }).record.id, unnamedId);
});

test("AllergyIntoleranceObservation/effectiveTime/low/@nullFlavor is why there is no onsetDate", () => {
  const flavoured = convert(change(noLow, LOW_FLAVOR, "UNK"), { at });
  assert.deepEqual(flavoured.absent, { "cascade:onsetDate": `${NULL_FLAVORS}/UNK` });
  assert.equal(flavoured.version["cascade:onsetDate"], undefined);
});

test("AllergyIntoleranceObservation/effectiveTime/@nullFlavor is why there is no onsetDate", () => {
  assert.deepEqual(reasonOf("NI"), { "cascade:onsetDate": `${NULL_FLAVORS}/NI` });
});

test("AllergyIntoleranceObservation/effectiveTime/@nullFlavor of every HL7 NullFlavor code is its reason", () => {
  for (const flavor of NULL_FLAVOR_CODES) {
    assert.deepEqual(reasonOf(flavor), { "cascade:onsetDate": `${NULL_FLAVORS}/${flavor}` }, flavor);
  }
});

test("AllergyIntoleranceObservation/effectiveTime/low/@nullFlavor that is no HL7 NullFlavor code is reported", () => {
  const odd = convert(change(noLow, LOW_FLAVOR, "ZZZ"), { at });
  assert.deepEqual(odd.absent, {});
  assert.deepEqual(odd.notes[""], { "ccda:nullFlavorNotListed": "ZZZ" });
});

test("AllergyIntoleranceObservation/effectiveTime/high/@nullFlavor that is no HL7 NullFlavor code is reported", () => {
  assert.deepEqual(convert(add(source, TIME, `<high nullFlavor="ZZZ"/>`), { at }).notes[""], { "ccda:nullFlavorNotListed": "ZZZ" });
});

test("AllergyIntoleranceObservation/effectiveTime/@nullFlavor that is no HL7 NullFlavor code is reported", () => {
  assert.deepEqual(timeOf("ZZZ").notes[""], { "ccda:nullFlavorNotListed": "ZZZ" });
});

test("AllergyStatusObservation = 2.16.840.1.113883.10.20.22.4.28: its value is clinicalStatus", () => {
  assert.deepEqual(version["cascade:clinicalStatus"], ["active"]);
});

test("AllergyStatusObservation/value/@code of resolved and inactive are clinicalStatus resolved and inactive", () => {
  assert.deepEqual(carried(STATUS_VALUE, "413322009", "cascade:clinicalStatus"), ["resolved"]);
  assert.deepEqual(carried(STATUS_VALUE, "73425007", "cascade:clinicalStatus"), ["inactive"]);
});

test("AllergyStatusObservation/value/@code that the map lacks is reported, not carried", () => {
  const unmapped = converted(STATUS_VALUE, "1");
  assert.deepEqual(unmapped.notes[STATUS_NOTE], { "ccda:allergyStatusNotMapped": "1" });
  assert.equal(unmapped.version["cascade:clinicalStatus"], undefined);
});

test("AllergyStatusObservation/value/@code that the map lacks: the concern act's status is not used", () => {
  const act = converted(STATUS_VALUE, "1").notes[ACT_STATUS];
  assert.deepEqual(act, { "ccda:concernStatusNotCarriedBesideUnmappedStatus": "active" });
});

test("AllergyStatusObservation/value/@codeSystem: a code outside SNOMED CT is reported, not carried", () => {
  const loinc = converted(STATUS_SYSTEM, LOINC);
  assert.deepEqual(loinc.notes[STATUS_NOTE], { "ccda:allergyStatusNotMapped": "55561003" });
  assert.equal(loinc.version["cascade:clinicalStatus"], undefined);
});

test(
  "AllergyConcernAct/statusCode/@code is clinicalStatus where the allergy states no Allergy Status Observation",
  () => {
    assert.deepEqual(withStatus("completed"), ["inactive"]);
    assert.deepEqual(convert(noStatus, { at }).version["cascade:clinicalStatus"], ["active"]);
  },
);

test("AllergyConcernAct/statusCode/@code of a concern act is not read where a status observation states one", () => {
  assert.deepEqual(carried(ACT_STATUS, "completed", "cascade:clinicalStatus"), ["active"]);
  assert.equal(converted(ACT_STATUS, "nullified").notes[ACT_STATUS], undefined);
});

test("AllergyConcernAct/statusCode/@code of aborted and suspended is clinicalStatus inactive, as completed is", () => {
  assert.deepEqual(withStatus("aborted"), ["inactive"]);
  assert.deepEqual(withStatus("suspended"), ["inactive"]);
});

test(
  "AllergyConcernAct = 2.16.840.1.113883.10.20.22.4.30 alone makes a concern act: an unmapped status is reported",
  () => {
    const templateOnly = convert(change(heldAct, ACT_CODE, "PCPR"), { at });
    assert.deepEqual(templateOnly.notes[ACT_STATUS], { "ccda:allergyConcernStatusNotMapped": "held" });
    assert.equal(templateOnly.version["cascade:clinicalStatus"], undefined);
  },
);

test(
  "AllergiesAndIntolerancesSection/entry/act/code/@code CONC alone makes a concern act: unmapped is reported",
  () => {
    const codeOnly = convert(change(heldAct, ACT_TEMPLATE, "1.2.3"), { at });
    assert.deepEqual(codeOnly.notes[ACT_STATUS], { "ccda:allergyConcernStatusNotMapped": "held" });
    assert.equal(codeOnly.version["cascade:clinicalStatus"], undefined);
  },
);

test(
  "AllergyConcernAct = 2.16.840.1.113883.10.20.22.4.30 alone: its status is not carried beside an unmapped one",
  () => {
    const templateOnly = convert(change(change(source, STATUS_VALUE, "1"), ACT_CODE, "PCPR"), { at });
    assert.deepEqual(templateOnly.notes[ACT_STATUS], { "ccda:concernStatusNotCarriedBesideUnmappedStatus": "active" });
  },
);

test(
  "AllergiesAndIntolerancesSection/entry/act/code/@code CONC alone: its status is not carried beside an unmapped one",
  () => {
    const codeOnly = convert(change(change(source, STATUS_VALUE, "1"), ACT_TEMPLATE, "1.2.3"), { at });
    assert.deepEqual(codeOnly.notes[ACT_STATUS], { "ccda:concernStatusNotCarriedBesideUnmappedStatus": "active" });
  },
);

test("AllergyConcernAct/statusCode/@code that the concern map does not hold is reported at the act, not carried", () => {
  const held = convert(heldAct, { at });
  assert.deepEqual(held.notes[ACT_STATUS], { "ccda:allergyConcernStatusNotMapped": "held" });
  assert.equal(held.version["cascade:clinicalStatus"], undefined);
});

test("AllergiesAndIntolerancesSection/entry/act/code/@code CONC is a concern act with no concern template", () => {
  const noTemplate = convert(untemplatedAct, { at });
  assert.deepEqual(noTemplate.version["cascade:clinicalStatus"], ["active"]);
  assert.equal(noTemplate.notes[ACT_STATUS], undefined);
});

test(
  "AllergiesAndIntolerancesSection/entry/act/code/@codeSystem: CONC is read in the ActClass code system only",
  () => {
    const other = convert(change(untemplatedAct, ACT_CODE_SYSTEM, LOINC), { at });
    assert.equal(other.version["cascade:clinicalStatus"], undefined);
  },
);

test("AllergiesAndIntolerancesSection/entry/act/code/@codeSystem: CONC in another code system is reported", () => {
  const other = convert(change(untemplatedAct, ACT_CODE_SYSTEM, LOINC), { at });
  assert.deepEqual(other.notes[ACT_STATUS], { "ccda:actStatusNotCarried": "active" });
});

test(
  "AllergiesAndIntolerancesSection/entry/act/statusCode/@code of an act that is no concern act is not carried",
  () => {
    assert.equal(convert(notConcernAct, { at }).version["cascade:clinicalStatus"], undefined);
  },
);

test("AllergiesAndIntolerancesSection/entry/act/statusCode/@code of an act that is no concern act is reported", () => {
  assert.deepEqual(convert(notConcernAct, { at }).notes[ACT_STATUS], { "ccda:actStatusNotCarried": "active" });
});

test("AllergiesAndIntolerancesSection/entry/act/entryRelationship holds the allergy, in an act of any template", () => {
  const untemplated = convert(change(source, ACT_TEMPLATE, "1.2.3"), { at });
  assert.deepEqual(untemplated.record["rdf:type"], ALLERGY);
});

test("AllergyConcernAct/entryRelationship holds the allergy; the record is the allergy, not the act", () => {
  assert.deepEqual(record["cascade:sourceRecordId"], [`${SOURCE_ID}:allergy-1`]);
  assert.deepEqual(record["rdf:type"], ALLERGY);
});

test(
  "AllergyConcernAct/entryRelationship is how R2.1 nests the allergy; an observation directly in the act is read",
  () => {
    const penicillin = convert(direct, { at: DIRECT }).version;
    assert.deepEqual(penicillin["cascade:allergenName"], ["Penicillin"]);
    assert.deepEqual(penicillin["cascade:clinicalStatus"], ["active"]);
  },
);

test("AllergyConcernAct/entryRelationship: an observation directly in the act has its unmapped type reported", () => {
  const unmapped = convert(change(direct, `${DIRECT}/value/@code`, "1"), { at: DIRECT });
  assert.deepEqual(unmapped.notes[TYPE_NOTE], { "ccda:allergyTypeNotMapped": "1" });
  assert.equal(unmapped.version["cascade:allergyType"], undefined);
});

test(
  "AllergyConcernAct/statusCode/@code of an act holding the allergy directly is reported where the map lacks it",
  () => {
    assert.deepEqual(directHeld.notes[ACT_STATUS], { "ccda:allergyConcernStatusNotMapped": "held" });
    assert.equal(directHeld.version["cascade:clinicalStatus"], undefined);
  },
);

test(
  "AllergiesAndIntolerancesSection/entry/act/statusCode/@code of a direct act that is no concern act is reported",
  () => {
    const reported = convert(directNotConcern, { at: DIRECT }).notes[ACT_STATUS];
    assert.deepEqual(reported, { "ccda:actStatusNotCarried": "active" });
    assert.equal(convert(direct, { at: DIRECT }).notes[ACT_STATUS], undefined);
  },
);

test(
  "AllergyConcernAct/statusCode/@code of an act holding the allergy directly is not carried beside an unmapped status",
  () => {
    const beside = convert(add(direct, DIRECT, nestedObservation("4.28", UNMAPPED)), { at: DIRECT });
    assert.equal(beside.version["cascade:clinicalStatus"], undefined);
    assert.deepEqual(beside.notes[ACT_STATUS], { "ccda:concernStatusNotCarriedBesideUnmappedStatus": "active" });
  },
);

test("AllergyIntoleranceObservation/entryRelationship holds the nested observations: status", () => {
  assert.deepEqual(version["cascade:clinicalStatus"], ["active"]);
});

test("AllergyIntoleranceObservation/entryRelationship holds the nested observations: criticality", () => {
  assert.deepEqual(version["cascade:allergyCriticality"], ["high"]);
});

test("AllergyIntoleranceObservation/entryRelationship holds the nested observations: severity", () => {
  assert.deepEqual(version["cascade:severityStatedForAllergy"], ["severe"]);
});

test("CriticalityObservation = 2.16.840.1.113883.10.20.22.4.145: its value is allergyCriticality", () => {
  assert.deepEqual(version["cascade:allergyCriticality"], ["high"]);
});

test(
  "CriticalityObservation/value/@code of low and unable-to-assess are allergyCriticality low and unable-to-assess",
  () => {
    assert.deepEqual(carried(CRITICALITY_VALUE, "CRITL", "cascade:allergyCriticality"), ["low"]);
    assert.deepEqual(carried(CRITICALITY_VALUE, "CRITU", "cascade:allergyCriticality"), ["unable-to-assess"]);
  },
);

test("CriticalityObservation/value/@code that the concept map does not hold is reported, not carried", () => {
  const unmapped = converted(CRITICALITY_VALUE, "CRITX");
  assert.deepEqual(unmapped.notes[CRITICALITY_NOTE], { "ccda:criticalityNotMapped": "CRITX" });
  assert.equal(unmapped.version["cascade:allergyCriticality"], undefined);
});

test("CriticalityObservation/value/@codeSystem: a code outside HL7 ObservationValue is reported, not carried", () => {
  const other = converted(CRITICALITY_SYSTEM, SNOMED);
  assert.deepEqual(other.notes[CRITICALITY_NOTE], { "ccda:criticalityNotMapped": "CRITH" });
  assert.equal(other.version["cascade:allergyCriticality"], undefined);
});

// A Severity Observation directly under the allergy is the allergy's own statement, as the source said it: it is never copied
// onto a reaction, and a reaction's own is never the allergy's.
test("SeverityObservation = 2.16.840.1.113883.10.20.22.4.8 under the allergy: its value is severityStatedForAllergy, its code beside it", () => {
  assert.deepEqual(version["cascade:severityStatedForAllergy"], ["severe"]);
  assert.deepEqual(version["cascade:severityCodeStatedForAllergy"], [`${SNOMED_STEM}24484000`]);
  assert.equal(version["cascade:allergySeverity"], undefined);
});

test("SeverityObservation/value/@code of mild and moderate are severityStatedForAllergy mild and moderate", () => {
  const stated = (code) => converted(SEVERITY_VALUE, code).version;
  assert.deepEqual(stated("255604002")["cascade:severityStatedForAllergy"], ["mild"]);
  assert.deepEqual(stated("6736007")["cascade:severityStatedForAllergy"], ["moderate"]);
  assert.deepEqual(stated("6736007")["cascade:severityCodeStatedForAllergy"], [`${SNOMED_STEM}6736007`]);
});

test("SeverityObservation under the allergy is not copied onto a reaction that states none", () => {
  const bare = convert(noReactionSeverity, { at });
  const [reaction] = reactionsOf(bare);
  assert.deepEqual(bare.version["cascade:severityStatedForAllergy"], ["severe"]);
  assert.equal(reaction["cascade:reactionSeverity"], undefined);
  assert.equal(reaction["cascade:reactionSeverityCode"], undefined);
});

test("SeverityObservation under the allergy, with no Reaction Observation, is severityStatedForAllergy and no reaction's", () => {
  const noReaction = convert(change(source, REACTION, undefined), { at });
  assert.deepEqual(noReaction.version["cascade:severityStatedForAllergy"], ["severe"]);
  assert.equal(noReaction.version["cascade:reaction"], undefined);
  assert.equal(noReaction.version["cascade:reactionSeverity"], undefined);
});

test("SeverityObservation under a Reaction Observation is that reaction's own, whatever the allergy's is", () => {
  const [reaction] = reactionsOf(base);
  assert.deepEqual(reaction["cascade:reactionSeverity"], ["moderate"]);
  assert.deepEqual(reaction["cascade:reactionSeverityCode"], [`${SNOMED_STEM}6736007`]);
  assert.deepEqual(version["cascade:severityStatedForAllergy"], ["severe"]);
  const milder = convert(change(source, SEVERITY_VALUE, "255604002"), { at });
  assert.deepEqual(milder.version["cascade:severityStatedForAllergy"], ["mild"]);
  assert.deepEqual(reactionsOf(milder)[0]["cascade:reactionSeverity"], ["moderate"]);
});

test("SeverityObservation: each of two reactions holds its own, and a code the map cannot rank is the code alone, reported", () => {
  const hives = nestedObservation("4.9", `${HIVES}${severityOf("255604002")}`);
  const wheezing = nestedObservation("4.9", `${WHEEZING}${severityOf("371923003")}`);
  const two = convert(add(add(noReaction, at, hives), at, wheezing), { at });
  assert.equal(reactionsOf(two).length, 2);
  const [hivesNode, wheezingNode] = [reactionWith(two, "Hives"), reactionWith(two, "Wheezing")];
  assert.deepEqual(hivesNode["cascade:reactionSeverity"], ["mild"]);
  assert.deepEqual(hivesNode["cascade:reactionSeverityCode"], [`${SNOMED_STEM}255604002`]);
  assert.deepEqual(hivesNode["cascade:reactionManifestationCode"], [SNOMED_HIVES]);
  assert.equal(wheezingNode["cascade:reactionSeverity"], undefined);
  assert.deepEqual(wheezingNode["cascade:reactionSeverityCode"], [`${SNOMED_STEM}371923003`]);
  assert.deepEqual(wheezingNode["cascade:reactionManifestationCode"], [SNOMED_WHEEZING]);
  assert.deepEqual(two.notes["entryRelationship[5]/observation/entryRelationship/observation/value/@code"], {
    "ccda:severityNotMapped": "371923003",
  });
  assert.equal(two.notes["entryRelationship[4]/observation/entryRelationship/observation/value/@code"], undefined);
});

test("SeverityObservation/value/@code that the concept map does not hold is the code alone, and is reported", () => {
  const unmapped = converted(SEVERITY_VALUE, "371923003");
  assert.deepEqual(unmapped.notes[SEVERITY_NOTE], { "ccda:severityNotMapped": "371923003" });
  assert.equal(unmapped.version["cascade:severityStatedForAllergy"], undefined);
  assert.deepEqual(unmapped.version["cascade:severityCodeStatedForAllergy"], [`${SNOMED_STEM}371923003`]);
  assert.deepEqual(reactionsOf(unmapped)[0]["cascade:reactionSeverity"], ["moderate"]);
});

test("SeverityObservation/value/@code that is no SNOMED CT concept id is reported and written nowhere", () => {
  const word = converted(SEVERITY_VALUE, "abc");
  assert.deepEqual(word.notes[SEVERITY_NOTE], { "ccda:severityNotMapped": "abc" });
  assert.equal(word.version["cascade:severityStatedForAllergy"], undefined);
  assert.equal(word.version["cascade:severityCodeStatedForAllergy"], undefined);
});

test("SeverityObservation/value/@code of a reaction that the concept map does not hold is reported at the reaction", () => {
  const unmapped = converted(REACTION_SEVERITY, "371923003");
  const [reaction] = reactionsOf(unmapped);
  assert.deepEqual(unmapped.notes[REACTION_SEVERITY_NOTE], { "ccda:severityNotMapped": "371923003" });
  assert.equal(reaction["cascade:reactionSeverity"], undefined);
  assert.deepEqual(reaction["cascade:reactionSeverityCode"], [`${SNOMED_STEM}371923003`]);
  assert.deepEqual(unmapped.version["cascade:severityStatedForAllergy"], ["severe"]);
});

test("SeverityObservation/value/@codeSystem: a code outside SNOMED CT is reported and nothing is written for it", () => {
  const loinc = converted(SEVERITY_SYSTEM, LOINC);
  assert.deepEqual(loinc.notes[SEVERITY_NOTE], { "ccda:severityNotMapped": "24484000" });
  assert.equal(loinc.version["cascade:severityStatedForAllergy"], undefined);
  assert.equal(loinc.version["cascade:severityCodeStatedForAllergy"], undefined);
  const inReaction = convert(change(noOwnSeverity, REACTION_SEVERITY_SYSTEM, LOINC), { at });
  assert.deepEqual(inReaction.notes[REACTION_ONLY_NOTE], { "ccda:severityNotMapped": "6736007" });
  assert.equal(reactionsOf(inReaction).length, 1);
  assert.equal(reactionsOf(inReaction)[0]["cascade:reactionSeverity"], undefined);
  assert.equal(reactionsOf(inReaction)[0]["cascade:reactionSeverityCode"], undefined);
});

test("SeverityObservation/value/@displayName under the allergy that is not the concept map's label is reported, the code carried", () => {
  const renamed = converted(SEVERITY_DISPLAY, "Very bad");
  assert.deepEqual(renamed.notes[SEVERITY_DISPLAY_NOTE], VERY_BAD);
  assert.deepEqual(renamed.version["cascade:severityStatedForAllergy"], ["severe"]);
});

test("SeverityObservation: a second one under the allergy, or under a reaction, is reported and the first is carried", () => {
  const second = convert(add(source, at, nestedObservation("4.8", `<value xsi:type="CD" code="255604002" codeSystem="${SNOMED}"/>`)), { at });
  assert.deepEqual(second.version["cascade:severityStatedForAllergy"], ["severe"]);
  assert.deepEqual(second.notes["entryRelationship[5]/observation/value/@code"], { "ccda:onlyFirstCarried": "255604002" });
  const inReaction = convert(
    add(source, `${REACTION}/observation`, nestedObservation("4.8", `<value xsi:type="CD" code="255604002" codeSystem="${SNOMED}"/>`)),
    { at },
  );
  assert.deepEqual(reactionsOf(inReaction)[0]["cascade:reactionSeverity"], ["moderate"]);
  assert.deepEqual(inReaction.notes[REACTION_ENTRY], { "ccda:onlyFirstCarried": "255604002" });
});

const NEGATED_DETAIL = "ccda:negatedAllergyDetailNotCarried";
const REACTION_NOTE = "entryRelationship[4]/observation";
const REACTION_SEVERITY_OBSERVATION = "entryRelationship[4]/observation/entryRelationship/observation";

test("ReactionObservation/@negationInd true writes no reaction and is reported at the observation: a negative never joins a positive", () => {
  const denied = convert(change(source, `${REACTION}/observation/@negationInd`, "true"), { at });
  assert.equal(denied.version["cascade:reaction"], undefined);
  assert.ok(NEGATED_DETAIL in (denied.notes[REACTION_NOTE] ?? {}), "reported at the reaction's observation");
  assert.equal(denied.version["cascade:verificationStatus"], undefined);
});

test("SeverityObservation/@negationInd true under the allergy states no severity and is reported at the observation", () => {
  const denied = convert(change(source, `${SEVERITY}/observation/@negationInd`, "true"), { at });
  assert.equal(denied.version["cascade:severityStatedForAllergy"], undefined);
  assert.equal(denied.version["cascade:severityCodeStatedForAllergy"], undefined);
  assert.ok(NEGATED_DETAIL in (denied.notes["entryRelationship[3]/observation"] ?? {}), "reported at the severity's observation");
});

test("SeverityObservation/@negationInd true under a reaction is no severity of the reaction, which is still written", () => {
  const denied = convert(change(source, `${REACTION}/observation/entryRelationship/observation/@negationInd`, "true"), { at });
  const [reaction] = reactionsOf(denied);
  assert.deepEqual(reaction["cascade:reactionManifestationText"], ["Nausea"]);
  assert.equal(reaction["cascade:reactionSeverity"], undefined);
  assert.equal(reaction["cascade:reactionSeverityCode"], undefined);
  assert.ok(NEGATED_DETAIL in (denied.notes[REACTION_SEVERITY_OBSERVATION] ?? {}), "reported at the severity's observation");
});

test("ReactionObservation/value/@code in SNOMED CT that is no number is reported and written nowhere", () => {
  const word = reactionCoded("abc", SNOMED);
  const [reaction] = reactionsOf(word);
  assert.equal(reaction["cascade:reactionManifestationCode"], undefined);
  assert.equal(reaction["cascade:reactionManifestationCodeInOtherSystem"], undefined);
  assert.deepEqual(word.notes[REACTION_VALUE_NOTE], { "ccda:codeNotCarried": SNOMED });
  assert.equal(JSON.stringify(word.version).includes("snomed.info/id/abc"), false);
});

test("playingEntity/code/@code in SNOMED CT that is no number is reported and written nowhere", () => {
  const word = allergenCoded("abc", SNOMED);
  assert.equal(JSON.stringify(word.version).includes("snomed.info/id/abc"), false);
  assert.ok(Object.values(word.notes).some((note) => "ccda:codeNotCarried" in note));
});

test("SeverityObservation/value/@displayName under a reaction that is not the concept map's label is reported, the code carried", () => {
  const renamed = convert(change(source, `${REACTION}/observation/entryRelationship/observation/value/@displayName`, "Severe"), { at });
  assert.deepEqual(reactionsOf(renamed)[0]["cascade:reactionSeverity"], ["moderate"]);
  assert.deepEqual(renamed.notes["entryRelationship[4]/observation/entryRelationship/observation/value/@displayName"], { "ccda:observationValueDisplayNameNotCarried": "Severe" });
});

test("ReactionObservation/value of a nullFlavor alone writes no reaction and is reported at the nullFlavor", () => {
  const bare = change(change(noReactionSeverity, `${REACTION}/observation/text`, undefined), `${REACTION}/observation/value/@displayName`, undefined);
  const flavored = change(change(change(bare, REACTION_VALUE, undefined), REACTION_SYSTEM, undefined), `${REACTION}/observation/value/@nullFlavor`, "UNK");
  const made = convert(flavored, { at });
  assert.equal(made.version["cascade:reaction"], undefined);
  assert.ok("ccda:reactionNothingCarried" in (made.notes["entryRelationship[4]/observation/value/@nullFlavor"] ?? {}));
});

test("SeverityObservation: a first value with a blank code is not the first, the next real severity is carried", () => {
  const blank = change(source, SEVERITY_VALUE, "");
  const second = convert(add(blank, at, nestedObservation("4.8", `<value xsi:type="CD" code="255604002" codeSystem="${SNOMED}"/>`)), { at });
  assert.deepEqual(second.version["cascade:severityStatedForAllergy"], ["mild"]);
  assert.equal(second.notes["entryRelationship[5]/observation/value/@code"]?.["ccda:onlyFirstCarried"], undefined);
});

test(
  "AllergyStatusObservation/value/@displayName that is not the concept map's label is reported, the code carried",
  () => {
    const renamed = converted(STATUS_DISPLAY, "Very bad");
    assert.deepEqual(renamed.notes[STATUS_DISPLAY_NOTE], VERY_BAD);
    assert.deepEqual(renamed.version["cascade:clinicalStatus"], ["active"]);
  },
);

test(
  "CriticalityObservation/value/@displayName that is not the concept map's label is reported, the code carried",
  () => {
    const renamed = converted(CRITICALITY_DISPLAY, "Very bad");
    assert.deepEqual(renamed.notes[CRITICALITY_DISPLAY_NOTE], VERY_BAD);
    assert.deepEqual(renamed.version["cascade:allergyCriticality"], ["high"]);
  },
);

// Suspected defect: the allergy table never reads a status or criticality nested in a reaction, so this row reports a code that is not read.
test("AllergyStatusObservation/value/@code in a reaction that the map lacks is reported", () => {
  const status = nestedObservation("4.28", UNMAPPED);
  const inReaction = convert(add(source, `${REACTION}/observation`, status), { at });
  assert.deepEqual(inReaction.notes[REACTION_ENTRY], { "ccda:allergyStatusNotMapped": "1" });
});

// Suspected defect: the allergy table never reads a status or criticality nested in a reaction, so this row reports a code that is not read.
test("CriticalityObservation/value/@code in a reaction that the map lacks is reported", () => {
  const criticality = nestedObservation("4.145", UNMAPPED);
  const inReaction = convert(add(source, `${REACTION}/observation`, criticality), { at });
  assert.deepEqual(inReaction.notes[REACTION_ENTRY], { "ccda:criticalityNotMapped": "1" });
});

// A Reaction Observation is a node of the version, linked by cascade:reaction and named by its content: what it says is
// its own, and the version states none of it.
test("ReactionObservation = 2.16.840.1.113883.10.20.22.4.9: each is a node of the version under cascade:reaction", () => {
  assert.equal(version["cascade:reaction"].length, 1);
  assert.match(version["cascade:reaction"][0], /#reaction-[A-Za-z0-9_-]+$/);
  assert.equal(reactionsOf(base)[0]["rdf:type"], undefined);
  for (const term of ["reactionManifestationText", "reactionManifestationCode", "reactionSeverity", "reactionSeverityCode"]) {
    assert.equal(version[`cascade:${term}`], undefined, term);
  }
});

test("ReactionObservation/value/@displayName is the node's reactionManifestationText", () => {
  assert.deepEqual(reactionsOf(base)[0]["cascade:reactionManifestationText"], ["Nausea"]);
});

test("ReactionObservation/value/@code is the node's reactionManifestationCode", () => {
  assert.deepEqual(reactionsOf(base)[0]["cascade:reactionManifestationCode"], [SNOMED_NAUSEA]);
});

test("ReactionObservation: a second reaction is a second node, each holding its own manifestation and code", () => {
  const two = convert(add(source, at, nestedObservation("4.9", RASH)), { at });
  assert.equal(reactionsOf(two).length, 2);
  const [nausea, rash] = [reactionWith(two, "Nausea"), reactionWith(two, "Rash")];
  assert.deepEqual(nausea["cascade:reactionManifestationCode"], [SNOMED_NAUSEA]);
  assert.deepEqual(rash["cascade:reactionManifestationText"], ["Rash"]);
  assert.deepEqual(rash["cascade:reactionManifestationCode"], [SNOMED_RASH]);
  assert.equal(two.version["cascade:reactionManifestationText"], undefined);
});

test("ReactionObservation/value/originalText written in the value is the manifestation text, and the displayName is not written beside it", () => {
  const written = add(source, `${REACTION}/observation/value`, `<originalText>Hives with severe itching</originalText>`);
  assert.deepEqual(reactionsOf(convert(written, { at }))[0]["cascade:reactionManifestationText"], [HIVES_TEXT]);
});

test("ReactionObservation/value/originalText that references the narrative is the manifestation text, as the passage reads", () => {
  const referenced = add(
    add(source, `${REACTION}/observation/value`, `<originalText><reference value="#hives1"/></originalText>`),
    "//section/text",
    `<paragraph ID="hives1">Hives with   severe itching</paragraph>`,
  );
  assert.deepEqual(reactionsOf(convert(referenced, { at }))[0]["cascade:reactionManifestationText"], [HIVES_TEXT]);
});

test("ReactionObservation/value/originalText that references nothing leaves the displayName as the manifestation text", () => {
  const nothing = add(source, `${REACTION}/observation/value`, `<originalText><reference value="#nowhere"/></originalText>`);
  assert.deepEqual(reactionsOf(convert(nothing, { at }))[0]["cascade:reactionManifestationText"], ["Nausea"]);
});

test("ReactionObservation/value with no displayName and no originalText has no manifestation text, its code still carried", () => {
  const bare = convert(change(source, `${REACTION}/observation/value/@displayName`, undefined), { at });
  assert.equal(reactionsOf(bare)[0]["cascade:reactionManifestationText"], undefined);
  assert.deepEqual(reactionsOf(bare)[0]["cascade:reactionManifestationCode"], [SNOMED_NAUSEA]);
});

test("ReactionObservation/value/@codeSystem: an NDC is not carried as a manifestation, and is reported at the value", () => {
  const ndc = converted(REACTION_SYSTEM, NDC);
  assert.equal(ndc.version["cascade:reaction"].length, 1);
  assert.equal(reactionsOf(ndc)[0]["cascade:reactionManifestationCode"], undefined);
  assert.deepEqual(ndc.notes[REACTION_VALUE_NOTE]["ccda:codeSystemNotMapped"], NDC);
});

test("ReactionObservation/value/@code of spaces is not carried, and is reported at the value", () => {
  const blank = reactionCoded("  ", SNOMED);
  assert.equal(reactionsOf(blank)[0]["cascade:reactionManifestationCode"], undefined);
  assert.equal(blank.notes[REACTION_VALUE_NOTE]["ccda:codeNotCarried"], SNOMED);
});

test("ReactionObservation/value/translation in a system the list holds is a reactionManifestationCode too", () => {
  const translated = add(source, `${REACTION}/observation/value`, `<translation code="2670" codeSystem="2.16.840.1.113883.6.88"/>`);
  const codes = reactionsOf(convert(translated, { at }))[0]["cascade:reactionManifestationCode"];
  assert.deepEqual([...codes].sort(), [SNOMED_NAUSEA, RXNORM_CODEINE].sort());
});

// A reaction's code is read as an allergen's is, whose test above goes through the list.
test("ReactionObservation/value/@codeSystem: a system other than SNOMED CT that the list holds is carried", () => {
  const rxnorm = reactionCoded("2670", "2.16.840.1.113883.6.88");
  assert.deepEqual(reactionsOf(rxnorm)[0]["cascade:reactionManifestationCode"], [RXNORM_CODEINE]);
  assert.equal(rxnorm.notes[REACTION_VALUE_NOTE], undefined);
});

test("ReactionObservation/value/@codeSystem: a system with no IRI form is reactionManifestationCodeInOtherSystem, typed by the system", () => {
  const pcs = reactionCoded("0J9", ICD10_PCS);
  assert.deepEqual(reactionsOf(pcs)[0]["cascade:reactionManifestationCodeInOtherSystem"], [`0J9^^${ICD10_PCS_URI}`]);
  assert.equal(reactionsOf(pcs)[0]["cascade:reactionManifestationCode"], undefined);
  assert.equal(pcs.notes[REACTION_VALUE_NOTE], undefined);
  const unlisted = reactionCoded("7", "1.2.3.4");
  assert.deepEqual(reactionsOf(unlisted)[0]["cascade:reactionManifestationCodeInOtherSystem"], ["7^^urn:oid:1.2.3.4"]);
});

test("ReactionObservation/text is the node's reactionDescription: the passage it references, else the text it holds", () => {
  assert.deepEqual(reactionsOf(base)[0]["cascade:reactionDescription"], ["Nausea"]);
  const inline = convert(change(source, `${REACTION}/observation/text`, "After the second dose"), { at });
  assert.deepEqual(reactionsOf(inline)[0]["cascade:reactionDescription"], ["After the second dose"]);
  const none = convert(change(source, `${REACTION}/observation/text`, undefined), { at });
  assert.equal(reactionsOf(none)[0]["cascade:reactionDescription"], undefined);
});

test("ReactionObservation/effectiveTime/low/@value is the node's onsetDate, a time to the minute padded and kept as written", () => {
  const timed = convert(add(source, `${REACTION}/observation`, REACTION_TIME), { at });
  const [reaction] = reactionsOf(timed);
  assert.deepEqual(reaction["cascade:onsetDate"], ["2008-02-26T08:05:00-08:00^^xsd:dateTime"]);
  const kept = timed.node(reaction["cascade:paddedDateTime"].find((id) => id.endsWith("-padded-onsetDate")));
  assert.deepEqual(kept["cascade:paddedDateTimeProperty"], ["cascade:onsetDate"]);
  assert.deepEqual(kept["cascade:timeAsWritten"], ["200802260805-0800"]);
  assert.deepEqual(timed.version["cascade:onsetDate"], ["2019-03-14^^xsd:date"]);
});

test("ReactionObservation/effectiveTime/@value is the node's onsetDate, before a low; a high alone is no onset", () => {
  const stated = convert(add(source, `${REACTION}/observation`, `<effectiveTime value="2008"><low value="20080226"/></effectiveTime>`), { at });
  assert.deepEqual(reactionsOf(stated)[0]["cascade:onsetDate"], ["2008^^xsd:gYear"]);
  const ended = convert(add(source, `${REACTION}/observation`, `<effectiveTime><high value="20080228"/></effectiveTime>`), { at });
  assert.equal(reactionsOf(ended)[0]["cascade:onsetDate"], undefined);
  assert.equal(base.version["cascade:onsetDate"].length, 1);
});

test("ReactionObservation/effectiveTime/low/@nullFlavor is why the reaction has no onsetDate, on a node of the reaction", () => {
  const unknown = convert(add(source, `${REACTION}/observation`, `<effectiveTime><low nullFlavor="UNK"/></effectiveTime>`), { at });
  const [reaction] = reactionsOf(unknown);
  assert.equal(reaction["cascade:onsetDate"], undefined);
  const why = unknown.node(reaction["cascade:valueAbsentForReason"]);
  assert.deepEqual(why["cascade:absentValueProperty"], ["cascade:onsetDate"]);
  assert.deepEqual(why["cascade:absentReasonCode"], [`${NULL_FLAVORS}/UNK`]);
  assert.equal(unknown.version["cascade:valueAbsentForReason"], undefined);
});

test("ReactionObservation/effectiveTime/low/@value written in no form of an HL7 time is no onsetDate, and is reported at the value", () => {
  const dashed = convert(add(source, `${REACTION}/observation`, `<effectiveTime><low value="2008-02-26"/></effectiveTime>`), { at });
  assert.equal(reactionsOf(dashed)[0]["cascade:onsetDate"], undefined);
  assert.deepEqual(dashed.notes[REACTION_TIME_NOTE], { "ccda:timeNotRead": "2008-02-26" });
});

test("ReactionObservation: reactions that say the same in every value are one node, merged without a report", () => {
  const nausea = nestedObservation("4.9", `${NAUSEA}${severityOf("6736007")}`);
  const twice = convert(add(add(noReaction, at, nausea), at, nausea), { at });
  assert.equal(reactionsOf(twice).length, 1);
  assert.equal(twice.notes["entryRelationship[5]/observation"], undefined);
});

test("ReactionObservation: reactions that differ in a value are two nodes", () => {
  const mild = nestedObservation("4.9", `${NAUSEA}${severityOf("255604002")}`);
  const moderate = nestedObservation("4.9", `${NAUSEA}${severityOf("6736007")}`);
  const two = convert(add(add(noReaction, at, mild), at, moderate), { at });
  assert.equal(reactionsOf(two).length, 2);
});

test("ReactionObservation that says nothing carried makes no node", () => {
  const empty = convert(add(noReaction, at, nestedObservation("4.9", "")), { at });
  assert.equal(empty.version["cascade:reaction"], undefined);
});

// What the adapter does besides, that a reader would want stated.

test("An allergy that has no id is named in part by its own status code", () => {
  assert.notEqual(unnamedWith(OBSERVATION_STATUS, "aborted"), unnamedId);
});

test("AllergyIntoleranceObservation/text/@representation B64 is not narrativeText: encoded text is not read", () => {
  const encoded = change(source, TEXT, "QWxsZXJnaWMgdG8gY29kZWluZQ==");
  const b64 = convert(change(encoded, `${TEXT}/@representation`, "B64"), { at });
  assert.equal(b64.version["cascade:narrativeText"], undefined);
});

test("An allergy links to the patient when the document has one recordTarget", () => {
  assert.equal(version["cascade:patient"].length, 1);
});

test("An allergy in a document with two recordTargets links to no patient, and says how many there are", () => {
  const unlinked = convert(add(source, "/ClinicalDocument", SECOND_PATIENT), { at });
  assert.equal(unlinked.version["cascade:patient"], undefined);
  assert.equal(unlinked.notes[""]["ccda:patientOfStatementNotStated"], "2^^xsd:integer");
});

test("AllergyConcernAct/id is not read: the allergy is named by its own id", () => {
  assert.equal(converted(`${ACT}/id/@extension`, "concern-2").record.id, record.id);
});

test("AllergyStatusObservation/value with no code states no status, the concern act's status is read", () => {
  const flavored = change(change(source, STATUS_VALUE, undefined), `${STATUS}/observation/value/@nullFlavor`, "UNK");
  assert.deepEqual(convert(change(flavored, ACT_STATUS, "completed"), { at }).version["cascade:clinicalStatus"], ["inactive"]);
});

const HIGH = (attribute) => add(source, TIME, `<high ${attribute}/>`);
const REACTION_ELEMENT = `${REACTION}/observation`;
const reactionOf = (made) => made.node(made.version["cascade:reaction"]);
const SEVERITY_OBSERVATION = `${SEVERITY}/observation`;
const INNER_SEVERITY = `${REACTION_ELEMENT}/entryRelationship/observation`;
// A severity whose value says only that it is outside the code list, with the words of the observation's text.
const worded = (observation, words) =>
  add(add(change(source, `${observation}/value`, undefined), observation, '<value xsi:type="CD" nullFlavor="OTH"/>'), observation, `<text>${words}</text>`);
const comment = (words) =>
  `<entryRelationship typeCode="SUBJ" inversionInd="true"><act classCode="ACT" moodCode="EVN"><templateId root="2.16.840.1.113883.10.20.22.4.64"/><code code="48767-8" codeSystem="${LOINC}"/><text>${words}</text><statusCode code="completed"/></act></entryRelationship>`;

test("AllergyIntoleranceObservation/effectiveTime/high/@value is abatementDate, and no onsetDate", () => {
  const read = convert(HIGH('value="20240601"'), { at }).version;
  assert.deepEqual(read["cascade:abatementDate"], ["2024-06-01^^xsd:date"]);
  assert.deepEqual(read["cascade:onsetDate"], version["cascade:onsetDate"]);
  assert.equal(version["cascade:abatementDate"], undefined);
});

test("AllergyIntoleranceObservation/effectiveTime/width ends no allergy: no abatementDate, still active, and listed as not carried", () => {
  const timed = add(change(source, `${at}/effectiveTime`, undefined), at, '<effectiveTime><low value="20140401"/><width value="3" unit="d"/></effectiveTime>');
  const read = convert(timed, { at }).version;
  assert.equal(read["cascade:abatementDate"], undefined);
  assert.deepEqual(read["cascade:clinicalStatus"], ["active"]);
  assert.ok(audit(timed).notCarried.some((place) => place.endsWith("/effectiveTime/width")));
});

test("AllergyIntoleranceObservation/effectiveTime/high/@nullFlavor is why there is no abatementDate", () => {
  assert.equal(convert(HIGH('nullFlavor="UNK"'), { at }).absent["cascade:abatementDate"], `${CODES}/nullflavor/UNK`);
});

test("AllergyIntoleranceObservation/effectiveTime/high: a nullFlavor other than UNK says nothing resolved, and is reported", () => {
  for (const flavor of ["NA", "NI", "PINF"]) {
    const read = convert(HIGH(`nullFlavor="${flavor}"`), { at });
    assert.equal(read.absent["cascade:abatementDate"], undefined, flavor);
    assert.deepEqual(reported(HIGH(`nullFlavor="${flavor}"`), "ccda:endNullFlavorNotCarried"), [flavor]);
  }
});

test("ReactionObservation/effectiveTime/high/@value is the abatementDate of its own reaction", () => {
  const read = convert(add(source, REACTION_ELEMENT, '<effectiveTime><high value="20190401"/></effectiveTime>'), { at });
  assert.deepEqual(reactionOf(read)["cascade:abatementDate"], ["2019-04-01^^xsd:date"]);
  assert.equal(read.version["cascade:abatementDate"], undefined);
  assert.equal(reactionOf(base)["cascade:abatementDate"], undefined);
});

test("SeverityObservation/text is the severity word only where its value has a nullFlavor", () => {
  assert.deepEqual(reactionOf(convert(worded(INNER_SEVERITY, "Mild "), { at }))["cascade:reactionSeverity"], ["mild"]);
  assert.deepEqual(convert(worded(SEVERITY_OBSERVATION, "Severe"), { at }).version["cascade:severityStatedForAllergy"], ["severe"]);
  const free = worded(INNER_SEVERITY, "rather bad");
  assert.equal(reactionOf(convert(free, { at }))["cascade:reactionSeverity"], undefined);
  assert.deepEqual(reported(free, "ccda:severityTextNotCarried"), ["rather bad"]);
});

test("SeverityObservation/text beside a coded value: the same word is read, another is reported", () => {
  const same = add(source, INNER_SEVERITY, "<text>Moderate</text>");
  assert.deepEqual(reported(same, "ccda:severityTextNotCarried"), []);
  assert.ok(!audit(same).notCarried.some((place) => /observation[^/]*\/text/.test(place)));
  const other = add(source, INNER_SEVERITY, "<text>Mild</text>");
  assert.deepEqual(reported(other, "ccda:severityTextNotCarried"), ["Mild"]);
  assert.deepEqual(reactionOf(convert(other, { at }))["cascade:reactionSeverity"], ["moderate"]);
  assert.deepEqual(reported(add(source, INNER_SEVERITY, "<text/>"), "ccda:severityTextNotCarried"), []);
});

test("CommentActivity of an allergy is its addedNoteText, and one of a reaction is the reaction's", () => {
  const own = add(source, at, comment("Patient carries a card"));
  assert.deepEqual(convert(own, { at }).version["cascade:addedNoteText"], ["Patient carries a card"]);
  assert.equal(reactionOf(convert(own, { at }))["cascade:addedNoteText"], undefined);
  const inReaction = convert(add(source, REACTION_ELEMENT, comment("After one dose")), { at });
  assert.deepEqual(reactionOf(inReaction)["cascade:addedNoteText"], ["After one dose"]);
  assert.equal(inReaction.version["cascade:addedNoteText"], undefined);
});

test("AllergyIntoleranceObservation with no id: what tells it from another is also the ends, the severity words and the comments", () => {
  const unidentified = (document) => change(document, `${at}/id`, undefined);
  const named = (document) => convert(unidentified(document), { at }).record.id;
  const ends = (value) => add(source, REACTION_ELEMENT, `<effectiveTime><high value="${value}"/></effectiveTime>`);
  const pairs = {
    abatement: [source, HIGH('nullFlavor="UNK"')],
    "reaction end": [ends("20190401"), ends("20190402")],
    severity: [worded(SEVERITY_OBSERVATION, "Mild"), worded(SEVERITY_OBSERVATION, "Severe")],
    "reaction severity": [worded(INNER_SEVERITY, "Mild"), worded(INNER_SEVERITY, "Severe")],
    comment: [source, add(source, at, comment("Card"))],
    "reaction comment": [source, add(source, REACTION_ELEMENT, comment("Card"))],
  };
  for (const [field, [one, other]] of Object.entries(pairs)) assert.notEqual(named(one), named(other), field);
});

test("AllergyIntoleranceObservation/id/@extension is a dct:identifier", () => {
  assert.deepEqual(version["dct:identifier"], ["allergy-1^^urn:oid:2.16.840.1.113883.19.5.99999.5"]);
});

const KNOWN_ABSENT = `<qualifier><name code="408729009" codeSystem="${SNOMED}"/><value code="410516002" codeSystem="${SNOMED}"/></qualifier>`;

test("AllergyIntoleranceObservation/value/qualifier saying it is absent is statedAbsent, as a negated one is", () => {
  const document = add(source, `${at}/value`, KNOWN_ABSENT);
  const read = convert(document, { at });
  statedAbsent(read.version);
  assert.deepEqual(read.version["cascade:allergenName"], version["cascade:allergenName"]);
  assert.deepEqual(read.version["cascade:allergenCode"], version["cascade:allergenCode"]);
  assert.equal(read.notes.value?.["ccda:valueQualifierNotCarried"], undefined);
  assert.ok(!audit(document).notCarried.some((lost) => /qualifier/.test(lost)));
});

// CDA: "the participations are not negated"; no standard says what a qualifier of an allergen denies.
test("AllergyIntoleranceObservation/playingEntity/code/qualifier saying it is absent leaves the allergy shown, and is reported", () => {
  const read = convert(add(source, `${ENTITY}/code`, KNOWN_ABSENT), { at });
  assert.equal(read.version["cascade:statedAbsent"], undefined);
  assert.deepEqual(read.version["cascade:allergenName"], version["cascade:allergenName"]);
  assert.equal(read.notes["participant/participantRole/playingEntity/code"]["ccda:valueQualifierNotCarried"], "410516002");
});

// SNOMED CT tells Known absent from No known, which its concepts of no known allergy have.
test("AllergyIntoleranceObservation: a value saying it is absent and naming no allergen is no record, never none known", () => {
  namesNothing(add(change(noAllergen, NEGATION, undefined), `${at}/value`, KNOWN_ABSENT), at);
});

test("AllergyIntoleranceObservation: with no id, one saying it is absent is named as a negated one is", () => {
  const withoutId = change(source, `${at}/id`, undefined);
  const named = (document) => convert(document, { at }).record.id;
  const absent = named(add(withoutId, `${at}/value`, KNOWN_ABSENT));
  assert.notEqual(absent, named(withoutId));
  assert.equal(absent, named(change(withoutId, NEGATION, "true")));
});

const saying = (code, name = "408729009") =>
  `<qualifier><name code="${name}" codeSystem="${SNOMED}"/><value code="${code}" codeSystem="${SNOMED}"/></qualifier>`;
const QUALIFIER = "ccda:valueQualifierNotCarried";

test("AllergyIntoleranceObservation: a qualifier saying Probably not present, or that something else is absent, leaves the allergy shown and is reported", () => {
  for (const [qualifier, held] of [[saying("410593006"), "410593006"], [saying("2667000", "39579001"), "2667000"]]) {
    for (const [place, note] of [[`${at}/value`, "value"], [`${ENTITY}/code`, "participant/participantRole/playingEntity/code"]]) {
      const read = convert(add(source, place, qualifier), { at });
      assert.equal(read.version["cascade:statedAbsent"], undefined, held);
      assert.deepEqual(read.version["cascade:allergenName"], version["cascade:allergenName"], held);
      assert.equal(read.version["cascade:reaction"].length, 1, held);
      assert.equal(read.notes[note][QUALIFIER], held);
    }
  }
});

test("AllergyIntoleranceObservation/@negationInd true with a qualifier saying absent is statedAbsent, and the qualifier is reported", () => {
  const read = convert(add(negated, `${at}/value`, KNOWN_ABSENT), { at });
  statedAbsent(read.version);
  assert.equal(read.notes.value[QUALIFIER], "410516002");
});

// 91936005 Allergy to penicillin: the value names the allergy, and "none known" would deny every other.
const penicillin = `<value xsi:type="CD" code="91936005" codeSystem="${SNOMED}" displayName="Allergy to penicillin"/>`;
const named = add(change(change(source, `${at}/participant`, undefined), `${at}/value`, undefined), at, penicillin);
const namedByValue = (read) => {
  assert.deepEqual(read["cascade:allergenCode"], [`${SNOMED_IRI}91936005`]);
  assert.deepEqual(read["cascade:allergenName"], ["Allergy to penicillin"]);
  assert.equal(read["cascade:noneKnownCode"], undefined);
};

test("AllergyIntoleranceObservation/value naming the allergy, with no allergen of a participant, is its allergenCode and allergenName", () => {
  for (const document of [named, add(named, at, NO_ALLERGEN)]) {
    const read = convert(document, { at });
    namedByValue(read.version);
    assert.equal(read.version["cascade:statedAbsent"], undefined);
    assert.equal(read.version["cascade:reaction"].length, 1);
    assert.equal(read.notes["value/@code"], undefined);
  }
});

test("AllergyIntoleranceObservation/value naming the allergy beside an allergen of a participant is not the allergen, and is reported", () => {
  const read = convert(change(source, VALUE, "91936005"), { at });
  assert.deepEqual(read.version["cascade:allergenName"], version["cascade:allergenName"]);
  assert.deepEqual(read.version["cascade:allergenCode"], version["cascade:allergenCode"]);
  assert.equal(read.notes["value/@code"]["ccda:allergyTypeNotMapped"], "91936005");
});

test("AllergyIntoleranceObservation/value naming the allergy, denied either way, is that allergy statedAbsent, never none known", () => {
  for (const document of [change(named, NEGATION, "true"), add(named, `${at}/value`, KNOWN_ABSENT), change(add(named, at, NO_ALLERGEN), NEGATION, "true")]) {
    const read = convert(document, { at }).version;
    statedAbsent(read);
    namedByValue(read);
  }
});

test("AllergyIntoleranceObservation/value: a denied one naming an allergy beside a type, or in words with no code, is that allergy statedAbsent", () => {
  const beside = convert(add(noAllergen, at, penicillin), { at }).version;
  statedAbsent(beside);
  namedByValue(beside);
  const worded = '<value xsi:type="CD" nullFlavor="OTH"><originalText>Penicillin allergy</originalText></value>';
  const inWords = convert(add(change(noAllergen, `${at}/value`, undefined), at, worded), { at }).version;
  statedAbsent(inWords);
  assert.deepEqual(inWords["cascade:allergenName"], ["Penicillin allergy"]);
});

test("ReactionObservation/value saying it is absent is no reaction; one saying something else is, or that it is probably not present, stays", () => {
  const reactions = (...qualifiers) => convert(add(source, `${REACTION}/observation/value`, qualifiers.join("")), { at });
  assert.equal(reactions(KNOWN_ABSENT).version["cascade:reaction"], undefined);
  for (const [qualifier, held] of [[saying("2667000", "246112005"), "2667000"], [saying("410593006"), "410593006"]]) {
    const read = reactions(qualifier);
    assert.equal(read.version["cascade:reaction"].length, 1, held);
    assert.equal(read.notes[REACTION_VALUE_NOTE][QUALIFIER], held);
  }
});
