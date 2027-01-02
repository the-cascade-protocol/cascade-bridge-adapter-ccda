// The visits of a C-CDA: an Encounter Activity, a Planned Encounter and the header's encompassingEncounter, and the
// people, places and organizations of each. tests/encounter.xml is converted once; a test that needs the document to
// differ converts a copy with one place changed, as `change` and `add` of small-tests.mjs take places.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { add, audit, change, convert, records, reported } from "./small-tests.mjs";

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
  // The visit, and the diagnosis it holds.
  assert.equal(reported(negated, "ccda:negatedVisit").length, 2);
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

test("EncounterActivity/statusCode/@code of held is a visit its source states as planned, with no period, and never the header's", () => {
  const held = change(source, `${at}/statusCode/@code`, "held");
  const made = converted(held);
  assert.deepEqual(made.version["cascade:workflowStatus"], ["planned"]);
  assert.deepEqual(made.version["cascade:planned"], ["true^^xsd:boolean"]);
  assert.deepEqual(made.version["cascade:plannedTime"], ["2024-02-14T09:00:00-05:00^^xsd:dateTime"]);
  assert.equal(made.version["cascade:encounterPeriodStart"], undefined);
  assert.equal(made.version["cascade:encounterPeriodEnd"], undefined);
  assert.deepEqual(reported(held, "ccda:plannedEndNotCarried"), ["20240214100000-0500"]);
  const header = convert(held, { at: HEADER });
  assert.notEqual(header.record.id, made.record.id);
  assert.equal(header.version["cascade:planned"], undefined);
  assert.deepEqual(header.version["cascade:encounterPeriodStart"], ["2024-02-14T09:00:00-05:00^^xsd:dateTime"]);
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
  // A local identifier: an NPI names one clinician whatever the names.
  const local = change(source, `${at}/performer/assignedEntity/id/@root`, "1.2.3");
  const shared = change(local, `${HEADER}/responsibleParty/assignedEntity/id/@root`, "1.2.3");
  const two = change(shared, `${HEADER}/responsibleParty/assignedEntity/id/@extension`, "1234567893");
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
  const told = audit(theirs).findings.filter(({ gap }) => gap === "ccda:statementOfAnotherSubject");
  assert.equal(told.length, 2, JSON.stringify(told));
  assert.ok(told.some(({ at: within }) => within.endsWith("/entry/encounter")), JSON.stringify(told));
  assert.deepEqual(converted(add(source, "//section", subject("SELF"))).record["rdf:type"], ["cascade:HealthcareEncounter"]);
});

// A statement with no id is told from another by what its record writes.
const ENTRY = /<entry[\s\S]*<\/entry>/.exec(source)[0];
const visits = (document) => new Set(records(document).filter(({ type }) => type === "cascade:HealthcareEncounter").map(({ name }) => name));
const noId = (document) => change(change(document, HEADER, undefined), `${at}/id`, undefined);
// The document with its visit given twice, each written as `one` and `other` say.
const twice = (document, one, other) => {
  const entry = /<entry[\s\S]*<\/entry>/.exec(document)[0];
  return document.replace(entry, () => one(entry) + other(entry));
};

test("two visits with no id that differ only in the organization that performed them are two", () => {
  const performed = (name) => (entry) => entry.replace(/<performer>[\s\S]*<\/performer>/,
    `<performer><assignedEntity><id nullFlavor="UNK"/><representedOrganization><name>${name}</name></representedOrganization></assignedEntity></performer>`);
  assert.equal(visits(twice(noId(source), performed("North Cardiology"), performed("South Dental"))).size, 2);
});

test("two visits with no id that differ only in the words of their code are two", () => {
  const coded = (words) => (entry) => entry.replace(/<code code="99213"[\s\S]*?<\/code>/, `<code nullFlavor="OTH"><originalText>${words}</originalText></code>`);
  assert.equal(visits(twice(noId(source), coded("Cardiology visit"), coded("Dental visit"))).size, 2);
});

test("two header visits with no id that differ only in who was responsible are two", () => {
  const alone = change(change(source, "//component/structuredBody", undefined), `${HEADER}/id`, undefined);
  const nameless = change(alone, `${HEADER}/responsibleParty/assignedEntity/id`, undefined);
  const other = change(nameless, `${HEADER}/responsibleParty/assignedEntity/assignedPerson/name/given`, "Ola");
  assert.notEqual(convert(other, { at: HEADER }).record.id, convert(nameless, { at: HEADER }).record.id);
});

