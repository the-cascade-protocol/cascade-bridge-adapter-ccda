// How each field of a C-CDA result is carried: a test for each field that a result
// observation reaches, its name starting with the field's place. tests/result.xml is converted once; a test that needs the
// document to differ converts a copy with one place changed. Places are XPath, as `change` and `add` of
// small-tests.mjs take them, and a note's place is written relative to the result ("statusCode/@code").
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { add, change, convert, namesNothing, notCarried } from "./small-tests.mjs";

const source = readFileSync(new URL("./result.xml", import.meta.url), "utf8");
const at = "//entry/organizer/component/observation";
const { version, record, notes } = convert(source, { at });
const converted = (path, value) => convert(change(source, path, value), { at });
const carried = (path, value, term) => converted(path, value).version[term];

// The elements of the sample that a test changes or removes.
const CODE = `${at}/code`;
const TEXT = `${at}/text`;
const TIME = `${at}/effectiveTime`;
const VALUE = `${at}/value`;
const FLAG = `${at}/interpretationCode`;
const RANGE = `${at}/referenceRange/observationRange`;

// The places a test sets or removes, written once.
const ID_ROOT = `${at}/id/@root`;
const ID_EXTENSION = `${at}/id/@extension`;
const CODE_CODE = `${CODE}/@code`;
const CODE_SYSTEM = `${CODE}/@codeSystem`;
const CODE_NAME = `${CODE}/@displayName`;
const CODE_TEXT = `${CODE}/originalText`;
const TRANSLATION_SYSTEM = `${CODE}/translation/@codeSystem`;
const STATUS = `${at}/statusCode/@code`;
const TIME_VALUE = `${TIME}/@value`;
const VALUE_AMOUNT = `${VALUE}/@value`;
const VALUE_UNIT = `${VALUE}/@unit`;
const VALUE_FLAVOR = `${VALUE}/@nullFlavor`;
const FLAG_SYSTEM = `${FLAG}/@codeSystem`;
const FLAG_TRANSLATION = `${FLAG}/translation`;
const RANGE_TEXT = `${RANGE}/text`;
const RANGE_VALUE = `${RANGE}/value`;
const RANGE_LOW = `${RANGE_VALUE}/low`;
const RANGE_HIGH = `${RANGE_VALUE}/high`;

// A note's place, relative to the result.
const STATUS_NOTE = "statusCode/@code";
const VALUE_FLAVOR_NOTE = "value/@nullFlavor";

const SOURCE_ID = "2.16.840.1.113883.19.5.99999.5";
const UUID = "0F8FAD5B-D9CB-469F-A165-70867728950E";
const DISPLAY_NAME = "Potassium [Moles/volume] in Serum or Plasma";
const NEGATIVE = "http://snomed.info/id/260385009";
const SNOMED = "2.16.840.1.113883.6.96";
const LOINC = "2.16.840.1.113883.6.1";
const CPT = "2.16.840.1.113883.6.12";
const ICD10_PCS = "2.16.840.1.113883.6.4";
const FLAGS = "https://ns.cascadeprotocol.org/codes/observationinterpretation";
const CODES = "https://ns.cascadeprotocol.org/codes";
const NULL_FLAVORS = `${CODES}/nullflavor`;

// Documents with one thing changed, used by several tests.
const noValue = change(source, VALUE, undefined);
const noTime = change(source, TIME_VALUE, undefined);
const noRangeText = change(source, RANGE_TEXT, undefined);
const withValue = (fragment) => convert(add(noValue, at, fragment), { at });
const inlineText = (path, text) => change(change(source, `${path}/reference`, undefined), path, text);
const kindAndText = (r) => [r.version["cascade:resultValueKind"], r.version["cascade:resultValueText"]];
const AS_TEXT = ["cascade:TextResultValue"];
const nodeOf = (result, term) => result.node(result.version[term]);
const node = (result) => nodeOf(result, "cascade:resultQuantity");
const RATIO = '<value xsi:type="RTO_PQ_PQ"><numerator value="1" unit="mg"/><denominator value="64" unit="L"/></value>';
const INTERVAL = '<value xsi:type="IVL_PQ"><low value="1" unit="mg"/><high value="5" unit="mg"/></value>';
// The reference ranges of a result, each a node, and the node a range's bound is.
const rangesOf = (made) => (made.version["cascade:referenceRange"] ?? []).map((iri) => made.node(iri));
const boundOf = (made, range, term) => made.node(range[term]);
const rangeOf = (made) => {
  const [only, ...more] = rangesOf(made);
  assert.deepEqual(more, [], "the result states one reference range");
  return only;
};
const CRITICAL = `<referenceRange><observationRange>
  <text>critical above 6.0</text>
  <value xsi:type="IVL_PQ"><low value="6.0" unit="mmol/L"/></value>
  <interpretationCode code="HH" codeSystem="2.16.840.1.113883.5.83"/>
</observationRange></referenceRange>`;
const withCritical = add(source, at, CRITICAL);
const RANGE_TYPE = `${RANGE}/interpretationCode`;
const coded = (extra) =>
  `<value xsi:type="CD" code="260385009" codeSystem="${SNOMED}" displayName="Negative">${extra}</value>`;

test("ResultObservation = 2.16.840.1.113883.10.20.22.4.2: this template makes a laboratory result", () => {
  assert.deepEqual(record["rdf:type"], ["cascade:LaboratoryTestResult"]);
  assert.throws(() => convert(change(source, `${at}/templateId/@root`, "1.2.3"), { at }), /no record/);
});

test("ResultObservation/id/@extension names the result by its id, with its root as the system", () => {
  assert.deepEqual(version["dct:identifier"], [`result-1^^urn:oid:${SOURCE_ID}`]);
  assert.deepEqual(carried(ID_EXTENSION, undefined, "dct:identifier"), [`urn:oid:${SOURCE_ID}^^urn:ietf:rfc:3986`]);
});

test("ResultObservation/id/@extension of an id with a nullFlavor names no identifier", () => {
  const flavored = change(change(source, ID_ROOT, undefined), `${at}/id/@nullFlavor`, "NI");
  assert.equal(convert(flavored, { at }).version["dct:identifier"], undefined);
});

test("ResultObservation/code/@code in LOINC is a testCode IRI", () => {
  assert.deepEqual(version["cascade:testCode"], ["http://loinc.org/rdf/2823-3", "http://snomed.info/id/59573005"]);
});

test("ResultObservation/code/@codeSystem other than LOINC or SNOMED CT is a testCodeInOtherSystem", () => {
  const other = converted(CODE_SYSTEM, CPT).version;
  assert.deepEqual(other["cascade:testCodeInOtherSystem"], ["2823-3^^http://www.ama-assn.org/go/cpt"]);
  assert.deepEqual(other["cascade:testCode"], ["http://snomed.info/id/59573005"]);
});

test("ResultObservation/code/@code and @codeSystem of a code with either missing are not carried", () => {
  assert.deepEqual(carried(CODE_SYSTEM, undefined, "cascade:testCode"), ["http://snomed.info/id/59573005"]);
  assert.deepEqual(carried(CODE_CODE, undefined, "cascade:testCode"), ["http://snomed.info/id/59573005"]);
});

