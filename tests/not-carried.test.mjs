// What the adapter says a document holds that nothing carries, over tests/allergy.xml: a place is called by its
// statement's kind and its names, or by its names from the document element, and `first` is where the first value
// at it stands.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { add, change, notCarried } from "./small-tests.mjs";

const source = readFileSync(new URL("./allergy.xml", import.meta.url), "utf8");
const SECTION = "/ClinicalDocument/component/structuredBody/component/section";
const at = `${SECTION}/entry/act/entryRelationship/observation`;
const left = notCarried(source);

test("a member of a statement that no row reads is listed by the statement's kind and the member's name", () => {
  const withPriority = notCarried(add(source, at, `<priorityCode code="R"/>`));
  assert.deepEqual(withPriority["allergy/priorityCode"], { count: 1, first: `${at}/priorityCode` });
});

test("an attribute no rule reads, of an element a rule reads another attribute of, is listed", () => {
  const withName = notCarried(change(source, `${at}/value/@codeSystemName`, "SNOMED CT"));
  assert.deepEqual(withName["allergy/value/@codeSystemName"], { count: 1, first: `${at}/value/@codeSystemName` });
});

test("what a rule says it reads is not listed: value/@code, which first-mapped reads", () => {
  assert.equal(left["allergy/value"], undefined);
  assert.equal(left["allergy/value/@code"], undefined);
});

test("what the adapter finds a statement by and names it by is not listed: templateId and id", () => {
  assert.equal(left["allergy/templateId"], undefined);
  assert.equal(left["allergy/id"], undefined);
});

test("a child of the document element that the adapter reads nothing of is listed from the document element", () => {
  assert.deepEqual(left["ClinicalDocument/confidentialityCode"], {
    count: 1,
    first: "/ClinicalDocument/confidentialityCode",
  });
});

test("a child of the document element that the adapter reads is not listed: recordTarget", () => {
  assert.equal(left["ClinicalDocument/recordTarget"], undefined);
});

test("a statement of an entry that is no record and holds none is listed as entry and its name", () => {
  const withEncounter = notCarried(add(source, SECTION, `<entry><encounter classCode="ENC" moodCode="EVN"/></entry>`));
  assert.deepEqual(withEncounter["entry/encounter"], { count: 1, first: `${SECTION}/entry[2]/encounter` });
});

test("a planned statement that is no record is listed in words, by its template, and a goal by its mood", () => {
  const planned = (name, template, mood = "INT") =>
    Object.keys(notCarried(add(source, SECTION, `<entry><${name} moodCode="${mood}"><templateId root="2.16.840.1.113883.10.20.22.4.${template}"/></${name}></entry>`)));
  for (const [name, template, words, mood] of [
    ["substanceAdministration", "42", "planned medication"],
    ["substanceAdministration", "120", "planned vaccine", "EVN"],
    ["supply", "43", "planned supply"],
    ["observation", "44", "planned test"],
    ["observation", "44", "goal", "GOL"],
    ["act", "39", "planned act"],
    ["act", "146", "planned intervention"],
    ["procedure", "41", "planned procedure", "EVN"],
    ["encounter", "40", "planned visit", "EVN"],
  ]) {
    const listed = planned(name, template, mood);
    assert.ok(listed.includes(`entry/${words}`), `${words}: ${listed.filter((place) => place.startsWith("entry"))}`);
    assert.ok(!listed.some((place) => place.startsWith(`entry/${name}`) && name !== "act"), words);
  }
  // "No planned tests" is no planned test left out.
  const denied = planned("observation", "44", 'INT" negationInd="true');
  assert.ok(denied.includes("entry/planned test, negated in the file"), denied);
});

test("a statement of an entry that holds a record is not listed: the act around the allergy", () => {
  assert.equal(left["entry/act"], undefined);
});

test("a member of an act around a record that nothing reads is listed by its names from the entry", () => {
  const withPriority = notCarried(add(source, `${SECTION}/entry/act`, `<priorityCode code="R"/>`));
  assert.deepEqual(withPriority["entry/act/priorityCode"], { count: 1, first: `${SECTION}/entry/act/priorityCode` });
});

test("an attribute of what holds a record is listed by its names from the entry", () => {
  const typed = notCarried(change(source, `${SECTION}/entry/act/entryRelationship/@contextConductionInd`, "true"));
  assert.deepEqual(typed["entry/act/entryRelationship/@contextConductionInd"], {
    count: 1,
    first: `${SECTION}/entry/act/entryRelationship/@contextConductionInd`,
  });
});

test("what is read of an act around a record is not listed: its templates, its status and its code", () => {
  assert.equal(left["entry/act/templateId"], undefined);
  assert.equal(left["entry/act/statusCode"], undefined);
  assert.equal(left["entry/act/code"], undefined);
});
