// How each field of a C-CDA patient is carried: a test for each field that the document's
// recordTarget reaches, its name starting with the field's place. tests/patient.xml is converted once; a test that needs the
// document to differ converts a copy with one place changed. Places are XPath, as `change` and `add` of
// small-tests.mjs take them, and a note's place is written relative to the patientRole ("patient/birthTime").
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { add, change, convert, notCarried } from "./small-tests.mjs";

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

const named = (converted) => (converted.version["cascade:name"] ?? []).map(converted.node);
const name = (document) => named(convert(document, { at }));

test(`${PATIENT_ROLE}/patient/name/family is the familyName of a name node`, () => {
  assert.deepEqual(name(source).map((one) => one["foaf:familyName"]), [["Meridian"]]);
  assert.deepEqual(name(change(source, FAMILY, "Other"))[0]["foaf:familyName"], ["Other"]);
  assert.equal(version["foaf:familyName"], undefined);
});

test(`${PATIENT_ROLE}/patient/name/given is the first givenName, the others in order otherGivenNames`, () => {
  const [one] = name(add(source, `${PATIENT}/name`, "<given>Cee</given>"));
  assert.deepEqual([one["foaf:givenName"], one["cascade:otherGivenNames"]], [["Ada"], ["B Cee"]]);
  assert.equal(version["foaf:givenName"], undefined);
});

test(`${PATIENT_ROLE}/patient/name, each a node with its prefix, suffix, use and validTime`, () => {
  const second = `<name use="P"><prefix>Dr</prefix><given>Zed</given><family>Second</family><suffix>Jr</suffix><suffix>PhD</suffix>
    <validTime><low value="2001"/><high value="20100203"/></validTime></name>`;
  const two = convert(add(source, PATIENT, second), { at });
  const names = Object.fromEntries(named(two).map((one) => [one["foaf:givenName"][0], one]));
  assert.deepEqual(names.Ada["cascade:nameUse"], ["usual"]);
  assert.deepEqual(names.Zed["cascade:nameUse"], ["anonymous"]);
  assert.deepEqual(names.Zed["cascade:namePrefix"], ["Dr"]);
  assert.deepEqual(names.Zed["cascade:nameSuffix"], ["Jr PhD"]);
  assert.deepEqual(names.Zed["cascade:namePeriodStart"], ["2001^^xsd:gYear"]);
  assert.deepEqual(names.Zed["cascade:namePeriodEnd"], ["2010-02-03^^xsd:date"]);
});

test(`${PATIENT_ROLE}/patient/name of text and no parts keeps the text`, () => {
  const text = convert(add(source, PATIENT, "<name>Ada of Meridian</name>"), { at });
  assert.ok(named(text).some((one) => one["foaf:name"]?.[0] === "Ada of Meridian"));
});

test(`${PATIENT_ROLE}/patient/name/@use that FHIR has no use for is reported, the name carried`, () => {
  const search = converted(`${PATIENT}/name/@use`, "SRCH");
  assert.equal(named(search)[0]["cascade:nameUse"], undefined);
  assert.deepEqual(search.notes["patient/name"], { "ccda:useNotMapped": "SRCH" });
});

test(`${PATIENT_ROLE}/patient/name/@use of several codes writes the use that says least current, and reports the rest`, () => {
  const use = (written) => name(change(source, `${PATIENT}/name/@use`, written))[0]["cascade:nameUse"][0];
  assert.deepEqual(["C", "OR", "M", "OLD", "T", "SRCH L"].map(use), ["official", "official", "maiden", "old", "temp", "usual"]);
  assert.deepEqual(["L C", "C L", "OLD C", "M A"].map(use), ["official", "official", "old", "maiden"]);
  const two = converted(`${PATIENT}/name/@use`, "L C");
  assert.deepEqual(two.notes["patient/name"], { "ccda:onlyFirstCarried": "L" });
});

