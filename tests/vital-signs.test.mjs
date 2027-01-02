// How a Vital Signs Organizer, its Vital Sign Observations and the Smoking Status and Tobacco Use observations of a
// Social History section are carried: a test for each field they reach, its name starting with the field's place.
// tests/vital-signs.xml is converted once; a test that needs the document to differ converts a copy with one place
// changed. Places are XPath, as `change` and `add` of small-tests.mjs take them, and a note's place is written
// relative to the record ("value/@code"). What a rule does for every row of an observation (a name, a code, a
// status, a time, a value, a range) is tested in result.test.mjs, under the first kind that uses it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { add, audit, change, convert, notCarried } from "./small-tests.mjs";

const source = readFileSync(new URL("./vital-signs.xml", import.meta.url), "utf8");

// The records of the sample: the first organizer (panel-1) and its three members, the second (panel-2) and its four,
// and the three observations of the Social History section.
const PANEL = "//entry/organizer";
const SYSTOLIC = `${PANEL}/component/observation`;
const DIASTOLIC = `${PANEL}/component[2]/observation`;
const WEIGHT = `${PANEL}/component[3]/observation`;
const TWO_PANEL = "//entry[2]/organizer";
const TWO_MEMBERS = [1, 2, 3, 4].map((place) => `${TWO_PANEL}/component${place === 1 ? "" : `[${place}]`}/observation`);
const SMOKING = "//component[2]/section/entry/observation";
const TOBACCO = "//component[2]/section/entry[2]/observation";
const SECTION = "/ClinicalDocument/component/structuredBody/component";

// The same elements, as a path that selects one of them for `change` and `add`.
const byId = (element, id) => `//${element}[id/@extension='${id}']`;
const SYSTOLIC_AT = byId("observation", "systolic-1");
const PANEL_AT = byId("organizer", "panel-1");
const SMOKING_AT = byId("observation", "smoking-1");

const SNOMED = "2.16.840.1.113883.6.96";
const CPT = "2.16.840.1.113883.6.12";
const VITAL_SIGN = "2.16.840.1.113883.10.20.22.4.27";
const RESULT = "2.16.840.1.113883.10.20.22.4.2";
const FLAGS = "https://ns.cascadeprotocol.org/codes/observationinterpretation";

const systolic = convert(source, { at: SYSTOLIC });
const diastolic = convert(source, { at: DIASTOLIC });
const weight = convert(source, { at: WEIGHT });
const panel = convert(source, { at: PANEL });
const smoking = convert(source, { at: SMOKING });
const tobacco = convert(source, { at: TOBACCO });
const ABSENT = ["true^^xsd:boolean"];
const quantityOf = (made) => made.node(made.version["cascade:resultQuantity"]);
const membersOf = (made) => made.version["obo:RO_0002351"];
const recordsOf = (...made) => made.map((one) => one.record.id).sort();

// A Vital Sign Observation (4.27), with what its places say.
const vitalSign = (id, code, value, time = "20250701083000+0000") => `<component><observation classCode="OBS" moodCode="EVN">
  <templateId root="${VITAL_SIGN}"/><id root="2.16.840.1.113883.19.5.99999.5" extension="${id}"/>
  <code code="${code}" codeSystem="2.16.840.1.113883.6.1"/><statusCode code="completed"/>
  <effectiveTime value="${time}"/><value xsi:type="PQ" value="${value}" unit="mm[Hg]"/>
</observation></component>`;

// A concern act with observations nested in it, each in an entryRelationship of its own.
const nestedIn = (...observations) => `<entry typeCode="DRIV"><act classCode="ACT" moodCode="EVN">
  <templateId root="2.16.840.1.113883.10.20.22.4.3"/><id root="2.16.840.1.113883.19.5.99999.9" extension="act-1"/>
  <code code="CONC" codeSystem="2.16.840.1.113883.5.6"/><statusCode code="active"/>
  ${observations.map((one) => `<entryRelationship typeCode="SUBJ">${one}</entryRelationship>`).join("")}</act></entry>`;