test("a planned activity is never the header's visit", () => {
  const planned = change(change(change(source, `${at}/templateId/@root`, "2.16.840.1.113883.10.20.22.4.49"), `${at}/@moodCode`, "INT"), `${at}/effectiveTime`, undefined);
  assert.equal(convert(planned, { at: HEADER }).version["cascade:planned"], undefined);
  assert.equal(converted(planned).version["cascade:encounterPeriodStart"], undefined);
});

test("the header's times are the activity's where they name one instant, or agree as far as written", () => {
  const timed = (low, high) => change(change(source, `${HEADER}/effectiveTime/low/@value`, low), `${HEADER}/effectiveTime/high/@value`, high);
  for (const [low, high] of [["20240214140000+0000", "202402141500+0000"], ["20240214", "20240214"]]) {
    assert.equal(visits(timed(low, high)).size, 1, low);
  }
  assert.equal(visits(timed("20240214090000+0000", "20240214100000+0000")).size, 2);
});

test("an id that is an OID root alone does not make the header's visit an activity's", () => {
  const bare = change(change(source, `${HEADER}/id/@extension`, undefined), `${at}/id/@extension`, undefined);
  assert.equal(visits(bare).size, 2);
});

test("a negated visit's diagnosis is no condition, and is reported", () => {
  const negated = change(change(source, HEADER, undefined), `${at}/@negationInd`, "true");
  assert.deepEqual(records(negated).filter(({ type }) => type === "cascade:ProblemOrDiagnosis"), []);
  assert.ok(reported(negated, "ccda:negatedVisit").includes("Acute viral pharyngitis"));
});

test("a subject that is the patient as ONESELF, or names nobody, leaves a visit the patient's", () => {
  for (const subject of ['<subject><relatedSubject classCode="PRS"><code code="ONESELF" codeSystem="2.16.840.1.113883.5.111"/></relatedSubject></subject>',
    '<subject nullFlavor="NA"/>']) {
    assert.deepEqual(converted(add(source, at, subject)).record["rdf:type"], ["cascade:HealthcareEncounter"], subject);
  }
});

test("two header visits with no id that differ only in a participant or the service provider are two", () => {
  const alone = change(change(source, "//component/structuredBody", undefined), `${HEADER}/id`, undefined);
  const attended = (name) => add(alone, HEADER, `<encounterParticipant typeCode="ATND"><assignedEntity><id nullFlavor="UNK"/><assignedPerson><name>${name}</name></assignedPerson></assignedEntity></encounterParticipant>`);
  assert.notEqual(convert(attended("Ola Berg"), { at: HEADER }).record.id, convert(attended("Kai Moe"), { at: HEADER }).record.id);
  const provider = `${HEADER}/location/healthCareFacility/serviceProviderOrganization`;
  const provided = (name) => change(change(alone, `${provider}/id`, undefined), `${provider}/name`, name);
  assert.notEqual(convert(provided("North Clinic"), { at: HEADER }).record.id, convert(provided("South Clinic"), { at: HEADER }).record.id);
});

test("a time the header writes further than the activity is reported beside it", () => {
  const coarse = change(change(source, `${at}/effectiveTime/low/@value`, "20240214"), `${at}/effectiveTime/high/@value`, "20240214");
  assert.ok(reported(coarse, "ccda:onlyFirstCarried").includes("20240214090000-0500"));
});

const timesOf = (element, low, high) => element.replace('<low value="20240214090000-0500"/><high value="20240214100000-0500"/></effectiveTime>\n              <sdtc:',
  `<low value="${low}"/><high value="${high}"/></effectiveTime>\n              <sdtc:`);

test("among the activities that agree with the header's visit, the one at its instants is it, whatever the order", () => {
  const day = timesOf(ENTRY, "20240214", "20240214");
  assert.notEqual(day, ENTRY);
  for (const [both, exact, other] of [[day + ENTRY, "//entry[2]/encounter", "//entry/encounter"], [ENTRY + day, "//entry/encounter", "//entry[2]/encounter"]]) {
    const document = source.replace(ENTRY, () => both);
    assert.ok(named(convert(document, { at: exact }), "Iris Holm"), exact);
    assert.equal(named(convert(document, { at: other }), "Iris Holm"), undefined, other);
  }
});