test(`${PATIENT_ROLE}/patient/name/@nullFlavor is why the person has no name, and words beside one are carried`, () => {
  const bare = change(change(change(source, `${PATIENT}/name/given[2]`, undefined), GIVEN, undefined), FAMILY, undefined);
  const flavored = convert(change(bare, `${PATIENT}/name/@nullFlavor`, "UNK"), { at });
  assert.equal(flavored.absent["cascade:name"], `${NULL_FLAVORS}/UNK`);
  assert.equal(flavored.version["cascade:name"], undefined);
  const worded = converted(`${PATIENT}/name/@nullFlavor`, "UNK");
  assert.equal(named(worded).length, 1);
  assert.deepEqual(worded.notes["patient/name"], { "ccda:nullFlavorNotHeld": "UNK" });
});

test(`${PATIENT_ROLE}/patient/name of blank parts is no node and is reported`, () => {
  const blank = convert(add(source, PATIENT, "<name><given> </given></name>"), { at });
  assert.equal(named(blank).length, 1);
  assert.deepEqual(blank.notes["patient/name[2]/given"], { "ccda:elementStatesNothing": undefined });
});

const listed = (one, term) => (one.version[term] ?? []).map(one.node);
const withRole = (fragment) => convert(add(source, at, fragment), { at });
const withPerson = (fragment) => convert(add(source, PATIENT, fragment), { at });
const PHONE = "<telecom use=\"HP\" value=\"tel:+1(555)555-2003\"/>";

test(`${PATIENT_ROLE}/id is a dct:identifier typed by its root, a social security number in FHIR's system`, () => {
  assert.deepEqual(version["dct:identifier"], ["pat-1^^urn:oid:2.16.840.1.113883.19.5.99999.2"]);
  const ssn = withRole('<id root="2.16.840.1.113883.4.1" extension="444222222"/>');
  assert.ok(ssn.version["dct:identifier"].includes("444222222^^http://hl7.org/fhir/sid/us-ssn"));
  const odd = withRole('<id root="local" extension="x9"/>');
  assert.equal(odd.version["dct:identifier"].length, 1);
  assert.deepEqual(odd.notes["id[2]"], { "ccda:identifierNoSystem": "x9" });
  const blank = withRole('<id root="2.16.840.1.113883.19.5" extension=" "/>');
  assert.equal(blank.version["dct:identifier"].length, 1);
});

test(`${PATIENT_ROLE}/addr is an address node with its use, type and useablePeriod`, () => {
  const one = withRole(`<addr use="TMP PST"><streetAddressLine>1 Main St</streetAddressLine><streetAddressLine>Flat 2</streetAddressLine>
    <city>Springfield</city><county>Sangamon</county><state>IL</state><postalCode>62701</postalCode><country>US</country>
    <useablePeriod xsi:type="IVL_TS"><low value="20200101"/><high nullFlavor="UNK"/></useablePeriod></addr>`);
  const [node] = listed(one, "cascade:address");
  assert.deepEqual(node["vcard:street-address"], ["1 Main St\nFlat 2"]);
  assert.deepEqual(
    ["vcard:locality", "cascade:addressDistrict", "vcard:region", "vcard:postal-code", "vcard:country-name"].map((term) => node[term][0]),
    ["Springfield", "Sangamon", "IL", "62701", "US"],
  );
  assert.deepEqual([node["cascade:addressUse"], node["cascade:addressType"]], [["temp"], ["postal"]]);
  assert.deepEqual(node["cascade:addressPeriodStart"], ["2020-01-01^^xsd:date"]);
  assert.equal(node["cascade:addressPeriodEnd"], undefined);
  assert.equal(one.node(node["cascade:valueAbsentForReason"])["cascade:absentReasonCode"][0], `${NULL_FLAVORS}/UNK`);
});

test(`${PATIENT_ROLE}/telecom is a contact point, its system the URL scheme and its value what follows`, () => {
  const one = withRole(`${PHONE}<telecom use="PG" value="tel: 12"/><telecom value="mailto:ada@example.org"/>
    <telecom value="http://example.org/ada"/>`);
  const points = listed(one, "cascade:contactPoint")
    .map((node) => [node["cascade:contactPointSystem"][0], node["cascade:contactPointValue"][0], node["cascade:contactPointUse"]?.[0]])
    .sort();
  assert.deepEqual(points, [
    ["email", "ada@example.org", undefined],
    ["pager", "12", "mobile"],
    ["phone", "+1(555)555-2003", "home"],
    ["url", "http://example.org/ada", undefined],
  ]);
});

