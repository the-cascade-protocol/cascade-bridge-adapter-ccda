// What the adapter reports of a C-CDA's header, which no record carries, and what the header decides about the
// records of the body. tests/document.xml is converted at its procedure, a statement of the body, since `notes` holds
// every note of the document; a test that needs the document to differ converts a copy with one place changed.
// Places are XPath, as `change` and `add` of small-tests.mjs take them, and a note's place is written
// from the document element.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { add, change, convert, notCarried } from "./small-tests.mjs";

const source = readFileSync(new URL("./document.xml", import.meta.url), "utf8");
const at = "//entry/procedure";
const { record } = convert(source, { at });
const converted = (document) => convert(document, { at });
const noted = (document, place) => converted(document).notes[`/ClinicalDocument/${place}`];
const without = (document, ...places) => places.reduce((left, place) => change(left, place, undefined), document);

// The places a test sets or removes, written once.
const DOCUMENT = "/ClinicalDocument";
const ID = `${DOCUMENT}/id`;
const CODE = `${DOCUMENT}/code`;
const TIME = `${DOCUMENT}/effectiveTime`;
const CUSTODIAN_ID = "//custodian/assignedCustodian/representedCustodianOrganization/id";
const ENTRY_ROOT = `${at}/id/@root`;
const DOCUMENT_ROOT = "2.16.840.1.113883.19.5.99999.1";
const ENTRY_SCOPE = "2.16.840.1.113883.19.5.99999.5";
const NPI = "2.16.840.1.113883.4.6";
const NOT_SCOPED = { "ccda:namingScopeNotStated": "Procedure" };
const NO_NOTE = change(source, "//section/text", undefined);
const noId = without(source, `${ID}/@root`, `${ID}/@extension`);
const noCode = without(source, `${CODE}/@code`, `${CODE}/@codeSystem`);

// The header's facts, written once on the document's own node.

const facts = (document, term) => converted(document).document.facts[term];
const LOINC_IRI = "http://loinc.org/rdf/34133-9";
const ID_SYSTEM = `urn:oid:${DOCUMENT_ROOT}`;

test("ClinicalDocument/title is dct:title, and languageCode dct:language", () => {
  assert.deepEqual(facts(source, "dct:title"), ["Sections"]);
  assert.deepEqual(facts(source, "dct:language"), ["en-US"]);
});

test("ClinicalDocument/title that is blank, and languageCode with no code, are reported", () => {
  const blank = change(source, `${DOCUMENT}/title`, " ");
  assert.equal(facts(blank, "dct:title"), undefined);
  assert.ok("ccda:documentValueNotCarried" in noted(blank, "title"));
  const unknown = change(change(source, `${DOCUMENT}/languageCode/@code`, undefined), `${DOCUMENT}/languageCode/@nullFlavor`, "UNK");
  assert.equal(facts(unknown, "dct:language"), undefined);
  assert.deepEqual(noted(unknown, "languageCode"), { "ccda:documentValueNotCarried": "UNK" });
});

test("ClinicalDocument/languageCode that is no BCP 47 tag is reported, never dct:language", () => {
  const named = change(source, `${DOCUMENT}/languageCode/@code`, "en US");
  assert.equal(facts(named, "dct:language"), undefined);
  assert.deepEqual(noted(named, "languageCode"), { "ccda:documentValueNotCarried": "en US" });
});

test("ClinicalDocument/id is dct:identifier of the document, a root alone being its IRI", () => {
  assert.deepEqual(facts(source, "dct:identifier"), [`doc-1^^${ID_SYSTEM}`]);
  assert.equal(noted(source, "id"), undefined);
  const rooted = change(source, `${ID}/@extension`, undefined);
  assert.deepEqual(facts(rooted, "dct:identifier"), [`${ID_SYSTEM}^^urn:ietf:rfc:3986`]);
});

test("a document's id that gives no identifier is reported", () => {
  const named = change(noId, `${ID}/@assigningAuthorityName`, "Meridian");
  assert.deepEqual(noted(named, "id"), { "ccda:documentId": "Meridian" });
  assert.deepEqual(noted(noId, "id"), { "ccda:documentId": undefined });
});

test("ClinicalDocument/code is the document's type", () => {
  assert.deepEqual(facts(source, "cascade:noteOrDocumentTypeCode"), [LOINC_IRI]);
  assert.equal(noted(source, "code"), undefined);
});

