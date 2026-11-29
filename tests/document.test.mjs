// What the adapter reports of a C-CDA's header, which no record carries, and what the header decides about the
// records of the body. tests/document.xml is converted at its procedure, a statement of the body, since `notes` holds
// every note of the document; a test that needs the document to differ converts a copy with one place changed.
// Places are XPath, as `change` and `add` of the Bridge's small-tests.mjs take them, and a note's place is written
// from the document element.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { add, change, convert } from "../../cascade-bridge-rs/hosts/node/small-tests.mjs";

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

// The reported and not carried:

test("a document's id is reported by its root and extension, no note being named by it", () => {
  assert.deepEqual(noted(source, "id"), { "ccda:documentId": `${DOCUMENT_ROOT}|doc-1` });
});

test("a document's id with a root and no extension is reported by the root", () => {
  const rooted = change(source, `${ID}/@extension`, undefined);
  assert.deepEqual(noted(rooted, "id"), { "ccda:documentId": DOCUMENT_ROOT });
});

test("a document's id with only an assigning authority's name is reported by the name", () => {
  const named = change(noId, `${ID}/@assigningAuthorityName`, "Meridian");
  assert.deepEqual(noted(named, "id"), { "ccda:documentId": "Meridian" });
});

test("a document's id that states nothing is reported with no value", () => {
  assert.deepEqual(noted(noId, "id"), { "ccda:documentId": undefined });
});

test("a document's code is reported by its code, no note being typed by it", () => {
  assert.deepEqual(noted(source, "code"), { "ccda:documentType": "34133-9" });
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

test("a document's effectiveTime that a section's note is dated by is not reported", () => {
  assert.equal(noted(source, "effectiveTime"), undefined);
});

test("a document's effectiveTime that no note is dated by is reported by its value", () => {
  assert.deepEqual(noted(NO_NOTE, "effectiveTime"), { "ccda:documentTime": "20250702090000+0000" });
});

test("a document's effectiveTime that states no value is reported with none", () => {
  const unstated = change(source, `${TIME}/@value`, undefined);
  assert.deepEqual(noted(unstated, "effectiveTime"), { "ccda:documentTime": undefined });
});

// Beyond the list:

test("a document without the US Realm Header template is converted all the same", () => {
  assert.equal(converted(change(source, `${DOCUMENT}/templateId/@root`, "1.2.3")).record.id, record.id);
});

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

test("a CDA whose header does not claim the US Realm Header is not detected, though it is converted", () => {
  assert.equal(converted(change(source, `${DOCUMENT}/templateId/@root`, "1.2.3")).detected, false);
});