test("ResultObservation/code/translation/@code in SNOMED CT is a testCode IRI", () => {
  assert.ok(version["cascade:testCode"].includes("http://snomed.info/id/59573005"));
});

test("ResultObservation/code/translation/@codeSystem other than LOINC or SNOMED CT is a testCodeInOtherSystem", () => {
  const other = converted(TRANSLATION_SYSTEM, CPT).version;
  assert.deepEqual(other["cascade:testCodeInOtherSystem"], ["59573005^^http://www.ama-assn.org/go/cpt"]);
});

test("ResultObservation/code/originalText that references the narrative is the testName", () => {
  assert.deepEqual(version["cascade:testName"], ["Potassium"]);
});

test("ResultObservation/code/originalText with its own text and no reference is the testName", () => {
  assert.deepEqual(convert(inlineText(CODE_TEXT, "Own text"), { at }).version["cascade:testName"], ["Own text"]);
});

test("ResultObservation/code/@displayName is the testName where originalText names none", () => {
  const unnamed = change(source, CODE_TEXT, undefined);
  assert.deepEqual(convert(unnamed, { at }).version["cascade:testName"], [DISPLAY_NAME]);
  assert.equal(convert(change(unnamed, CODE_NAME, undefined), { at }).version["cascade:testName"], undefined);
});

test("ResultObservation/text that references the narrative is the narrativeText", () => {
  assert.deepEqual(version["cascade:narrativeText"], ["Hemolyzed sample"]);
});

test("ResultObservation/text with its own text and no reference is the narrativeText", () => {
  const inline = convert(inlineText(TEXT, "Inline remark"), { at });
  assert.deepEqual(inline.version["cascade:narrativeText"], ["Inline remark"]);
});

test("ResultObservation/statusCode/@code completed is the workflowStatus final", () => {
  assert.deepEqual(version["cascade:workflowStatus"], ["final"]);
});

test("ResultObservation/statusCode/@code that the concept map does not hold is reported, not carried", () => {
  const unmapped = converted(STATUS, "weird");
  assert.equal(unmapped.version["cascade:workflowStatus"], undefined);
  assert.deepEqual(unmapped.notes[STATUS_NOTE], { "ccda:resultStatusNotMapped": "weird" });
});

test("IVL_TS/@value is the resultClinicallyRelevantTime", () => {
  const day = converted(TIME_VALUE, "20250701");
  assert.deepEqual(day.version["cascade:resultClinicallyRelevantTime"], ["2025-07-01^^xsd:date"]);
});

test("IVL_TS/low/@value is the time where the effectiveTime has no value", () => {
  const low = add(noTime, TIME, `<low value="20250101"/>`);
  assert.deepEqual(convert(low, { at }).version["cascade:resultClinicallyRelevantTime"], ["2025-01-01^^xsd:date"]);
});

test("IVL_TS/high/@value is the resultClinicallyRelevantEndTime, unless it is the low's", () => {
  const span = (high) => convert(add(noTime, TIME, `<low value="20250701"/><high value="${high}"/>`), { at }).version;
  assert.deepEqual(span("20250702")["cascade:resultClinicallyRelevantEndTime"], ["2025-07-02^^xsd:date"]);
  assert.deepEqual(span("20250702")["cascade:resultClinicallyRelevantTime"], ["2025-07-01^^xsd:date"]);
  assert.equal(span("20250701")["cascade:resultClinicallyRelevantEndTime"], undefined);
});

test("IVL_TS/high/@nullFlavor is why resultClinicallyRelevantEndTime is absent, the low staying the time", () => {
  const open = convert(add(noTime, TIME, `<low value="20250701"/><high nullFlavor="UNK"/>`), { at });
  assert.equal(open.version["cascade:resultClinicallyRelevantEndTime"], undefined);
  assert.deepEqual(open.absent["cascade:resultClinicallyRelevantEndTime"], "https://ns.cascadeprotocol.org/codes/nullflavor/UNK");
  assert.deepEqual(open.version["cascade:resultClinicallyRelevantTime"], ["2025-07-01^^xsd:date"]);
});

test("IVL_TS/high/@value that is the low's in other words is no resultClinicallyRelevantEndTime", () => {
  const same = (low, high) => convert(add(noTime, TIME, `<low value="${low}"/><high value="${high}"/>`), { at }).version;
  assert.equal(same("202507010900", "20250701090000")["cascade:resultClinicallyRelevantEndTime"], undefined);
  assert.deepEqual(same("20250701", "20250701090000")["cascade:resultClinicallyRelevantEndTime"], ["2025-07-01T09:00:00^^xsd:dateTime"]);
});

test("ResultObservation/value/@xsi:type PQ is a QuantityResultValue", () => {
  assert.deepEqual(version["cascade:resultValueKind"], ["cascade:QuantityResultValue"]);
});

test("ResultObservation/value/@xsi:type INT is a QuantityResultValue", () => {
  assert.deepEqual(carried(`${VALUE}/@xsi:type`, "INT", "cascade:resultValueKind"), ["cascade:QuantityResultValue"]);
});

test("ResultObservation/value/@value is the quantity's writtenValue and its decimalValue", () => {
  const quantity = nodeOf(convert(source, { at }), "cascade:resultQuantity");
  assert.deepEqual(quantity["cascade:writtenValue"], ["5.4"]);
  assert.deepEqual(quantity["cascade:decimalValue"], ["5.4^^xsd:decimal"]);
});

test("ResultObservation/value/@value in exponent form is written out as the decimalValue", () => {
  const quantity = nodeOf(converted(VALUE_AMOUNT, "6.2E3"), "cascade:resultQuantity");
  assert.deepEqual(quantity["cascade:decimalValue"], ["6200^^xsd:decimal"]);
});

test("ResultObservation/value/@unit is the quantity's ucumUnit", () => {
  assert.deepEqual(nodeOf(convert(source, { at }), "cascade:resultQuantity")["cascade:ucumUnit"], ["mmol/L"]);
  assert.equal(nodeOf(converted(VALUE_UNIT, undefined), "cascade:resultQuantity")["cascade:ucumUnit"], undefined);
});

test("ResultObservation/value/@value that is not a number is a TextResultValue, its unit text kept", () => {
  const text = converted(VALUE_AMOUNT, "abc").version;
  assert.deepEqual(text["cascade:resultValueKind"], ["cascade:TextResultValue"]);
  assert.deepEqual([text["cascade:resultValueText"], text["cascade:resultUnitText"]], [["abc"], ["mmol/L"]]);
});

test("ResultObservation/value/@value that is not a number is reported at the result, holding it", () => {
  assert.equal(converted(VALUE_AMOUNT, "abc").notes[""]["ccda:resultNumberRefused"], "abc");
  assert.equal(converted(VALUE_AMOUNT, "1E50").notes[""]["ccda:resultNumberRefused"], "1E50");
});

test("ResultObservation/referenceRange/observationRange/value/low/@value that is not a number is no node; reported", () => {
  const odd = converted(`${RANGE_LOW}/@value`, "abc");
  assert.equal(rangeOf(odd)["cascade:referenceRangeLow"], undefined);
  assert.equal(rangeOf(odd)["cascade:referenceRangeHigh"], undefined);
  assert.equal(odd.notes[""]["ccda:resultNumberRefused"], "abc");
});