test("a document's code with only a displayName is reported by the name", () => {
  assert.deepEqual(noted(noCode, "code"), { "ccda:documentType": "Summarization of Episode Note" });
});

test("a document's code with only an originalText is reported by its text", () => {
  const written = add(without(noCode, `${CODE}/@displayName`), CODE, "<originalText>Written</originalText>");
  assert.deepEqual(noted(written, "code"), { "ccda:documentType": "Written" });
});

test("a document's code with only an originalText reference is reported by the reference as written", () => {
  const unnamed = without(noCode, `${CODE}/@displayName`);
  const pointed = add(unnamed, CODE, '<originalText><reference value="#text1"/></originalText>');
  assert.deepEqual(noted(pointed, "code"), { "ccda:documentType": "#text1" });
});

test("ClinicalDocument/setId is documentSetIdentifier, and versionNumber pav:version as a string", () => {
  const set = add(source, DOCUMENT, `<setId root="${DOCUMENT_ROOT}" extension="set-1"/><versionNumber value="2"/>`);
  assert.deepEqual(facts(set, "cascade:documentSetIdentifier"), [`set-1^^${ID_SYSTEM}`]);
  assert.deepEqual(facts(set, "http://purl.org/pav/version"), ["2"]);
  assert.equal(noted(set, "setId"), undefined);
});

test("a setId that gives no identifier, and a versionNumber with no value, are reported", () => {
  const set = add(source, DOCUMENT, '<setId root="Riverside" extension="set-1"/><versionNumber nullFlavor="UNK"/>');
  assert.equal(facts(set, "cascade:documentSetIdentifier"), undefined);
  assert.equal(noted(set, "setId")["ccda:documentValueNotCarried"], "Riverside|set-1");
  assert.equal(noted(set, "versionNumber")["ccda:documentValueNotCarried"], "UNK");
});

const related = (typeCode, id = `<id root="${DOCUMENT_ROOT}" extension="doc-0"/>`) =>
  add(source, DOCUMENT, `<relatedDocument typeCode="${typeCode}"><parentDocument>${id}</parentDocument></relatedDocument>`);

test("relatedDocument RPLC is replacesDocumentIdentifier, APND appendsToDocumentIdentifier, never a record", () => {
  const replaced = related("RPLC");
  assert.deepEqual(facts(replaced, "cascade:replacesDocumentIdentifier"), [`doc-0^^${ID_SYSTEM}`]);
  assert.equal(facts(replaced, "dct:replaces"), undefined);
  const appended = related("APND");
  assert.deepEqual(facts(appended, "cascade:appendsToDocumentIdentifier"), [`doc-0^^${ID_SYSTEM}`]);
  assert.equal(facts(appended, "cascade:appends"), undefined);
});

test("relatedDocument XFRM, and one whose parent has no identifier, are reported and write nothing", () => {
  const transformed = related("XFRM");
  assert.equal(facts(transformed, "cascade:replacesDocumentIdentifier"), undefined);
  assert.equal(noted(transformed, "relatedDocument")["ccda:relatedDocumentNotCarried"], "XFRM");
  const unnamed = related("RPLC", '<id nullFlavor="UNK"/>');
  assert.equal(facts(unnamed, "cascade:replacesDocumentIdentifier"), undefined);
  assert.equal(noted(unnamed, "relatedDocument")["ccda:relatedDocumentNotCarried"], "RPLC");
});

test("serviceEvent/code is documentedActText and its codes", () => {
  const event = add(source, `${DOCUMENT}/documentationOf/serviceEvent`,
    '<code code="73761001" codeSystem="2.16.840.1.113883.6.96" displayName="Colonoscopy"/>');
  assert.deepEqual(facts(event, "cascade:documentedActText"), ["Colonoscopy"]);
  assert.deepEqual(facts(event, "cascade:documentedActCode"), ["http://snomed.info/id/73761001"]);
});

// The header's times are facts of the document's own node, written once whatever the number of records.
const factsOf = (document, term) => converted(document).document.facts[term];
const START = "cascade:documentServicePeriodStart";
const END = "cascade:documentServicePeriodEnd";
const LOW = `${DOCUMENT}/documentationOf/serviceEvent/effectiveTime/low/@value`;
const HIGH = `${DOCUMENT}/documentationOf/serviceEvent/effectiveTime/high/@value`;
const EVENT = `${DOCUMENT}/documentationOf/serviceEvent`;

