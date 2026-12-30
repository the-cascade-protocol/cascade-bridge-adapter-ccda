// Whose a statement is: the `subject` nearest to it, its own, its organizer's or act's, or its section's. One that
// is about a relative is no record of the patient, of any kind, and is reported with its words; one that is the
// patient (no `relatedSubject`, or the RoleCode SELF or ONESELF) changes nothing. Places are XPath, as `add` of
// small-tests.mjs takes them.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { add, change, convert, records, reported } from "./small-tests.mjs";

const GAP = "ccda:statementOfAnotherSubject";
const ROLE_CODE = "2.16.840.1.113883.5.111";
const subject = (code) => `<subject><relatedSubject classCode="PRS"><code code="${code}" codeSystem="${ROLE_CODE}"/></relatedSubject></subject>`;
const MOTHER = subject("MTH");

const US_REALM_HEADER = "2.16.840.1.113883.10.20.22.1.1";
// HL7's sample document lacks the header's template id, which the adapter requires; it is put in here, in memory.
const read = (name) => {
  const text = readFileSync(new URL(name, import.meta.url), "utf8");
  return name.startsWith("audit/") ? add(text, "/ClinicalDocument", `<templateId root="${US_REALM_HEADER}"/>`) : text;
};
// Every fixture of the adapter, and HL7's sample document.
const FIXTURES = [...readdirSync(new URL(".", import.meta.url)).filter((name) => name.endsWith(".xml")), "audit/C-CDA_R2-1_CCD.xml"];

// The elements of a record's place that a `subject` can stand in: the statement, what holds it, its entry and section.
const SUBJECTS = ["section", "entry", "act", "organizer", "substanceAdministration", "observation", "supply", "procedure", "encounter"];

const under = (place, level) => place === level || place.startsWith(`${level}/`);

// A record's place leaves out an index of 1, which a path naming one element needs.
const one = (place) => place.split("/").map((step) => (step === "" || step.endsWith("]") ? step : `${step}[1]`)).join("/");

function levels(made) {
  const found = new Set();
  for (const { place } of made) {
    const steps = place.split("/");
    for (let end = 1; end <= steps.length; end++) {
      const name = steps[end - 1].replace(/\[\d+\]$/, "");
      if (SUBJECTS.includes(name) && steps.slice(0, end).includes("section")) found.add(steps.slice(0, end).join("/"));
    }
  }
  return [...found];
}

// The places of a document whose record is named by the document itself, whose name any change to it moves.
const moved = (source) => {
  const before = new Map(records(source).map((one) => [one.place, one.name]));
  const after = records(source.replace("<ClinicalDocument", "<!-- moved --><ClinicalDocument"));
  return new Set(after.filter((one) => before.get(one.place) !== one.name).map((one) => one.place));
};
const listed = (made, byDocument = new Set()) =>
  made.map(({ place, name }) => `${place} ${byDocument.has(place) ? "" : name}`).sort();
const RELATIVES = "cascade:FamilyMemberHistory";
const HEADER_VISIT = "/ClinicalDocument/componentOf/encompassingEncounter";
// One record however many elements name it, standing where the first that is left does.
const SHARED = ["cascade:Specimen", "cascade:HealthcarePractitioner", "cascade:Organization"];
const kinds = new Set();

for (const fixture of FIXTURES) {
  test(`${fixture}: a relative's subject at any level leaves no record of the patient under it, and loses no other`, () => {
    const source = read(fixture);
    const made = records(source);
    const byDocument = moved(source);
    for (const level of levels(made)) {
      const theirs = records(add(source, one(level), MOTHER));
      // A family history states its own relative, nearer than a section's subject. The header's visit is a record
      // of its own once no activity is it.
      const goes = (one) => under(one.place, level) && one.type !== RELATIVES;
      const shared = (one) => SHARED.includes(one.type);
      const own = (one) => one.place === HEADER_VISIT && !made.some((other) => other.place === HEADER_VISIT);
      const kept = made.filter((one) => !goes(one) && !shared(one));
      assert.deepEqual(listed(theirs.filter((one) => !shared(one) && !own(one)), byDocument), listed(kept, byDocument), level);
      const names = new Set(theirs.map((one) => one.name));
      for (const one of made.filter((one) => !goes(one) && shared(one) && !byDocument.has(one.place))) {
        assert.ok(names.has(one.name), `${level} loses ${one.place}`);
      }
      if (made.some((one) => goes(one) && !shared(one))) {
        assert.ok(reported(add(source, one(level), MOTHER), GAP).length > 0, `${level} is not reported`);
      }
      for (const one of made.filter(goes)) kinds.add(one.type);
    }
  });

  test(`${fixture}: a subject that is the patient changes nothing, at any level`, () => {
    const source = read(fixture);
    const made = records(source);
    const byDocument = moved(source);
    for (const level of levels(made)) {
      for (const patient of [subject("SELF"), subject("ONESELF"), "<subject><awarenessCode code=\"F\"/></subject>"]) {
        const theirs = records(add(source, one(level), patient));
        assert.deepEqual(listed(theirs, byDocument), listed(made, byDocument), `${level} ${patient}`);
      }
    }
  });
}

