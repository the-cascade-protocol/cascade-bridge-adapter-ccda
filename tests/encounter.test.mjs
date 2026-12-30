// The visits of a C-CDA: an Encounter Activity, a Planned Encounter and the header's encompassingEncounter, and the
// people, places and organizations of each. tests/encounter.xml is converted once; a test that needs the document to
// differ converts a copy with one place changed, as `change` and `add` of small-tests.mjs take places.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { add, audit, change, convert, reported } from "./small-tests.mjs";

const source = readFileSync(new URL("./encounter.xml", import.meta.url), "utf8");
const at = "//entry/encounter";
const HEADER = "/ClinicalDocument/componentOf/encompassingEncounter";
const visit = convert(source, { at });
const { version, record } = visit;
const converted = (document) => convert(document, { at });
const changed = (path, value) => converted(change(source, path, value));
const CODES = "https://ns.cascadeprotocol.org/codes";
const NPI = "http://hl7.org/fhir/sid/us-npi";
// The header's service provider and the performer's organization are one, by their id.
const ORGANIZATION = `${at}/performer/assignedEntity/representedOrganization`;
const organization = (document = source) => convert(document, { at: ORGANIZATION }).record.id;
const nodes = (made, term) => (made.version[term] ?? []).map((id) => made.node(id));
const named = (made, name) => nodes(made, "cascade:encounterParticipant").find((node) => node["foaf:name"]?.[0] === name);

test("EncounterActivity = 2.16.840.1.113883.10.20.22.4.49: an encounter with this template is a visit", () => {
  assert.deepEqual(record["rdf:type"], ["cascade:HealthcareEncounter"]);
  assert.throws(() => converted(change(source, `${at}/templateId/@root`, "1.2.3")), /no record/);
});

test("EncounterActivity/code: a v3 ActCode code is the encounterClassCode, any other the visit's type", () => {
  assert.deepEqual(version["cascade:encounterClassCode"], ["AMB^^http://terminology.hl7.org/CodeSystem/v3-ActCode"]);
  assert.deepEqual(version["cascade:encounterTypeCode"], [`${CODES}/cpt/99213`]);
  assert.deepEqual(version["cascade:encounterTypeName"], ["Office visit"]);
});

test("EncounterActivity/code with no ActCode code gives no encounterClassCode", () => {
  const made = changed(`${at}/code/translation`, undefined);
  assert.equal(made.version["cascade:encounterClassCode"], undefined);
});

test("EncounterActivity/statusCode/@code is workflowStatus, and effectiveTime derives none", () => {
  assert.deepEqual(version["cascade:workflowStatus"], ["finished"]);
  assert.equal(changed(`${at}/statusCode`, undefined).version["cascade:workflowStatus"], undefined);
});

test("EncounterActivity/effectiveTime is the visit's period, a single value its start", () => {
  assert.deepEqual(version["cascade:encounterPeriodStart"], ["2024-02-14T09:00:00-05:00^^xsd:dateTime"]);
  assert.deepEqual(version["cascade:encounterPeriodEnd"], ["2024-02-14T10:00:00-05:00^^xsd:dateTime"]);
  const bare = change(change(source, `${HEADER}`, undefined), `${at}/effectiveTime`, undefined);
  const made = converted(add(bare, at, '<effectiveTime value="20240301"/>'));
  assert.deepEqual(made.version["cascade:encounterPeriodStart"], ["2024-03-01^^xsd:date"]);
  assert.equal(made.version["cascade:encounterPeriodEnd"], undefined);
});

test("EncounterActivity/sdtc:dischargeDispositionCode is the discharge disposition", () => {
  assert.deepEqual(version["cascade:encounterDischargeDispositionCodeInOtherSystem"],
    ["01^^urn:oid:2.16.840.1.113883.6.301.5"]);
  assert.deepEqual(version["cascade:encounterDischargeDispositionText"], ["Discharged home"]);
});