test("ClinicalDocument/effectiveTime is dct:created of the document, written once", () => {
  assert.deepEqual(factsOf(source, "dct:created"), ["2025-07-02T09:00:00Z^^xsd:dateTime"]);
});

test("ClinicalDocument/effectiveTime is typed by the precision it is written to", () => {
  const typed = (written) => factsOf(change(source, `${TIME}/@value`, written), "dct:created");
  assert.deepEqual(typed("20250702"), ["2025-07-02^^xsd:date"]);
  assert.deepEqual(typed("202507"), ["2025-07^^xsd:gYearMonth"]);
  assert.deepEqual(typed("2025"), ["2025^^xsd:gYear"]);
  assert.deepEqual(typed("20250702090000-0500"), ["2025-07-02T09:00:00-05:00^^xsd:dateTime"]);
});

test("ClinicalDocument/effectiveTime written short of the second is padded, and the time as written is kept on a node of the document", () => {
  const padded = converted(change(source, `${TIME}/@value`, "202507020930-0500"));
  assert.deepEqual(padded.document.facts["dct:created"], ["2025-07-02T09:30:00-05:00^^xsd:dateTime"]);
  const node = padded.document.node(padded.document.facts["cascade:paddedDateTime"]);
  assert.deepEqual(node["cascade:paddedDateTimeProperty"], ["dct:created"]);
  assert.deepEqual(node["cascade:timeAsWritten"], ["202507020930-0500"]);
  assert.equal(padded.notes["/ClinicalDocument/effectiveTime/@value"], undefined);
});

test("ClinicalDocument/effectiveTime that is no time is reported, not carried; and none is no dct:created", () => {
  const unread = converted(change(source, `${TIME}/@value`, "2025-07-02"));
  assert.equal(unread.document.facts["dct:created"], undefined);
  assert.deepEqual(unread.notes["/ClinicalDocument/effectiveTime/@value"], { "ccda:timeNotRead": "2025-07-02" });
  assert.equal(factsOf(change(source, `${TIME}/@value`, undefined), "dct:created"), undefined);
});

test("ClinicalDocument/effectiveTime is no longer reported as the document's time, whether or not a note is dated by it", () => {
  for (const document of [source, NO_NOTE, change(source, `${TIME}/@value`, undefined)]) {
    assert.equal(noted(document, "effectiveTime"), undefined);
  }
});

// When the header's author wrote the document, which holds for each entry with no author of its own.
const AUTHOR_TIME = `${DOCUMENT}/author/time/@value`;
const authoredOn = (document) => factsOf(document, "http://purl.org/pav/authoredOn");
const secondAuthor = (time) =>
  source.replace("</author>", `</author><author><time value="${time}"/><assignedAuthor><id nullFlavor="NI"/></assignedAuthor></author>`);

test("ClinicalDocument/author/time is when the document's author wrote it, typed by the precision it is written to, beside dct:created", () => {
  assert.deepEqual(authoredOn(change(source, AUTHOR_TIME, "20250630")), ["2025-06-30^^xsd:date"]);
  assert.deepEqual(authoredOn(change(source, AUTHOR_TIME, "20250630100000-0500")), ["2025-06-30T10:00:00-05:00^^xsd:dateTime"]);
  assert.deepEqual(factsOf(source, "dct:created"), ["2025-07-02T09:00:00Z^^xsd:dateTime"]);
});

test("ClinicalDocument/author/time of several authors is the latest, and one that is no time is none", () => {
  const first = (time) => change(source, AUTHOR_TIME, time);
  assert.ok(authoredOn(source).length === 1);
  assert.deepEqual(authoredOn(secondAuthor("20990101")), ["2099-01-01^^xsd:date"]);
  assert.deepEqual(authoredOn(secondAuthor("1990")), authoredOn(source));
  assert.equal(authoredOn(first("soon")), undefined);
  assert.equal(authoredOn(first(undefined)), undefined);
});

test("documentationOf/serviceEvent/effectiveTime low and high are the document's service period", () => {
  assert.deepEqual(factsOf(source, START), ["2024-01-01^^xsd:date"]);
  assert.deepEqual(factsOf(source, END), ["2024-06-30^^xsd:date"]);
});