test("the fixtures hold each kind of record a relative's subject can take from the patient", () => {
  const expected = ["AllergyOrIntolerance", "ClinicalNoteOrDocument", "DiagnosticReport", "MedicalProcedure",
    "MedicationDispense", "Observation", "PrescribedOrReportedMedication", "ProblemOrDiagnosis", "Vaccination"];
  assert.deepEqual(expected.filter((kind) => !kinds.has(`cascade:${kind}`)), [], [...kinds].join(" "));
  // A lab result, a vital sign and a social history are each an Observation: result.xml holds the first, and
  // vital-signs.xml the templates of the others.
  for (const template of ["22.4.27", "22.4.38", "22.4.78"]) {
    assert.ok(read("vital-signs.xml").includes(`root="2.16.840.1.113883.10.20.${template}"`), template);
  }
});

const told = (name, level, inside = MOTHER) => reported(add(read(name), level, inside), GAP);

test("a statement of a relative is reported with its words", () => {
  assert.deepEqual(told("medication.xml", "//entry/substanceAdministration"), ["Amoxicillin 500 mg capsule"]);
  const [problem] = told("condition.xml", "//entry/act");
  assert.ok(problem.length > 2 && !/^\d+$/.test(problem), problem);
  const [note] = told("document.xml", "//section");
  assert.ok(note !== undefined);
});

test("the nearest subject says whose a statement is", () => {
  const theirs = add(read("medication.xml"), "//section", MOTHER);
  const own = add(theirs, "//entry/substanceAdministration", subject("SELF"));
  assert.ok(records(own).some((one) => one.type === "cascade:PrescribedOrReportedMedication"));
});

const SUPPORT = (inside) => `<entryRelationship typeCode="SPRT"><observation classCode="OBS" moodCode="EVN">
  <templateId root="2.16.840.1.113883.10.20.22.4.2"/><id root="2.16.840.1.113883.19.5.99999.8" extension="sup-1"/>
  <code code="8480-6" codeSystem="2.16.840.1.113883.6.1" displayName="Systolic blood pressure"/>
  <statusCode code="completed"/><value xsi:type="PQ" value="150" unit="mm[Hg]"/>${inside}</observation></entryRelationship>`;

test("a problem's supporting observation of a relative is no record and no evidence", () => {
  const at = "//entry/act/entryRelationship/observation";
  const source = read("condition.xml");
  const own = add(source, at, SUPPORT(""));
  const theirs = add(source, at, SUPPORT(MOTHER));
  assert.equal(records(theirs).length, records(own).length - 1);
  const problem = convert(theirs, { at });
  assert.equal(problem.version["cascade:evidence"], undefined);
  assert.equal(reported(theirs, GAP).length, 1);
});

// A relative's condition on another relative.
const family = read("family-history.xml");
const ORGANIZER = "//entry/organizer";
const SECOND = `${ORGANIZER}/component[2]/observation`;
const conditions = (document) => convert(document, { at: ORGANIZER }).version["cascade:familyMemberCondition"] ?? [];

test("a Family History Observation whose own subject is another relative is no condition of this one, and is reported", () => {
  const theirs = add(family, SECOND, MOTHER);
  assert.equal(conditions(theirs).length, 1);
  const values = reported(theirs, GAP);
  assert.ok(values.length >= 1, JSON.stringify(values));
  assert.ok(values.includes("Father\nDiabetes at 40") || values.includes("Father Diabetes at 40"), JSON.stringify(values));
  assert.deepEqual(convert(theirs, { at: ORGANIZER }).version["cascade:narrativeText"], ["Father\nHeart attack at 57"]);
});

test("a Family History Observation that restates its organizer's relative, or names the patient by no relatedSubject, stays", () => {
  assert.equal(conditions(add(family, SECOND, subject("FTH"))).length, 2);
  assert.equal(conditions(add(family, SECOND, "<subject/>")).length, 2);
});

const MEDICATION = "//entry/substanceAdministration";
const medication = read("medication.xml");
const prescribed = (document) => records(document).some((one) => one.type === "cascade:PrescribedOrReportedMedication");
const related = (inside, attributes = 'classCode="PRS"') => `<subject><relatedSubject ${attributes}>${inside}</relatedSubject></subject>`;
const person = (root, extension) => `<subject><sdtc:id root="${root}" extension="${extension}"/></subject>`;
const UNKNOWN = '<code nullFlavor="UNK"/>';

