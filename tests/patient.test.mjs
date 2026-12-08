// How each field of a C-CDA patient is mapped: a test for each line of vocab/ccda-carried.txt that the document's
// recordTarget reaches, its name starting with that line. tests/patient.xml is converted once; a test that needs the
// document to differ converts a copy with one place changed. Places are XPath, as `change` and `add` of
// small-tests.mjs take them, and a note's place is written relative to the patientRole ("patient/birthTime").
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { add, change, convert } from "./small-tests.mjs";

const source = readFileSync(new URL("./patient.xml", import.meta.url), "utf8");
const at = "//recordTarget/patientRole";
const { version, notes } = convert(source, { at });
const converted = (path, value) => convert(change(source, path, value), { at });
const carried = (path, value, term) => converted(path, value).version[term];

// The places a test sets or removes, written once.
const PATIENT = `${at}/patient`;
const FAMILY = `${PATIENT}/name/family`;
const GIVEN = `${PATIENT}/name/given[1]`;
const GENDER = `${PATIENT}/administrativeGenderCode`;
const GENDER_CODE = `${GENDER}/@code`;
const BIRTH = `${PATIENT}/birthTime`;
const DECEASED = `${PATIENT}/sdtc:deceasedInd/@value`;

// A note's place, relative to the patientRole.
const GENDER_NOTE = "patient/administrativeGenderCode/@code";

const NULL_FLAVORS = "https://ns.cascadeprotocol.org/codes/nullflavor";
const noGender = change(change(source, GENDER_CODE, undefined), `${GENDER}/@codeSystem`, undefined);
const noBirth = change(source, `${BIRTH}/@value`, undefined);
const withGender = (flavor) => convert(change(noGender, `${GENDER}/@nullFlavor`, flavor), { at });
const withBirth = (flavor) => convert(change(noBirth, `${BIRTH}/@nullFlavor`, flavor), { at });
const withDeath = (fragment) => convert(add(source, PATIENT, fragment), { at });
const DIED = '<sdtc:deceasedTime value="20250101"/>';
const PATIENT_ROLE = "POCD_MT000040.ClinicalDocument/recordTarget/patientRole";
const GENDER_LINE = `${PATIENT_ROLE}/patient/administrativeGenderCode`;

test(`${PATIENT_ROLE}/patient/name/family is the familyName`, () => {
  assert.deepEqual(version["foaf:familyName"], ["Meridian"]);
  assert.deepEqual(carried(FAMILY, "Other", "foaf:familyName"), ["Other"]);
});

test(`${PATIENT_ROLE}/patient/name/given is the first givenName only`, () => {
  assert.deepEqual(version["foaf:givenName"], ["Ada"]);
  assert.deepEqual(carried(GIVEN, "Bea", "foaf:givenName"), ["Bea"]);
});

test(`${GENDER_LINE}/@code F is female, M male`, () => {
  assert.deepEqual(version["cascade:administrativeGender"], ["female"]);
  assert.equal(notes[GENDER_NOTE], undefined);
  assert.deepEqual(carried(GENDER_CODE, "M", "cascade:administrativeGender"), ["male"]);
});

test(`${GENDER_LINE}/@code UN is other`, () => {
  assert.deepEqual(carried(GENDER_CODE, "UN", "cascade:administrativeGender"), ["other"]);
});

test(`${GENDER_LINE}/@code that the concept map does not hold is reported, not carried`, () => {
  const odd = converted(GENDER_CODE, "Q");
  assert.equal(odd.version["cascade:administrativeGender"], undefined);
  assert.deepEqual(odd.notes[GENDER_NOTE], { "ccda:administrativeGenderNotMapped": "Q" });
});

test(`${GENDER_LINE}/@codeSystem other than AdministrativeGender is reported, not carried`, () => {
  const other = converted(`${GENDER}/@codeSystem`, "2.16.840.1.113883.6.1");
  assert.equal(other.version["cascade:administrativeGender"], undefined);
  assert.deepEqual(other.notes[GENDER_NOTE], { "ccda:administrativeGenderNotMapped": "F" });
});

test(`${GENDER_LINE}/@nullFlavor is the reason the gender is absent`, () => {
  assert.equal(withGender("UNK").absent["cascade:administrativeGender"], `${NULL_FLAVORS}/UNK`);
  assert.equal(withGender("UNK").version["cascade:administrativeGender"], undefined);
});