test("ResultObservation/value/@value of a number beyond twenty digits of the point is a TextResultValue", () => {
  assert.deepEqual(carried(VALUE_AMOUNT, "1E50", "cascade:resultValueKind"), ["cascade:TextResultValue"]);
  assert.deepEqual(carried(VALUE_AMOUNT, "1E-50", "cascade:resultValueKind"), ["cascade:TextResultValue"]);
});

test("ResultObservation/value/@nullFlavor is the reason the value kind is absent", () => {
  const unknown = converted(VALUE_FLAVOR, "NI");
  assert.equal(unknown.absent["cascade:resultValueKind"], `${NULL_FLAVORS}/NI`);
  assert.equal(unknown.version["cascade:resultValueKind"], undefined);
});

test("ResultObservation/value/@nullFlavor that is no NullFlavor code is reported, not carried", () => {
  const odd = converted(VALUE_FLAVOR, "XX");
  assert.deepEqual(odd.notes[VALUE_FLAVOR_NOTE], { "ccda:nullFlavorNotListed": "XX" });
  assert.equal(odd.version["cascade:resultValueKind"], undefined);
});

test("ResultObservation/value of type ST is a TextResultValue with its text", () => {
  const text = withValue('<value xsi:type="ST">positive</value>').version;
  assert.deepEqual(text["cascade:resultValueKind"], ["cascade:TextResultValue"]);
  assert.deepEqual(text["cascade:resultValueText"], ["positive"]);
});

test("ResultObservation/value of a type no kind takes is reported, not carried", () => {
  const stamp = withValue('<value xsi:type="TS" value="20250701"/>');
  assert.equal(stamp.version["cascade:resultValueKind"], undefined);
  assert.deepEqual(stamp.notes[""]["ccda:resultValueNotCarried"], "TS");
});

test("ResultObservation/value/@code in SNOMED CT is a resultValueCode IRI of a CodedResultValue", () => {
  const negative = withValue(coded("")).version;
  assert.deepEqual(negative["cascade:resultValueKind"], ["cascade:CodedResultValue"]);
  assert.deepEqual(negative["cascade:resultValueCode"], [NEGATIVE]);
});

test("ResultObservation/value/@codeSystem other than SNOMED CT or LOINC is reported, not carried", () => {
  const other = withValue(`<value xsi:type="CD" code="X" codeSystem="${CPT}"/>`);
  assert.equal(other.version["cascade:resultValueCode"], undefined);
  assert.deepEqual(other.notes[""]["ccda:resultValueCodeNotCarried"], "X");
});

test("ResultObservation/value coded in SNOMED CT with a code of spaces and no name is reported, not carried", () => {
  const blank = withValue(`<value xsi:type="CD" code=" " codeSystem="${SNOMED}"/>`);
  assert.equal(blank.version["cascade:resultValueCode"], undefined);
  assert.deepEqual(blank.notes[""]["ccda:resultValueNotCarried"], "CD");
});

test("ResultObservation/value/translation/@code in LOINC is a resultValueCode IRI", () => {
  const negative = withValue(coded(`<translation code="LA6577-6" codeSystem="${LOINC}"/>`)).version;
  assert.deepEqual(negative["cascade:resultValueCode"], ["http://loinc.org/rdf/LA6577-6", NEGATIVE]);
});

test("ResultObservation/value/translation/@codeSystem other than SNOMED CT or LOINC is not carried", () => {
  const other = withValue(coded(`<translation code="Z" codeSystem="${CPT}"/>`));
  assert.deepEqual(other.version["cascade:resultValueCode"], [NEGATIVE]);
  assert.deepEqual(other.notes[""]["ccda:resultValueCodeNotCarried"], "Z");
});

test("ResultObservation/value/@displayName is the resultValueText of a coded value", () => {
  assert.deepEqual(withValue(coded("")).version["cascade:resultValueText"], ["Negative"]);
});

test("ResultObservation/value/originalText that references the narrative is the resultValueText", () => {
  const referenced = withValue(coded('<originalText><reference value="#testName1"/></originalText>'));
  assert.deepEqual(referenced.version["cascade:resultValueText"], ["Potassium"]);
});

test(
  "ResultObservation/value/originalText/reference/@value naming no narrative falls through to the displayName",
  () => {
    const missing = withValue(coded('<originalText><reference value="#nowhere"/></originalText>'));
    assert.deepEqual(missing.version["cascade:resultValueText"], ["Negative"]);
  },
);

test("ResultObservation/value/originalText with its own text is the resultValueText", () => {
  const written = withValue(coded("<originalText>Detected</originalText>"));
  assert.deepEqual(written.version["cascade:resultValueText"], ["Detected"]);
});

test("ResultObservation/value/numerator/@value is the resultRatioNumerator's writtenValue", () => {
  const ratio = withValue(RATIO);
  assert.deepEqual(ratio.version["cascade:resultValueKind"], ["cascade:RatioResultValue"]);
  assert.deepEqual(nodeOf(ratio, "cascade:resultRatioNumerator")["cascade:writtenValue"], ["1"]);
});

test("ResultObservation/value/numerator/@unit is the resultRatioNumerator's ucumUnit", () => {
  assert.deepEqual(nodeOf(withValue(RATIO), "cascade:resultRatioNumerator")["cascade:ucumUnit"], ["mg"]);
});

test("ResultObservation/value/denominator/@value is the resultRatioDenominator's writtenValue", () => {
  assert.deepEqual(nodeOf(withValue(RATIO), "cascade:resultRatioDenominator")["cascade:writtenValue"], ["64"]);
});

test("ResultObservation/value/denominator/@unit is the resultRatioDenominator's ucumUnit", () => {
  assert.deepEqual(nodeOf(withValue(RATIO), "cascade:resultRatioDenominator")["cascade:ucumUnit"], ["L"]);
});

test("ResultObservation/value/low/@value of a two-bound IVL_PQ is a RangeResultValue's resultValueRangeLow", () => {
  const range = withValue(INTERVAL);
  assert.deepEqual(range.version["cascade:resultValueKind"], ["cascade:RangeResultValue"]);
  assert.deepEqual(nodeOf(range, "cascade:resultValueRangeLow")["cascade:writtenValue"], ["1"]);
});

test("ResultObservation/value/low/@unit is the resultValueRangeLow's ucumUnit", () => {
  assert.deepEqual(nodeOf(withValue(INTERVAL), "cascade:resultValueRangeLow")["cascade:ucumUnit"], ["mg"]);
});

test("ResultObservation/value/high/@value of a two-bound IVL_PQ is the resultValueRangeHigh", () => {
  assert.deepEqual(nodeOf(withValue(INTERVAL), "cascade:resultValueRangeHigh")["cascade:writtenValue"], ["5"]);
});

test("ResultObservation/value/high/@unit is the resultValueRangeHigh's ucumUnit", () => {
  assert.deepEqual(nodeOf(withValue(INTERVAL), "cascade:resultValueRangeHigh")["cascade:ucumUnit"], ["mg"]);
});

test("ResultObservation/value/low/@inclusive false, two bounds, is a TextResultValue; the bound reported", () => {
  const open = convert(add(noValue, at, INTERVAL.replace('<low ', '<low inclusive="false" ')), { at });
  assert.deepEqual(kindAndText(open), [AS_TEXT, ["1-5 mg"]]);
  assert.deepEqual(open.notes[""]["ccda:resultBoundNotInclusive"], "1");
});