test(`${PATIENT_ROLE}/telecom with no scheme is reported, one with a nullFlavor and no value writes nothing`, () => {
  const bare = withRole('<telecom value="555-2003"/>');
  assert.equal(bare.version["cascade:contactPoint"], undefined);
  assert.deepEqual(bare.notes["telecom"], { "ccda:telecomSchemeNotMapped": "555-2003" });
  assert.deepEqual(withRole('<telecom value="http://"/>').notes["telecom"], { "ccda:elementStatesNothing": "http://" });
  const flavored = withRole('<telecom nullFlavor="UNK"/>');
  assert.equal(flavored.version["cascade:contactPoint"], undefined);
  assert.deepEqual(flavored.notes["telecom"], { "ccda:nullFlavorNotHeld": "UNK" });
  assert.deepEqual(withRole("<telecom/>").notes["telecom"], { "ccda:elementStatesNothing": undefined });
});

const CDC = "urn:oid:2.16.840.1.113883.6.238";
const race = (element, code, more = "") => `<${element} code="${code}" codeSystem="2.16.840.1.113883.6.238" ${more}/>`;

test(`${PATIENT_ROLE}/patient/raceCode and sdtc:raceCode are one race node, the display its text`, () => {
  const one = withPerson(race("raceCode", "2106-3", 'displayName="White"') + race("sdtc:raceCode", "2076-8", 'displayName="Hawaiian"'));
  const [node, ...rest] = listed(one, "cascade:race");
  assert.equal(rest.length, 0);
  assert.deepEqual(node["cascade:raceCode"], [`2076-8^^${CDC}`, `2106-3^^${CDC}`]);
  assert.deepEqual(node["cascade:raceText"], ["White, Hawaiian"]);
  const worded = withPerson('<raceCode code="2106-3" codeSystem="2.16.840.1.113883.6.238" displayName="White"><originalText>pale</originalText></raceCode>');
  assert.deepEqual(listed(worded, "cascade:race")[0]["cascade:raceText"], ["pale"]);
});

test(`${PATIENT_ROLE}/patient/raceCode/@nullFlavor, or a code of NullFlavor, is why the race is absent`, () => {
  for (const element of ['<raceCode nullFlavor="ASKU"/>', '<raceCode code="ASKU" codeSystem="2.16.840.1.113883.5.1008"/>']) {
    const one = withPerson(element);
    const [node] = listed(one, "cascade:race");
    assert.equal(node["cascade:raceCode"], undefined);
    const absent = one.node(node["cascade:valueAbsentForReason"]);
    assert.deepEqual(absent["cascade:absentValueProperty"], ["cascade:raceCode"]);
    assert.deepEqual(absent["cascade:absentReasonCode"], [`${NULL_FLAVORS}/ASKU`]);
  }
});

test(`${PATIENT_ROLE}/patient/ethnicGroupCode and sdtc:ethnicGroupCode are one ethnicity node`, () => {
  const one = withPerson(race("ethnicGroupCode", "2135-2") + race("sdtc:ethnicGroupCode", "2148-5"));
  assert.deepEqual(listed(one, "cascade:ethnicity")[0]["cascade:ethnicityCode"], [`2135-2^^${CDC}`, `2148-5^^${CDC}`]);
});

test(`${PATIENT_ROLE}/patient/languageCommunication is a communication node, its mode and proficiency reported`, () => {
  const one = withPerson(`<languageCommunication><languageCode code="en"/><preferenceInd value="true"/></languageCommunication>
    <languageCommunication><languageCode code="es-MX"/><modeCode code="ESP" codeSystem="2.16.840.1.113883.5.60"/>
    <proficiencyLevelCode code="G" codeSystem="2.16.840.1.113883.5.61"/><preferenceInd value="false"/></languageCommunication>`);
  const spoken = listed(one, "cascade:communication").map((node) => [node["dct:language"][0], node["cascade:languagePreferred"][0]]);
  assert.deepEqual(spoken.sort(), [["en", "true^^xsd:boolean"], ["es-MX", "false^^xsd:boolean"]]);
  assert.deepEqual(one.notes["patient/languageCommunication[2]/modeCode"], { "ccda:languageProficiencyNotCarried": "ESP" });
  assert.deepEqual(one.notes["patient/languageCommunication[2]/proficiencyLevelCode"], { "ccda:languageProficiencyNotCarried": "G" });
});

