// Who a statement's participations are of each kind of record: the recorder, requester, author, performer and
// informant. Each kind's sample is converted with the participations added. A recorded date stays the earliest
// author's time.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { add, change, convert, records, reported } from "./small-tests.mjs";

const sample = (name) => readFileSync(new URL(`./${name}.xml`, import.meta.url), "utf8");
const who = (name) => `<id nullFlavor="UNK"/><assignedPerson><name>${name}</name></assignedPerson>`;
const author = (name, time) =>
  `<author>${time ? `<time value="${time}"/>` : ""}<assignedAuthor>${who(name)}</assignedAuthor></author>`;
const performer = (name) => `<performer><assignedEntity>${who(name)}</assignedEntity></performer>`;
const informant = (name) => `<informant><relatedEntity classCode="PRS"><relatedPerson><name>${name}</name></relatedPerson></relatedEntity></informant>`;
const names = (made, term) => (made.version[term] ?? []).map((id) => made.node(id)["foaf:name"]?.[0]).sort();
const with_ = (source, at, ...fragments) => fragments.reduce((document, fragment) => add(document, at, fragment), source);

const PROBLEM = "//entry/act/entryRelationship/observation";

test("ProblemObservation/author: the latest is the recorder, whatever the order, and the others are reported", () => {
  const made = convert(with_(sample("condition"), PROBLEM, author("Early", "20190101"), author("Late", "20200101"), author("Untimed")), { at: PROBLEM });
  assert.deepEqual(names(made, "cascade:recorder"), ["Late"]);
  assert.equal(made.version["cascade:author"], undefined);
  assert.deepEqual(Object.values(made.notes).flatMap((note) => [note["ccda:otherAuthorNotCarried"] ?? []].flat()).sort(), ["Early", "Untimed"]);
});

test("ProblemConcernAct/author is the recorder only where the observation states no author", () => {
  const concern = add(sample("condition"), "//entry/act", author("Concern", "20180101"));
  assert.deepEqual(names(convert(concern, { at: PROBLEM }), "cascade:recorder"), ["Concern"]);
  assert.deepEqual(names(convert(add(concern, PROBLEM, author("Own")), { at: PROBLEM }), "cascade:recorder"), ["Own"]);
});

test("AllergyIntoleranceObservation/author is the recorder, informant the informationSource", () => {
  const made = convert(with_(sample("allergy"), PROBLEM, author("Rex", "20200101"), informant("Mum")), { at: PROBLEM });
  assert.deepEqual(names(made, "cascade:recorder"), ["Rex"]);
  assert.deepEqual(names(made, "cascade:informationSource"), ["Mum"]);
});

test("ProcedureActivityProcedure/author is the recorder", () => {
  const made = convert(add(sample("procedure"), "//entry/procedure", author("Rex")), { at: "//entry/procedure" });
  assert.deepEqual(names(made, "cascade:recorder"), ["Rex"]);
});

const MEDICATION = "//entry/substanceAdministration";

test("MedicationActivity of moodCode INT: author is the requester, performer the intendedPerformer", () => {
  const made = convert(with_(sample("medication"), MEDICATION, performer("Nurse"), author("Doc")), { at: MEDICATION });
  assert.deepEqual(names(made, "cascade:requester"), ["Doc"]);
  assert.deepEqual(names(made, "cascade:intendedPerformer"), ["Nurse"]);
  assert.equal(made.version["cascade:author"], undefined);
  assert.equal(made.version["cascade:performer"], undefined);
});

test("MedicationActivity of moodCode EVN: author is the author, performer the performer, and no requester", () => {
  const taken = change(sample("medication"), `${MEDICATION}/@moodCode`, "EVN");
  const made = convert(with_(taken, MEDICATION, performer("Nurse"), author("Doc")), { at: MEDICATION });
  assert.deepEqual(names(made, "cascade:author"), ["Doc"]);
  assert.deepEqual(names(made, "cascade:performer"), ["Nurse"]);
  assert.equal(made.version["cascade:requester"], undefined);
  assert.equal(made.version["cascade:recorder"], undefined);
});

