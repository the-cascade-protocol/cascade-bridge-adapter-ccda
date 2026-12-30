// How a section of a C-CDA is read: the note a section makes of the text no entry references, what of its text stays
// in the note, and what is reported of the rest. tests/document.xml holds one section of procedures, its text a
// lead-in, a table, a list and a paragraph, and one procedure whose text references the first row; each test
// converts a copy with one place changed. Places are XPath, as `change` and `add` of small-tests.mjs
// take them.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { add, audit, change, convert } from "./small-tests.mjs";

const source = readFileSync(new URL("./document.xml", import.meta.url), "utf8");
const noteSource = readFileSync(new URL("./note.xml", import.meta.url), "utf8");
const reportSource = readFileSync(new URL("./report.xml", import.meta.url), "utf8");
const at = "//entry/procedure";
const SECTION = "//structuredBody/component/section";
const SECOND = "//structuredBody/component[2]/section";
const { version, record } = convert(source, { at: SECTION });
const note = (document) => convert(document, { at: SECTION });
const kept = (document) => note(document).version["cascade:narrativeText"][0];
const reported = (document) => note(document).notes[""];

// The words of the section's text, in order, and what the note keeps where the entries leave some out.
const WORDS = [
  "Lead-in.", "Table caption", "Table head", "First row", "Beside it", "Second row",
  "List caption", "First item", "Second item", "Closing words.",
];
const except = (...left) => WORDS.filter((word) => !left.includes(word)).join("\n");
const FIRST_ROW = ["First row", "Beside it"];
const LIST = ["List caption", "First item", "Second item"];
const TABLE = ["Table caption", "Table head", ...FIRST_ROW, "Second row"];

// The places and fragments a test sets, adds or removes, written once.
const SECTION_PLACE = "/ClinicalDocument/component/structuredBody/component/section";
const SECOND_PLACE = "/ClinicalDocument/component/structuredBody/component[2]/section";
const REFERENCE = `${at}/text/reference/@value`;
const referencing = (id, document = source) => change(document, REFERENCE, `#${id}`);
const READING_SECOND_ROW = '<originalText><reference value="#row2"/></originalText>';
const commenting = (id) => `<entryRelationship typeCode="SUBJ"><act classCode="ACT" moodCode="EVN">
  <templateId root="2.16.840.1.113883.10.20.22.4.64"/><code code="48767-8" codeSystem="2.16.840.1.113883.6.1"/>
  <text><reference value="#${id}"/></text></act></entryRelationship>`;
// An Instruction, an act no rule of a procedure reads.
const instructing = (id) => commenting(id).replace("10.20.22.4.64", "10.20.22.4.20");
const READING_SECOND_ITEM = '<originalText><reference value="#item2"/></originalText>';
const NO_RECORD = `<entry><observation classCode="OBS" moodCode="EVN">
  <templateId root="2.16.840.1.113883.10.20.22.4.200"/><text><reference value="#row2"/></text></observation></entry>`;
const SAME_WORDS = `<component><section><code code="47519-4" codeSystem="2.16.840.1.113883.6.1"/>
  <text>Lead-in.</text></section></component>`;
const SECOND_SECTION = `<component><section><code code="51847-2" codeSystem="2.16.840.1.113883.6.1"/>
  <text>Second section.</text></section></component>`;
const SECOND_PROCEDURE = `<entry><procedure classCode="PROC" moodCode="EVN">
  <templateId root="2.16.840.1.113883.10.20.22.4.14"/><id root="2.16.840.1.113883.19.5.99999.5" extension="proc-2"/>
  <statusCode code="completed"/><text><reference value="none"/></text></procedure></entry>`;
const COMPONENT = "POCD_MT000040.ClinicalDocument/component/structuredBody/component";
const TEXT = "POCD_MT000040.Section/text/**";

// A document whose section holds, in place of the procedure, two entries of one kind, one referencing each row of the
// table: its caption, header and rows are then out of the note, and the caption and header reported as lost, which
// they are only where both entries are mapped.
const ROOT = "2.16.840.1.113883.10.20.22";
const withEntries = (entry, section = `${ROOT}.2.7.1`) => {
  const bare = change(change(source, "//entry", undefined), `${SECTION}/templateId/@root`, section);
  return add(add(bare, SECTION_PLACE, entry("row1")), SECTION_PLACE, entry("row2"));
};
const statement = (element, template, { mood = "EVN", text = "text" } = {}) => (row) => `
  <entry><${element} moodCode="${mood}"><templateId root="${ROOT}.${template}"/>
  <${text}><reference value="#${row}"/></${text}></${element}></entry>`;
