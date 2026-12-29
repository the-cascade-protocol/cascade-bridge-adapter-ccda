// How each field of a C-CDA allergy is carried: a test for each field that an allergy entry
// reaches, its name starting with the field's place. tests/allergy.xml is converted once; a test that needs the document to
// differ converts a copy with one place changed. Places are XPath, as `change` and `add` of
// small-tests.mjs take them, and a note's place is written relative to the allergy ("value/@code").
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { add, change, convert } from "./small-tests.mjs";

const source = readFileSync(new URL("./allergy.xml", import.meta.url), "utf8");
const at = "//entry/act/entryRelationship/observation";
const { version, record, notes } = convert(source, { at });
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
const OTHER_SYSTEM = "2.16.840.1.113883.5.1";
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
const SEVERE = `<value xsi:type="CD" code="24484000" codeSystem="${SNOMED}" displayName="Severe"/>`;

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

// A negated allergy is kept. Naming an allergen, it is refuted; naming none, it says none known, as the code C-CDA on FHIR's
// concept map CF-NoKnownAllergies maps its type to, and is not also refuted.
const SNOMED_IRI = "http://snomed.info/id/";
const negated = change(source, NEGATION, "true");
const noAllergen = change(negated, `${at}/participant`, undefined);
const noneKnown = (type) => convert(change(noAllergen, VALUE, type), { at });

test("AllergyIntoleranceObservation/@negationInd true naming an allergen is verificationStatus refuted, with its allergen", () => {
  const refuted = convert(negated, { at }).version;
  assert.deepEqual(refuted["cascade:verificationStatus"], ["refuted"]);
  assert.deepEqual(refuted["cascade:allergenCode"], version["cascade:allergenCode"]);
  assert.deepEqual(refuted["cascade:allergenName"], version["cascade:allergenName"]);
  assert.equal(refuted["cascade:noneKnownCode"], undefined);
  assert.equal(version["cascade:verificationStatus"], undefined);
});

test("AllergyIntoleranceObservation/@negationInd true naming an allergen by a name or a text, with no code of its own, is refuted", () => {
  const named = convert(change(negated, ENTITY_CODE, undefined), { at }).version;
  assert.deepEqual(named["cascade:verificationStatus"], ["refuted"]);
  assert.equal(named["cascade:noneKnownCode"], undefined);
  const worded = convert(change(change(negated, ENTITY_NAME, undefined), ENTITY_CODE, undefined), { at }).version;
  assert.deepEqual(worded["cascade:verificationStatus"], ["refuted"]);
  assert.equal(worded["cascade:noneKnownCode"], undefined);
});

test("AllergyIntoleranceObservation/@negationInd true naming no allergen is noneKnownCode, the code its type maps to, and not refuted", () => {
  for (const [type, none] of [["419199007", "716186003"], ["416098002", "409137002"], ["414285001", "429625007"]]) {
    const { version: read, notes: noted } = noneKnown(type);
    assert.deepEqual(read["cascade:noneKnownCode"], [`${SNOMED_IRI}${none}`], type);
    assert.equal(read["cascade:verificationStatus"], undefined, type);
    assert.equal(read["cascade:allergenCode"], undefined, type);
    assert.equal(noted["value/@code"]?.["ccda:noKnownAllergyNotMapped"], undefined, type);
  }
});

test("AllergyIntoleranceObservation/@negationInd true with an allergen of a nullFlavor alone names none: noneKnownCode", () => {
  const flavored = add(noAllergen, at, `<participant typeCode="CSM"><participantRole classCode="MANU">
    <playingEntity classCode="MMAT"><code nullFlavor="NA"/></playingEntity></participantRole></participant>`);
  const read = convert(flavored, { at }).version;
  assert.deepEqual(read["cascade:noneKnownCode"], [`${SNOMED_IRI}409137002`]);
  assert.equal(read["cascade:verificationStatus"], undefined);
  assert.equal(read["cascade:allergenCode"], undefined);
});