const measurement = (template, extension, attributes = "") => `<observation classCode="OBS" moodCode="EVN"${attributes}>
  <templateId root="${template}"/><id root="2.16.840.1.113883.19.5.99999.5" extension="${extension}"/>
  <code code="29463-7" codeSystem="2.16.840.1.113883.6.1"/><statusCode code="completed"/>
  <effectiveTime value="20250701"/><value xsi:type="PQ" value="70" unit="kg"/></observation>`;

test("VitalSignObservation = 2.16.840.1.113883.10.20.22.4.27: this template makes an observation", () => {
  assert.deepEqual(systolic.record["rdf:type"], ["cascade:Observation"]);
  const other = change(source, `${SYSTOLIC_AT}/templateId/@root`, "1.2.3");
  assert.throws(() => convert(other, { at: SYSTOLIC }), /no record/);
});

test("VitalSignObservation/id/@extension names the observation by its id, not by the organizer that holds it", () => {
  assert.deepEqual(systolic.version["dct:identifier"], ["systolic-1^^urn:oid:2.16.840.1.113883.19.5.99999.5"]);
  const another = change(source, `${PANEL_AT}/id/@extension`, "panel-9");
  assert.equal(convert(another, { at: SYSTOLIC }).record.id, systolic.record.id);
});

test("VitalSignObservation/code/@code in LOINC is a testCode IRI, and its displayName the testName", () => {
  assert.deepEqual(systolic.version["cascade:testCode"], ["http://loinc.org/rdf/8480-6"]);
  assert.deepEqual(systolic.version["cascade:testName"], ["Systolic blood pressure"]);
});

test("VitalSignObservation/value/@value and @unit are a quantity's writtenValue and UCUM unit", () => {
  assert.deepEqual(systolic.version["cascade:resultValueKind"], ["cascade:QuantityResultValue"]);
  assert.deepEqual(quantityOf(systolic)["cascade:writtenValue"], ["120"]);
  assert.deepEqual(quantityOf(systolic)["cascade:ucumUnit"], ["mm[Hg]"]);
  assert.deepEqual(quantityOf(weight)["cascade:writtenValue"], ["70"]);
  assert.deepEqual(quantityOf(weight)["cascade:ucumUnit"], ["kg"]);
});

test("VitalSignObservation/interpretationCode, statusCode and effectiveTime are read as a result's are", () => {
  assert.deepEqual(systolic.version["cascade:resultInterpretationCode"], [`${FLAGS}/N`]);
  assert.deepEqual(systolic.version["cascade:workflowStatus"], ["final"]);
  assert.deepEqual(systolic.version["cascade:resultClinicallyRelevantTime"], ["2025-07-01T08:30:00Z^^xsd:dateTime"]);
});

test("VitalSignObservation/interpretationCode/originalText is the words of the one sign, and not of its panel", () => {
  const flag = '<interpretationCode nullFlavor="OTH"><originalText>Critical high</originalText></interpretationCode>';
  const worded = add(change(source, `${SYSTOLIC_AT}/interpretationCode`, undefined), SYSTOLIC_AT, flag);
  assert.deepEqual(convert(worded, { at: SYSTOLIC }).version["cascade:resultInterpretationText"], ["Critical high"]);
  assert.equal(convert(worded, { at: PANEL }).version["cascade:resultInterpretationText"], undefined);
});

test("VitalSignObservation/referenceRange is a node of the observation, as a result's is", () => {
  const range = `<referenceRange><observationRange><value xsi:type="IVL_PQ"><low value="90" unit="mm[Hg]"/><high value="120" unit="mm[Hg]"/></value></observationRange></referenceRange>`;
  const ranged = convert(add(source, SYSTOLIC_AT, range), { at: SYSTOLIC });
  assert.equal(ranged.version["cascade:referenceRange"].length, 1);
});