test(`${PATIENT_ROLE}/patient/birthTime/@nullFlavor is the reason the birth date is absent`, () => {
  assert.equal(withBirth("UNK").absent["cascade:dateOfBirth"], `${NULL_FLAVORS}/UNK`);
  assert.equal(withBirth("UNK").version["cascade:dateOfBirth"], undefined);
});

test(`${PATIENT_ROLE}/patient/sdtc:deceasedInd/@value is whether the patient is deceased`, () => {
  assert.deepEqual(version["cascade:deceased"], ["false^^xsd:boolean"]);
  assert.deepEqual(carried(DECEASED, "true", "cascade:deceased"), ["true^^xsd:boolean"]);
});

test(`${PATIENT_ROLE}/patient/sdtc:deceasedTime/@value is the dateOfDeath`, () => {
  assert.deepEqual(withDeath(DIED).version["cascade:dateOfDeath"], ["2025-01-01^^xsd:date"]);
});

test(`${PATIENT_ROLE}/patient/sdtc:deceasedTime/@nullFlavor is the reason the date of death is absent`, () => {
  const unknown = withDeath('<sdtc:deceasedTime nullFlavor="UNK"/>');
  assert.equal(unknown.absent["cascade:dateOfDeath"], `${NULL_FLAVORS}/UNK`);
  assert.deepEqual(unknown.version["cascade:deceased"], ["false^^xsd:boolean"]);
});

// Beyond the list:

test("a gender nullFlavor that is no NullFlavor code is reported, not carried", () => {
  assert.deepEqual(withGender("XX").notes[""], { "ccda:nullFlavorNotListed": "XX" });
  assert.deepEqual(withGender("XX").absent, {});
});

test("a birth time nullFlavor that is no NullFlavor code is reported, not carried", () => {
  assert.deepEqual(withBirth("XX").notes[""], { "ccda:nullFlavorNotListed": "XX" });
  assert.deepEqual(withBirth("XX").absent, {});
});

test("a death time with a value is a death whatever the indicator says", () => {
  assert.deepEqual(withDeath(DIED).version["cascade:deceased"], ["true^^xsd:boolean"]);
});

test("a death time nullFlavor that is no NullFlavor code is reported, not carried", () => {
  const odd = withDeath('<sdtc:deceasedTime nullFlavor="XX"/>');
  assert.deepEqual([odd.notes[""], odd.absent], [{ "ccda:nullFlavorNotListed": "XX" }, {}]);
});

test("a patient's birthTime is the dateOfBirth, padded where written to the minute, as written kept", () => {
  assert.deepEqual(version["cascade:dateOfBirth"], ["1965-01-01^^xsd:date"]);
  const minute = converted(`${BIRTH}/@value`, "196501011230");
  const padded = minute.node(minute.version["cascade:paddedDateTime"]);
  assert.deepEqual(padded["cascade:timeAsWritten"], ["196501011230"]);
});

test("a patient's second name is not carried, the vocabulary holding one", () => {
  const two = convert(add(source, PATIENT, "<name><given>Zed</given><family>Second</family></name>"), { at });
  assert.deepEqual([two.version["foaf:givenName"], two.version["foaf:familyName"]], [["Ada"], ["Meridian"]]);
});

test("a death indicator padded with spaces is a true indicator", () => {
  assert.deepEqual(carried(DECEASED, " true ", "cascade:deceased"), ["true^^xsd:boolean"]);
});

test("a death indicator with only a nullFlavor states no death, so nothing is carried", () => {
  const unstated = change(source, DECEASED, undefined);
  const flavored = convert(change(unstated, `${PATIENT}/sdtc:deceasedInd/@nullFlavor`, "UNK"), { at });
  assert.equal(flavored.version["cascade:deceased"], undefined);
});

test("a patient's birthTime that is no time is no dateOfBirth, and is reported at the value", () => {
  const odd = converted(`${BIRTH}/@value`, "19651345");
  assert.equal(odd.version["cascade:dateOfBirth"], undefined);
  assert.deepEqual(odd.notes["patient/birthTime/@value"], { "ccda:timeNotRead": "19651345" });
});