test("documentationOf/serviceEvent/effectiveTime states a time to the precision it is written, and a padded one is kept as written on a node of the document", () => {
  const written = converted(change(change(source, LOW, "2024"), HIGH, "202406301530"));
  assert.deepEqual(written.document.facts[START], ["2024^^xsd:gYear"]);
  assert.deepEqual(written.document.facts[END], ["2024-06-30T15:30:00^^xsd:dateTime"]);
  const nodes = written.document.facts["cascade:paddedDateTime"].map((id) => written.document.node(id));
  assert.deepEqual(nodes.map((node) => node["cascade:paddedDateTimeProperty"][0]), [END]);
  assert.deepEqual(nodes[0]["cascade:timeAsWritten"], ["202406301530"]);
  assert.equal(written.notes["/ClinicalDocument/documentationOf/serviceEvent/effectiveTime/high/@value"], undefined);
});

test("documentationOf/serviceEvent/effectiveTime/high with no value or a nullFlavor writes no end, and the low is still carried", () => {
  assert.equal(factsOf(change(source, HIGH, undefined), END), undefined);
  const flavored = change(change(source, HIGH, undefined), `${HIGH.replace("/@value", "")}/@nullFlavor`, "UNK");
  assert.equal(factsOf(flavored, END), undefined);
  assert.equal(factsOf(flavored, "cascade:valueAbsentForReason"), undefined);
  assert.deepEqual(factsOf(flavored, START), ["2024-01-01^^xsd:date"]);
});

test("documentationOf/serviceEvent/effectiveTime/low that is no time is reported, not carried", () => {
  const unread = converted(change(source, LOW, "last spring"));
  assert.equal(unread.document.facts[START], undefined);
  const place = "/ClinicalDocument/documentationOf/serviceEvent/effectiveTime/low/@value";
  assert.deepEqual(unread.notes[place], { "ccda:timeNotRead": "last spring" });
});

test("a second documentationOf/serviceEvent time is reported: the document's service period holds one", () => {
  const second = add(source, DOCUMENT, '<documentationOf><serviceEvent><effectiveTime><low value="20230101"/></effectiveTime></serviceEvent></documentationOf>');
  assert.deepEqual(factsOf(second, START), ["2024-01-01^^xsd:date"]);
  assert.deepEqual(noted(second, "documentationOf[2]/serviceEvent/effectiveTime/low"), { "ccda:onlyFirstCarried": "20230101" });
});

test("a service period is of one event: the first's start and end, whatever a second states", () => {
  const first = change(source, LOW, "20240101");
  const open = change(change(first, HIGH, undefined), `${HIGH.replace("/@value", "")}/@nullFlavor`, "UNK");
  const second = add(open, DOCUMENT, '<documentationOf><serviceEvent><effectiveTime><low value="20200101"/><high value="20210101"/></effectiveTime></serviceEvent></documentationOf>');
  assert.deepEqual(factsOf(second, START), ["2024-01-01^^xsd:date"]);
  assert.equal(factsOf(second, END), undefined);
  assert.deepEqual(noted(second, "documentationOf[2]/serviceEvent/effectiveTime/low"), { "ccda:onlyFirstCarried": "20200101" });
  assert.deepEqual(noted(second, "documentationOf[2]/serviceEvent/effectiveTime/high"), { "ccda:onlyFirstCarried": "20210101" });
});

test("a document's effectiveTime and a service period's nullFlavors are listed as not carried", () => {
  const flavored = change(change(source, `${TIME}/@value`, undefined), `${TIME}/@nullFlavor`, "NA");
  const event = `${LOW.replace("/low/@value", "")}`;
  const both = add(add(change(change(flavored, LOW, undefined), HIGH, undefined), event, '<low nullFlavor="UNK"/>'), event, '<high nullFlavor="UNK"/>');
  const left = notCarried(both);
  assert.equal(left["ClinicalDocument/effectiveTime/@nullFlavor"]?.count, 1);
  assert.equal(left["ClinicalDocument/documentationOf/serviceEvent/effectiveTime/low/@nullFlavor"]?.count, 1);
  assert.equal(left["ClinicalDocument/documentationOf/serviceEvent/effectiveTime/high/@nullFlavor"]?.count, 1);
});

test("a document with no record writes no document node: its time and period are carried by no one", () => {
  const empty = without(source, "//component/structuredBody", "//recordTarget", "//custodian");
  assert.throws(() => converted(empty), /the places it made one at: none/);
});