test("a subject that says it is the patient, or says nothing of who it is, leaves the statement the patient's", () => {
  for (const own of [
    related("", 'classCode="PAT"'),
    related(""),
    '<subject><relatedSubject nullFlavor="NA"/></subject>',
    '<subject nullFlavor="NI"><relatedSubject nullFlavor="NI"/></subject>',
    related(UNKNOWN),
    related(`<code nullFlavor="OTH"><translation code="SELF" codeSystem="${ROLE_CODE}"/></code>`),
    related(person("2.16.840.1.113883.19.5.99999.2", "pat-1")),
  ]) {
    assert.ok(prescribed(add(medication, MEDICATION, own)), own);
    assert.deepEqual(reported(add(medication, MEDICATION, own), GAP), [], own);
  }
});

test("a subject with another code, a name or another person's id is not the patient", () => {
  for (const own of [
    MOTHER,
    related(`${UNKNOWN}<subject><name>Aunt Susan</name></subject>`),
    related(person("2.16.840.1.113883.19.5.99999.2", "pat-2")),
  ]) {
    assert.ok(!prescribed(add(medication, MEDICATION, own)), own);
  }
});

test("a subject that states nothing is passed over, and the next one out decides", () => {
  const theirs = add(medication, "//section", MOTHER);
  for (const own of ["<subject/>", '<subject nullFlavor="UNK"/>', related(UNKNOWN)]) {
    assert.ok(!prescribed(add(theirs, MEDICATION, own)), own);
  }
});

test("a Family History Observation whose own subject is the patient is no condition of the relative, and is reported", () => {
  for (const own of [subject("SELF"), subject("ONESELF"), related("", 'classCode="PAT"')]) {
    const theirs = add(family, SECOND, own);
    assert.equal(conditions(theirs).length, 1, own);
    assert.ok(reported(theirs, GAP).length >= 1, own);
  }
});

const INDICATION = `${MEDICATION}/entryRelationship/observation`;
const ORDER = `<entryRelationship typeCode="REFR"><supply classCode="SPLY" moodCode="INT">
  <templateId root="2.16.840.1.113883.10.20.22.4.17"/><statusCode code="active"/><quantity value="30"/>
  <product><manufacturedProduct classCode="MANU"><manufacturedMaterial><name>Amoxil</name></manufacturedMaterial></manufacturedProduct></product></supply></entryRelationship>`;

test("an Indication of another person is no reason of the patient's medication, and is reported", () => {
  const theirs = add(medication, INDICATION, MOTHER);
  const made = convert(theirs, { at: MEDICATION });
  assert.equal(made.version["cascade:reasonCode"], undefined);
  assert.equal(made.version["cascade:reasonText"], undefined);
  assert.deepEqual(reported(theirs, GAP), ["Streptococcal sore throat"]);
});

test("a Supply Order of another person is no dispense request of the patient's, and is reported", () => {
  const ordered = add(medication, MEDICATION, ORDER);
  assert.ok(convert(ordered, { at: MEDICATION }).version["cascade:dispenseRequest"]);
  const theirs = add(ordered, `${MEDICATION}/entryRelationship/supply`, MOTHER);
  assert.equal(convert(theirs, { at: MEDICATION }).version["cascade:dispenseRequest"], undefined);
  assert.equal(reported(theirs, GAP).length, 1);
});

test("a refused member or dispense is reported once", () => {
  const member = add(read("result.xml"), "//entry/organizer/component/observation", MOTHER);
  assert.equal(reported(member, GAP).length, 1);
  assert.deepEqual(reported(member, "ccda:resultsMemberNotResult"), []);
  const dispensed = add(medication, MEDICATION, ORDER.replace('moodCode="INT"', 'moodCode="EVN"')
    .replace("22.4.17", "22.4.18").replace("</supply>", `${MOTHER}</supply>`));
  assert.equal(reported(dispensed, GAP).length, 1);
  assert.deepEqual(reported(dispensed, "ccda:nestedStatementNotRead"), []);
});

test("a refused observation is reported with its test's name and value, and says when it is negated", () => {
  const RESULT = "//entry/organizer/component/observation";
  const [measured] = reported(add(read("result.xml"), RESULT, MOTHER), GAP);
  assert.match(measured, /^Potassium.* 5\.4 mmol\/L$/);
  const negated = change(read("condition.xml"), "//entry/act/entryRelationship/observation/@negationInd", "true");
  assert.match(reported(add(negated, "//entry/act", MOTHER), GAP)[0], /^Not present: \D/);
});