test("ResultObservation/value/high/@inclusive false, two bounds, is a TextResultValue; the bound reported", () => {
  const open = convert(add(noValue, at, INTERVAL.replace('<high ', '<high inclusive="false" ')), { at });
  assert.deepEqual(kindAndText(open), [AS_TEXT, ["1-5 mg"]]);
  assert.deepEqual(open.notes[""]["ccda:resultBoundNotInclusive"], "5");
});

test("ResultObservation/value/high/@inclusive false on a one-bound IVL_PQ is a quantity with the comparator <", () => {
  const below = node(withValue('<value xsi:type="IVL_PQ"><high value="1" unit="mg" inclusive="false"/></value>'));
  assert.deepEqual(below["cascade:quantityComparator"], ["<"]);
});

test("ResultObservation/value/low/@value of a one-bound IVL_PQ is a quantity with the comparator >=", () => {
  const above = node(withValue('<value xsi:type="IVL_PQ"><low value="1" unit="mg"/></value>'));
  assert.deepEqual(above["cascade:quantityComparator"], [">="]);
});

test("ResultObservation/interpretationCode/@code in HL7 flags is a resultInterpretationCode IRI", () => {
  assert.ok(version["cascade:resultInterpretationCode"].includes(`${FLAGS}/H`));
});

test("ResultObservation/interpretationCode/translation/@code is also a resultInterpretationCode IRI", () => {
  assert.ok(version["cascade:resultInterpretationCode"].includes(`${FLAGS}/HH`));
  assert.deepEqual(carried(FLAG_TRANSLATION, undefined, "cascade:resultInterpretationCode"), [`${FLAGS}/H`]);
});

test("ResultObservation/interpretationCode/@codeSystem other than HL7 ObservationInterpretation is not carried", () => {
  const other = converted(FLAG_SYSTEM, LOINC);
  assert.deepEqual(other.version["cascade:resultInterpretationCode"], [`${FLAGS}/HH`]);
  assert.deepEqual(other.notes[""]["ccda:codeNotCarried"], LOINC);
});

test(
  "ResultObservation/interpretationCode/translation/@codeSystem other than HL7 flags is not carried",
  () => {
    const other = converted(`${FLAG_TRANSLATION}/@codeSystem`, LOINC);
    assert.deepEqual(other.version["cascade:resultInterpretationCode"], [`${FLAGS}/H`]);
  },
);

test("ResultObservation/referenceRange/observationRange is a ReferenceRange node under referenceRange, not a fact of the version", () => {
  const range = rangeOf(convert(source, { at }));
  assert.equal(range["rdf:type"], undefined);
  for (const term of ["referenceRangeText", "referenceRangeLow", "referenceRangeHigh"]) {
    assert.equal(version[`cascade:${term}`], undefined, `${term} is a term of the range, not of the version`);
  }
});

test("ResultObservation/referenceRange/observationRange/text with a reference is the referenceRangeText", () => {
  assert.deepEqual(rangeOf(convert(source, { at }))["cascade:referenceRangeText"], ["3.5 to 5.1"]);
});

test("ResultObservation/referenceRange/observationRange/text with its own text is the referenceRangeText", () => {
  const written = convert(inlineText(RANGE_TEXT, "normal"), { at });
  assert.deepEqual(rangeOf(written)["cascade:referenceRangeText"], ["normal"]);
});

test("ResultObservation/referenceRange/observationRange/value with no text is written as its bounds", () => {
  const bounds = rangeOf(convert(noRangeText, { at }))["cascade:referenceRangeText"];
  assert.deepEqual(bounds, ["3.5-5.1 mmol/L"]);
});

test("ResultObservation/referenceRange/observationRange/value/low/@value is the referenceRangeLow", () => {
  const made = convert(source, { at });
  const low = boundOf(made, rangeOf(made), "cascade:referenceRangeLow");
  assert.deepEqual([low["cascade:writtenValue"], low["cascade:ucumUnit"]], [["3.5"], ["mmol/L"]]);
  assert.deepEqual(low["cascade:decimalValue"], ["3.5^^xsd:decimal"]);
  assert.equal(low["cascade:quantityComparator"], undefined);
});

test("ResultObservation/referenceRange/observationRange/value/high/@value is the referenceRangeHigh", () => {
  const made = convert(source, { at });
  const high = boundOf(made, rangeOf(made), "cascade:referenceRangeHigh");
  assert.deepEqual([high["cascade:writtenValue"], high["cascade:ucumUnit"]], [["5.1"], ["mmol/L"]]);
});

test("ResultObservation/referenceRange/observationRange/value/low/@unit is the referenceRangeLow's ucumUnit", () => {
  const made = converted(`${RANGE_LOW}/@unit`, undefined);
  assert.equal(boundOf(made, rangeOf(made), "cascade:referenceRangeLow")["cascade:ucumUnit"], undefined);
  const blank = converted(`${RANGE_LOW}/@unit`, " ");
  assert.equal(boundOf(blank, rangeOf(blank), "cascade:referenceRangeLow")["cascade:ucumUnit"], undefined);
});

test("ResultObservation/referenceRange/observationRange/value/high/@unit is the referenceRangeHigh's ucumUnit", () => {
  const made = converted(`${RANGE_HIGH}/@unit`, undefined);
  assert.equal(boundOf(made, rangeOf(made), "cascade:referenceRangeHigh")["cascade:ucumUnit"], undefined);
});

test("ResultObservation/referenceRange/observationRange/value/low/@inclusive false is neither bound of its range; bound reported", () => {
  const open = converted(`${RANGE_LOW}/@inclusive`, "false");
  const range = rangeOf(open);
  assert.equal(range["cascade:referenceRangeLow"], undefined);
  assert.equal(range["cascade:referenceRangeHigh"], undefined);
  assert.deepEqual(range["cascade:referenceRangeText"], ["3.5 to 5.1"]);
  assert.deepEqual(open.notes[""]["ccda:resultBoundNotInclusive"], "3.5");
});

test("ResultObservation/referenceRange/observationRange/value/high/@inclusive false is neither bound of its range; bound reported", () => {
  const open = converted(`${RANGE_HIGH}/@inclusive`, "false");
  assert.equal(rangeOf(open)["cascade:referenceRangeLow"], undefined);
  assert.equal(rangeOf(open)["cascade:referenceRangeHigh"], undefined);
  assert.deepEqual(open.notes[""]["ccda:resultBoundNotInclusive"], "5.1");
});

test("ResultObservation/referenceRange/observationRange/interpretationCode/@code is the referenceRangeTypeCode, the source's own", () => {
  assert.deepEqual(rangeOf(convert(source, { at }))["cascade:referenceRangeTypeCode"], [`${FLAGS}/N`]);
  const critical = converted(`${RANGE_TYPE}/@code`, "HH");
  assert.deepEqual(rangeOf(critical)["cascade:referenceRangeTypeCode"], [`${FLAGS}/HH`]);
});