test("documentationOf/serviceEvent with no effectiveTime writes no service period", () => {
  const none = change(source, `${EVENT}/effectiveTime`, undefined);
  assert.equal(factsOf(none, START), undefined);
  assert.equal(factsOf(none, END), undefined);
});

// What the adapter does besides:

test("a setId inside an entry is not read: the entry is named by its id", () => {
  const set = add(source, at, `<setId root="${ENTRY_SCOPE}" extension="set-1"/>`);
  assert.equal(converted(set).record.id, record.id);
});

test("an entry id root with a bar is percent-encoded in the sourceUrl, written as is in the sourceRecordId", () => {
  const barred = converted(change(source, ENTRY_ROOT, `${ENTRY_SCOPE}|7`)).record;
  assert.deepEqual(barred["cascade:sourceUrl"], [`urn:hl7ii:${ENTRY_SCOPE}%7C7:proc-1`]);
  assert.deepEqual(barred["cascade:sourceRecordId"], [`${ENTRY_SCOPE}|7:proc-1`]);
});

test("a custodian whose only id has a root that is no OID names no scope, so an entry has no sourceUrl", () => {
  const unscoped = converted(change(source, `${CUSTODIAN_ID}/@root`, "Riverside"));
  assert.equal(unscoped.record["cascade:sourceUrl"], undefined);
  assert.deepEqual(unscoped.notes[""], NOT_SCOPED);
});

test("a custodian whose only id is an NPI with no extension names no scope", () => {
  const npi = without(change(source, `${CUSTODIAN_ID}/@root`, NPI), `${CUSTODIAN_ID}/@extension`);
  assert.deepEqual(converted(npi).notes[""], NOT_SCOPED);
});

test("a document with no recordTarget links no entry to a patient, and says there are none", () => {
  const unlinked = converted(change(source, `${DOCUMENT}/recordTarget`, undefined));
  assert.equal(unlinked.version["cascade:patient"], undefined);
  assert.equal(unlinked.notes[""]["ccda:patientOfStatementNotStated"], "0^^xsd:integer");
});

test("a document whose header claims the US Realm Header is detected as a C-CDA", () => {
  assert.equal(converted(source).detected, true);
});

test("a CDA whose header does not claim the US Realm Header is not read", () => {
  assert.throws(() => converted(change(source, `${DOCUMENT}/templateId/@root`, "1.2.3")), /does not read this document/);
});

const ROLE_CODE = "http://terminology.hl7.org/CodeSystem/v3-RoleCode";
const participant = (classCode, person = '<name><given>Boris</given></name>') =>
  `<participant typeCode="IND"><time><low value="2020"/></time><associatedEntity classCode="${classCode}">
    <telecom use="MC" value="tel:12"/><associatedPerson>${person}</associatedPerson></associatedEntity></participant>`;
const participating = (fragment) => converted(add(source, DOCUMENT, fragment));
const parties = (one) => (one.version["cascade:contactParty"] ?? []).map(one.node);
const patient = { at: "//recordTarget/patientRole" };

test("a next of kin and an emergency contact participant are each a contact party of the patient", () => {
  const one = convert(add(source, DOCUMENT, participant("NOK") + participant("ECON")), patient);
  const found = parties(one);
  assert.deepEqual(found.map((party) => party["cascade:relationshipToSubject"][0]).sort(), [`ECON^^${ROLE_CODE}`, `NOK^^${ROLE_CODE}`]);
  assert.deepEqual(found[0]["cascade:contactPartyPeriodStart"], ["2020^^xsd:gYear"]);
  assert.deepEqual(one.node(found[0]["cascade:name"])["foaf:givenName"], ["Boris"]);
  assert.equal(one.version["cascade:contactPoint"], undefined);
  assert.deepEqual(one.version["cascade:name"].length, 1);
});

test("a participant of another class is no contact party, and is reported", () => {
  const other = participating(participant("CAREGIVER"));
  assert.deepEqual(other.notes["/ClinicalDocument/participant"], { "ccda:participantNotCarried": "CAREGIVER" });
  assert.deepEqual(parties(convert(add(source, DOCUMENT, participant("CAREGIVER")), patient)), []);
});

