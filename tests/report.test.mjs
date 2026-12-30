// How each field of a C-CDA result organizer, a report, is carried: a test for each field that
// a result organizer reaches, its name starting with the field's place. tests/report.xml is converted once; a test that needs
// the document to differ converts a copy with one place changed. Places are XPath, as `change` and `add` of the
// small-tests.mjs take them, and a note's place is written relative to the report ("statusCode/@code").
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { add, change, convert } from "./small-tests.mjs";

const source = readFileSync(new URL("./report.xml", import.meta.url), "utf8");
const at = "//entry/organizer";
const { version, record, notes } = convert(source, { at });
const converted = (path, value) => convert(change(source, path, value), { at });
const carried = (path, value, term) => converted(path, value).version[term];

// The places a test sets or removes, written once.
const CODE_CODE = `${at}/code/@code`;
const CODE_SYSTEM = `${at}/code/@codeSystem`;
const CODE_NAME = `${at}/code/@displayName`;
const TRANSLATION_SYSTEM = `${at}/code/translation/@codeSystem`;
const TEXT = `${at}/sdtc:text`;
const STATUS = `${at}/statusCode/@code`;
const TIME = `${at}/effectiveTime`;
const TIME_VALUE = `${TIME}/@value`;

// A note's place, relative to the report.
const STATUS_NOTE = "statusCode/@code";

const LOINC = "2.16.840.1.113883.6.1";
const CPT = "2.16.840.1.113883.6.12";
const CPT_URI = "http://www.ama-assn.org/go/cpt";

// Documents with one thing changed, used by several tests.
const noTime = change(source, TIME_VALUE, undefined);
const timeless = (path, value) => convert(change(noTime, path, value), { at });

test("ResultOrganizer = 2.16.840.1.113883.10.20.22.4.1: an organizer with this template is a diagnostic report", () => {
  assert.deepEqual(record["rdf:type"], ["cascade:DiagnosticReport"]);
  assert.throws(() => convert(change(source, `${at}/templateId/@root`, "1.2.3"), { at }), /no record/);
});

test("ResultOrganizer/code/@code in LOINC is a reportCode IRI", () => {
  assert.deepEqual(version["cascade:reportCode"], ["http://loinc.org/rdf/51990-0"]);
});

test("ResultOrganizer/code/@codeSystem other than LOINC or SNOMED CT is a reportCodeInOtherSystem", () => {
  const other = converted(CODE_SYSTEM, CPT).version;
  assert.deepEqual(other["cascade:reportCodeInOtherSystem"], [`1234^^${CPT_URI}`, `51990-0^^${CPT_URI}`]);
  assert.equal(other["cascade:reportCode"], undefined);
});

test("ResultOrganizer/code/translation/@code in another system is a reportCodeInOtherSystem", () => {
  assert.deepEqual(version["cascade:reportCodeInOtherSystem"], [`1234^^${CPT_URI}`]);
});

test("ResultOrganizer/code/translation/@codeSystem in LOINC is a reportCode IRI", () => {
  const both = carried(TRANSLATION_SYSTEM, LOINC, "cascade:reportCode");
  assert.deepEqual(both, ["http://loinc.org/rdf/1234", "http://loinc.org/rdf/51990-0"]);
});

test("ResultOrganizer/code/@displayName is the reportName", () => {
  assert.deepEqual(version["cascade:reportName"], ["Basic metabolic panel"]);
  assert.equal(carried(CODE_NAME, undefined, "cascade:reportName"), undefined);
});

test("ResultOrganizer/code/@code removed leaves no reportCode", () => {
  assert.equal(carried(CODE_CODE, undefined, "cascade:reportCode"), undefined);
});

test("ResultOrganizer/sdtc:text that references the narrative is the narrativeText", () => {
  assert.deepEqual(version["cascade:narrativeText"], ["Basic panel"]);
});

test("ResultOrganizer/sdtc:text with its own text and no reference is the narrativeText", () => {
  const inline = change(change(source, `${TEXT}/reference`, undefined), TEXT, "Inline panel");
  assert.deepEqual(convert(inline, { at }).version["cascade:narrativeText"], ["Inline panel"]);
});

test("ResultOrganizer/statusCode/@code completed is the workflowStatus final", () => {
  assert.deepEqual(version["cascade:workflowStatus"], ["final"]);
});

test("ResultOrganizer/statusCode/@code that the concept map does not hold is reported, not carried", () => {
  const aborted = converted(STATUS, "aborted");
  assert.equal(aborted.version["cascade:workflowStatus"], undefined);
  assert.deepEqual(aborted.notes[STATUS_NOTE], { "ccda:reportStatusNotMapped": "aborted" });
});

test("ResultOrganizer/statusCode/@code the concept map does not hold is reported once, not once per member", () => {
  const member = `<component><observation classCode="OBS" moodCode="EVN">
    <templateId root="2.16.840.1.113883.10.20.22.4.2"/><id root="2.16.840.1.113883.19.5.99999.5" extension="result-2"/>
    <code code="2951-2" codeSystem="${LOINC}"/><statusCode code="completed"/><value xsi:type="PQ" value="140" unit="mmol/L"/>
  </observation></component>`;
  const twoMembers = convert(add(change(source, STATUS, "aborted"), at, member), { at });
  assert.deepEqual(twoMembers.notes[STATUS_NOTE], { "ccda:reportStatusNotMapped": "aborted" });
  assert.equal(twoMembers.version["cascade:workflowStatus"], undefined);
});