test("ResultObservation/referenceRange/observationRange with no interpretationCode has no type term", () => {
  const untyped = rangeOf(converted(RANGE_TYPE, undefined));
  for (const term of ["TypeCode", "TypeCodeInOtherSystem", "TypeText"]) {
    assert.equal(untyped[`cascade:referenceRange${term}`], undefined);
  }
  assert.deepEqual(untyped["cascade:referenceRangeText"], ["3.5 to 5.1"]);
});

test("ResultObservation/referenceRange/observationRange/interpretationCode/translation/@code is also a referenceRangeTypeCode", () => {
  const translated = convert(add(source, RANGE_TYPE, '<translation code="HH" codeSystem="2.16.840.1.113883.5.83"/>'), { at });
  assert.deepEqual(rangeOf(translated)["cascade:referenceRangeTypeCode"], [`${FLAGS}/HH`, `${FLAGS}/N`]);
});

test("ResultObservation/referenceRange/observationRange/interpretationCode/@codeSystem with no IRI form is a referenceRangeTypeCodeInOtherSystem", () => {
  const local = converted(`${RANGE_TYPE}/@codeSystem`, ICD10_PCS);
  assert.deepEqual(rangeOf(local)["cascade:referenceRangeTypeCodeInOtherSystem"], ["N^^http://www.cms.gov/Medicare/Coding/ICD10"]);
  assert.equal(rangeOf(local)["cascade:referenceRangeTypeCode"], undefined);
});

// A range whose stated type cannot be carried is no node, and is reported once at the range: with no type it would read
// as the normal range.
const REFUSED = "ccda:referenceRangeTypeNotCarried";
const RANGE_NOTE = "referenceRange/observationRange";
const refusedWhole = (made, stated) => {
  assert.equal(made.version["cascade:referenceRange"], undefined);
  assert.deepEqual(made.notes[RANGE_NOTE], { [REFUSED]: stated });
  assert.equal(made.notes[""]?.["ccda:codeNotCarried"], undefined);
  assert.equal(made.notes[""]?.["ccda:codeSystemNotMapped"], undefined);
};

test("ResultObservation/referenceRange/observationRange/interpretationCode/@codeSystem of a system the row does not list is no range; reported once", () => {
  refusedWhole(converted(`${RANGE_TYPE}/@codeSystem`, "2.16.840.1.113883.6.88"), "N");
});

test("ResultObservation/referenceRange/observationRange/interpretationCode/@code of spaces is no range; reported once", () => {
  refusedWhole(converted(`${RANGE_TYPE}/@code`, "  "), "  ");
});

test("ResultObservation/referenceRange/observationRange/interpretationCode/@nullFlavor with no code is no range; reported once", () => {
  const flavored = add(change(source, RANGE_TYPE, undefined), RANGE, '<interpretationCode nullFlavor="NI"/>');
  refusedWhole(convert(flavored, { at }), "NI");
});

test("ResultObservation/referenceRange/observationRange/interpretationCode/@displayName with no code is no range; reported once", () => {
  const named = change(change(source, `${RANGE_TYPE}/@code`, undefined), `${RANGE_TYPE}/@displayName`, "High");
  const made = convert(named, { at });
  assert.equal(made.version["cascade:referenceRange"], undefined);
  assert.equal(Object.keys(made.notes[RANGE_NOTE])[0], REFUSED);
});

test("ResultObservation/referenceRange/observationRange/interpretationCode/translation carries the type where the code itself is in a system the row does not list", () => {
  const translated = add(change(source, `${RANGE_TYPE}/@codeSystem`, "2.16.840.1.113883.6.88"), RANGE_TYPE,
    '<translation code="HH" codeSystem="2.16.840.1.113883.5.83"/>');
  const made = convert(translated, { at });
  assert.deepEqual(rangeOf(made)["cascade:referenceRangeTypeCode"], [`${FLAGS}/HH`]);
  assert.equal(made.notes[RANGE_NOTE], undefined);
  assert.ok("ccda:codeSystemNotMapped" in (made.notes[""] ?? {}), "the own code is still reported");
});

test("ResultObservation/referenceRange/observationRange/interpretationCode/translation is no range where none of the codings is carried", () => {
  const translated = add(change(source, `${RANGE_TYPE}/@codeSystem`, "2.16.840.1.113883.6.88"), RANGE_TYPE,
    '<translation code="N" codeSystem="2.16.840.1.113883.6.88"/>');
  const made = convert(translated, { at });
  assert.equal(made.version["cascade:referenceRange"], undefined);
  assert.deepEqual(Object.keys(made.notes[RANGE_NOTE]), [REFUSED]);
});

test("ResultObservation/referenceRange/observationRange/interpretationCode/translation with no code or no code system is reported", () => {
  const noCode = convert(add(source, RANGE_TYPE, '<translation codeSystem="2.16.840.1.113883.5.83"/>'), { at });
  assert.ok("ccda:codeNotCarried" in noCode.notes[""], "no code");
  const noSystem = convert(add(source, RANGE_TYPE, '<translation code="HH"/>'), { at });
  assert.equal(noSystem.notes[""]["ccda:codeSystemNotMapped"], "HH");
  assert.deepEqual(rangeOf(noSystem)["cascade:referenceRangeTypeCode"], [`${FLAGS}/N`]);
});

// A range's value that is no interval: its text where the range has none of its own, else reported at the value.
const VALUE_GAP = "ccda:referenceRangeValueNotCarried";
const stRange = (...extra) =>
  add(change(change(change(source, RANGE_VALUE, undefined), RANGE_TEXT, undefined), RANGE_TYPE, undefined), RANGE,
    `<value xsi:type="ST">negative</value>${extra.join("")}`);

test("ResultObservation/referenceRange/observationRange/value of an ST alone is the referenceRangeText", () => {
  const made = convert(stRange(), { at });
  assert.deepEqual(rangeOf(made)["cascade:referenceRangeText"], ["negative"]);
  assert.equal(made.notes[`${RANGE_NOTE}/value`], undefined);
});

test("ResultObservation/referenceRange/observationRange/value of an ST with an interpretationCode is a typed range with that text", () => {
  const made = convert(stRange('<interpretationCode code="H" codeSystem="2.16.840.1.113883.5.83"/>'), { at });
  assert.deepEqual(rangeOf(made)["cascade:referenceRangeText"], ["negative"]);
  assert.deepEqual(rangeOf(made)["cascade:referenceRangeTypeCode"], [`${FLAGS}/H`]);
});

test("ResultObservation/referenceRange/observationRange/value of an ST beside a text of the range keeps the text and is reported at the value", () => {
  const made = convert(stRange("<text>by strip</text>"), { at });
  assert.deepEqual(rangeOf(made)["cascade:referenceRangeText"], ["by strip"]);
  assert.deepEqual(made.notes[`${RANGE_NOTE}/value`], { [VALUE_GAP]: "negative" });
});

test("ResultObservation/referenceRange/observationRange/value of a plain quantity is reported at the value, holding its type", () => {
  const plain = add(change(change(noRangeText, RANGE_VALUE, undefined), RANGE_TYPE, undefined), RANGE, '<value xsi:type="PQ" value="5" unit="mmol/L"/>');
  const made = convert(plain, { at });
  assert.equal(made.version["cascade:referenceRange"], undefined);
  assert.deepEqual(made.notes[`${RANGE_NOTE}/value`], { [VALUE_GAP]: "PQ" });
});