// The header's people and organizations, each a participant of the document.
const entity = (name, id) => `<assignedEntity><id root="2.16.840.1.113883.19.5.99999.7" extension="${id}"/><assignedPerson><name>${name}</name></assignedPerson></assignedEntity>`;
const participants = (document, term) => {
  const made = converted(document).document;
  return (made.facts[term] ?? []).map((id) => made.node(id));
};
const participantNames = (document, term) => participants(document, term).map((node) => node["foaf:name"]?.[0]).sort();

for (const [element, term, fragment] of [
  ["dataEnterer", "cascade:dataEnterer", `<dataEnterer>${entity("Dee Enter", "de")}</dataEnterer>`],
  ["legalAuthenticator", "cascade:legalAuthenticator", `<legalAuthenticator>${entity("Dee Enter", "de")}</legalAuthenticator>`],
  ["authenticator", "cascade:authenticator", `<authenticator>${entity("Dee Enter", "de")}</authenticator>`],
  ["informant", "cascade:informationSource", `<informant>${entity("Dee Enter", "de")}</informant>`],
  ["informationRecipient", "cascade:intendedRecipient", '<informationRecipient><intendedRecipient><informationRecipient><name>Dee Enter</name></informationRecipient></intendedRecipient></informationRecipient>'],
  ["documentationOf/serviceEvent/performer", "cascade:documentedServicePerformer", `<documentationOf><serviceEvent classCode="PCPR"><performer typeCode="PRF">${entity("Dee Enter", "de")}</performer></serviceEvent></documentationOf>`],
]) {
  test(`ClinicalDocument/${element} is the document's ${term.slice(8)}`, () => {
    assert.deepEqual(participantNames(add(source, DOCUMENT, fragment), term), ["Dee Enter"]);
  });
}

test("ClinicalDocument/custodian is the document's custodian, an organization and no person", () => {
  const [node] = participants(source, "cascade:custodian");
  assert.deepEqual(node["cascade:participantOrganizationName"], ["Meridian Health"]);
  assert.match(node["cascade:participantOrganization"][0], /^urn:uuid:/);
  assert.equal(node["foaf:name"], undefined);
});

test("patientRole/providerOrganization is the patient's managingOrganization", () => {
  const provided = add(source, "//recordTarget/patientRole",
    '<providerOrganization><id root="2.16.840.1.113883.19.5.99999.3" extension="org-9"/><name>Lind Clinic</name></providerOrganization>');
  const organization = convert(provided, { at: "//recordTarget/patientRole/providerOrganization" }).record.id;
  const patient = convert(provided, { at: "/ClinicalDocument/recordTarget/patientRole" });
  assert.deepEqual(patient.version["cascade:managingOrganization"], [organization]);
});

test("relatedDocument: a parent's id with no root is reported beside a good one", () => {
  const document = related("RPLC", `<id root="${DOCUMENT_ROOT}" extension="doc-0"/><id extension="old-7"/>`);
  assert.deepEqual(facts(document, "cascade:replacesDocumentIdentifier"), [`doc-0^^${ID_SYSTEM}`]);
  assert.equal(noted(document, "relatedDocument/parentDocument/id[2]")["ccda:relatedDocumentNotCarried"], "old-7");
});

test("relatedDocument: the document's own id is neither one it replaces nor one it appends to, and is reported", () => {
  for (const [kind, term] of [["RPLC", "cascade:replacesDocumentIdentifier"], ["APND", "cascade:appendsToDocumentIdentifier"]]) {
    const own = related(kind, `<id root="${DOCUMENT_ROOT}" extension="doc-1"/>`);
    assert.equal(facts(own, term), undefined);
    assert.equal(noted(own, "relatedDocument/parentDocument/id")["ccda:relatedDocumentNotCarried"], `${DOCUMENT_ROOT}|doc-1`);
  }
});

test("ClinicalDocument/code: a translation with no system, and an originalText, are reported", () => {
  const written = add(source, CODE, '<originalText>Visit summary</originalText><translation code="XX-1"/>');
  assert.equal(noted(written, "code/translation")["ccda:codeNotCarried"], "XX-1");
  assert.equal(noted(written, "code/originalText")["ccda:documentValueNotCarried"], "Visit summary");
});

test("serviceEvent/code with no system is reported holding its code", () => {
  const event = add(source, `${DOCUMENT}/documentationOf/serviceEvent`, '<code code="xyz"/>');
  assert.deepEqual(noted(event, "documentationOf/serviceEvent/code"), { "ccda:documentValueNotCarried": "xyz" });
});
