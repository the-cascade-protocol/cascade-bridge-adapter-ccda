// What the adapter reports of a C-CDA's header, which no record carries, and what the header decides about the records
// of the body. tests/document.xml is converted at its procedure, a statement of the body, since `notes` holds every
// note of the document; a test that needs the document to differ converts a copy with one place changed. Places are
// XPath, as `change` and `add` of the Bridge's small-tests.mjs take them, and a note's place is written from the
// document element.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { add, change, convert } from "../../cascade-bridge-rs/hosts/node/small-tests.mjs";

const source = readFileSync(new URL("./document.xml", import.meta.url), "utf8");
const at = "//entry/procedure";
const { record } = convert(source, { at });
const converted = (document) => convert(document, { at });
const noted = (document, place) => converted(document).notes[`/ClinicalDocument/${place}`];

// The places a test sets or removes, written once.
const DOCUMENT = "/ClinicalDocument";
const ID = `${DOCUMENT}/id`;
const CODE = `${DOCUMENT}/code`;
const TIME = `${DOCUMENT}/effectiveTime`;
const CUSTODIAN_ID = "//custodian/assignedCustodian/representedCustodianOrganization/id";
const RECORD_TARGET = `${DOCUMENT}/recordTarget`;
const ENTRY_ROOT = `${at}/id/@root`;
const NO_NOTE = change(source, "//section/text", undefined);
const without = (document, ...places) => places.reduce((left, place) => change(left, place, undefined), document);

// The reported and not carried:

test("a document's id is reported by its root and extension, no note being named by it", () => {
  assert.deepEqual(noted(source, "id"), { "ccda:documentId": "2.16.840.1.113883.19.5.99999.1|doc-1" });
});

test("a document's id with a root and no extension is reported by the root", () => {
  assert.deepEqual(noted(change(source, `${ID}/@extension`, undefined), "id"), { "ccda:documentId": "2.16.840.1.113883.19.5.99999.1" });
});

test("a document's id with only an assigning authority's name is reported by the name", () => {
  const named = change(without(source, `${ID}/@root`, `${ID}/@extension`), `${ID}/@assigningAuthorityName`, "Meridian");
  assert.deepEqual(noted(named, "id"), { "ccda:documentId": "Meridian" });
});

test("a document's id that states nothing is reported with no value", () => {
  assert.deepEqual(noted(without(source, `${ID}/@root`, `${ID}/@extension`), "id"), { "ccda:documentId": undefined });
});

test("a document's code is reported by its code, no note being typed by it", () => {
  assert.deepEqual(noted(source, "code"), { "ccda:documentType": "34133-9" });
});

test("a document's code with only a displayName is reported by the name", () => {
  const named = without(source, `${CODE}/@code`, `${CODE}/@codeSystem`);
  assert.deepEqual(noted(named, "code"), { "ccda:documentType": "Summarization of Episode Note" });
});

test("a document's code with only an originalText is reported by its text", () => {
  const written = add(without(source, `${CODE}/@code`, `${CODE}/@codeSystem`, `${CODE}/@displayName`), CODE, "<originalText>Written</originalText>");
  assert.deepEqual(noted(written, "code"), { "ccda:documentType": "Written" });
});

test("a document's effectiveTime that a section's note is dated by is not reported", () => {
  assert.equal(noted(source, "effectiveTime"), undefined);
});

test("a document's effectiveTime that no note is dated by is reported by its value", () => {
  assert.deepEqual(noted(NO_NOTE, "effectiveTime"), { "ccda:documentTime": "20250702090000+0000" });
});

test("a document's effectiveTime that states no value is reported with none", () => {
  assert.deepEqual(noted(change(source, `${TIME}/@value`, undefined), "effectiveTime"), { "ccda:documentTime": undefined });
});

// Beyond the list:

test("a document without the US Realm Header template is converted all the same", () => {
  assert.equal(converted(change(source, `${DOCUMENT}/templateId/@root`, "1.2.3")).record.id, record.id);
});

test("an entry id whose root holds a bar is percent-encoded in the sourceUrl, as written in the sourceRecordId", () => {
  const barred = converted(change(source, ENTRY_ROOT, "2.16.840.1.113883.19.5.99999.5|7")).record;
  assert.deepEqual([barred["cascade:sourceUrl"], barred["cascade:sourceRecordId"]],
    [["urn:hl7ii:2.16.840.1.113883.19.5.99999.5%7C7:proc-1"], ["2.16.840.1.113883.19.5.99999.5|7:proc-1"]]);
});

test("a custodian whose only id has a root that is no OID names no scope, so an entry has no sourceUrl", () => {
  const unscoped = converted(change(source, `${CUSTODIAN_ID}/@root`, "Riverside"));
  assert.deepEqual([unscoped.record["cascade:sourceUrl"], unscoped.notes[""]], [undefined, { "ccda:namingScopeNotStated": "Procedure" }]);
});

test("a custodian whose only id is an NPI with no extension names no scope", () => {
  const npi = change(change(source, `${CUSTODIAN_ID}/@root`, "2.16.840.1.113883.4.6"), `${CUSTODIAN_ID}/@extension`, undefined);
  assert.deepEqual(converted(npi).notes[""], { "ccda:namingScopeNotStated": "Procedure" });
});

test("a document with no recordTarget links no entry to a patient, and says there are none", () => {
  const unlinked = converted(change(source, RECORD_TARGET, undefined));
  assert.deepEqual([unlinked.version["cascade:patient"], unlinked.notes[""]["ccda:patientOfStatementNotStated"]], [undefined, "0^^xsd:integer"]);
});

test("a setId inside an entry is not read: the entry is named by its id", () => {
  const set = add(source, at, '<setId root="2.16.840.1.113883.19.5.99999.5" extension="set-1"/>');
  assert.equal(converted(set).record.id, record.id);
});