test("ResultObservation/referenceRange/observationRange/interpretationCode not carried leaves the other ranges, and reports the one", () => {
  const unlisted = CRITICAL.replace('codeSystem="2.16.840.1.113883.5.83"', 'codeSystem="2.16.840.1.113883.6.88"');
  const made = convert(add(source, at, unlisted), { at });
  assert.equal(rangesOf(made).length, 1);
  assert.deepEqual(rangeOf(made)["cascade:referenceRangeTypeCode"], [`${FLAGS}/N`]);
  assert.deepEqual(made.notes["referenceRange[2]/observationRange"], { [REFUSED]: "HH" });
});

test("ResultObservation/referenceRange/observationRange/interpretationCode/originalText carries a type its code does not", () => {
  const flavored = add(change(source, RANGE_TYPE, undefined), RANGE, '<interpretationCode nullFlavor="OTH"><originalText>critical</originalText></interpretationCode>');
  const made = convert(flavored, { at });
  assert.deepEqual(rangeOf(made)["cascade:referenceRangeTypeText"], ["critical"]);
  assert.equal(made.notes[RANGE_NOTE], undefined);
});

test("ResultObservation/referenceRange/observationRange/value/low with a unit and no number is reported at the bound; neither bound is carried", () => {
  const made = converted(`${RANGE_LOW}/@value`, undefined);
  const range = rangeOf(made);
  assert.equal(range["cascade:referenceRangeLow"], undefined);
  assert.equal(range["cascade:referenceRangeHigh"], undefined);
  assert.deepEqual(range["cascade:referenceRangeText"], ["3.5 to 5.1"]);
  assert.deepEqual(made.notes[`${RANGE_NOTE}/value/low`], { "ccda:referenceRangeBoundNoNumber": "mmol/L" });
});

test("ResultObservation/referenceRange/observationRange/value/high with a unit and no number makes no text of the other bound", () => {
  const made = convert(change(noRangeText, `${RANGE_HIGH}/@value`, undefined), { at });
  const range = rangeOf(made);
  assert.equal(range["cascade:referenceRangeText"], undefined);
  assert.equal(range["cascade:referenceRangeLow"], undefined);
  assert.deepEqual(made.notes[`${RANGE_NOTE}/value/high`], { "ccda:referenceRangeBoundNoNumber": "mmol/L" });
  assert.deepEqual(range["cascade:referenceRangeTypeCode"], [`${FLAGS}/N`]);
});

test("ResultObservation/referenceRange/observationRange/value/low/@inclusive false makes no text of the bounds, the flag being uncarried", () => {
  const made = convert(change(noRangeText, `${RANGE_LOW}/@inclusive`, "false"), { at });
  const range = rangeOf(made);
  assert.equal(range["cascade:referenceRangeText"], undefined);
  assert.equal(range["cascade:referenceRangeLow"], undefined);
  assert.deepEqual(made.notes[""]["ccda:resultBoundNotInclusive"], "3.5");
});

test("ResultObservation/referenceRange/observationRange/interpretationCode/originalText is the referenceRangeTypeText", () => {
  const own = add(source, RANGE_TYPE, "<originalText>critically high</originalText>");
  assert.deepEqual(rangeOf(convert(own, { at }))["cascade:referenceRangeTypeText"], ["critically high"]);
  const referenced = add(source, RANGE_TYPE, '<originalText><reference value="#range1"/></originalText>');
  assert.deepEqual(rangeOf(convert(referenced, { at }))["cascade:referenceRangeTypeText"], ["3.5 to 5.1"]);
  const empty = add(source, RANGE_TYPE, "<originalText>   </originalText>");
  assert.equal(rangeOf(convert(empty, { at }))["cascade:referenceRangeTypeText"], undefined);
});

test("ResultObservation/referenceRange of two is two typed ranges, each with its own bounds and none left out", () => {
  const made = convert(withCritical, { at });
  const [critical, normal] = rangesOf(made).sort((a, b) =>
    String(a["cascade:referenceRangeTypeCode"]).localeCompare(String(b["cascade:referenceRangeTypeCode"])),
  );
  assert.deepEqual(normal["cascade:referenceRangeTypeCode"], [`${FLAGS}/N`]);
  assert.deepEqual(critical["cascade:referenceRangeTypeCode"], [`${FLAGS}/HH`]);
  assert.deepEqual(critical["cascade:referenceRangeText"], ["critical above 6.0"]);
  assert.deepEqual(boundOf(made, critical, "cascade:referenceRangeLow")["cascade:writtenValue"], ["6.0"]);
  assert.equal(critical["cascade:referenceRangeHigh"], undefined);
  assert.deepEqual(boundOf(made, normal, "cascade:referenceRangeHigh")["cascade:writtenValue"], ["5.1"]);
  assert.equal(made.notes[""]?.["ccda:referenceRangeNotCarried"], undefined);
});

test("ResultObservation/referenceRange of one interpreted H is a range of that type, the only fact of it, and no normal range", () => {
  const lone = converted(`${RANGE_TYPE}/@code`, "H");
  const range = rangeOf(lone);
  assert.deepEqual(range["cascade:referenceRangeTypeCode"], [`${FLAGS}/H`]);
  assert.equal(lone.version["cascade:referenceRangeText"], undefined);
  assert.equal(lone.version["cascade:referenceRangeHigh"], undefined);
});

test("ResultObservation/referenceRange of two that say the same in every value is one node, with no report", () => {
  const twice = convert(add(source, at, `<referenceRange>${/<observationRange>[\s\S]*<\/observationRange>/.exec(source)[0]}</referenceRange>`), { at });
  assert.equal(rangesOf(twice).length, 1);
  assert.deepEqual(twice.notes[""] ?? {}, {});
});

test("ResultObservation/referenceRange of two that differ in a bound's unit only are two nodes", () => {
  const unitless = add(source, at, `<referenceRange><observationRange><value xsi:type="IVL_PQ"><low value="3.5"/><high value="5.1"/></value><interpretationCode code="N" codeSystem="2.16.840.1.113883.5.83"/></observationRange></referenceRange>`);
  assert.equal(rangesOf(convert(unitless, { at })).length, 2);
});

test("ResultObservation/referenceRange/observationRange that states nothing carried is no node", () => {
  const empty = add(change(source, `${at}/referenceRange`, undefined), at, "<referenceRange><observationRange/></referenceRange>");
  assert.equal(convert(empty, { at }).version["cascade:referenceRange"], undefined);
  const flavored = add(change(source, `${at}/referenceRange`, undefined), at, '<referenceRange nullFlavor="NA"/>');
  assert.equal(convert(flavored, { at }).version["cascade:referenceRange"], undefined);
});

test("ResultObservation/referenceRange/observationRange/code is listed by name as not carried", () => {
  const left = notCarried(add(source, RANGE, '<code nullFlavor="NA"/>'));
  assert.equal(left["result/referenceRange/observationRange/code"]?.count, 1);
});

// What the adapter does besides:

test("a second value of a result is reported, not carried", () => {
  const twice = convert(add(source, at, '<value xsi:type="ST">second</value>'), { at });
  assert.deepEqual(twice.notes[""]["ccda:onlyFirstCarried"], "value");
});

