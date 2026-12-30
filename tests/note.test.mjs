// How each field of a C-CDA note is carried, a Note Activity or an unstructured document: a test for each field that one of them reaches, its name starting with the field's place. tests/note.xml holds a Note
// Activity and tests/unstructured-document.xml an unstructured document, each converted once; a test that needs the
// document to differ converts a copy with one place changed. Places are XPath, as `change` and `add` of
// small-tests.mjs take them.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { add, change, convert, notCarried } from "./small-tests.mjs";

const source = readFileSync(new URL("./note.xml", import.meta.url), "utf8");
const at = "//entry/act";
const { version, record, node } = convert(source, { at });
const converted = (path, value) => convert(change(source, path, value), { at });
const carried = (path, value, term) => converted(path, value).version[term];

const SECTION = "//structuredBody/component[2]/section";
const section = convert(source, { at: SECTION });
const asSection = (path, value) => convert(change(source, path, value), { at: SECTION });

const unstructured = readFileSync(new URL("./unstructured-document.xml", import.meta.url), "utf8");
const body = "//component/nonXMLBody";
const letter = convert(unstructured, { at: body });
const asLetter = (path, value) => convert(change(unstructured, path, value), { at: body });
const letterCarried = (path, value, term) => asLetter(path, value).version[term];

// The places of the Note Activity a test sets or removes, written once.
const CODE = `${at}/code`;
const CODE_SYSTEM = `${CODE}/@codeSystem`;
const TRANSLATION = `${CODE}/translation`;
const TRANSLATION_SYSTEM = `${TRANSLATION}/@codeSystem`;
const TRANSLATION_NAME = `${TRANSLATION}/@displayName`;
const TEXT = `${at}/text`;
const AUTHOR_TIME = `${at}/author/time`;
const AUTHOR_VALUE = `${AUTHOR_TIME}/@value`;

// The places of the unstructured document a test sets or removes.
const DOCUMENT = "/ClinicalDocument";
const LETTER_ID = `${DOCUMENT}/id/@extension`;
const LETTER_ID_ROOT = `${DOCUMENT}/id/@root`;
const LETTER_ID_NOTE = `${DOCUMENT}/id`;
const LETTER_SET = `${DOCUMENT}/setId`;
const LETTER_CODE = `${DOCUMENT}/code`;
const LETTER_TIME_NOTE = `${DOCUMENT}/effectiveTime`;
const LETTER_TIME = `${DOCUMENT}/effectiveTime/@value`;
const LETTER_TEXT = `${DOCUMENT}/component/nonXMLBody/text`;

const DOC_ROOT = "2.16.840.1.113883.19.5.99999.1";
const CPT = "2.16.840.1.113883.6.12";
const CPT_URI = "http://www.ama-assn.org/go/cpt";
const PDF = "application/pdf";
const UNCODED = change(
  change(unstructured, `${LETTER_CODE}/@code`, undefined),
  `${LETTER_CODE}/@codeSystem`, undefined);
const NO_LETTER_TEXT = change(unstructured, LETTER_TEXT, undefined);
const noReference = change(source, `${TEXT}/reference`, undefined);
const written = (data, type, representation) => {
  const typed = change(change(noReference, TEXT, data), `${TEXT}/@mediaType`, type);
  return convert(change(typed, `${TEXT}/@representation`, representation), { at });
};
const mediaType = (result) => result.node(result.version["cascade:attachment"])["cascade:attachmentContentType"];

test("NoteActivity = 2.16.840.1.113883.10.20.22.4.202: an act with this template is a note", () => {
  assert.deepEqual(record["rdf:type"], ["cascade:ClinicalNoteOrDocument"]);
  assert.throws(() => convert(change(source, `${at}/templateId/@root`, "1.2.3"), { at }), /no record/);
});

test("NoteActivity/code/translation/@code in LOINC is the noteOrDocumentTypeCode, ahead of the code", () => {
  assert.deepEqual(version["cascade:noteOrDocumentTypeCode"], ["http://loinc.org/rdf/11506-3"]);
});

test("NoteActivity/code/translation/@codeSystem other than LOINC is a noteOrDocumentTypeCodeInOtherSystem", () => {
  const other = converted(TRANSLATION_SYSTEM, CPT).version;
  assert.deepEqual(other["cascade:noteOrDocumentTypeCodeInOtherSystem"], [`11506-3^^${CPT_URI}`]);
  assert.equal(other["cascade:noteOrDocumentTypeCode"], undefined);
});