test("ImmunizationActivity/author is the author, performer the performer", () => {
  const made = convert(with_(sample("immunization"), MEDICATION, performer("Nurse"), author("Doc")), { at: MEDICATION });
  assert.deepEqual(names(made, "cascade:author"), ["Doc"]);
  assert.deepEqual(names(made, "cascade:performer"), ["Nurse"]);
  assert.equal(made.version["cascade:recorder"], undefined);
});

test("manufacturerOrganization of an immunization is the manufacturer", () => {
  const made = convert(add(sample("immunization"), `${MEDICATION}/consumable/manufacturedProduct`,
    "<manufacturerOrganization><name>Acme Biologics</name></manufacturerOrganization>"), { at: MEDICATION });
  const [node] = made.version["cascade:manufacturer"].map((id) => made.node(id));
  assert.deepEqual(node["cascade:participantOrganizationName"], ["Acme Biologics"]);
  assert.equal(node["foaf:name"], undefined);
});

const RESULT = "//entry/organizer/component/observation";

test("ResultObservation/author is the author and performer the resultPerformer, the organizer's performer the report's", () => {
  const source = with_(sample("result"), `${RESULT}[1]`, performer("Lab Tech"), author("Doc"));
  const document = add(source, "//entry/organizer", performer("Pat Ologist"));
  const made = convert(document, { at: RESULT });
  assert.deepEqual(names(made, "cascade:author"), ["Doc"]);
  assert.deepEqual(names(made, "cascade:resultPerformer"), ["Lab Tech"]);
  assert.equal(made.version["cascade:performer"], undefined);
  assert.deepEqual(names(convert(document, { at: "//entry/organizer" }), "cascade:reportIssuer"), ["Pat Ologist"]);
});

test("assignedEntity/id: two that name one clinician and hold different identifiers leave one reported", () => {
  const clinician = (root) => `<performer><assignedEntity><id root="2.16.840.1.113883.4.6" extension="1234567893"/><id root="${root}" extension="x"/><assignedPerson><name>Pat Doe</name></assignedPerson></assignedEntity></performer>`;
  const source = with_(sample("procedure"), "//entry/procedure", clinician("1.2.1"), clinician("1.2.2"));
  assert.equal(reported(source, "ccda:duplicatePractitionerNotCarried").length, 1);
});

// ---- which identifier names a clinician
const NPI_ROOT = "2.16.840.1.113883.4.6";
const PROC = "//entry/procedure";
const by = (name, ...ids) => `<performer><assignedEntity>${ids.map(([root, extension]) => `<id root="${root}" extension="${extension}"/>`).join("")}<assignedPerson><name>${name}</name></assignedPerson></assignedEntity></performer>`;
const performed = (...performers) => with_(sample("procedure"), PROC, ...performers);
const clinicians = (document) => records(document).filter(({ type }) => type === "cascade:HealthcarePractitioner").map(({ name }) => name);

test("a value under the NPI root that is no NPI names no clinician, and white space is no part of one", () => {
  for (const value of ["N/A", " ", "0000000000", "5555555555"]) {
    assert.deepEqual(clinicians(performed(by("Ann Smith", [NPI_ROOT, value]))), [], value);
  }
  const spaced = performed(by("Ann Smith", [NPI_ROOT, " 1234567893 "]));
  assert.deepEqual(clinicians(spaced), clinicians(performed(by("Ann Smith", [NPI_ROOT, "1234567893"]))));
  assert.deepEqual(convert(spaced, { at: `${PROC}/performer/assignedEntity` }).version["dct:identifier"], ["1234567893^^http://hl7.org/fhir/sid/us-npi"]);
});