test(`${PATIENT_ROLE}/patient/languageCommunication of a language name or a nullFlavor`, () => {
  const named_ = withPerson('<languageCommunication><languageCode code="English language"/></languageCommunication>');
  assert.equal(named_.version["cascade:communication"], undefined);
  assert.deepEqual(named_.notes["patient/languageCommunication/languageCode"], { "ccda:languageNotCarried": "English language" });
  const unknown = withPerson('<languageCommunication><languageCode nullFlavor="UNK"/></languageCommunication>');
  const [node] = listed(unknown, "cascade:communication");
  assert.deepEqual(unknown.node(node["cascade:valueAbsentForReason"])["cascade:absentValueProperty"], ["dct:language"]);
});

test(`${PATIENT_ROLE}/patient/maritalStatusCode is the marital status, with its text`, () => {
  const one = withPerson('<maritalStatusCode code="M" displayName="Married" codeSystem="2.16.840.1.113883.5.2"/>');
  assert.deepEqual(one.version["cascade:maritalStatusCodeInOtherSystem"], ["M^^http://terminology.hl7.org/CodeSystem/v3-MaritalStatus"]);
  assert.deepEqual(one.version["cascade:maritalStatusText"], ["Married"]);
  assert.deepEqual(withPerson("<maritalStatusCode/>").notes["patient/maritalStatusCode"], { "ccda:elementStatesNothing": undefined });
});

const ROLE_CODE = "http://terminology.hl7.org/CodeSystem/v3-RoleCode";

test(`${PATIENT_ROLE}/patient/guardian is a contact party, GUARD beside its own code, its facts not the patient's`, () => {
  const one = withPerson(`<guardian><code code="FTH" displayName="father" codeSystem="2.16.840.1.113883.5.111"/>
    <addr><city>Beaverton</city></addr>${PHONE}<guardianPerson><name><given>Boris</given></name></guardianPerson>
    <guardianOrganization><name>Wards Office</name></guardianOrganization></guardian>`);
  const [party] = listed(one, "cascade:contactParty");
  assert.deepEqual(party["cascade:relationshipToSubject"], [`FTH^^${ROLE_CODE}`, `GUARD^^${ROLE_CODE}`]);
  assert.deepEqual(party["cascade:relationshipToSubjectText"], ["father"]);
  assert.deepEqual(one.node(party["cascade:name"])["foaf:givenName"], ["Boris"]);
  assert.deepEqual(one.node(party["cascade:address"])["vcard:locality"], ["Beaverton"]);
  assert.deepEqual(one.node(party["cascade:contactPoint"])["cascade:contactPointSystem"], ["phone"]);
  assert.equal(one.version["cascade:address"], undefined);
  assert.equal(one.version["cascade:contactPoint"], undefined);
  assert.equal(named(one).length, 1);
  assert.deepEqual(one.notes["patient/guardian/guardianOrganization"], { "ccda:contactOrganizationNotCarried": "Wards Office" });
});

const HISTORY = "(//structuredBody)";
const observed = (...observations) =>
  `<component><section><templateId root="2.16.840.1.113883.10.20.22.2.17"/><code code="29762-2" codeSystem="2.16.840.1.113883.6.1"/>
    <text>Social history.</text>${observations.map((one) => `<entry>${one}</entry>`).join("")}</section></component>`;
const observation = (template, code, value, more = "") =>
  `<observation classCode="OBS" moodCode="EVN" ${more}><templateId root="${template}"/>
    <templateId root="2.16.840.1.113883.10.20.22.4.38"/><code code="${code}" codeSystem="2.16.840.1.113883.6.1"/>
    <statusCode code="completed"/><effectiveTime value="2020"/><value xsi:type="CD" ${value}/></observation>`;