test("ResultOrganizer/component links the report to the results it holds", () => {
  assert.equal(version["obo:RO_0002351"].length, 1);
  assert.equal(convert(change(source, `${at}/component`, undefined), { at }).version["obo:RO_0002351"], undefined);
});

// What the adapter does besides:

test("IVL_TS/@value is the reportEffectiveTime", () => {
  const day = converted(TIME_VALUE, "20250701");
  assert.deepEqual(day.version["cascade:reportEffectiveTime"], ["2025-07-01^^xsd:date"]);
});

test("IVL_TS/low/@value is the reportEffectiveTime where the time has no value", () => {
  assert.deepEqual(convert(add(noTime, TIME, `<low value="20250101"/>`), { at }).version["cascade:reportEffectiveTime"], ["2025-01-01^^xsd:date"]);
});

test("IVL_TS/high/@value is the reportEffectiveEndTime, unless it is the low's", () => {
  const span = (high) => convert(add(noTime, TIME, `<low value="20250701"/><high value="${high}"/>`), { at }).version;
  assert.deepEqual(span("20250702")["cascade:reportEffectiveEndTime"], ["2025-07-02^^xsd:date"]);
  assert.deepEqual(span("20250702")["cascade:reportEffectiveTime"], ["2025-07-01^^xsd:date"]);
  assert.equal(span("20250701")["cascade:reportEffectiveEndTime"], undefined);
});

test("IVL_TS/high/@nullFlavor is why reportEffectiveEndTime is absent, the low staying the time", () => {
  const open = convert(add(noTime, TIME, `<low value="20250701"/><high nullFlavor="UNK"/>`), { at });
  assert.equal(open.version["cascade:reportEffectiveEndTime"], undefined);
  assert.deepEqual(open.absent["cascade:reportEffectiveEndTime"], "https://ns.cascadeprotocol.org/codes/nullflavor/UNK");
  assert.deepEqual(open.version["cascade:reportEffectiveTime"], ["2025-07-01^^xsd:date"]);
});

test("IVL_TS/high/@value that is the low's in other words is no reportEffectiveEndTime", () => {
  const same = (low, high) => convert(add(noTime, TIME, `<low value="${low}"/><high value="${high}"/>`), { at }).version;
  assert.equal(same("202507010900", "20250701090000")["cascade:reportEffectiveEndTime"], undefined);
  assert.deepEqual(same("20250701", "20250701090000")["cascade:reportEffectiveEndTime"], ["2025-07-01T09:00:00^^xsd:dateTime"]);
});

test("a report's code in SNOMED CT is a reportCode IRI under SNOMED CT's stem", () => {
  const snomed = carried(CODE_SYSTEM, "2.16.840.1.113883.6.96", "cascade:reportCode");
  assert.ok(snomed.includes("http://snomed.info/id/51990-0"));
});

test("a report that has no id is named in part by its effectiveTime", () => {
  const withoutId = change(source, `${at}/id`, undefined);
  const later = change(withoutId, TIME_VALUE, "20250701083100+0000");
  assert.notEqual(convert(later, { at }).record.id, convert(withoutId, { at }).record.id);
});

test("a report that has no id is named by its code and code system, and its translation's", () => {
  const withoutId = change(source, `${at}/id`, undefined);
  const named = convert(withoutId, { at }).record.id;
  const nameWith = (path, value) => convert(change(withoutId, path, value), { at }).record.id;
  assert.notEqual(nameWith(CODE_CODE, "24323-8"), named, "code");
  assert.notEqual(nameWith(CODE_SYSTEM, CPT), named, "code system");
  assert.notEqual(nameWith(`${at}/code/translation/@code`, "5678"), named, "translation code");
  assert.notEqual(nameWith(TRANSLATION_SYSTEM, LOINC), named, "translation code system");
});

test("a result organizer in a Results section of the template without entries required is a report", () => {
  const older = change(source, "//structuredBody/component/section/templateId/@root", "2.16.840.1.113883.10.20.22.2.3");
  assert.deepEqual(convert(older, { at }).record["rdf:type"], ["cascade:DiagnosticReport"]);
});

test("ResultOrganizer/component that is no Result Observation is no member, and is reported at its place", () => {
  const procedure = '<component><procedure classCode="PROC" moodCode="EVN"><templateId root="1.2.3.4"/></procedure></component>';
  const other = '<component><observation classCode="OBS" moodCode="EVN"><templateId root="1.2.3.5"/></observation></component>';
  const unread = convert(add(add(source, at, procedure), at, other), { at });
  assert.equal(unread.version["obo:RO_0002351"].length, 1);
  assert.deepEqual(unread.notes["component[2]/procedure"], { "ccda:resultsMemberNotResult": "1.2.3.4" });
  assert.deepEqual(unread.notes["component[3]/observation"], { "ccda:resultsMemberNotResult": "1.2.3.5" });
  assert.equal(notes["component/observation"], undefined);
});

test("ResultOrganizer/id/@extension is a dct:identifier", () => {
  assert.deepEqual(version["dct:identifier"], ["panel-1^^urn:oid:2.16.840.1.113883.19.5.99999.6"]);
});