test("encompassingEncounter/dischargeDispositionCode is the discharge disposition", () => {
  const alone = change(source, `//component/structuredBody`, undefined);
  const stated = add(alone, HEADER, '<dischargeDispositionCode code="02" codeSystem="2.16.840.1.113883.6.301.5"/>');
  assert.deepEqual(convert(stated, { at: HEADER }).version["cascade:encounterDischargeDispositionCodeInOtherSystem"],
    ["02^^urn:oid:2.16.840.1.113883.6.301.5"]);
});

test("encompassingEncounter with the id of an Encounter Activity is that visit, and no record of its own", () => {
  assert.throws(() => convert(source, { at: HEADER }), /made no record/);
  assert.deepEqual(version["cascade:locationName"], ["Lind Clinic East", "Room 4"]);
  assert.deepEqual(version["prov:wasAttributedTo"], [organization()]);
  assert.ok(named(visit, "Iris Holm"));
});

test("encompassingEncounter with another id is a visit of its own", () => {
  const other = change(source, `${HEADER}/id/@extension`, "visit-2");
  const header = convert(other, { at: HEADER });
  assert.deepEqual(header.record["rdf:type"], ["cascade:HealthcareEncounter"]);
  assert.notEqual(header.record.id, converted(other).record.id);
  assert.equal(converted(other).version["prov:wasAttributedTo"], undefined);
});

test("encompassingEncounter and an Encounter Activity with one id that disagree are two visits", () => {
  const other = change(source, `${HEADER}/effectiveTime/low/@value`, "20230101090000-0500");
  assert.notEqual(convert(other, { at: HEADER }).record.id, converted(other).record.id);
});

test("EncounterActivity with no id is a visit", () => {
  const made = changed(`${at}/id`, undefined);
  assert.deepEqual(made.record["rdf:type"], ["cascade:HealthcareEncounter"]);
});

test("EncounterActivity/@negationInd of true is no visit, and is reported", () => {
  const negated = change(change(source, HEADER, undefined), `${at}/@negationInd`, "true");
  assert.throws(() => converted(negated), /made no record/);
  assert.equal(reported(negated, "ccda:negatedVisit").length, 1);
});

test("PlannedEncounter is a planned visit at its plannedTime, with no status and no period", () => {
  const planned = change(change(change(change(source, HEADER, undefined),
    `${at}/templateId/@root`, "2.16.840.1.113883.10.20.22.4.40"), `${at}/@moodCode`, "INT"),
    `${at}/effectiveTime`, undefined);
  const made = converted(add(planned, at, '<effectiveTime value="20250301"/>'));
  assert.deepEqual(made.version["cascade:planned"], ["true^^xsd:boolean"]);
  assert.deepEqual(made.version["cascade:plannedTime"], ["2025-03-01^^xsd:date"]);
  assert.equal(made.version["cascade:workflowStatus"], undefined);
  assert.equal(made.version["cascade:encounterPeriodStart"], undefined);
});

test("EncounterActivity/entryRelationship/act[Encounter Diagnosis] observation is a condition the visit links", () => {
  const diagnosis = convert(source, { at: "//act/entryRelationship/observation" });
  assert.deepEqual(diagnosis.record["rdf:type"], ["cascade:ProblemOrDiagnosis"]);
  assert.deepEqual(version["cascade:encounterDiagnosis"], [diagnosis.record.id]);
});

test("Encounter Diagnosis observation that is negated is not linked", () => {
  const made = changed("//act/entryRelationship/observation/@moodCode", "EVN");
  assert.equal(made.version["cascade:encounterDiagnosis"].length, 1);
  const negated = converted(change(source, "//act/entryRelationship/observation/@negationInd", "true"));
  assert.equal(negated.version["cascade:encounterDiagnosis"], undefined);
});

test("EncounterActivity/entryRelationship[@typeCode=RSON] is the visit's reason", () => {
  assert.deepEqual(version["cascade:reasonCode"], ["http://snomed.info/id/49727002"]);
  assert.deepEqual(version["cascade:reasonText"], ["Cough"]);
});