test("a time with no zone agrees with a zoned one where an offset from -12:00 to +14:00 makes them one", () => {
  const timed = (hl, hh, bl, bh) => change(change(change(change(source, `${HEADER}/effectiveTime/low/@value`, hl), `${HEADER}/effectiveTime/high/@value`, hh),
    `${at}/effectiveTime/low/@value`, bl), `${at}/effectiveTime/high/@value`, bh);
  assert.equal(visits(timed("20240214", "20240214", "20240215010000+0000", "20240215020000+0000")).size, 1);
  assert.equal(visits(timed("20240214090000", "20240214100000", "20240214140000+0000", "20240214150000+0000")).size, 1);
  assert.equal(visits(timed("20240214090000", "20240214100000", "20240215140000+0000", "20240215150000+0000")).size, 2);
});

test("a reference to an id a planned and another visit state is to the one as planned as what makes it", () => {
  const procedure = (mood, template) => `<entry><procedure classCode="PROC" moodCode="${mood}"><templateId root="2.16.840.1.113883.10.20.22.4.${template}" extension="2014-06-09"/><id root="1.2.3" extension="p1"/><code code="73761001" codeSystem="2.16.840.1.113883.6.96"/><statusCode code="active"/><entryRelationship typeCode="COMP"><encounter classCode="ENC" moodCode="EVN"><id root="2.16.840.1.113883.19.5.99999.8" extension="visit-1"/></encounter></entryRelationship></procedure></entry>`;
  const planned = change(source, `${at}/@moodCode`, "INT");
  for (const [mood, template, visit] of [["EVN", "14", HEADER], ["INT", "41", at]]) {
    const document = add(planned, "//structuredBody/component/section", procedure(mood, template));
    const made = convert(document, { at: "//entry[2]/procedure" });
    assert.deepEqual(made.version["cascade:encounter"], [convert(document, { at: visit }).record.id], mood);
  }
});

test("Encounter Diagnosis observation whose value says it is absent is not linked", () => {
  const absent = '<qualifier><name code="408729009" codeSystem="2.16.840.1.113883.6.96"/><value code="410516002" codeSystem="2.16.840.1.113883.6.96"/></qualifier>';
  const made = converted(add(source, "//act/entryRelationship/observation/value", absent));
  assert.equal(made.version["cascade:encounterDiagnosis"], undefined);
});

// The illness of the problem list that a visit is about, under the id the list gives it. The visit's Encounter Diagnosis
// has no concern act, so it states no status.
const DIAGNOSIS = "//encounter/entryRelationship[2]/act/entryRelationship/observation";
const LISTED = "//entry/act/entryRelationship/observation";
const PROBLEM_ID = '<id root="2.16.840.1.113883.19.5.99999.5" extension="diagnosis-1"/>';
const problemList = (time = "") => `<component><section><templateId root="2.16.840.1.113883.10.20.22.2.5.1" extension="2015-08-01"/>
  <code code="11450-4" codeSystem="2.16.840.1.113883.6.1"/><entry><act classCode="ACT" moodCode="EVN">
  <templateId root="2.16.840.1.113883.10.20.22.4.3" extension="2015-08-01"/><code code="CONC" codeSystem="2.16.840.1.113883.5.6"/>
  <statusCode code="active"/><entryRelationship typeCode="SUBJ"><observation classCode="OBS" moodCode="EVN">
  <templateId root="2.16.840.1.113883.10.20.22.4.4" extension="2015-08-01"/>${PROBLEM_ID}
  <code code="282291009" codeSystem="2.16.840.1.113883.6.96"/><statusCode code="completed"/>${time}
  <value xsi:type="CD" code="195662009" codeSystem="2.16.840.1.113883.6.96" displayName="Acute viral pharyngitis"/>
  </observation></entryRelationship></act></entry></section></component>`;
const listing = (time) => add(source, "//structuredBody", problemList(time));
const problemAt = (document, place) => convert(document, { at: place });
const listOnly = (time) => change(listing(time), DIAGNOSIS, undefined);

