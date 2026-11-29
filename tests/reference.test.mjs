// What the adapter reports of a reference an entry makes into the section's narrative and the mappings read nothing
// through: a test for each way a reference reads nothing, and for the ways that look like it and are read.
// tests/document.xml is converted at its procedure, whose text references the first row of the section's table; each
// test converts a copy with one place changed. Places are XPath, as `change` and `add` of the Bridge's small-tests.mjs
// take them, and a note's place is written from the document element.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { add, change, convert } from "../../cascade-bridge-rs/hosts/node/small-tests.mjs";

const source = readFileSync(new URL("./document.xml", import.meta.url), "utf8");
const at = "//entry/procedure";
const ENTRY = "/ClinicalDocument/component/structuredBody/component/section/entry";
const REFERENCE = `${at}/text/reference/@value`;
const FIRST_ROW = "//tr[@ID='row1']";
const NBSP = String.fromCharCode(160);
const pointing = (value, document = source) => convert(change(document, REFERENCE, value), { at });

test("ED/reference/@value with no # reads nothing and is reported on the entry", () => {
  assert.deepEqual(pointing("row1").notes[ENTRY], { "ccda:referenceReadsNothing": "row1" });
});

test("ED/reference/@value that is a bare # reads nothing and is reported", () => {
  assert.deepEqual(pointing("#").notes[ENTRY], { "ccda:referenceReadsNothing": "#" });
});

test("ED/reference/@value to an ID no element holds reads nothing and is reported", () => {
  assert.deepEqual(pointing("#nowhere").notes[ENTRY], { "ccda:referenceReadsNothing": "#nowhere" });
});

test("ED/reference/@value that reads nothing carries no narrativeText", () => {
  assert.equal(pointing("#nowhere").version["cascade:narrativeText"], undefined);
});

test("ED/reference/@value that points into another file reads nothing and is reported", () => {
  assert.deepEqual(pointing("other.xml#row1").notes[ENTRY], { "ccda:referenceReadsNothing": "other.xml#row1" });
});

test("ED/reference/@value to an ID that two elements hold reads nothing and is reported", () => {
  const twice = change(source, "//td[@ID='cell1']/@ID", "row1");
  assert.deepEqual(pointing("#row1", twice).notes[ENTRY], { "ccda:referenceReadsNothing": "#row1" });
});

test("ED/reference/@value to an element with no visible character reads nothing and is reported", () => {
  const blank = change(source, FIRST_ROW, NBSP);
  assert.deepEqual(pointing("#row1", blank).notes[ENTRY], { "ccda:referenceReadsNothing": "#row1" });
});

test("ED/reference/@value to an element of only a zero-width space reads nothing and is reported", () => {
  const blank = change(source, FIRST_ROW, String.fromCharCode(0x200b));
  assert.deepEqual(pointing("#row1", blank).notes[ENTRY], { "ccda:referenceReadsNothing": "#row1" });
});

test("ED/reference/@value to an element of only a next-line control reads nothing and is reported", () => {
  const blank = change(source, FIRST_ROW, String.fromCharCode(0x85));
  assert.deepEqual(pointing("#row1", blank).notes[ENTRY], { "ccda:referenceReadsNothing": "#row1" });
});

test("ED/reference/@value of an originalText in the entry is reported as the text's is", () => {
  const nested = add(source, `${at}/code`, '<originalText><reference value="#nothing"/></originalText>');
  assert.deepEqual(convert(nested, { at }).notes[ENTRY], { "ccda:referenceReadsNothing": "#nothing" });
});

test("ED/reference/@value to an element of only a non-breaking space gives a note no narrativeText", () => {
  const noteSource = readFileSync(new URL("./note.xml", import.meta.url), "utf8");
  const blank = change(noteSource, "//item[@ID='note1']", NBSP);
  assert.equal(convert(blank, { at: "//entry/act" }).version["cascade:narrativeText"], undefined);
});

test("ED/reference/@value padded with spaces still reads the element and is not reported", () => {
  assert.equal(pointing(" #row2 ").notes[ENTRY], undefined);
});

test("ED/reference/@value to an element with a visible character is read and is not reported", () => {
  assert.equal(convert(source, { at }).notes[ENTRY], undefined);
});

// Beyond the reports: what is read through a reference that holds a break or markup.

const CELL = "//td[@ID='cell1']";
const named = (document) => add(document, `${at}/code`, '<originalText><reference value="#cell1"/></originalText>');
const read = (fragment) => convert(named(add(source, CELL, fragment)), { at }).version;

test("a reference to text with a break is a line for each part in the narrativeText", () => {
  assert.deepEqual(read("<br/>Second line")["cascade:narrativeText"], ["First row\nSecond line\nBeside it"]);
});

test("a reference to text with a break is one line, the break a space, in a name", () => {
  assert.deepEqual(read("<br/>Second line")["cascade:procedureName"], ["First row Second line"]);
});

test("a reference to text with markup in it is read as the text runs on", () => {
  assert.deepEqual(read(" and <content>more</content>")["cascade:procedureName"], ["First row and more"]);
});

test("a section's text with a break in a paragraph is a line for each part in the note", () => {
  const broken = add(source, "//paragraph[@ID='paragraph1']", "<br/>After the break");
  const note = convert(broken, { at: "//structuredBody/component/section" }).version;
  assert.ok(note["cascade:narrativeText"][0].endsWith("Closing words.\nAfter the break"));
});