test("EncounterActivity/performer is an encounterParticipant: name, clinician, organization and specialty", () => {
  const node = named(visit, "Rosa Lind");
  const clinician = convert(source, { at: `${at}/performer/assignedEntity` });
  assert.deepEqual(clinician.record["rdf:type"], ["cascade:HealthcarePractitioner"]);
  assert.deepEqual(clinician.version["foaf:name"], ["Rosa Lind"]);
  assert.deepEqual(clinician.version["dct:identifier"], [`1234567893^^${NPI}`]);
  assert.deepEqual(node["cascade:participantPractitioner"], [clinician.record.id]);
  assert.deepEqual(node["cascade:participantOrganization"], [organization()]);
  assert.deepEqual(node["cascade:participantOrganizationName"], ["Lind Clinic"]);
  assert.deepEqual(node["cascade:specialtyText"], ["Family Medicine"]);
  assert.deepEqual(node["cascade:specialtyCodeInOtherSystem"], ["207Q00000X^^http://nucc.org/provider-taxonomy"]);
});

test("encompassingEncounter/responsibleParty is an encounterParticipant of participantTypeCode RESP", () => {
  assert.deepEqual(named(visit, "Iris Holm")["cascade:participantTypeCode"],
    ["RESP^^http://terminology.hl7.org/CodeSystem/v3-ParticipationType"]);
});

test("assignedEntity/code in no provider taxonomy is no specialty, and is reported", () => {
  const coded = change(source, `${at}/performer/assignedEntity/code/@codeSystem`, "2.16.840.1.113883.5.111");
  const node = named(converted(coded), "Rosa Lind");
  assert.equal(node["cascade:specialtyText"], undefined);
  assert.equal(node["cascade:specialtyCodeInOtherSystem"], undefined);
  assert.ok(reported(coded, "ccda:participantCodeNotCarried").includes("207Q00000X"));
});

test("assignedEntity with no assignedPerson is no clinician: the participant states the organization", () => {
  const alone = change(source, `${at}/performer/assignedEntity/assignedPerson`, undefined);
  assert.throws(() => convert(alone, { at: `${at}/performer/assignedEntity` }), /made no record/);
  const node = nodes(converted(alone), "cascade:encounterParticipant")
    .find((node) => node["cascade:participantOrganizationName"]?.[0] === "Lind Clinic");
  assert.equal(node["foaf:name"], undefined);
  assert.equal(node["cascade:participantPractitioner"], undefined);
});

test("assignedEntity with a person and no identifier names no clinician", () => {
  const unnamed = change(source, `${at}/performer/assignedEntity/id`, undefined);
  assert.throws(() => convert(unnamed, { at: `${at}/performer/assignedEntity` }), /made no record/);
  assert.equal(named(converted(unnamed), "Rosa Lind")["cascade:participantPractitioner"], undefined);
});

test("one identifier given to two people names no clinician", () => {
  const two = change(source, `${HEADER}/responsibleParty/assignedEntity/id/@extension`, "1234567893");
  assert.throws(() => convert(two, { at: `${at}/performer/assignedEntity` }), /made no record/);
  for (const name of ["Rosa Lind", "Iris Holm"]) {
    assert.equal(named(converted(two), name)["cascade:participantPractitioner"], undefined);
  }
});

test("section/subject of another person: its Encounter Activity is no visit of the patient, and is reported", () => {
  const subject = (code) => `<subject><relatedSubject classCode="PRS"><code code="${code}" codeSystem="2.16.840.1.113883.5.111"/></relatedSubject></subject>`;
  const theirs = add(source, "//section", subject("FTH"));
  assert.throws(() => converted(theirs), /no record/);
  // The visit and the diagnosis it holds.
  const told = audit(theirs).findings.filter(({ gap }) => gap === "ccda:visitOfAnotherSubject");
  assert.equal(told.length, 2, JSON.stringify(told));
  assert.ok(told.some(({ at: within }) => within.endsWith("/entry/encounter")), JSON.stringify(told));
  assert.deepEqual(converted(add(source, "//section", subject("SELF"))).record["rdf:type"], ["cascade:HealthcareEncounter"]);
});