test("AllergyIntoleranceObservation/@negationInd true naming no allergen, of a type CF-NoKnownAllergies leaves unmapped, is noneKnownCode 716186003 and reported, never refuted", () => {
  for (const type of ["235719002", "418038007", "420134006", "1"]) {
    const { version: read, notes: noted } = noneKnown(type);
    assert.deepEqual(read["cascade:noneKnownCode"], [`${SNOMED_IRI}716186003`], type);
    assert.equal(read["cascade:verificationStatus"], undefined, type);
    assert.equal(read["cascade:allergenCode"], undefined, type);
    assert.equal(noted["value/@code"]["ccda:noKnownAllergyNotMapped"], type, type);
  }
  const system = convert(change(noAllergen, VALUE_SYSTEM, "2.16.840.1.113883.6.88"), { at });
  assert.deepEqual(system.version["cascade:noneKnownCode"], [`${SNOMED_IRI}716186003`]);
  assert.equal(system.version["cascade:verificationStatus"], undefined);
  assert.equal(system.notes["value/@code"]["ccda:noKnownAllergyNotMapped"], "416098002");
});

test("AllergyIntoleranceObservation/@negationInd true naming no allergen, with no type, is noneKnownCode 716186003, reported at the allergy, never refuted", () => {
  const { version: read, notes: noted } = convert(change(noAllergen, `${at}/value`, undefined), { at });
  assert.deepEqual(read["cascade:noneKnownCode"], [`${SNOMED_IRI}716186003`]);
  assert.equal(read["cascade:verificationStatus"], undefined);
  assert.ok("ccda:noKnownAllergyNotMapped" in noted[""]);
});

test("AllergyIntoleranceObservation/playingEntity/code/translation/@code alone naming the allergen is refuted with that allergen, never none known", () => {
  const onlyTranslated = change(change(change(negated, ENTITY_CODE, undefined), ENTITY_NAME, undefined), `${ENTITY}/code/originalText`, undefined);
  const named = convert(onlyTranslated, { at }).version;
  assert.deepEqual(named["cascade:verificationStatus"], ["refuted"]);
  assert.equal(named["cascade:noneKnownCode"], undefined);
  assert.ok(named["cascade:allergenCode"].includes(`${SNOMED_IRI}387494007`));
});

test("AllergyIntoleranceObservation/@negationInd not true, from any hand, is no negation: a plain allergy", () => {
  for (const value of ["false", "1", "TRUE", ""]) {
    const read = convert(change(noAllergen, NEGATION, value), { at }).version;
    assert.equal(read["cascade:verificationStatus"], undefined, value);
    assert.equal(read["cascade:noneKnownCode"], undefined, value);
  }
  assert.equal(converted(ACT_NEGATION, "true").version["cascade:verificationStatus"], undefined);
  assert.equal(converted(`${REACTION}/observation/@negationInd`, "true").version["cascade:verificationStatus"], undefined);
  assert.equal(converted(`${at}/@nullFlavor`, "NI").version["cascade:verificationStatus"], undefined);
});

test("AllergyIntoleranceObservation/@negationInd true, of an observation directly in the act, is refuted", () => {
  const denied = convert(change(direct, `${DIRECT}/@negationInd`, "true"), { at: DIRECT }).version;
  assert.deepEqual(denied["cascade:verificationStatus"], ["refuted"]);
  const none = convert(change(change(direct, `${DIRECT}/@negationInd`, "true"), `${DIRECT}/participant`, undefined), { at: DIRECT });
  assert.deepEqual(none.version["cascade:noneKnownCode"], [`${SNOMED_IRI}409137002`]);
});

test("AllergyIntoleranceObservation with a code for no known allergy, not negated, is an allergen code and no none-known code", () => {
  const coded = change(change(alone, ENTITY_CODE, "716186003"), ENTITY_SYSTEM, SNOMED);
  const read = convert(coded, { at }).version;
  assert.deepEqual(read["cascade:allergenCode"], [`${SNOMED_IRI}716186003`]);
  assert.equal(read["cascade:noneKnownCode"], undefined);
});