test("an id of a result with a root and no extension is the root's urn:oid: IRI typed urn:ietf:rfc:3986", () => {
  const rooted = convert(add(source, at, '<id root="2.16.840.1.113883.19.5.99999.7"/>'), { at });
  assert.ok(rooted.version["dct:identifier"].includes("urn:oid:2.16.840.1.113883.19.5.99999.7^^urn:ietf:rfc:3986"));
});

test("an id of a result with a UUID root is its urn:uuid: IRI in lower case", () => {
  const uuid = convert(add(source, at, `<id root="${UUID}"/>`), { at });
  assert.ok(uuid.version["dct:identifier"].includes(`urn:uuid:${UUID.toLowerCase()}^^urn:ietf:rfc:3986`));
});

test("an id of a result whose root is neither an OID nor a UUID names no identifier", () => {
  const odd = convert(add(source, at, '<id root="not-an-oid" extension="X-1"/>'), { at });
  assert.deepEqual(odd.version["dct:identifier"], [`result-1^^urn:oid:${SOURCE_ID}`]);
});

test("a result code in SNOMED CT is a testCode IRI under SNOMED CT's stem", () => {
  assert.ok(carried(CODE_SYSTEM, SNOMED, "cascade:testCode").includes("http://snomed.info/id/2823-3"));
});

test("a result interpretationCode with a nullFlavor and no code is carried as nothing and is no finding", () => {
  const noCode = change(change(source, FLAG_TRANSLATION, undefined), `${FLAG}/@code`, undefined);
  const flagless = change(noCode, `${FLAG}/@nullFlavor`, "NI");
  assert.equal(convert(flagless, { at }).version["cascade:resultInterpretationCode"], undefined);
});

test("a result flag in another system, with no translation, is reported, not carried", () => {
  const alone = change(change(source, FLAG_TRANSLATION, undefined), FLAG_SYSTEM, "2.16.840.1.113883.12.78");
  assert.equal(convert(alone, { at }).version["cascade:resultInterpretationCode"], undefined);
});

test("ResultObservation/value/numerator/@value that is not a number is a TextResultValue", () => {
  const text = withValue(RATIO.replace('numerator value="1"', 'numerator value="abc"'));
  assert.deepEqual(kindAndText(text), [AS_TEXT, ["abc:64"]]);
});

test("ResultObservation/value/denominator/@value that is not a number is a TextResultValue", () => {
  const text = withValue(RATIO.replace('denominator value="64"', 'denominator value="abc"'));
  assert.deepEqual(kindAndText(text), [AS_TEXT, ["1:abc"]]);
});

test("ResultObservation/value/low/@value that is not a number is a TextResultValue", () => {
  const text = withValue(INTERVAL.replace('low value="1"', 'low value="abc"'));
  assert.deepEqual(kindAndText(text), [AS_TEXT, ["abc-5 mg"]]);
});

test("ResultObservation/value/high/@value that is not a number is a TextResultValue", () => {
  const text = withValue(INTERVAL.replace('high value="5"', 'high value="abc"'));
  assert.deepEqual(kindAndText(text), [AS_TEXT, ["1-abc mg"]]);
});

test("a reference range with a low bound only is written >= the bound with its unit", () => {
  const above = convert(change(noRangeText, RANGE_HIGH, undefined), { at });
  assert.deepEqual(rangeOf(above)["cascade:referenceRangeText"], [">=3.5 mmol/L"]);
});

test("a reference range with a high bound only is written <= the bound with its unit", () => {
  const below = convert(change(noRangeText, RANGE_LOW, undefined), { at });
  assert.deepEqual(rangeOf(below)["cascade:referenceRangeText"], ["<=5.1 mmol/L"]);
});

test("a result that has no id is named in part by its effectiveTime", () => {
  const withoutId = change(source, `${at}/id`, undefined);
  const later = change(withoutId, TIME_VALUE, "20250701083100+0000");
  assert.notEqual(convert(later, { at }).record.id, convert(withoutId, { at }).record.id);
});

test("a result that has no id is named by its code, code system, and value, unit, value code and value text", () => {
  const withoutId = change(source, `${at}/id`, undefined);
  const named = convert(withoutId, { at }).record.id;
  const nameWith = (path, value) => convert(change(withoutId, path, value), { at }).record.id;
  assert.notEqual(nameWith(CODE_CODE, "6298-4"), named, "code");
  assert.notEqual(nameWith(CODE_SYSTEM, SNOMED), named, "code system");
  assert.notEqual(nameWith(VALUE_AMOUNT, "5.5"), named, "value");
  assert.notEqual(nameWith(VALUE_UNIT, "mEq/L"), named, "unit");
  assert.notEqual(nameWith(`${VALUE}/@code`, "H"), named, "value code");
  assert.notEqual(nameWith(VALUE, "High"), named, "value text");
});

test("a result observation in a Results section of the template without entries required is a result", () => {
  const older = change(source, "//structuredBody/component/section/templateId/@root", "2.16.840.1.113883.10.20.22.2.3");
  assert.deepEqual(convert(older, { at }).record["rdf:type"], ["cascade:LaboratoryTestResult"]);
});

test("ResultObservation with a name only in a translation, under a nullFlavor, keeps it", () => {
  const named = change(source, CODE, undefined);
  const test = add(named, at, '<code nullFlavor="OTH"><translation displayName="Potassium"/></code>');
  assert.deepEqual(convert(test, { at }).version["cascade:testName"], ["Potassium"]);
});

test("ResultObservation/@negationInd true whose code names nothing the record writes makes no record, whatever its value", () => {
  const negated = add(change(change(noValue, CODE, undefined), `${at}/@negationInd`, "true"), at, coded(""));
  for (const code of [
    "",
    '<code nullFlavor="UNK"/>',
    '<code code="2823-3"/>',
    '<code code="UNK" codeSystem="2.16.840.1.113883.5.1008"/>',
  ]) {
    namesNothing(code ? add(negated, at, code) : negated, at);
  }
});

// CDA: negationInd "is a positive assertion that the Observation as a whole is negated". The value stays: it is what was
// not observed.
test("ResultObservation/@negationInd true is statedAbsent, with its value; anything else states none", () => {
  const denied = converted(`${at}/@negationInd`, "true").version;
  assert.deepEqual(denied["cascade:statedAbsent"], ["true^^xsd:boolean"]);
  assert.deepEqual(denied["cascade:resultValueKind"], version["cascade:resultValueKind"]);
  assert.equal(version["cascade:statedAbsent"], undefined);
  assert.equal(converted(`${at}/@negationInd`, "false").version["cascade:statedAbsent"], undefined);
});

test("a result that has no id is named by its negation, so a negated one and a positive one are two records", () => {
  const withoutId = change(source, `${at}/id`, undefined);
  const named = convert(withoutId, { at }).record.id;
  assert.notEqual(convert(change(withoutId, `${at}/@negationInd`, "true"), { at }).record.id, named);
  assert.equal(convert(change(withoutId, `${at}/@negationInd`, "false"), { at }).record.id, named);
});

