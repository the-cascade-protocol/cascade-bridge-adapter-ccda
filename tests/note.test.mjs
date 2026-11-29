// How each field of a C-CDA note is mapped, a Note Activity or an unstructured document: a test for each line of
// vocab/ccda-carried.txt that one of them reaches, its name starting with that line. tests/note.xml holds a Note
// Activity and tests/unstructured-document.xml an unstructured document, each converted once; a test that needs the
// document to differ converts a copy with one place changed. Places are XPath, as `change` and `add` of the Bridge's
// small-tests.mjs take them.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { add, change, convert } from "../../cascade-bridge-rs/hosts/node/small-tests.mjs";

const source = readFileSync(new URL("./note.xml", import.meta.url), "utf8");
const at = "//entry/act";
const { version, record } = convert(source, { at });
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
const ID_EXTENSION = `${at}/id/@extension`;
const CODE = `${at}/code`;
const CODE_CODE = `${CODE}/@code`;
const CODE_SYSTEM = `${CODE}/@codeSystem`;
const CODE_NAME = `${CODE}/@displayName`;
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

test("NoteActivity/id/@extension names the note: another extension names another record", () => {
  assert.notEqual(converted(ID_EXTENSION, "note-2").record.id, record.id);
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

test("NoteActivity/text/@mediaType other than text/plain is the attachment's, the data not read", () => {
  const pdf = written("JVBERi0=", PDF, "B64");
  assert.equal(pdf.version["cascade:narrativeText"], undefined);
  assert.deepEqual([mediaType(pdf), pdf.notes[""]["ccda:noteDataNotRead"]], [[PDF], PDF]);
});

test("NoteActivity/text/@mediaType text/html is the attachment's, the data not read", () => {
  const html = written("PGI+aGk8L2I+", "text/html", "B64");
  assert.equal(html.version["cascade:narrativeText"], undefined);
  assert.equal(html.notes[""]["ccda:noteDataNotRead"], "text/html");
});

test("NoteActivity/author/time/@value is the noteOrDocumentDate, typed by its precision", () => {
  assert.deepEqual(version["cascade:noteOrDocumentDate"], ["2025-07-02T14:30:00-05:00^^xsd:dateTime"]);
  assert.ok(version["cascade:paddedDateTime"]);
  assert.deepEqual(carried(AUTHOR_VALUE, "20250702", "cascade:noteOrDocumentDate"), ["2025-07-02^^xsd:date"]);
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

test("UnstructuredDocument/effectiveTime/@value is the noteOrDocumentDate, typed by its precision", () => {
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

test(
  "POCD_MT000040.Section/id/@extension names the note of a section's text: another extension names another record",
  () => {
    assert.notEqual(asSection(`${SECTION}/id/@extension`, "section-2").record.id, section.record.id);
  },
);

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
  assert.throws(() => convert(source, { at: "//structuredBody/component[1]/section" }), /no record/);
});

// Beyond the list:

test("a section's note is dated by the document's effectiveTime", () => {
  assert.deepEqual(section.version["cascade:noteOrDocumentDate"], ["2025-07-02T09:00:00Z^^xsd:dateTime"]);
});

test("a note whose author time states only a nullFlavor has no noteOrDocumentDate", () => {
  const untimed = change(source, AUTHOR_VALUE, undefined);
  const unknown = convert(change(untimed, `${AUTHOR_TIME}/@nullFlavor`, "UNK"), { at });
  assert.equal(unknown.version["cascade:noteOrDocumentDate"], undefined);
});

test("a note's status is current", () => {
  assert.deepEqual(version["cascade:workflowStatus"], ["current"]);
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
  assert.deepEqual(letter.notes, {});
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

test("an unstructured document's effectiveTime with only a nullFlavor is reported by the flavour, not carried", () => {
  const untimed = change(unstructured, LETTER_TIME, undefined);
  const flavored = convert(change(untimed, `${LETTER_TIME_NOTE}/@nullFlavor`, "NA"), { at: body });
  assert.equal(flavored.notes[LETTER_TIME_NOTE]["ccda:documentTime"], "NA");
});

test("an unstructured document's text that is a file reference with no media type is an attachment with none", () => {
  const untyped = convert(add(NO_LETTER_TEXT, body, '<text><reference value="scan.pdf"/></text>'), { at: body });
  assert.deepEqual([mediaType(untyped), untyped.version["cascade:narrativeText"]], [undefined, undefined]);
});
