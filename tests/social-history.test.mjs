// How the observations of a Social History section are carried beside what result.test.mjs and vital-signs.test.mjs
// test: the Social History Observation (2.16.840.1.113883.10.20.22.4.38), and the category each template fixes.
// tests/vital-signs.xml holds one of each kind, in that order.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { add, change, convert, namesNothing } from "./small-tests.mjs";

const source = readFileSync(new URL("./vital-signs.xml", import.meta.url), "utf8");
const entry = (place) => `//component[2]/section/entry${place === 1 ? "" : `[${place}]`}/observation`;
const [SMOKING, TOBACCO, SOCIAL] = [1, 2, 3].map(entry);
const SOCIAL_AT = "//observation[id/@extension='social-1']";
const CATEGORY = ["social-history^^http://terminology.hl7.org/CodeSystem/observation-category"];
const social = convert(source, { at: SOCIAL });

test("SocialHistoryObservation = 2.16.840.1.113883.10.20.22.4.38 is an observation with its code, value and time", () => {
  assert.deepEqual(social.record["rdf:type"], ["cascade:Observation"]);
  assert.deepEqual(social.version["cascade:testCode"], ["http://snomed.info/id/160573003"]);
  assert.deepEqual(social.version["cascade:testName"], ["Alcohol intake"]);
  assert.deepEqual(social.version["cascade:resultValueKind"], ["cascade:QuantityResultValue"]);
  assert.deepEqual(social.node(social.version["cascade:resultQuantity"])["cascade:writtenValue"], ["12"]);
  assert.deepEqual(social.version["cascade:resultClinicallyRelevantTime"], ["2012-02-15^^xsd:date"]);
});

test("SocialHistoryObservation, SmokingStatus and TobaccoUse each state the category social-history", () => {
  for (const at of [SMOKING, TOBACCO, SOCIAL]) {
    assert.deepEqual(convert(source, { at }).version["cascade:observationCategory"], CATEGORY, at);
  }
});

test("an observation stating the Social History template and the Smoking Status template is one record", () => {
  const both = add(source, "//observation[id/@extension='smoking-1']", '<templateId root="2.16.840.1.113883.10.20.22.4.38"/>');
  assert.deepEqual(convert(both, { at: SMOKING }).record["rdf:type"], ["cascade:Observation"]);
});

test("SocialHistoryObservation/@negationInd true is statedAbsent, and one that names nothing is no record", () => {
  const denied = change(source, `${SOCIAL_AT}/@negationInd`, "true");
  assert.deepEqual(convert(denied, { at: SOCIAL }).version["cascade:statedAbsent"], ["true^^xsd:boolean"]);
  namesNothing(change(denied, `${SOCIAL_AT}/code`, undefined), SOCIAL);
});

test("SocialHistoryObservation with no id is told apart by its value's originalText", () => {
  const drinks = (words) => `<entry><observation classCode="OBS" moodCode="EVN">
    <templateId root="2.16.840.1.113883.10.20.22.4.38"/><code code="11343-1" codeSystem="2.16.840.1.113883.6.1"/>
    <statusCode code="completed"/><effectiveTime value="2020"/>
    <value xsi:type="CD"><originalText>${words}</originalText></value></observation></entry>`;
  const document = add(source, "(//section)[last()]", drinks("Beer") + drinks("Wine"));
  assert.notEqual(convert(document, { at: entry(4) }).record.id, convert(document, { at: entry(5) }).record.id);
});

test("SocialHistoryObservation with no id is told apart by its value's translation", () => {
  const drinks = (amount) => `<entry><observation classCode="OBS" moodCode="EVN">
    <templateId root="2.16.840.1.113883.10.20.22.4.38"/><code code="11343-1" codeSystem="2.16.840.1.113883.6.1"/>
    <statusCode code="completed"/><effectiveTime value="2020"/>
    <value xsi:type="PQ" nullFlavor="OTH"><translation value="${amount}" code="drinks"/></value></observation></entry>`;
  const document = add(source, "(//section)[last()]", drinks(1) + drinks(2));
  assert.notEqual(convert(document, { at: entry(4) }).record.id, convert(document, { at: entry(5) }).record.id);
});

test("SocialHistoryObservation with no id is told apart by its value's displayName", () => {
  const drinks = (display) => `<entry><observation classCode="OBS" moodCode="EVN">
    <templateId root="2.16.840.1.113883.10.20.22.4.38"/><code code="11343-1" codeSystem="2.16.840.1.113883.6.1"/>
    <statusCode code="completed"/><effectiveTime value="2020"/>
    <value xsi:type="CD" displayName="${display}"/></observation></entry>`;
  const document = add(source, "(//section)[last()]", drinks("Beer") + drinks("Wine"));
  assert.notEqual(convert(document, { at: entry(4) }).record.id, convert(document, { at: entry(5) }).record.id);
});
