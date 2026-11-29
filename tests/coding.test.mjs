// How in/sparql/coding-table.rq reads a code and its code system, the one way every mapping and findings query reads
// them: a test for each rule of the table, seen through a problem's value. tests/condition.xml is converted once; each
// test converts a copy with one place changed. Places are XPath, as `change` and `add` of the Bridge's small-tests.mjs
// take them, and a note's place is written relative to the problem ("value/@code"). The NDC's segmentings are tested
// in tests/medication.test.mjs, where an NDC is carried.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { change, convert } from "../../cascade-bridge-rs/hosts/node/small-tests.mjs";

const source = readFileSync(new URL("./condition.xml", import.meta.url), "utf8");
const at = "//entry/act/entryRelationship/observation";
const converted = (path, value) => convert(change(source, path, value), { at });
const carried = (path, value, term) => converted(path, value).version[term];

const VALUE = `${at}/value`;
const CODE = `${VALUE}/@code`;
const CODE_SYSTEM = `${VALUE}/@codeSystem`;
const STATUS_VALUE = `${at}/entryRelationship/observation/value/@code`;

const SNOMED = "2.16.840.1.113883.6.96";
const NULL_FLAVOR_SYSTEM = "2.16.840.1.113883.5.1008";
const ABSENT_REASON_SYSTEM = "2.16.840.1.113883.4.642.4.1048";
const CODES = "https://ns.cascadeprotocol.org/codes";
const PROBLEM = "http://snomed.info/id/59621000";
const alone = change(source, `${VALUE}/translation`, undefined);
const coded = (code, system) => convert(change(change(alone, CODE, code), CODE_SYSTEM, system), { at });

test("a code system written urn:oid: and the OID is read as the OID", () => {
  assert.ok(carried(CODE_SYSTEM, `urn:oid:${SNOMED}`, "cascade:conditionCode").includes(PROBLEM));
});

test("a code system written URN:OID: in capitals is read as the OID", () => {
  assert.ok(carried(CODE_SYSTEM, `URN:OID:${SNOMED}`, "cascade:conditionCode").includes(PROBLEM));
});

test("a code system with spaces around it is read as the OID", () => {
  assert.ok(carried(CODE_SYSTEM, ` ${SNOMED} `, "cascade:conditionCode").includes(PROBLEM));
});

test("a code with spaces around it is read trimmed", () => {
  assert.ok(carried(CODE, " 59621000 ", "cascade:conditionCode").includes(PROBLEM));
});

test("a code of spaces only is not read, and is reported", () => {
  const blank = converted(CODE, "   ");
  assert.equal(blank.version["cascade:conditionCode"].includes(PROBLEM), false);
  assert.equal(blank.notes[""]["ccda:codeNotCarried"], SNOMED);
});

test("a code system that is no OID and that the list does not hold is not read, and is reported", () => {
  const named = converted(CODE_SYSTEM, "SNOMED");
  assert.equal(named.version["cascade:conditionCodeInOtherSystem"], undefined);
  assert.equal(named.notes[""]["ccda:codeNotCarried"], "SNOMED");
});

test("a code system the list holds with no IRI stem is typed by the system's URI", () => {
  const hcpcs = carried(CODE_SYSTEM, "2.16.840.1.113883.6.285", "cascade:conditionCodeInOtherSystem");
  assert.deepEqual(hcpcs, ["59621000^^http://www.cms.gov/Medicare/Coding/HCPCSReleaseCodeSets"]);
});

test("a code is read for a concept map trimmed of spaces", () => {
  assert.deepEqual(carried(STATUS_VALUE, " 55561003 ", "cascade:clinicalStatus"), ["active"]);
});

test("a code in data-absent-reason that its list holds is an absent reason", () => {
  const asked = coded("asked-unknown", ABSENT_REASON_SYSTEM);
  assert.deepEqual(asked.absent, { "cascade:conditionCode": `${CODES}/data-absent-reason/asked-unknown` });
});

test("a code in v3 NullFlavor in lower case is no absent reason its list holds, and is reported", () => {
  const unknown = coded("unk", NULL_FLAVOR_SYSTEM);
  assert.deepEqual(unknown.absent, {});
  assert.equal(unknown.notes["value/@code"]["ccda:absentReasonNotCarried"], "unk");
});
