// Who a statement's participations are of each kind of record: the recorder, requester, author, performer and
// informant. Each kind's sample is converted with the participations added. A recorded date stays the earliest
// author's time.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { add, change, convert, reported } from "./small-tests.mjs";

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
