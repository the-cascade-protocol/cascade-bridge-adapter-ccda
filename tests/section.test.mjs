// How a section of a C-CDA is read: the note a section makes of the text no entry references, what of its text stays
// in the note, and what is reported of the rest. tests/document.xml holds one section of procedures, its text a
// lead-in, a table, a list and a paragraph, and one procedure whose text references the first row; each test
// converts a copy with one place changed. Places are XPath, as `change` and `add` of small-tests.mjs
// take them.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { add, audit, change, convert, reported as values } from "./small-tests.mjs";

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
  "Lead-in.", "Table caption", "Table head", "First row\tBeside it", "Second row",
  "List caption", "First item", "Second item", "Closing words.",
];
const except = (...left) => WORDS.filter((word) => !left.includes(word)).join("\n");
const FIRST_ROW = ["First row\tBeside it"];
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

// A document whose section's text is one table, or one text, and what its note keeps of the table.
const withText = (text) => add(change(source, `${SECTION}/text`, undefined), SECTION, `<text>${text}</text>`);
const tabled = (inside) => kept(withText(`<table>${inside}</table>`));
const ROW = "POCD_MT000040.Section/text/table/tbody/tr";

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

test(`${ROW} is one line of the note, a tab between its cells, as a header's row is`, () => {
  const head = "<thead><tr><th>Code</th><th>Procedure</th><th>Date</th></tr></thead>";
  const body = "<tbody><tr><td>99999</td><td>Made-up procedure</td><td>1/2/2026</td></tr></tbody>";
  assert.equal(tabled(head + body), "Code\tProcedure\tDate\n99999\tMade-up procedure\t1/2/2026");
});

test(`${ROW} beside a row an entry references is one line of the note`, () => {
  assert.equal(kept(referencing("row2")), except("Second row"));
});

test(`${ROW} in a table inside a list's item is one line of the note`, () => {
  const table = "<table><tbody><tr><td>A</td><td>B</td></tr></tbody></table>";
  assert.equal(kept(withText(`<list><item>Before ${table}</item></list>`)), "Before\nA\tB");
});

test(`${ROW} with nothing in its cells is no line of the note`, () => {
  assert.equal(tabled("<tbody><tr><td/><td> </td></tr><tr><td>A</td></tr></tbody>"), "A");
});

test(`${ROW} with text in no cell keeps it, as a cell of its own, or a line before the row`, () => {
  assert.equal(tabled("<tbody><tr>Loose<td>A</td></tr></tbody>"), "Loose\tA");
  assert.equal(tabled("<tbody>Loose<tr><td>A</td></tr></tbody>"), "Loose\nA");
});

test(`${ROW}/td that is empty keeps its place`, () => {
  assert.equal(tabled("<tbody><tr><td>A</td><td/><td>C</td></tr></tbody>"), "A\t\tC");
  assert.equal(tabled("<tbody><tr><td/><td>B</td><td/></tr></tbody>"), "\tB\t");
});

test(`${ROW}/td that holds a break, paragraphs or a list is on its row's line`, () => {
  const cells = "<td>One<br/>two</td><td><paragraph>Three</paragraph><list><item>four</item></list></td>";
  assert.equal(tabled(`<tbody><tr>${cells}</tr></tbody>`), "One two\tThree four");
});

test(`${ROW}/td that holds a tab or a line feed has a space there`, () => {
  assert.equal(tabled("<tbody><tr><td>One\ttwo\nthree</td><td>B</td></tr></tbody>"), "One two three\tB");
});

test(`${ROW}/td that holds a table gives a line for each row of that table`, () => {
  const inner = "<table><tbody><tr><td>A</td><td>B</td></tr><tr><td>C</td><td>D</td></tr></tbody></table>";
  assert.equal(tabled(`<tbody><tr><td>Before</td><td>${inner}</td></tr></tbody>`), "Before\nA\tB\nC\tD");
});