const history = (...observations) => convert(add(source, HISTORY, observed(...observations)), { at });
const BIRTH_SEX = (value, more) => observation("2.16.840.1.113883.10.20.22.4.200", "76689-9", value, more);
const SEX = (value, more) => observation("2.16.840.1.113883.10.20.22.4.507", "46098-0", value, more);
const IDENTITY = (value) => observation("2.16.840.1.113883.10.20.34.3.45", "76691-5", value);
const TRIBE = (value) => observation("2.16.840.1.113883.10.20.22.4.506", "95370-3", value);
const FEMALE = 'code="F" codeSystem="2.16.840.1.113883.5.1"';
const MALE = 'code="M" codeSystem="2.16.840.1.113883.5.1"';
const SNOMED = (code) => `code="${code}" codeSystem="2.16.840.1.113883.6.96"`;
const GENDERS = "http://terminology.hl7.org/CodeSystem/v3-AdministrativeGender";

test("Birth Sex Observation = 2.16.840.1.113883.10.20.22.4.200 is the birthSex, each as stated, and no record", () => {
  const one = history(BIRTH_SEX(FEMALE), BIRTH_SEX(MALE));
  assert.deepEqual(one.version["cascade:birthSex"], [`F^^${GENDERS}`, `M^^${GENDERS}`]);
  assert.throws(() => convert(add(source, HISTORY, observed(BIRTH_SEX(FEMALE))), { at: "//observation" }), /no record/);
});

test("a birth sex of nullFlavor OTH is why it is absent, and beside a code the code alone is written", () => {
  assert.equal(history(BIRTH_SEX('nullFlavor="OTH"')).absent["cascade:birthSex"], `${NULL_FLAVORS}/OTH`);
  const both = history(BIRTH_SEX(FEMALE), BIRTH_SEX('nullFlavor="UNK"'));
  assert.deepEqual(both.version["cascade:birthSex"], [`F^^${GENDERS}`]);
  assert.equal(both.absent["cascade:birthSex"], undefined);
});

test("a negated birth sex observation is not a statement", () => {
  const one = history(BIRTH_SEX(FEMALE, 'negationInd="true"'));
  assert.equal(one.version["cascade:birthSex"], undefined);
  const notes = Object.values(one.notes).map((note) => Object.keys(note)).flat();
  assert.ok(notes.includes("ccda:patientObservationNotStated"));
});

test("Sex Observation = 2.16.840.1.113883.10.20.22.4.507 is the sex, never from the administrative gender", () => {
  assert.equal(version["cascade:sex"], undefined);
  assert.deepEqual(history(SEX(SNOMED("248152002"))).version["cascade:sex"], ["248152002^^http://snomed.info/sct"]);
});

test("Gender Identity Observation = 2.16.840.1.113883.10.20.34.3.45 is the genderIdentity, codes and words", () => {
  const one = history(IDENTITY(`${SNOMED("446141000124107")} displayName="Female gender identity"`), IDENTITY('nullFlavor="ASKU"'));
  assert.deepEqual(one.version["cascade:genderIdentity"], ["446141000124107^^http://snomed.info/sct"]);
  assert.deepEqual(one.version["cascade:genderIdentityText"], ["Female gender identity"]);
  assert.equal(one.absent["cascade:genderIdentity"], `${NULL_FLAVORS}/ASKU`);
});

test("Tribal Affiliation Observation = 2.16.840.1.113883.10.20.22.4.506 is a tribalAffiliation node", () => {
  const one = history(TRIBE('code="1" displayName="A Tribe" codeSystem="2.16.840.1.113883.5.140"'));
  const [node] = listed(one, "cascade:tribalAffiliation");
  assert.deepEqual(node["cascade:tribalAffiliationCodeInOtherSystem"], ["1^^http://terminology.hl7.org/CodeSystem/v3-TribalEntityUS"]);
  assert.deepEqual(node["cascade:tribalAffiliationText"], ["A Tribe"]);
  assert.equal(node["cascade:tribalEnrolled"], undefined);
});

const RELATIVE = '<subject><relatedSubject classCode="PRS"><code code="MTH" codeSystem="2.16.840.1.113883.5.111"/></relatedSubject></subject>';

test("a Social History section of another subject states nothing of the patient, and each observation is reported", () => {
  const theirs = observed(BIRTH_SEX(FEMALE), SEX(SNOMED("248152002")), IDENTITY(SNOMED("446141000124107")), TRIBE('code="1" codeSystem="2.16.840.1.113883.5.140"'));
  const one = convert(add(source, HISTORY, theirs.replace("<text>", `${RELATIVE}<text>`)), { at });
  for (const term of ["cascade:birthSex", "cascade:sex", "cascade:genderIdentity", "cascade:tribalAffiliation"]) {
    assert.equal(one.version[term], undefined, term);
  }
  const told = Object.values(one.notes).filter((note) => note["ccda:patientObservationNotStated"] !== undefined);
  assert.equal(told.length, 4);
});