test("VitalSignObservation/@negationInd true is statedAbsent, with its value, and stays a member of its organizer", () => {
  const negated = change(source, `${SYSTOLIC_AT}/@negationInd`, "true");
  const denied = convert(negated, { at: SYSTOLIC });
  assert.deepEqual(denied.version["cascade:statedAbsent"], ABSENT);
  assert.deepEqual(quantityOf(denied)["cascade:writtenValue"], ["120"]);
  assert.equal(systolic.version["cascade:statedAbsent"], undefined);
  const held = convert(negated, { at: PANEL });
  assert.equal(membersOf(held).length, 3);
  assert.equal(held.notes["component/observation"], undefined);
});

test("VitalSignsOrganizer/code/translation/@displayName is the testName where the code states none", () => {
  const named = change(source, `${PANEL_AT}/code/@displayName`, undefined);
  assert.deepEqual(convert(named, { at: PANEL }).version["cascade:testName"], ["Vital signs"]);
  assert.equal(notCarried(named)["vital-signs/code/translation/@displayName"], undefined);
});

test("VitalSignObservation in a concern act, ccda#77: a measurement nested in another entry is a record as any other", () => {
  const nested = add(source, `${SECTION}[2]/section`, nestedIn(measurement(VITAL_SIGN, "nested-1")));
  const at = "//component[2]/section/entry[4]/act/entryRelationship/observation";
  const made = convert(nested, { at });
  assert.deepEqual(made.record["rdf:type"], ["cascade:Observation"]);
  assert.deepEqual(quantityOf(made)["cascade:ucumUnit"], ["kg"]);
});

test("ResultObservation in a concern act, ccda#77: a result nested in another entry is a record as any other", () => {
  const nested = add(source, `${SECTION}[2]/section`, nestedIn(measurement(RESULT, "nested-2")));
  const made = convert(nested, { at: "//component[2]/section/entry[4]/act/entryRelationship/observation" });
  assert.deepEqual(made.record["rdf:type"], ["cascade:Observation"]);
  const negated = add(source, `${SECTION}[2]/section`, nestedIn(measurement(RESULT, "nested-5", ' negationInd="true"')));
  const denied = convert(negated, { at: "//component[2]/section/entry[4]/act/entryRelationship/observation" });
  assert.deepEqual(denied.version["cascade:statedAbsent"], ABSENT);
});

test("ObservationNestedInAnAct with neither template is no record, and its place names its template", () => {
  const nested = add(source, `${SECTION}[2]/section`, nestedIn(measurement(VITAL_SIGN, "nested-3"), measurement("1.2.3.4", "nested-4")));
  assert.equal(notCarried(nested)["entry/act/entryRelationship/observation[1.2.3.4]"]?.count, 1);
  assert.equal(notCarried(nested)[`entry/act/entryRelationship/observation[${VITAL_SIGN}]`], undefined);
});

test("VitalSignsOrganizer = 2.16.840.1.113883.10.20.22.4.26: this template makes a panel, an observation", () => {
  assert.deepEqual(panel.record["rdf:type"], ["cascade:Observation"]);
  const other = change(source, `${PANEL_AT}/templateId/@root`, "1.2.3");
  assert.throws(() => convert(other, { at: PANEL }), /no record/);
});

test("VitalSignsOrganizer/code and its translation are testCodes, and its displayName the testName", () => {
  assert.deepEqual(panel.version["cascade:testCode"], ["http://loinc.org/rdf/74728-7", "http://snomed.info/id/46680005"]);
  assert.deepEqual(panel.version["cascade:testName"], ["Vital signs"]);
});

test("VitalSignsOrganizer/statusCode and effectiveTime are the panel's own, the time an interval kept as written", () => {
  assert.deepEqual(panel.version["cascade:workflowStatus"], ["final"]);
  assert.deepEqual(panel.version["cascade:resultClinicallyRelevantTime"], ["2025-07-01T08:30:00Z^^xsd:dateTime"]);
  assert.deepEqual(panel.version["cascade:resultClinicallyRelevantEndTime"], ["2025-07-01T08:45:00Z^^xsd:dateTime"]);
});

test("VitalSignsOrganizer/component/observation names each vital sign by its record, obo:RO_0002351", () => {
  assert.deepEqual(membersOf(panel).slice().sort(), recordsOf(systolic, diastolic, weight));
  assert.equal(panel.version["cascade:resultValueKind"], undefined);
});