const observation = (template, row) => `<observation moodCode="EVN">
  <templateId root="${ROOT}.${template}"/><text><reference value="#${row}"/></text></observation>`;
const inConcern = (inside) => `<entry><act moodCode="EVN"><templateId root="${ROOT}.4.3"/>${inside}</act></entry>`;
const related = (inside) => `<entryRelationship typeCode="SUBJ">${inside}</entryRelationship>`;
const leavesTableOut = (document) => {
  assert.equal(kept(document), except(...TABLE));
  assert.deepEqual(reported(document), { "ccda:narrative": "Table caption\nTable head" });
};

test(`${COMPONENT} is a note of the text no entry references`, () => {
  assert.deepEqual(record["rdf:type"], ["cascade:ClinicalNoteOrDocument"]);
  assert.deepEqual(version["cascade:narrativeText"], [except(...FIRST_ROW)]);
});

test(`${COMPONENT} is a note of its own for each section`, () => {
  const second = convert(add(source, "//structuredBody", SECOND_SECTION), { at: SECOND });
  assert.deepEqual(second.version["cascade:narrativeText"], ["Second section."]);
  assert.notEqual(second.record.id, record.id);
});

test("POCD_MT000040.Section/id/@extension is the note's sourceRecordId, with the root as its scope", () => {
  assert.deepEqual(record["cascade:sourceRecordId"], ["2.16.840.1.113883.19.5.99999.8:section-1"]);
});

test(`${TEXT} an entry references is not in the note, nor the cells beside it`, () => {
  assert.equal(kept(referencing("cell1")), except(...FIRST_ROW));
});

test(`${TEXT} an entry references in a row is reported with the cells it does not read`, () => {
  assert.deepEqual(reported(referencing("cell1")), { "ccda:narrative": "Beside it" });
});

test(`${TEXT} an entry references in a list leaves that item out`, () => {
  assert.equal(kept(referencing("item2")), except("Second item"));
});

test(`${TEXT} an entry references as a paragraph leaves that paragraph out`, () => {
  assert.equal(kept(referencing("paragraph1")), except("Closing words."));
});

test(`${TEXT} an entry references as a table leaves out its caption, header and rows`, () => {
  assert.equal(kept(referencing("table1")), except(...TABLE));
});

test(`${TEXT} an entry references as a list leaves out its caption and items`, () => {
  assert.equal(kept(referencing("list1")), except(...LIST));
});

test(`${TEXT} an entry references as a whole leaves no note of the section`, () => {
  assert.throws(() => note(referencing("text1")), /no record/);
});

test(`${TEXT} with every row referenced loses the table's caption and header, reported`, () => {
  const every = add(source, `${at}/code`, READING_SECOND_ROW);
  assert.deepEqual(reported(every), { "ccda:narrative": "Table caption\nTable head" });
});

test(`${TEXT} with a header row referenced keeps the other header rows`, () => {
  const headed = referencing("head1", add(source, "//thead", "<tr><th>Second head</th></tr>"));
  assert.ok(kept(headed).includes("Table caption\nSecond head\nFirst row"));
});

test(`${TEXT} that only an entry with no record references stays in the note`, () => {
  assert.ok(kept(add(referencing("cell1"), SECTION_PLACE, NO_RECORD)).includes("Second row"));
});

test(`${TEXT} that a comment under an entry references is not in the note`, () => {
  assert.ok(!kept(add(referencing("paragraph1"), at, commenting("row2"))).includes("Second row"));
});

test(`${TEXT} that a comment under an entry references is the entry's note, and not reported`, () => {
  const commented = add(referencing("paragraph1"), at, commenting("row2"));
  assert.equal(reported(commented), undefined);
  assert.ok(convert(commented, { at }).version["cascade:addedNoteText"][0].includes("Second row"));
});

test(`${TEXT} that a nested act no rule reads references is reported`, () => {
  const nested = add(referencing("paragraph1"), at, instructing("row2"));
  assert.deepEqual(reported(nested), { "ccda:narrative": "Second row" });
});

test(`${TEXT} that a nested act no rule reads references as a paragraph is reported`, () => {
  const nested = add(referencing("row1"), at, instructing("paragraph1"));
  assert.deepEqual(reported(nested), { "ccda:narrative": "Closing words." });
});

test(`${TEXT} that a nested act no rule reads references in a header row is reported`, () => {
  const nested = add(referencing("row1"), at, instructing("head1"));
  assert.deepEqual(reported(nested), { "ccda:narrative": "Table head" });
});