const nullFlavored = (code, system) => `code="${code}" codeSystem="${system}"`;

test("a code of NullFlavor under another root is why a sex, birth sex or gender identity is absent", () => {
  const one = history(
    BIRTH_SEX(`${nullFlavored("UNK", "2.16.840.1.113883.5.1")} displayName="Prefer not to say"`),
    SEX(SNOMED("OTH")),
    IDENTITY(`${SNOMED("ASKU")} displayName="Not saying"`),
  );
  for (const [term, flavor] of [["birthSex", "UNK"], ["sex", "OTH"], ["genderIdentity", "ASKU"]]) {
    assert.equal(one.version[`cascade:${term}`], undefined, term);
    assert.equal(one.absent[`cascade:${term}`], `${NULL_FLAVORS}/${flavor}`, term);
  }
  assert.deepEqual(one.version["cascade:genderIdentityText"], ["Not saying"]);
  const left = notCarried(add(source, HISTORY, observed(BIRTH_SEX(`${nullFlavored("UNK", "2.16.840.1.113883.5.1")} displayName="Prefer not to say"`))));
  assert.ok(Object.keys(left).some((place) => place.endsWith("/value/@displayName")), JSON.stringify(Object.keys(left)));
});

test(`${PATIENT_ROLE}/patient/raceCode, ethnicGroupCode, maritalStatusCode, language and guardian code: a NullFlavor code is no code`, () => {
  const one = withPerson(`${race("raceCode", "UNK")}${race("ethnicGroupCode", "ASKU", 'displayName="Declined"')}
    <maritalStatusCode code="UNK" displayName="Not known" codeSystem="2.16.840.1.113883.5.2"/>
    <languageCommunication><languageCode code="UNK"/></languageCommunication>
    <guardian><code code="UNK" displayName="Unclear" codeSystem="2.16.840.1.113883.5.111"/></guardian>`);
  for (const [term, coded] of [["race", "raceCode"], ["ethnicity", "ethnicityCode"]]) {
    const [node] = listed(one, `cascade:${term}`);
    assert.equal(node[`cascade:${coded}`], undefined);
    assert.deepEqual(one.node(node["cascade:valueAbsentForReason"])["cascade:absentValueProperty"], [`cascade:${coded}`]);
  }
  assert.deepEqual(listed(one, "cascade:ethnicity")[0]["cascade:ethnicityText"], ["Declined"]);
  assert.equal(one.version["cascade:maritalStatusCodeInOtherSystem"], undefined);
  assert.equal(one.absent["cascade:maritalStatusCode"], `${NULL_FLAVORS}/UNK`);
  assert.deepEqual(one.version["cascade:maritalStatusText"], ["Not known"]);
  const [spoken] = listed(one, "cascade:communication");
  assert.equal(spoken["dct:language"], undefined);
  assert.equal(one.node(spoken["cascade:valueAbsentForReason"])["cascade:absentReasonCode"][0], `${NULL_FLAVORS}/UNK`);
  const [party] = listed(one, "cascade:contactParty");
  assert.deepEqual(party["cascade:relationshipToSubject"], [`GUARD^^${ROLE_CODE}`]);
  assert.deepEqual(party["cascade:relationshipToSubjectText"], ["Unclear"]);
  assert.deepEqual(one.notes["patient/guardian/code"], { "ccda:nullFlavorNotHeld": "UNK" });
});

test(`${PATIENT_ROLE}/patient/guardian/code INV of RoleCode, and a lower-case language tag, stay codes`, () => {
  const one = withPerson(`<guardian><code code="INV" codeSystem="2.16.840.1.113883.5.111"/></guardian>
    <languageCommunication><languageCode code="nav"/></languageCommunication>`);
  assert.deepEqual(listed(one, "cascade:contactParty")[0]["cascade:relationshipToSubject"], [`GUARD^^${ROLE_CODE}`, `INV^^${ROLE_CODE}`]);
  assert.deepEqual(listed(one, "cascade:communication")[0]["dct:language"], ["nav"]);
});