// The vocabulary's own vectors of PractitionerNamingRule (its tests/vectors/naming/manifest.ttl).
test("assignedEntity/id names a record as the vocabulary's vectors do", () => {
  const OWN = ["2.16.840.1.113883.19.5.99999.456", "4471"];
  const vectors = [
    [[[NPI_ROOT, "1234567893"]], "urn:uuid:a6d27bd7-5351-83ef-9730-c089a4b7d992"],
    [[OWN], "urn:uuid:6111512f-d592-893a-a1f6-f3d48549d4d3"],
    [[[OWN[0], "44%71|B"]], "urn:uuid:a8a6dbd2-8269-8b10-8129-1a51c36e88df"],
    [[["2.16.840.1.113883.4.2", "12-3456789"], OWN], "urn:uuid:6111512f-d592-893a-a1f6-f3d48549d4d3"],
    [[[NPI_ROOT, "1234567893"], [NPI_ROOT, "1111111112"], OWN], "urn:uuid:6111512f-d592-893a-a1f6-f3d48549d4d3"],
  ];
  for (const [ids, name] of vectors) assert.deepEqual(clinicians(performed(by("Ann Smith", ...ids))), [name], JSON.stringify(ids));
  const roots = by("Ann Smith", OWN, ["7c2d9e41-5a8b-4c3d-9e1f-2a3b4c5d6e7f", ""]).replaceAll(/ extension="[^"]*"/g, "");
  assert.deepEqual(clinicians(performed(roots)), ["urn:uuid:d17f5808-d5e0-8590-91ad-2b81e30c721d"]);
});

test("a clinician named beside an NPI that is none is named by the other identifier, and states both", () => {
  const document = performed(by("Ann Smith", [NPI_ROOT, "5555555555"], ["1.2.3", "a"]));
  assert.deepEqual(clinicians(document), clinicians(performed(by("Ann Smith", ["1.2.3", "a"]))));
  assert.deepEqual(convert(document, { at: `${PROC}/performer/assignedEntity` }).version["dct:identifier"],
    ["5555555555^^http://hl7.org/fhir/sid/us-npi", "a^^urn:oid:1.2.3"]);
});

test("names do not undo an NPI, and another identifier's names are read with initials and without accents", () => {
  const pair = (one, other, id) => clinicians(performed(by(one, id), by(other, id)));
  assert.equal(pair("William Smith", "Bill Smith", [NPI_ROOT, "1234567893"]).length, 1);
  assert.equal(pair("Smith, A.", "Ann Smith", ["1.2.3", "a"]).length, 1);
  assert.equal(pair("<given>Ana</given><family>PEÑA</family>", "<given>Ana</given><family>Pena</family>", ["1.2.3", "a"]).length, 1);
  assert.equal(pair("William Smith", "Bill Smith", ["1.2.3", "a"]).length, 0);
});

test("what a refused participant says of who took part is all reported", () => {
  const refused = `<performer><functionCode code="OP" codeSystem="2.16.840.1.113883.12.443"/><assignedEntity><id nullFlavor="UNK"/><code code="207Q00000X" codeSystem="2.16.840.1.113883.6.101" displayName="Family Medicine"/><assignedPerson><name>Ann Smith</name></assignedPerson><representedOrganization><name>Lind Clinic</name></representedOrganization></assignedEntity></performer>`;
  const told = reported(performed(refused), "ccda:performerNotWhoActed");
  for (const words of ["Ann Smith", "Lind Clinic", "Family Medicine", "OP"]) assert.ok(told.includes(words), `${words}: ${told}`);
  const earlier = `<author><time value="20190101"/><assignedAuthor><id nullFlavor="UNK"/><assignedPerson><name>Early</name></assignedPerson><representedOrganization><name>Old Clinic</name></representedOrganization></assignedAuthor></author>`;
  const others = reported(performed(earlier, author("Late", "20200101")), "ccda:otherAuthorNotCarried");
  for (const words of ["Early", "Old Clinic"]) assert.ok(others.includes(words), `${words}: ${others}`);
});

test("an author who is nobody records only where no author is named", () => {
  const nobody = '<author nullFlavor="NA"><time value="20210101"/></author>';
  const made = convert(performed(author("Ann Early", "20200101"), nobody), { at: PROC });
  assert.deepEqual(names(made, "cascade:recorder"), ["Ann Early"]);
  assert.equal(convert(performed(nobody), { at: PROC }).version["cascade:recorder"].length, 1);
});