test("ProblemObservation/id of a visit's diagnosis is its identifier and not its record's name: the problem list's entry keeps its own", () => {
  const visited = problemAt(source, DIAGNOSIS);
  const listed = problemAt(listOnly(), LISTED);
  assert.notEqual(visited.record.id, listed.record.id);
  assert.deepEqual(visited.version["dct:identifier"], listed.version["dct:identifier"]);
  assert.deepEqual(listed.version["cascade:clinicalStatus"], ["active"]);
  assert.equal(visited.version["cascade:clinicalStatus"], undefined);
  // In one document the two are named as in two, whether or not they say the same of its times.
  for (const time of ["", '<effectiveTime><low value="2010"/></effectiveTime>']) {
    const both = listing(time);
    assert.equal(problemAt(both, DIAGNOSIS).record.id, visited.record.id, time);
    assert.equal(problemAt(both, LISTED).record.id, listed.record.id, time);
    assert.deepEqual(reported(both, "ccda:entryIdRepeated"), [], time);
  }
});

test("ProblemObservation/id of a visit's diagnosis: one a later document corrects is the same record", () => {
  const name = (document) => problemAt(document, DIAGNOSIS).record.id;
  assert.equal(name(change(source, `${DIAGNOSIS}/value/@code`, "84757009")), name(source));
  assert.notEqual(name(change(source, `${DIAGNOSIS}/id/@extension`, "diagnosis-2")), name(source));
});

test("a visit's diagnosis links the record of what was said at the visit, and a reason with its id the problem list's", () => {
  const reason = `<entryRelationship typeCode="RSON"><observation classCode="OBS" moodCode="EVN">
    <templateId root="2.16.840.1.113883.10.20.22.4.19" extension="2014-06-09"/>${PROBLEM_ID}</observation></entryRelationship>`;
  const procedure = `<entry><procedure classCode="PROC" moodCode="EVN"><templateId root="2.16.840.1.113883.10.20.22.4.14" extension="2014-06-09"/>
    <id root="1.2.3" extension="p1"/><code code="80146002" codeSystem="2.16.840.1.113883.6.96"/><statusCode code="completed"/>${reason}</procedure></entry>`;
  const document = add(listing(), "//section[entry/encounter]", procedure);
  const diagnosed = problemAt(document, DIAGNOSIS).record.id;
  assert.deepEqual(convert(document, { at }).version["cascade:encounterDiagnosis"], [diagnosed]);
  const because = (text) => convert(text, { at: "//entry[2]/procedure" }).version["cascade:reasonCondition"];
  assert.deepEqual(because(document), [problemAt(document, LISTED).record.id]);
  assert.deepEqual(because(add(source, "//section", procedure)), [diagnosed]);
});

test("a reason with the id of a visit's diagnosis is the visit's where the problem list says that problem is absent or that none is known", () => {
  const reason = `<entryRelationship typeCode="RSON"><observation classCode="OBS" moodCode="EVN">
    <templateId root="2.16.840.1.113883.10.20.22.4.19" extension="2014-06-09"/>${PROBLEM_ID}</observation></entryRelationship>`;
  const procedure = `<entry><procedure classCode="PROC" moodCode="EVN"><templateId root="2.16.840.1.113883.10.20.22.4.14" extension="2014-06-09"/>
    <id root="1.2.3" extension="p1"/><code code="80146002" codeSystem="2.16.840.1.113883.6.96"/><statusCode code="completed"/>${reason}</procedure></entry>`;
  const document = add(listing(), "//section[entry/encounter]", procedure);
  const value = `${LISTED}/value`;
  const qualifier = '<qualifier><name code="408729009" codeSystem="2.16.840.1.113883.6.96"/><value code="410516002" codeSystem="2.16.840.1.113883.6.96"/></qualifier>';
  const noneKnown = change(change(document, `${value}/@code`, "160245001"), `${value}/@displayName`, "No known problems");
  for (const unlisted of [add(document, value, qualifier), noneKnown]) {
    const made = convert(unlisted, { at: "//entry[2]/procedure" });
    assert.deepEqual(made.version["cascade:reasonCondition"], [problemAt(unlisted, DIAGNOSIS).record.id]);
  }
});