test("VitalSignsOrganizer holding two blood pressures names four records and pairs none of them", () => {
  const two = convert(source, { at: TWO_PANEL });
  const members = TWO_MEMBERS.map((at) => convert(source, { at }));
  assert.deepEqual(membersOf(two).slice().sort(), recordsOf(...members));
  assert.equal(new Set(recordsOf(...members)).size, 4);
  assert.equal(two.version["cascade:pairedDiastolic"], undefined);
  for (const member of members) assert.equal(member.version["cascade:pairedDiastolic"], undefined);
});

test("VitalSignsOrganizer members with one code and one value are two records, never merged: each has its own id", () => {
  const same = change(source, `${byId("observation", "systolic-3")}/effectiveTime/@value`, "20250701090000+0000");
  const members = TWO_MEMBERS.map((at) => convert(same, { at }));
  assert.equal(new Set(recordsOf(...members)).size, 4);
  assert.equal(membersOf(convert(same, { at: TWO_PANEL })).length, 4);
});

test("VitalSignsOrganizer/component/observation that is no Vital Sign Observation is reported at its place, naming its template", () => {
  const stray = `<component><observation classCode="OBS" moodCode="EVN"><templateId root="${RESULT}"/><id root="1.2.3" extension="stray"/></observation></component>`;
  const held = convert(add(source, PANEL_AT, stray), { at: PANEL });
  assert.equal(membersOf(held).length, 3);
  assert.deepEqual(held.notes["component[4]/observation"], { "ccda:vitalSignsMemberNotVitalSign": RESULT });
});

test("VitalSignsOrganizer/component/observation with a nullFlavor is reported at its place, holding the flavor", () => {
  const empty = `<component><observation nullFlavor="NI"/></component>`;
  const held = convert(add(source, PANEL_AT, empty), { at: PANEL });
  assert.equal(membersOf(held).length, 3);
  assert.deepEqual(held.notes["component[4]/observation"], { "ccda:vitalSignsMemberNotVitalSign": "NI" });
});

test("VitalSignsOrganizer/component holding a vital sign with no id still names it", () => {
  const unnamed = change(source, `${SYSTOLIC_AT}/id`, undefined);
  assert.equal(membersOf(convert(unnamed, { at: PANEL })).length, 3);
});

test("SmokingStatus = 2.16.840.1.113883.10.20.22.4.78: this template makes an observation with a coded value", () => {
  assert.deepEqual(smoking.record["rdf:type"], ["cascade:Observation"]);
  assert.deepEqual(smoking.version["cascade:testCode"], ["http://loinc.org/rdf/72166-2"]);
  assert.deepEqual(smoking.version["cascade:resultValueKind"], ["cascade:CodedResultValue"]);
  assert.deepEqual(smoking.version["cascade:resultValueCode"], ["http://snomed.info/id/8517006"]);
  assert.deepEqual(smoking.version["cascade:resultValueText"], ["Former smoker"]);
  assert.deepEqual(smoking.version["cascade:resultClinicallyRelevantTime"], ["2025-07-01^^xsd:date"]);
  assert.deepEqual(smoking.version["cascade:workflowStatus"], ["final"]);
});

test("SmokingStatus/value coded with its text only stays coded, with its text and no code", () => {
  const value = `${SMOKING_AT}/value`;
  const named = change(change(source, `${value}/@code`, undefined), `${value}/@codeSystem`, undefined);
  const made = convert(named, { at: SMOKING });
  assert.deepEqual(made.version["cascade:resultValueKind"], ["cascade:CodedResultValue"]);
  assert.deepEqual(made.version["cascade:resultValueText"], ["Former smoker"]);
  assert.equal(made.version["cascade:resultValueCode"], undefined);
  assert.equal(made.notes["value"], undefined);
});