// ---- what tells a procedure with no id from another
const unnamed = (...fragments) => with_(change(sample("procedure"), `${PROC}/id`, undefined), PROC, ...fragments);
const procedure = (document) => convert(document, { at: PROC }).record.id;
const nameless = (name) => `<performer><assignedEntity><id nullFlavor="UNK"/><assignedPerson><name>${name}</name></assignedPerson></assignedEntity></performer>`;
const referring = '<performer><functionCode code="OP" codeSystem="2.16.840.1.113883.12.443"/><assignedEntity><assignedPerson><name>Rae Fer</name></assignedPerson></assignedEntity></performer>';

test("a procedure with no id is not renamed by what is only reported", () => {
  assert.equal(procedure(unnamed(referring)), procedure(unnamed()));
  const denied = '<entryRelationship typeCode="COMP" negationInd="true"><encounter classCode="ENC" moodCode="EVN"><id root="1.2.9" extension="v1"/></encounter></entryRelationship>';
  assert.equal(procedure(unnamed(denied)), procedure(unnamed()));
  const intended = change(unnamed(), `${PROC}/@moodCode`, "INT");
  assert.equal(procedure(add(intended, PROC, nameless("Ann Smith"))), procedure(intended));
});

test("a procedure with no id is told by a performer's NPI alone, else by the whole name in lower case", () => {
  const npi = [NPI_ROOT, "1234567893"];
  const written = ["<given>Ann</given><family>Smith</family>", "Ann Smith", "ANN SMITH"].map((name) => procedure(unnamed(by(name, npi))));
  assert.deepEqual(written, [written[0], written[0], written[0]]);
  assert.equal(procedure(unnamed(by("William Smith", npi))), procedure(unnamed(by("Bill Smith", npi))));
  assert.equal(procedure(unnamed(nameless("<given>Ann</given><family>Smith</family>"))), procedure(unnamed(nameless("ann smith"))));
  assert.notEqual(procedure(unnamed(nameless("<given>Ann</given><family>Smith</family>"))), procedure(unnamed(nameless("<given>Bob</given><family>Smith</family>"))));
});

test("a procedure with no id is not renamed by another person's id elsewhere, or the spacing of its place", () => {
  const performed = unnamed(by("Ann Smith", ["1.2", "7"]));
  const signed = add(performed, "/ClinicalDocument", '<legalAuthenticator><time value="2020"/><signatureCode code="S"/><assignedEntity><id root="1.2" extension="7"/><assignedPerson><name>Bob Jones</name></assignedPerson></assignedEntity></legalAuthenticator>');
  assert.equal(procedure(signed), procedure(performed));
  const place = (name) => unnamed(`<participant typeCode="LOC"><participantRole classCode="SDLOC"><playingEntity classCode="PLC"><name>${name}</name></playingEntity></participantRole></participant>`);
  assert.equal(procedure(place("Room  4")), procedure(place("Room 4")));
});

test("a refused participant known only by an identifier is reported with it", () => {
  const referred = (entity) => reported(performed(`<performer><functionCode code="OP" codeSystem="2.16.840.1.113883.12.443"/><assignedEntity>${entity}</assignedEntity></performer>`), "ccda:performerNotWhoActed");
  const unknown = '<assignedPerson><name nullFlavor="UNK"/></assignedPerson>';
  for (const [entity, words] of [
    [`<id root="${NPI_ROOT}" extension="1234567893"/>${unknown}`, "1234567893"],
    ['<id nullFlavor="NI"/><representedOrganization><id root="1.2.9" extension="o-1"/></representedOrganization>', "o-1"],
    [`<id root="${NPI_ROOT}" extension="1234567893"/>${unknown}<representedOrganization><name>Lind Clinic</name></representedOrganization>`, "1234567893"],
  ]) {
    const told = referred(entity);
    assert.ok(told.includes(words) && !told.includes(undefined), `${words}: ${JSON.stringify(told)}`);
  }
});