test(`${ROW}/td/@colspan keeps the next cell in its column`, () => {
  assert.equal(tabled('<tbody><tr><td colspan="2">A</td><td>C</td></tr></tbody>'), "A\t\tC");
});

test(`${ROW}/td/@colspan past 1000 is 1000, HTML's most`, () => {
  const wide = tabled('<tbody><tr><td colspan="4000000000">A</td><td>B</td></tr></tbody>');
  assert.equal(wide, `A${"\t".repeat(1000)}B`);
});

test(`${ROW}/td/@rowspan keeps the cells of the rows it covers in their columns`, () => {
  const rows = '<tr><td>A</td><td rowspan="2">B</td><td>C</td></tr><tr><td>D</td><td>F</td></tr>';
  const after = "<tr><td>G</td><td>H</td><td>I</td></tr>";
  assert.equal(tabled(`<tbody>${rows}${after}</tbody>`), "A\tB\tC\nD\t\tF\nG\tH\tI");
});

test(`${ROW}/td/@rowspan in a row an entry references keeps the next row's cells in their columns`, () => {
  const rows = '<tr ID="row1"><td rowspan="2">A</td><td>B</td></tr><tr><td>D</td></tr>';
  assert.equal(tabled(`<tbody>${rows}</tbody>`), "\tD");
});

test(`${ROW}/td/@rowspan is counted through a row that holds a table`, () => {
  const inner = "<table><tbody><tr><td>i</td></tr></tbody></table>";
  const rows = `<tr><td rowspan="2">A</td><td>B</td></tr><tr><td>${inner}</td></tr><tr><td>X</td><td>Y</td></tr>`;
  assert.equal(tabled(`<tbody>${rows}</tbody>`), "A\tB\ni\nX\tY");
});

test("POCD_MT000040.Section/text/table/tr directly under the table is a row like any other, beside one referenced", () => {
  const rows = '<tr ID="row1"><td rowspan="2">R</td><td>S</td></tr><tr><td>A</td></tr><tr><td>B</td><td>C</td></tr>';
  assert.equal(tabled(rows), "\tA\nB\tC");
  assert.equal(tabled('<tr><td>A</td><td>B</td></tr>'), "A\tB");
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

test("a section with no id is named by its text with a line for each cell, so a table's layout names no other", () => {
  const unnamed = (text) => note(change(withText(text), `${SECTION}/id`, undefined)).record.id;
  const table = "<table><tbody><tr><td>One</td><td>Two</td></tr></tbody></table>";
  assert.equal(unnamed(table), unnamed("<paragraph>One</paragraph><paragraph>Two</paragraph>"));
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

test("a section that makes no note reports its author and its informant, once each", () => {
  const person = (name) => `<id root="1.2.3" extension="${name}"/><assignedPerson><name>${name}</name></assignedPerson>`;
  const silent = add(add(change(source, `${SECTION}/text`, undefined), SECTION, `<author><assignedAuthor>${person("Ann Lee")}</assignedAuthor></author>`),
    SECTION, `<informant><assignedEntity>${person("Bo Ray")}</assignedEntity></informant>`);
  const told = audit(silent).findings.filter(({ gap }) => gap === "ccda:sectionAuthorNotCarried");
  assert.equal(told.length, 2, JSON.stringify(told));
  const noted = add(source, SECTION, `<author><assignedAuthor>${person("Ann Lee")}</assignedAuthor></author>`);
  assert.deepEqual(audit(noted).findings.filter(({ gap }) => gap === "ccda:sectionAuthorNotCarried"), []);
});

test("a section inside a section is not read, and is reported once with its title", () => {
  const inner = '<component><section><title>Inner</title><author><assignedAuthor><id nullFlavor="NI"/></assignedAuthor></author><component><section><title>Innermost</title></section></component></section></component>';
  assert.deepEqual(values(add(source, SECTION, inner), "ccda:nestedSectionNotRead").sort(), ["Inner", "Innermost"]);
});