test(`${PATIENT_ROLE}/addr/useablePeriod, the first is the period and each other is reported`, () => {
  const one = withRole(`<addr><city>C</city><useablePeriod xsi:type="IVL_TS"><low value="2001"/><high value="2002"/></useablePeriod>
    <useablePeriod xsi:type="IVL_TS"><low value="2005"/></useablePeriod></addr>`);
  const [node] = listed(one, "cascade:address");
  assert.deepEqual([node["cascade:addressPeriodStart"], node["cascade:addressPeriodEnd"]], [["2001^^xsd:gYear"], ["2002^^xsd:gYear"]]);
  assert.deepEqual(one.notes["addr/useablePeriod[2]"], { "ccda:onlyFirstCarried": "2005" });
});

test(`${PATIENT_ROLE}/patient/name and addr, each part without the white space around it and one space within`, () => {
  const one = withPerson("<name><given>\n  Mary\t Jo \n </given><family> Van   Dyke </family></name>");
  const [spaced] = named(one).filter((node) => node["foaf:familyName"]?.[0].startsWith("Van"));
  assert.deepEqual([spaced["foaf:givenName"], spaced["foaf:familyName"]], [["Mary Jo"], ["Van Dyke"]]);
  const home = withRole("<addr><streetAddressLine>\n 1   Main St \n</streetAddressLine><city> Spring  field </city></addr>");
  const [node] = listed(home, "cascade:address");
  assert.deepEqual([node["vcard:street-address"], node["vcard:locality"]], [["1 Main St"], ["Spring field"]]);
});

test(`${PATIENT_ROLE}/addr, telecom and name that write no node report their use and period`, () => {
  const period = '<useablePeriod xsi:type="IVL_TS"><low value="2001"/></useablePeriod>';
  const address = withRole(`<addr use="HP" nullFlavor="UNK">${period}</addr>`);
  assert.deepEqual(address.notes["addr"], { "ccda:nullFlavorNotHeld": "UNK", "ccda:useOrPeriodNotCarried": "HP" });
  assert.deepEqual(address.notes["addr/useablePeriod"], { "ccda:useOrPeriodNotCarried": "2001" });
  const telecom = withRole(`<telecom use="WP" nullFlavor="UNK">${period}</telecom>`);
  assert.deepEqual(telecom.notes["telecom"], { "ccda:nullFlavorNotHeld": "UNK", "ccda:useOrPeriodNotCarried": "WP" });
  assert.deepEqual(telecom.notes["telecom/useablePeriod"], { "ccda:useOrPeriodNotCarried": "2001" });
  const name_ = withPerson('<name use="OLD" nullFlavor="ASKU"><validTime><high value="2001"/></validTime></name>');
  assert.equal(name_.notes["patient/name[2]"]["ccda:useOrPeriodNotCarried"], "OLD");
  assert.deepEqual(name_.notes["patient/name[2]/validTime"], { "ccda:useOrPeriodNotCarried": "2001" });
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

// What the adapter does besides:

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

test("a patient's birthTime is the dateOfBirth", () => {
  assert.deepEqual(version["cascade:dateOfBirth"], ["1965-01-01^^xsd:date"]);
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

test(`${PATIENT_ROLE}/patient/raceCode and maritalStatusCode NA of a local system are that system's codes, and a language NA is Nauru`, () => {
  const local = 'codeSystem="2.16.840.1.113883.19.5.99999.7"';
  const one = withPerson(`<raceCode code="NA" ${local}/><maritalStatusCode code="NA" ${local}/>
    <languageCommunication><languageCode code="NA"/></languageCommunication>`);
  assert.deepEqual(listed(one, "cascade:race")[0]["cascade:raceCodeInOtherSystem"], ["NA^^urn:oid:2.16.840.1.113883.19.5.99999.7"]);
  assert.deepEqual(one.version["cascade:maritalStatusCodeInOtherSystem"], ["NA^^urn:oid:2.16.840.1.113883.19.5.99999.7"]);
  assert.deepEqual(listed(one, "cascade:communication")[0]["dct:language"], ["NA"]);
});