test("SmokingStatus/value coded outside SNOMED CT and LOINC is reported, not carried: no term holds the code", () => {
  const other = change(change(source, `${SMOKING_AT}/value/@codeSystem`, CPT), `${SMOKING_AT}/value/@code`, "99381");
  const made = convert(other, { at: SMOKING });
  assert.equal(made.version["cascade:resultValueCode"], undefined);
  assert.deepEqual(made.notes[""]["ccda:resultValueCodeNotCarried"], "99381");
  assert.deepEqual(made.version["cascade:resultValueText"], ["Former smoker"]);
});

test("SmokingStatus/value/@nullFlavor is the reason the value kind is absent", () => {
  const unknown = change(change(source, `${SMOKING_AT}/value/@code`, undefined), `${SMOKING_AT}/value/@nullFlavor`, "UNK");
  const made = convert(unknown, { at: SMOKING });
  assert.equal(made.version["cascade:resultValueCode"], undefined);
  assert.ok(made.absent["cascade:resultValueKind"]);
});

test("SmokingStatus/@negationInd true is statedAbsent, with its value", () => {
  const denied = convert(change(source, `${SMOKING_AT}/@negationInd`, "true"), { at: SMOKING });
  assert.deepEqual(denied.version["cascade:statedAbsent"], ABSENT);
  assert.deepEqual(denied.version["cascade:resultValueCode"], smoking.version["cascade:resultValueCode"]);
  assert.equal(smoking.version["cascade:statedAbsent"], undefined);
});

test("TobaccoUse = 2.16.840.1.113883.10.20.22.4.85: this template makes an observation, its interval the time and end time", () => {
  assert.deepEqual(tobacco.record["rdf:type"], ["cascade:Observation"]);
  assert.deepEqual(tobacco.version["cascade:resultValueCode"], ["http://snomed.info/id/160604004"]);
  assert.deepEqual(tobacco.version["cascade:resultClinicallyRelevantTime"], ["2009-02-14^^xsd:date"]);
  assert.deepEqual(tobacco.version["cascade:resultClinicallyRelevantEndTime"], ["2011-02-15^^xsd:date"]);
});