// sdtc:precondition1 "allows the expression in a lab report that a reference range is conditional on some criterion such
// as patient sex or age (or a combination of criterion)". The criterion is who the range applies to; a range whose
// criterion cannot be carried is refused whole, never written as if it applied to everyone.
const CRITERION_GAP = "ccda:referenceRangeCriterionNotCarried";
const UCUM = "2.16.840.1.113883.6.8";
const GENDER = "2.16.840.1.113883.5.1";
const SEX = `<code code="46098-0" codeSystem="${LOINC}"/>`;
const AGE = `<code code="30525-0" codeSystem="${LOINC}"/>`;
const sexed = (code, system = SNOMED) => `<value xsi:type="CD" code="${code}" codeSystem="${system}"/>`;
const FEMALE = sexed("248152002");
const precondition = (inside, conjunction = "AND") => `<sdtc:precondition1><sdtc:conjunctionCode code="${conjunction}"/>` +
  `<sdtc:criterion1>${inside}</sdtc:criterion1></sdtc:precondition1>`;
const conditional = (...preconditions) => convert(preconditions.reduce((document, one) => add(document, RANGE, one), source), { at });
const appliesTo = (made) => {
  const range = rangeOf(made);
  return [range["cascade:referenceRangeAppliesToCode"], range["cascade:referenceRangeAppliesToCodeInOtherSystem"],
    range["cascade:referenceRangeAppliesToText"]];
};
const unconditional = (made, held) => {
  assert.equal(made.version["cascade:referenceRange"], undefined, held);
  assert.deepEqual(made.notes["referenceRange/observationRange"], { [CRITERION_GAP]: held });
};

test("ResultObservation/referenceRange/observationRange/sdtc:precondition1: a criterion's value code is who the range applies to", () => {
  const female = conditional(precondition(`${SEX}${FEMALE}`));
  assert.deepEqual(appliesTo(female), [["http://snomed.info/id/248152002"], undefined, undefined]);
  assert.deepEqual(rangeOf(female)["cascade:referenceRangeText"], rangeOf(convert(source, { at }))["cascade:referenceRangeText"]);
  const hl7 = conditional(precondition(`${SEX}${sexed("F", GENDER)}`));
  assert.deepEqual(appliesTo(hl7), [undefined, [`F^^urn:oid:${GENDER}`], undefined]);
});

test("sdtc:criterion1/text is referenceRangeAppliesToText, beside a code or alone", () => {
  const worded = conditional(precondition(`${SEX}<text>Females</text>${FEMALE}`));
  assert.deepEqual(appliesTo(worded), [["http://snomed.info/id/248152002"], undefined, ["Females"]]);
  assert.deepEqual(appliesTo(conditional(precondition("<text>Fasting</text>"))), [undefined, undefined, ["Fasting"]]);
});

test("two criteria joined by AND are both held, as FHIR's appliesTo joins them", () => {
  const both = conditional(precondition(`${SEX}${FEMALE}`), precondition(sexed("77386006")));
  assert.deepEqual(appliesTo(both)[0], ["http://snomed.info/id/248152002", "http://snomed.info/id/77386006"]);
});

test("a criterion joined by OR or XOR refuses the range: appliesTo is an AND", () => {
  for (const conjunction of ["OR", "XOR"]) {
    unconditional(conditional(precondition(`${SEX}${FEMALE}`), precondition(sexed("77386006"), conjunction)), conjunction);
  }
});

test("a criterion that names no one the range applies to refuses it: a code alone, a yes or a no, a number, no criterion", () => {
  unconditional(conditional(precondition(SEX)), "46098-0");
  unconditional(conditional(precondition(`${SEX}${sexed("373067005")}`)), "373067005");
  unconditional(conditional(precondition(`<text>Pregnant?</text>${sexed("LA32-8", LOINC)}`)), "LA32-8");
  const creatinine = `<code code="2160-0" codeSystem="${LOINC}"/><value xsi:type="IVL_PQ"><high value="2" unit="mg/dL"/></value>`;
  unconditional(conditional(precondition(creatinine)), "2160-0");
  unconditional(conditional('<sdtc:precondition1><sdtc:conjunctionCode code="AND"/></sdtc:precondition1>'), undefined);
});

test("a criterion on age is the range's age, a quantity with no comparator for each end it states", () => {
  const aged = conditional(precondition(`${AGE}<value xsi:type="IVL_PQ"><low value="18" unit="a"/><high value="65" unit="a"/></value>`));
  const range = rangeOf(aged);
  for (const [term, amount] of [["cascade:referenceRangeAgeLow", "18"], ["cascade:referenceRangeAgeHigh", "65"]]) {
    const bound = boundOf(aged, range, term);
    assert.deepEqual(bound["cascade:writtenValue"], [amount], term);
    assert.deepEqual(bound["cascade:ucumUnit"], ["a"], term);
    assert.equal(bound["cascade:comparator"], undefined, term);
  }
  assert.deepEqual(appliesTo(aged), [undefined, undefined, undefined]);
});

test("an age the age terms cannot hold refuses the range, with a text or without", () => {
  const age = (bound) => `<value xsi:type="IVL_PQ">${bound}</value>`;
  for (const bound of ['<low value="18" unit="a" inclusive="false"/>', '<low value="18" unit="mg"/>', '<low value="old" unit="a"/>', '<low value="18" unit="a"/><width value="5" unit="a"/>']) {
    unconditional(conditional(precondition(`${AGE}${age(bound)}`)), "30525-0");
    unconditional(conditional(precondition(`${AGE}<text>Age</text>${age(bound)}`)), "30525-0");
  }
});

test("a criterion with an age and a text carries both", () => {
  const made = conditional(precondition(`${AGE}<text>Adults, not pregnant</text><value xsi:type="IVL_PQ"><low value="18" unit="a"/></value>`));
  assert.deepEqual(boundOf(made, rangeOf(made), "cascade:referenceRangeAgeLow")["cascade:writtenValue"], ["18"]);
  assert.deepEqual(appliesTo(made)[2], ["Adults, not pregnant"]);
});

test("a criterion with a text and a value no term can hold refuses the range", () => {
  const creatinine = `<code code="2160-0" codeSystem="${LOINC}"/><text>Creatinine</text><value xsi:type="IVL_PQ"><high value="2" unit="mg/dL"/></value>`;
  unconditional(conditional(precondition(creatinine)), "2160-0");
  unconditional(conditional(precondition(`${SEX}<text>Sex</text><value xsi:type="CD" nullFlavor="UNK"/>`)), "46098-0");
});

test("more than one criterion with no conjunctionCode, or a nullFlavor one, refuses the range", () => {
  const joined = (conjunction, value) => `<sdtc:precondition1>${conjunction}<sdtc:criterion1>${SEX}${value}</sdtc:criterion1></sdtc:precondition1>`;
  const both = (conjunction) => conditional(joined(conjunction, FEMALE), joined(conjunction, sexed("77386006")));
  unconditional(both(""), undefined);
  unconditional(both('<sdtc:conjunctionCode nullFlavor="OTH"/>'), "OTH");
  assert.deepEqual(appliesTo(conditional(joined("", FEMALE)))[0], ["http://snomed.info/id/248152002"]);
});

test("ResultObservation/@negationInd true that names no test and no value makes no record and is reported at the entry", () => {
  const flavored = add(add(change(change(change(source, `${at}/@negationInd`, "true"), CODE, undefined), VALUE, undefined),
    at, '<code nullFlavor="UNK"/>'), at, '<value xsi:type="PQ" nullFlavor="UNK"/>');
  namesNothing(flavored, at);
});