test("NoteActivity/code/translation/@displayName is the noteOrDocumentTypeName", () => {
  assert.deepEqual(version["cascade:noteOrDocumentTypeName"], ["Progress note"]);
});

test("NoteActivity/code/@code is the noteOrDocumentTypeCode where there is no translation", () => {
  const plain = convert(change(source, TRANSLATION, undefined), { at }).version;
  assert.deepEqual(plain["cascade:noteOrDocumentTypeCode"], ["http://loinc.org/rdf/34109-9"]);
});

test("NoteActivity/code/@codeSystem other than LOINC is a noteOrDocumentTypeCodeInOtherSystem", () => {
  const other = convert(change(change(source, TRANSLATION, undefined), CODE_SYSTEM, CPT), { at }).version;
  assert.deepEqual(other["cascade:noteOrDocumentTypeCodeInOtherSystem"], [`34109-9^^${CPT_URI}`]);
});

test("NoteActivity/code/@displayName is the noteOrDocumentTypeName where the translation names none", () => {
  assert.deepEqual(carried(TRANSLATION_NAME, undefined, "cascade:noteOrDocumentTypeName"), ["Note"]);
});

test("NoteActivity/text that references the narrative is the narrativeText, a line for each block", () => {
  assert.deepEqual(version["cascade:narrativeText"], ["Follow-up visit\nFeels more tired than usual."]);
});

test("NoteActivity/text with its own text and no reference is the narrativeText", () => {
  const own = convert(change(noReference, TEXT, "Own words"), { at });
  assert.deepEqual(own.version["cascade:narrativeText"], ["Own words"]);
});

test("NoteActivity/text/@representation B64 is decoded into the narrativeText and is the attachment", () => {
  const plain = written("RGlzY2hhcmdlIHN1bW1hcnk=", "text/plain", "B64");
  assert.deepEqual(plain.version["cascade:narrativeText"], ["Discharge summary"]);
  assert.deepEqual(mediaType(plain), ["text/plain"]);
});