test("SmokingStatus, TobaccoUse and VitalSignsOrganizer are read: no place of the entries is left but the template's own", () => {
  const left = Object.keys(notCarried(source)).filter((place) => /^(vital-signs?|social-history)\//.test(place));
  assert.deepEqual(left.sort(), [
    "social-history/@classCode",
    "social-history/@moodCode",
    "vital-sign/@classCode",
    "vital-sign/@moodCode",
    "vital-signs/@classCode",
    "vital-signs/@moodCode",
  ]);
});

test("Vital Signs and Social History sections: once their entries are read, none of their text is lost, and each is a note", () => {
  const example = readFileSync(new URL("./audit/C-CDA_R2-1_CCD.xml", import.meta.url), "utf8");
  const document = add(example, "/ClinicalDocument", `<templateId root="2.16.840.1.113883.10.20.22.1.1"/>`);
  const lost = audit(document).findings.filter(({ gap }) => gap === "ccda:narrative");
  const places = lost.map(({ record, at }) => (at === "" ? record : `${record}/${at}`));
  assert.ok(!places.some((place) => /component\[1[45]\]/.test(place)), `text lost at ${places.join(", ")}`);
  for (const at of ["//component[14]/section", "//component[15]/section"]) {
    assert.deepEqual(convert(document, { at }).record["rdf:type"], ["cascade:ClinicalNoteOrDocument"]);
  }
});

test("a negated vital sign or social history observation that names nothing makes no record and is reported at the entry", () => {
  for (const [place, end] of [[SYSTOLIC_AT, "observation"], [SMOKING_AT, "observation"]]) {
    let document = change(change(change(source, `${place}/@negationInd`, "true"), `${place}/code`, undefined), `${place}/value`, undefined);
    document = add(add(document, place, '<code nullFlavor="UNK" displayName="Unknown"/>'), place, '<value xsi:type="CD" nullFlavor="UNK"/>');
    assert.throws(() => convert(document, { at: place.endsWith("'smoking-1']") ? SMOKING : SYSTOLIC }), /made no record|names \d+ records/, end);
    assert.equal(audit(document).findings.filter(({ gap }) => gap === "ccda:negatedEntryNamesNothing").length, 1);
  }
});

const CATEGORY_SYSTEM = "http://terminology.hl7.org/CodeSystem/observation-category";
const VITAL_CATEGORY = [`vital-signs^^${CATEGORY_SYSTEM}`];

test("VitalSignObservation = 2.16.840.1.113883.10.20.22.4.27: its template states the category vital-signs", () => {
  assert.deepEqual(systolic.version["cascade:observationCategory"], VITAL_CATEGORY);
  assert.deepEqual(weight.version["cascade:observationCategory"], VITAL_CATEGORY);
});

test("VitalSignsOrganizer = 2.16.840.1.113883.10.20.22.4.26: its panel states the category vital-signs, as its members", () => {
  assert.deepEqual(panel.version["cascade:observationCategory"], VITAL_CATEGORY);
});

test("VitalSignObservation/sdtc:category is written beside the template's, once where it says the same", () => {
  const stated = (code) => `<sdtc:category code="${code}" codeSystem="2.16.840.1.113883.4.642.1.1125"/>`;
  const exam = convert(add(source, SYSTOLIC_AT, stated("exam")), { at: SYSTOLIC });
  assert.deepEqual(exam.version["cascade:observationCategory"], [`exam^^${CATEGORY_SYSTEM}`, ...VITAL_CATEGORY]);
  const same = convert(add(source, SYSTOLIC_AT, stated("vital-signs")), { at: SYSTOLIC });
  assert.deepEqual(same.version["cascade:observationCategory"], VITAL_CATEGORY);
});

test("VitalSignObservation/targetSiteCode is the bodySiteText and bodySiteCode", () => {
  const site = `<targetSiteCode code="368208006" codeSystem="${SNOMED}" displayName="Left upper arm"/>`;
  const sited = convert(add(source, SYSTOLIC_AT, site), { at: SYSTOLIC });
  assert.deepEqual(sited.version["cascade:bodySiteText"], ["Left upper arm"]);
  assert.deepEqual(sited.version["cascade:bodySiteCode"], ["http://snomed.info/id/368208006"]);
});

test("VitalSignObservation with no id is told apart by its value's translation", () => {
  const pressure = (amount) => `<component><observation classCode="OBS" moodCode="EVN">
    <templateId root="${VITAL_SIGN}"/><code code="8480-6" codeSystem="2.16.840.1.113883.6.1"/>
    <statusCode code="completed"/><effectiveTime value="20250701"/>
    <value xsi:type="PQ" nullFlavor="OTH"><translation value="${amount}" code="mm[Hg]"/></value></observation></component>`;
  const document = add(source, PANEL_AT, pressure(1) + pressure(2));
  assert.equal(membersOf(convert(document, { at: PANEL })).length, membersOf(panel).length + 2);
});

test("a vital sign that has no id is also told apart by its value's displayName", () => {
  const measured = (display) => `<entry><organizer classCode="CLUSTER" moodCode="EVN"><templateId root="2.16.840.1.113883.10.20.22.4.26"/><component><observation classCode="OBS" moodCode="EVN"><templateId root="${VITAL_SIGN}"/><code code="8480-6" codeSystem="2.16.840.1.113883.6.1"/><statusCode code="completed"/><effectiveTime value="2020"/><value xsi:type="CD" displayName="${display}"/></observation></component></organizer></entry>`;
  const document = add(source, "(//section)[last()]", measured("Low") + measured("High"));
  const named = (place) => convert(document, { at: `//component[2]/section/entry[${place}]/organizer/component/observation` }).record.id;
  assert.notEqual(named(4), named(5));
});

test("a vital sign that has no id and a coded value is told by its code, not its displayName", () => {
  const coded = (display) => change(add(change(source, `${SYSTOLIC_AT}/value`, undefined), SYSTOLIC_AT, `<value xsi:type="CD" code="271649006" codeSystem="2.16.840.1.113883.6.96" displayName="${display}"/>`), `${SYSTOLIC_AT}/id`, undefined);
  const named = (display) => convert(coded(display), { at: SYSTOLIC }).record.id;
  assert.equal(named("High"), named("high"));
});