test("AllergyIntoleranceObservation/@negationInd true states its negation as the plain booleans only: a hostile literal is text", () => {
  const hostile = 'true"^^<http://www.w3.org/2001/XMLSchema#boolean> . <urn:x:a> <urn:x:b> "c';
  const read = convert(change(source, NEGATION, hostile), { at }).version;
  assert.equal(read["cascade:verificationStatus"], undefined);
  const odd = noneKnown('416098002"^^<urn:x> . <urn:x:a> <urn:x:b> "c');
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
  "AllergyIntoleranceObservation/participant/participantRole/playingEntity/code/translation/@codeSystem: not carried",
  () => {
    const other = converted(TRANSLATION_SYSTEM, OTHER_SYSTEM);
    assert.deepEqual(other.version["cascade:allergenCode"], [RXNORM_CODEINE]);
    assert.deepEqual(other.notes[""]["ccda:codeSystemNotMapped"], OTHER_SYSTEM);
  },
);

test(
  "AllergyIntoleranceObservation/participant/participantRole/playingEntity/code/translation/@codeSystem: both reported",
  () => {
    const second = add(source, `${ENTITY}/code`, `<translation code="1" codeSystem="${NDC}"/>`);
    const both = convert(change(second, `${TRANSLATION}[1]/@codeSystem`, OTHER_SYSTEM), { at });
    assert.deepEqual(both.notes[""]["ccda:codeSystemNotMapped"], [OTHER_SYSTEM, NDC]);
    assert.deepEqual(both.version["cascade:allergenCode"], [RXNORM_CODEINE]);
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
  assert.deepEqual(version["cascade:allergySeverity"], ["severe"]);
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

test("SeverityObservation = 2.16.840.1.113883.10.20.22.4.8: its value is allergySeverity", () => {
  assert.deepEqual(version["cascade:allergySeverity"], ["severe"]);
});

test("SeverityObservation/value/@code of mild and moderate are allergySeverity mild and moderate", () => {
  const severityOf = (code) => convert(change(noReactionSeverity, SEVERITY_VALUE, code), { at });
  assert.deepEqual(severityOf("255604002").version["cascade:allergySeverity"], ["mild"]);
  assert.deepEqual(severityOf("6736007").version["cascade:allergySeverity"], ["moderate"]);
});

test("SeverityObservation/value/@code of a reaction is allergySeverity where the allergy states none", () => {
  assert.deepEqual(carried(SEVERITY, undefined, "cascade:allergySeverity"), ["moderate"]);
});

test("SeverityObservation/value/@code of a reaction more severe than the allergy's own is allergySeverity", () => {
  assert.deepEqual(carried(SEVERITY_VALUE, "255604002", "cascade:allergySeverity"), ["moderate"]);
});

test("SeverityObservation/value/@code of the most severe of two reactions is allergySeverity", () => {
  const second = nestedObservation("4.9", `${RASH}${nestedObservation("4.8", SEVERE)}`);
  const twoReactions = convert(add(noOwnSeverity, at, second), { at });
  assert.deepEqual(twoReactions.version["cascade:allergySeverity"], ["severe"]);
});

test("SeverityObservation/value/@code of a reaction that is not the one carried is reported at its code", () => {
  const milder = converted(SEVERITY_VALUE, "255604002");
  assert.deepEqual(milder.version["cascade:allergySeverity"], ["moderate"]);
  assert.deepEqual(milder.notes[SEVERITY_NOTE], { "ccda:severityNotCarried": "255604002" });
  const reactionWorse = convert(change(change(source, SEVERITY_VALUE, "255604002"), REACTION_SEVERITY, "24484000"), { at });
  assert.deepEqual(reactionWorse.version["cascade:allergySeverity"], ["severe"]);
  assert.deepEqual(reactionWorse.notes[SEVERITY_NOTE], { "ccda:severityNotCarried": "255604002" });
});

test("SeverityObservation/value/@code held back by one the concept map does not hold is reported, not dropped silently", () => {
  const held = converted(SEVERITY_VALUE, "1");
  assert.equal(held.version["cascade:allergySeverity"], undefined);
  assert.deepEqual(held.notes[REACTION_SEVERITY_NOTE], { "ccda:severityNotCarried": "6736007" });
});

test(
  "SeverityObservation/value/@code that the concept map does not hold is reported, and no lesser one is carried",
  () => {
    const unmapped = converted(SEVERITY_VALUE, "1");
    assert.deepEqual(unmapped.notes[SEVERITY_NOTE], { "ccda:severityNotMapped": "1" });
    assert.equal(unmapped.version["cascade:allergySeverity"], undefined);
  },
);

test("SeverityObservation/value/@code that the concept map does not hold leaves a severe one carried", () => {
  const unmapped = converted(REACTION_SEVERITY, "1");
  assert.deepEqual(unmapped.version["cascade:allergySeverity"], ["severe"]);
});

test(
  "SeverityObservation/value/@code of a reaction that the concept map does not hold is reported at the reaction",
  () => {
    const unmapped = converted(REACTION_SEVERITY, "1");
    assert.deepEqual(unmapped.notes[REACTION_SEVERITY_NOTE], { "ccda:severityNotMapped": "1" });
  },
);

test("SeverityObservation/value/@codeSystem: a code outside SNOMED CT is reported; no lesser one is carried", () => {
  const loinc = converted(SEVERITY_SYSTEM, LOINC);
  assert.deepEqual(loinc.notes[SEVERITY_NOTE], { "ccda:severityNotMapped": "24484000" });
  assert.equal(loinc.version["cascade:allergySeverity"], undefined);
});

test("SeverityObservation/value/@codeSystem: a reaction's code outside SNOMED CT is reported, not carried", () => {
  const loinc = convert(change(noOwnSeverity, REACTION_SEVERITY_SYSTEM, LOINC), { at });
  assert.deepEqual(loinc.notes[REACTION_ONLY_NOTE], { "ccda:severityNotMapped": "6736007" });
  assert.equal(loinc.version["cascade:allergySeverity"], undefined);
});

test("SeverityObservation/value/@displayName that is not the concept map's label is reported, the code carried", () => {
  const renamed = converted(SEVERITY_DISPLAY, "Very bad");
  assert.deepEqual(renamed.notes[SEVERITY_DISPLAY_NOTE], VERY_BAD);
  assert.deepEqual(renamed.version["cascade:allergySeverity"], ["severe"]);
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

test("ReactionObservation = 2.16.840.1.113883.10.20.22.4.9: its value is reactionManifestationText", () => {
  assert.deepEqual(version["cascade:reactionManifestationText"], ["Nausea"]);
});

test("ReactionObservation/value/@code is reactionManifestationCode", () => {
  assert.deepEqual(version["cascade:reactionManifestationCode"], [SNOMED_NAUSEA]);
});

test("ReactionObservation/value/@displayName and /@code are carried for every reaction, not the first alone", () => {
  const two = convert(add(source, at, nestedObservation("4.9", RASH)), { at });
  assert.deepEqual(two.version["cascade:reactionManifestationText"], ["Nausea", "Rash"]);
  assert.deepEqual(two.version["cascade:reactionManifestationCode"], [SNOMED_RASH, SNOMED_NAUSEA]);
});

test("ReactionObservation/value/@codeSystem: an NDC is not carried as a manifestation, and is reported", () => {
  const ndc = converted(REACTION_SYSTEM, NDC);
  assert.equal(ndc.version["cascade:reactionManifestationCode"], undefined);
  assert.deepEqual(ndc.notes[""]["ccda:codeSystemNotMapped"], NDC);
});

test("ReactionObservation/value/@code of spaces is not carried, and is reported", () => {
  const blank = reactionCoded("  ", SNOMED);
  assert.equal(blank.version["cascade:reactionManifestationCode"], undefined);
  assert.equal(blank.notes[""]["ccda:codeNotCarried"], SNOMED);
});

test("ReactionObservation/value/translation in a system the list holds is a reactionManifestationCode too", () => {
  const translated = add(source, `${REACTION}/observation/value`, `<translation code="2670" codeSystem="2.16.840.1.113883.6.88"/>`);
  const codes = convert(translated, { at }).version["cascade:reactionManifestationCode"];
  assert.deepEqual([...codes].sort(), [SNOMED_NAUSEA, RXNORM_CODEINE].sort());
});

// A reaction's code is read as an allergen's is, whose test above goes through the list.
test("ReactionObservation/value/@codeSystem: a system other than SNOMED CT that the list holds is carried", () => {
  const rxnorm = reactionCoded("2670", "2.16.840.1.113883.6.88");
  assert.deepEqual(rxnorm.version["cascade:reactionManifestationCode"], [RXNORM_CODEINE]);
  assert.equal(rxnorm.notes[""], undefined);
});

test("ReactionObservation/entryRelationship holds the reaction's severity", () => {
  const mild = convert(change(noOwnSeverity, REACTION_SEVERITY, "255604002"), { at });
  assert.deepEqual(mild.version["cascade:allergySeverity"], ["mild"]);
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