test(`${TEXT} with every item referenced loses the list's caption, reported`, () => {
  const every = add(referencing("item1"), `${at}/code`, READING_SECOND_ITEM);
  assert.deepEqual(reported(every), { "ccda:narrative": "List caption" });
});

test(`${TEXT} that an organizer's result with no template references is reported, not read`, () => {
  const untemplated = change(reportSource, "//component/observation/templateId/@root", "1.2.3");
  const notes = convert(untemplated, { at: "//entry/organizer" }).notes;
  assert.deepEqual(notes[SECTION_PLACE], { "ccda:narrative": "Potassium\n3.5 to 5.1\nHemolyzed sample" });
});

test(`${TEXT} that a result and its report read through references reports nothing`, () => {
  assert.equal(convert(reportSource, { at: "//entry/organizer" }).notes[SECTION_PLACE], undefined);
});

test(`${TEXT} that an allergy references, in a concern act or directly in it, is read, not left in the note`, () => {
  leavesTableOut(withEntries((row) => inConcern(related(observation("4.7", row)))));
  leavesTableOut(withEntries((row) => inConcern(observation("4.7", row))));
});

test(`${TEXT} that a problem in a concern act references is read, not left in the note`, () => {
  leavesTableOut(withEntries((row) => inConcern(related(observation("4.4", row)))));
});

test(`${TEXT} that an immunization references is read, not left in the note`, () => {
  leavesTableOut(withEntries(statement("substanceAdministration", "4.52")));
});

test(`${TEXT} that a note activity references is read, not left in the note`, () => {
  leavesTableOut(withEntries(statement("act", "4.202")));
});

test(`${TEXT} that a medication references in a medications section is read, not left in the note`, () => {
  const medication = statement("substanceAdministration", "4.16", { mood: "INT" });
  for (const section of ["2.1", "2.1.1"]) leavesTableOut(withEntries(medication, `${ROOT}.${section}`));
});

test(`${TEXT} that a report references in a results section is read, not left in the note`, () => {
  const report = statement("organizer", "4.1", { text: "sdtc:text" });
  for (const section of ["2.3", "2.3.1"]) leavesTableOut(withEntries(report, `${ROOT}.${section}`));
});

test(`${TEXT} of a section with a nullFlavor is no note`, () => {
  assert.throws(() => note(change(source, `${SECTION}/@nullFlavor`, "NI")), /no record/);
});

test(`${TEXT} of a section with a nullFlavor is reported in document order but for what an entry reads`, () => {
  const unknown = convert(change(source, `${SECTION}/@nullFlavor`, "NI"), { at });
  assert.deepEqual(unknown.notes[SECTION_PLACE], { "ccda:narrative": except(...FIRST_ROW) });
});

test("POCD_MT000040.Section/title of a section with a Note Activity and no note of its own is reported", () => {
  const titled = convert(noteSource, { at: "//entry/act" }).notes[`${SECTION_PLACE}/title`];
  assert.deepEqual(titled, { "ccda:sectionTitleNotCarried": "Progress Notes" });
});

test("POCD_MT000040.Section/title of a section that makes a note is the note's, not reported", () => {
  assert.equal(note(source).notes[`${SECTION_PLACE}/title`], undefined);
});

// What the adapter does besides:

test("two sections of one code and one kept text are one note, the other's version not kept", () => {
  const first = change(change(source, `${SECTION}/id`, undefined), "//text[@ID='text1']", "Lead-in.");
  const same = add(first, "//structuredBody", SAME_WORDS);
  // Which of the two is kept is by the versions' names, so the other may be either.
  const dropped = audit(same).findings.filter(({ gap }) => gap === "bridge:versionNotKept");
  assert.equal(dropped.length, 1);
});

test("a section with an empty text makes no note", () => {
  assert.throws(() => note(add(change(source, `${SECTION}/text`, undefined), SECTION, "<text/>")), /no record/);
});

test("a section with no text makes no note", () => {
  assert.throws(() => note(change(source, `${SECTION}/text`, undefined)), /no record/);
});

test("a section whose entries reference all its text reports no title", () => {
  assert.equal(convert(referencing("text1"), { at }).notes[`${SECTION_PLACE}/title`], undefined);
});

test("an entry after a comment is at its own place among the entries", () => {
  const among = add(add(source, SECTION_PLACE, "<!-- one --><!-- two -->"), SECTION_PLACE, SECOND_PROCEDURE);
  const second = convert(among, { at: "//entry[2]/procedure" });
  assert.deepEqual(second.notes[`${SECTION_PLACE}/entry[2]`], { "ccda:referenceReadsNothing": "none" });
});