test("an attachment is named by its content: its name is a hash, never a position", () => {
  const pdf = written("JVBERi0=", PDF, "B64");
  assert.match(pdf.version["cascade:attachment"][0], /#attachment-[A-Za-z0-9_-]{16}$/);
});

test("NoteActivity/text/@mediaType other than text/plain is the attachment's, the data not read", () => {
  const pdf = written("JVBERi0=", PDF, "B64");
  assert.equal(pdf.version["cascade:narrativeText"], undefined);
  assert.deepEqual([mediaType(pdf), pdf.notes[""]["ccda:noteDataNotRead"]], [[PDF], PDF]);
});

test("TS/@value of the author's time is the noteOrDocumentDate, padded from the minute, as written kept", () => {
  assert.deepEqual(version["cascade:noteOrDocumentDate"], ["2025-07-02T14:30:00-05:00^^xsd:dateTime"]);
  assert.deepEqual(node(version["cascade:paddedDateTime"])["cascade:timeAsWritten"], ["202507021430-0500"]);
});

test("UnstructuredDocument = 2.16.840.1.113883.10.20.22.1.10: a document with this template is a note", () => {
  assert.deepEqual(letter.record["rdf:type"], ["cascade:ClinicalNoteOrDocument"]);
});

test("UnstructuredDocument/id/@extension is the noteOrDocumentMasterIdentifier, with the root as the system", () => {
  assert.deepEqual(letter.version["cascade:noteOrDocumentMasterIdentifier"], [`doc-1^^urn:oid:${DOC_ROOT}`]);
});

test("UnstructuredDocument/setId/@extension names the note, so an amended document is the same note", () => {
  assert.equal(asLetter(LETTER_ID, "doc-2").record.id, letter.record.id);
  assert.notEqual(asLetter(`${LETTER_SET}/@extension`, "set-2").record.id, letter.record.id);
});

test("UnstructuredDocument/id/@extension names the note where the document states no setId", () => {
  const unset = change(unstructured, LETTER_SET, undefined);
  const other = convert(change(unset, LETTER_ID, "doc-2"), { at: body });
  assert.notEqual(other.record.id, convert(unset, { at: body }).record.id);
});

test("UnstructuredDocument/code/@code in LOINC is the noteOrDocumentTypeCode", () => {
  assert.deepEqual(letter.version["cascade:noteOrDocumentTypeCode"], ["http://loinc.org/rdf/18842-5"]);
});

test("UnstructuredDocument/code/@codeSystem other than LOINC is a noteOrDocumentTypeCodeInOtherSystem", () => {
  const other = asLetter(`${LETTER_CODE}/@codeSystem`, CPT).version;
  assert.deepEqual(other["cascade:noteOrDocumentTypeCodeInOtherSystem"], [`18842-5^^${CPT_URI}`]);
});

test("UnstructuredDocument/code/@displayName is the noteOrDocumentTypeName", () => {
  assert.deepEqual(letter.version["cascade:noteOrDocumentTypeName"], ["Discharge summary"]);
});

test("UnstructuredDocument/effectiveTime/@value is the noteOrDocumentDate", () => {
  assert.deepEqual(letter.version["cascade:noteOrDocumentDate"], ["2025-07-02T09:00:00Z^^xsd:dateTime"]);
  assert.deepEqual(letterCarried(LETTER_TIME, "20250702", "cascade:noteOrDocumentDate"), ["2025-07-02^^xsd:date"]);
});

test("UnstructuredDocument/component/nonXMLBody/text of base64 plain text is decoded into the narrativeText", () => {
  assert.deepEqual(letter.version["cascade:narrativeText"], ["Discharge summary"]);
});

test("UnstructuredDocument/component/nonXMLBody/text/@mediaType is the attachment's media type", () => {
  assert.deepEqual(mediaType(letter), ["text/plain"]);
  assert.deepEqual(mediaType(asLetter(`${LETTER_TEXT}/@mediaType`, PDF)), [PDF]);
});

test("UnstructuredDocument/component/nonXMLBody/text/@mediaType other than text/plain leaves the data unread", () => {
  const pdf = asLetter(`${LETTER_TEXT}/@mediaType`, PDF);
  assert.deepEqual([pdf.version["cascade:narrativeText"], pdf.notes[""]["ccda:noteDataNotRead"]], [undefined, PDF]);
});

test("UnstructuredDocument/component/nonXMLBody/text/@representation other than B64 is not decoded", () => {
  const plain = asLetter(`${LETTER_TEXT}/@representation`, "TXT");
  assert.deepEqual(plain.version["cascade:narrativeText"], ["RGlzY2hhcmdlIHN1bW1hcnk="]);
});

test("POCD_MT000040.Section/code/@code in LOINC is the noteOrDocumentTypeCode", () => {
  assert.deepEqual(section.version["cascade:noteOrDocumentTypeCode"], ["http://loinc.org/rdf/51847-2"]);
});

test("POCD_MT000040.Section/code/@codeSystem other than LOINC is a noteOrDocumentTypeCodeInOtherSystem", () => {
  const other = asSection(`${SECTION}/code/@codeSystem`, CPT).version;
  assert.deepEqual(other["cascade:noteOrDocumentTypeCodeInOtherSystem"], [`51847-2^^${CPT_URI}`]);
});

test("POCD_MT000040.Section/code/@displayName is the noteOrDocumentTypeName", () => {
  assert.deepEqual(section.version["cascade:noteOrDocumentTypeName"], ["Assessment and plan"]);
});

test("POCD_MT000040.Section/title is the noteOrDocumentTitle", () => {
  assert.deepEqual(section.version["cascade:noteOrDocumentTitle"], ["Assessment and Plan"]);
});

test("POCD_MT000040.Section/text/** is the narrativeText, a line for each block", () => {
  const two = convert(add(source, `${SECTION}/text`, "<paragraph>Second.</paragraph>"), { at: SECTION });
  const lines = ["Check a vitamin B12 level.", "Second."].join(String.fromCharCode(10));
  assert.deepEqual(two.version["cascade:narrativeText"], [lines]);
});

test("POCD_MT000040.Section/entry whose text references all of a section's text leaves no note of the section", () => {
  assert.throws(() => convert(source, { at: "//structuredBody/component/section" }), /no record/);
});

// What the adapter does besides:

test("POCD_MT000040.ClinicalDocument/effectiveTime/@value is the noteOrDocumentDate of a section note", () => {
  assert.deepEqual(section.version["cascade:noteOrDocumentDate"], ["2025-07-02T09:00:00Z^^xsd:dateTime"]);
});

test("a note's author time that is no time is no noteOrDocumentDate, and is reported at the value", () => {
  const odd = convert(change(source, AUTHOR_VALUE, "20251345"), { at });
  assert.equal(odd.version["cascade:noteOrDocumentDate"], undefined);
  assert.deepEqual(odd.notes["author/time/@value"], { "ccda:timeNotRead": "20251345" });
});

test("a note whose author time states only a nullFlavor has no noteOrDocumentDate", () => {
  const untimed = change(source, AUTHOR_VALUE, undefined);
  const unknown = convert(change(untimed, `${AUTHOR_TIME}/@nullFlavor`, "UNK"), { at });
  assert.equal(unknown.version["cascade:noteOrDocumentDate"], undefined);
});

// A Note Activity's statusCode says how far the note is finished, not whether the reference to it is current.
test("NoteActivity/statusCode/@code completed is noteOrDocumentContentStatus final, and no workflowStatus", () => {
  assert.deepEqual(version["cascade:noteOrDocumentContentStatus"], ["final"]);
  assert.equal(version["cascade:workflowStatus"], undefined);
  assert.equal(section.version["cascade:noteOrDocumentContentStatus"], undefined);
  assert.equal(section.version["cascade:workflowStatus"], undefined);
});

test("NoteActivity/statusCode/@code other than completed is reported, not carried", () => {
  const read = converted(`${at}/statusCode/@code`, "active");
  assert.equal(read.version["cascade:noteOrDocumentContentStatus"], undefined);
  assert.deepEqual(read.notes["statusCode/@code"], { "ccda:noteStatusNotMapped": "active" });
});

test("NoteActivity/author/time: of several authors the earliest is the noteOrDocumentDate, whatever their order", () => {
  const two = add(source, at, '<author><time value="202506300900-0500"/></author>');
  assert.deepEqual(convert(two, { at }).version["cascade:noteOrDocumentDate"], ["2025-06-30T09:00:00-05:00^^xsd:dateTime"]);
});

const period = (version) =>
  [version["cascade:documentServicePeriodStart"], version["cascade:documentServicePeriodEnd"]];

test("NoteActivity/effectiveTime is the service period the note is about: a value its start, a low and a high its ends", () => {
  const timed = (fragment) => convert(add(change(source, `${at}/effectiveTime`, undefined), at, fragment), { at }).version;
  assert.deepEqual(period(timed('<effectiveTime value="20250701"/>')), [["2025-07-01^^xsd:date"], undefined]);
  assert.deepEqual(period(timed('<effectiveTime><low value="20250630"/><high value="20250702"/></effectiveTime>')),
    [["2025-06-30^^xsd:date"], ["2025-07-02^^xsd:date"]]);
  assert.deepEqual(period(version), [undefined, ["2025-07-02^^xsd:date"]]);
  assert.deepEqual(period(section.version), [undefined, undefined]);
});

const FILE_TEXT = `<text mediaType="${PDF}"><reference value="scan.pdf"/></text>`;
const referencedFile = convert(add(NO_LETTER_TEXT, body, FILE_TEXT), { at: body });

test("an unstructured document's text that is a file reference is an attachment, its data not read", () => {
  assert.deepEqual(mediaType(referencedFile), [PDF]);
  assert.equal(referencedFile.version["cascade:narrativeText"], undefined);
});

test("an unstructured document's text that is a file reference gives the file's address as the attachmentUrl", () => {
  const attachment = referencedFile.node(referencedFile.version["cascade:attachment"]);
  assert.deepEqual(attachment["cascade:attachmentUrl"], ["scan.pdf^^xsd:anyURI"]);
});

test("an unstructured document that states its id, type and time reports none of them", () => {
  assert.equal(letter.notes[LETTER_ID_NOTE], undefined);
  assert.equal(letter.notes[LETTER_CODE], undefined);
  assert.equal(letter.notes[LETTER_TIME_NOTE], undefined);
});

test("an unstructured document's id with only a nullFlavor is reported by the flavour, not carried", () => {
  const unnamed = change(change(unstructured, LETTER_ID_ROOT, undefined), LETTER_ID, undefined);
  const flavored = convert(change(unnamed, `${LETTER_ID_NOTE}/@nullFlavor`, "NI"), { at: body });
  assert.equal(flavored.notes[LETTER_ID_NOTE]["ccda:documentId"], "NI");
});

test("an unstructured document's id with an extension and no root is reported by the extension, not carried", () => {
  const rootless = convert(change(unstructured, LETTER_ID_ROOT, undefined), { at: body });
  assert.equal(rootless.notes[LETTER_ID_NOTE]["ccda:documentId"], "doc-1");
});

test("an unstructured document's code with only a nullFlavor is reported by the flavour, not carried", () => {
  const flavored = convert(change(UNCODED, `${LETTER_CODE}/@nullFlavor`, "UNK"), { at: body });
  assert.equal(flavored.notes[LETTER_CODE]["ccda:documentType"], "UNK");
});

test("an unstructured document's effectiveTime with only a nullFlavor dates no note and is listed as not carried", () => {
  const untimed = change(unstructured, LETTER_TIME, undefined);
  const flavored = change(untimed, `${LETTER_TIME_NOTE}/@nullFlavor`, "NA");
  const converted = convert(flavored, { at: body });
  assert.equal(converted.notes[LETTER_TIME_NOTE], undefined);
  assert.equal(converted.version["cascade:noteOrDocumentDate"], undefined);
  assert.equal(notCarried(flavored)["ClinicalDocument/effectiveTime/@nullFlavor"]?.count, 1);
});

test("an unstructured document's text that is a file reference with no media type is an attachment with none", () => {
  const untyped = convert(add(NO_LETTER_TEXT, body, '<text><reference value="scan.pdf"/></text>'), { at: body });
  assert.deepEqual([mediaType(untyped), untyped.version["cascade:narrativeText"]], [undefined, undefined]);
});

test("a note that has no id is named in part by its effectiveTime", () => {
  const withoutId = change(source, `${at}/id`, undefined);
  const later = change(withoutId, `${at}/effectiveTime/high/@value`, "20250703");
  assert.notEqual(convert(later, { at }).record.id, convert(withoutId, { at }).record.id);
});

test("a note that has no id is named in part by its author's time", () => {
  const withoutId = change(source, `${at}/id`, undefined);
  const later = change(withoutId, AUTHOR_VALUE, "202507021500-0500");
  assert.notEqual(convert(later, { at }).record.id, convert(withoutId, { at }).record.id);
});

test("a note of a section that has no id is named by the section's code and code system", () => {
  const withoutId = change(source, `${SECTION}/id`, undefined);
  const named = convert(withoutId, { at: SECTION }).record.id;
  const nameWith = (path, value) => convert(change(withoutId, path, value), { at: SECTION }).record.id;
  assert.notEqual(nameWith(`${SECTION}/code/@code`, "51848-0"), named, "code");
  assert.notEqual(nameWith(`${SECTION}/code/@codeSystem`, CPT), named, "code system");
});

const unidentified = (xml) => change(change(xml, LETTER_ID_NOTE, undefined), LETTER_SET, undefined);

test("an unstructured document that has no id or setId is named by its code, code system and time", () => {
  const withoutId = unidentified(unstructured);
  const named = convert(withoutId, { at: body }).record.id;
  const nameWith = (path, value) => convert(change(withoutId, path, value), { at: body }).record.id;
  assert.notEqual(nameWith(`${LETTER_CODE}/@code`, "11488-4"), named, "code");
  assert.notEqual(nameWith(`${LETTER_CODE}/@codeSystem`, CPT), named, "code system");
  assert.notEqual(nameWith(LETTER_TIME, "20250703090000+0000"), named, "time");
});

test("an unstructured document that has no id, code or time is named by what else it states", () => {
  const bare = unidentified(change(UNCODED, LETTER_TIME_NOTE, undefined));
  const html = change(bare, `${LETTER_TEXT}/@mediaType`, "text/html");
  assert.notEqual(convert(html, { at: body }).record.id, convert(bare, { at: body }).record.id);
});

test("NoteActivity/id/@extension is a dct:identifier", () => {
  assert.deepEqual(version["dct:identifier"], ["note-1^^urn:oid:2.16.840.1.113883.19.5.99999.9"]);
});

test("NoteActivity/text that is a table, written or referenced, is a line for each row, a tab between its cells", () => {
  const table = '<table ID="vitals"><tbody><tr><td>BP</td><td>120</td></tr><tr ID="pulse"><td>Pulse</td><td>60</td></tr></tbody></table>';
  const document = `<?xml version="1.0" encoding="UTF-8"?><ClinicalDocument xmlns="urn:hl7-org:v3">
    <templateId root="2.16.840.1.113883.10.20.22.1.1"/><id root="2.16.840.1.113883.19.5.99999.1" extension="d"/>
    <component><structuredBody><component><section><code code="34109-9" codeSystem="2.16.840.1.113883.6.1"/>
    <text>TEXT</text><entry><act classCode="ACT" moodCode="EVN"><templateId root="2.16.840.1.113883.10.20.22.4.202"/>
    <id root="2.16.840.1.113883.19.5.99999.5" extension="n"/><code code="34109-9" codeSystem="2.16.840.1.113883.6.1"/>
    NOTE<statusCode code="completed"/></act></entry></section></component></structuredBody></component></ClinicalDocument>`;
  const noted = (text, narrative = "") => convert(document.replace("TEXT", narrative).replace("NOTE", `<text>${text}</text>`),
    { at: "//entry/act" }).version["cascade:narrativeText"];
  assert.deepEqual(noted(table), ["BP\t120\nPulse\t60"]);
  assert.deepEqual(noted('<reference value="#vitals"/>', table), ["BP\t120\nPulse\t60"]);
  assert.deepEqual(noted('<reference value="#pulse"/>', table), ["Pulse\t60"]);
});

// A note's visit: its own entryRelationship/encounter, else the Encounter Activity that holds it, else the header's.
const visitOf = (id) => `<id root="2.16.840.1.113883.19.5.99999.8" extension="${id}"/>`;
const header = (id) => `<componentOf><encompassingEncounter>${visitOf(id)}<effectiveTime value="20240214"/></encompassingEncounter></componentOf>`;
const own = (inside, attributes = "") =>
  `<entryRelationship typeCode="COMP"${attributes}><encounter classCode="ENC" moodCode="EVN">${inside}</encounter></entryRelationship>`;
const withHeader = add(source, "/ClinicalDocument", header("visit-h"));
const headerVisit = () => convert(withHeader, { at: "/ClinicalDocument/componentOf/encompassingEncounter" }).record.id;
const linkOf = (document) => convert(document, { at }).version["cascade:encounter"];

test("NoteActivity with no encounter of its own and none holding it is of the header's visit", () => {
  assert.deepEqual(linkOf(withHeader), [headerVisit()]);
  assert.equal(linkOf(source), undefined);
});

test("NoteActivity/entryRelationship/encounter is the note's visit, ahead of the header's", () => {
  const linked = linkOf(add(withHeader, at, own(visitOf("visit-own"))));
  assert.equal(linked.length, 1);
  assert.match(linked[0], /^urn:uuid:/);
  assert.notDeepEqual(linked, [headerVisit()]);
  assert.deepEqual(linkOf(add(withHeader, at, own(visitOf("visit-h")))), [headerVisit()]);
});

test("NoteActivity in an Encounter Activity is of that visit, ahead of the header's", () => {
  const encounter = `<entry><encounter classCode="ENC" moodCode="EVN">
    <templateId root="2.16.840.1.113883.10.20.22.4.49" extension="2015-08-01"/>${visitOf("visit-held")}
    <entryRelationship typeCode="COMP"><act classCode="ACT" moodCode="EVN">
      <templateId root="2.16.840.1.113883.10.20.22.4.202" extension="2016-11-01"/>
      <id root="2.16.840.1.113883.19.5.99999.5" extension="note-held"/>
      <code code="34109-9" codeSystem="2.16.840.1.113883.6.1"/><text>Seen today</text><statusCode code="completed"/>
    </act></entryRelationship></encounter></entry>`;
  const document = add(withHeader, "//structuredBody/component[1]/section", encounter);
  const held = convert(document, { at: "//encounter/entryRelationship/act" });
  const visit = convert(document, { at: "//entry[2]/encounter" }).record.id;
  assert.deepEqual(held.version["cascade:encounter"], [visit]);
});

test("NoteActivity/entryRelationship[@negationInd=true] with an encounter id of nullFlavor NA has no visit", () => {
  const none = add(withHeader, at, own('<id nullFlavor="NA"/>', ' negationInd="true"'));
  assert.equal(linkOf(none), undefined);
});
