// The ledger of what a fully populated C-CDA loses: tests/audit/C-CDA_R2-1_CCD.xml is HL7's published example of a
// CCD, and the files under tests/audit/ list each place the adapter does not carry and each gap it reports over it. A
// step that carries a field deletes its lines first (this test is then red, naming them), then carries the field.
//
// A line is the place, or the gap at its place, a tab, and the part of the epic (cascade-vocabulary#820) that
// removes it: 1 to 10, `none` where no part does, or `out: <reason>` where nothing should be carried. A place is
// listed once for every record that states it, so one line may be removed by several parts: it carries the part
// that removes the last of them, or `none`. `differences()` compares sets, so a second record that loses a place already
// listed, or a gap repeated at one place, is not seen: the line stays until its part removes the last of them.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { add, audit } from "./small-tests.mjs";

const LEDGER = new URL("./audit/", import.meta.url);
const PART = /^(?:[1-9]|10|none|out: \S.*)$/;
const US_REALM_HEADER = "2.16.840.1.113883.10.20.22.1.1";
const CCD = "2.16.840.1.113883.10.20.22.1.2";

const example = readFileSync(new URL("C-CDA_R2-1_CCD.xml", LEDGER));

// The example states the CCD template id and not the US Realm Header's, which `accepts` requires, so that the
// adapter refuses it whole. The header's template id is put in here, in memory, and the file stays HL7's bytes.
const withHeader = add(
  example.toString("utf8"),
  "/ClinicalDocument",
  `<templateId root="${US_REALM_HEADER}"/>`,
);
// The example's ranges are all intervals; a range whose value is a text beside a text of its own is put in, in memory,
// so that the ledger holds the place of a value that is reported.
const withRange = add(
  withHeader,
  "//observation[code/@code='718-7']",
  '<referenceRange><observationRange><text>by strip</text><value xsi:type="ST">negative</value></observationRange></referenceRange>',
);
// The example's Vital Signs Organizers hold only Vital Sign Observations; a component that is none is put in, in memory,
// so that the ledger holds the place of a member that is reported.
const document = add(
  withRange,
  "/ClinicalDocument/component/structuredBody/component[15]/section/entry[1]/organizer",
  '<component><observation nullFlavor="NI"/></component>',
);
const found = audit(document);

// The lines of a ledger file as [key, part], each checked to be one place, a tab and a part; a file is
// sorted and holds no line twice, so that two steps deleting two lines never edit the same one.
function linesOf(file) {
  const lines = readFileSync(new URL(file, LEDGER), "utf8").split("\n");
  assert.equal(lines.pop(), "", `${file} ends with a newline`);
  const keys = lines.map((line) => line.split("\t")[0]);
  assert.deepEqual(keys, [...new Set(keys)].sort(), `${file}: one sorted line for each entry`);
  return lines.map((line) => {
    const [key, part, ...more] = line.split("\t");
    assert.ok(key !== "" && more.length === 0 && PART.test(part ?? ""), `${file}: "${line}" is not a place, a tab and a part`);
    return [key, part];
  });
}

const placeFiles = readdirSync(new URL("not-carried/", LEDGER)).sort();
const places = placeFiles.flatMap((file) => {
  const named = file.replace(/\.txt$/, "");
  return linesOf(`not-carried/${file}`).map(([place, part]) => {
    assert.equal(place.split("/")[0], named, `${file}: "${place}" belongs in the file of its first name`);
    return [place, part];
  });
});
const gaps = linesOf("gaps.txt");

// A gap is the place it is reported at, from the document element, and its term.
const gapKey = ({ record, at, gap }) => `${at === "" ? record : `${record}/${at}`} ${gap}`;

// What the ledger and the adapter disagree on, as the lines to delete and the lines to add.
function differences(ledger, current) {
  const listed = new Set(ledger.map(([key]) => key));
  const now = new Set(current);
  return {
    carriedNow: [...listed].filter((key) => !now.has(key)).sort(),
    lostNow: [...now].filter((key) => !listed.has(key)).sort(),
  };
}

test("audit: the example is HL7's bytes, unchanged: the size and SHA-256 SOURCES.md records", () => {
  const row = readFileSync(new URL("../SOURCES.md", import.meta.url), "utf8")
    .split("\n")
    .find((line) => line.startsWith("| `C-CDA_R2-1_CCD.xml` |"));
  assert.ok(row, "SOURCES.md has a row for C-CDA_R2-1_CCD.xml");
  const [bytes, sha256] = [/\| (\d+) \|/.exec(row)?.[1], /`([0-9a-f]{64})`/.exec(row)?.[1]];
  assert.equal(example.length, Number(bytes));
  assert.equal(createHash("sha256").update(example).digest("hex"), sha256);
});

test("audit: the example states the CCD template id and not the US Realm Header's, which the test puts in", () => {
  assert.ok(example.includes(`root="${CCD}"`));
  assert.ok(!example.includes(`root="${US_REALM_HEADER}"`));
  assert.ok(document.includes(`root="${US_REALM_HEADER}"`));
});

test("audit: every place nothing carries is a line of tests/audit/not-carried/, and every line is a place nothing carries", () => {
  assert.deepEqual(differences(places, found.notCarried), { carriedNow: [], lostNow: [] });
});

test("audit: every gap the adapter reports over the example is a line of tests/audit/gaps.txt, and every line is reported", () => {
  assert.deepEqual(differences(gaps, found.findings.map(gapKey)), { carriedNow: [], lostNow: [] });
});

test("audit: the ledger is not empty, and each gap line is a place and a gap", () => {
  assert.ok(places.length > 0 && gaps.length > 0);
  for (const [key] of gaps) assert.match(key, /^\/ClinicalDocument\S* ccda:\w+$/, `${key} is a place and a gap`);
});
