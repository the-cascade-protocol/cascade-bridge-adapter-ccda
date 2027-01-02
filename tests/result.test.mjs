// How each field of a C-CDA result is carried: a test for each field that a result
// observation reaches, its name starting with the field's place. tests/result.xml is converted once; a test that needs the
// document to differ converts a copy with one place changed. Places are XPath, as `change` and `add` of
// small-tests.mjs take them, and a note's place is written relative to the result ("statusCode/@code").
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { add, audit, change, convert, namesNothing, notCarried, reported } from "./small-tests.mjs";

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
const SNOMED_IRI = "http://snomed.info/id/";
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

test("ResultObservation = 2.16.840.1.113883.10.20.22.4.2: with no sdtc:category it is an observation of no category", () => {
  assert.deepEqual(record["rdf:type"], ["cascade:Observation"]);
  assert.equal(version["cascade:observationCategory"], undefined);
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

test("ResultObservation/code/@code of a source's own system that is spelled as a NullFlavor is the test's code: NA is sodium", () => {
  const own = change(change(source, `${CODE}/@code`, "NA"), `${CODE}/@codeSystem`, "1.2.840.114350.1.13.5.7");
  const read = convert(change(own, `${CODE}/@displayName`, "Sodium"), { at });
  assert.deepEqual(read.version["cascade:testCodeInOtherSystem"], ["NA^^urn:oid:1.2.840.114350.1.13.5.7"]);
  assert.equal(read.absent["cascade:testCode"], undefined);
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
  const money = withValue('<value xsi:type="MO" value="3" currency="USD"/>');
  assert.equal(money.version["cascade:resultValueKind"], undefined);
  assert.deepEqual(money.notes[""]["ccda:resultValueNotCarried"], "MO");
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

// CDA's datatypes-base: an originalText is "the text or phrase used as the basis for the coding", a displayName "a name or
// title for the code, under which the sending system shows the code value to its users".
const flagged = (...flags) => {
  const fragment = (flag) => add(change(source, FLAG, undefined), at, flag);
  const [first, ...more] = flags;
  return convert(more.reduce((made, flag) => add(made, at, flag), fragment(first)), { at });
};
const wordsOf = (...flags) => flagged(...flags).version["cascade:resultInterpretationText"];
const HL7_FLAG = 'codeSystem="2.16.840.1.113883.5.83"';
const LOCAL_FLAG = 'codeSystem="1.2.840.114350.1.13.5.7"';

test("ResultObservation/interpretationCode/originalText is the resultInterpretationText, and is no code", () => {
  const potassium = flagged('<interpretationCode nullFlavor="OTH"><originalText>Critical high</originalText></interpretationCode>');
  assert.deepEqual(potassium.version["cascade:resultInterpretationText"], ["Critical high"]);
  assert.equal(potassium.version["cascade:resultInterpretationCode"], undefined);
  // Words under a nullFlavor that says nothing is known are still the source's.
  assert.deepEqual(wordsOf('<interpretationCode nullFlavor="UNK"><originalText>\n  Extreme   High\n</originalText></interpretationCode>'), ["Extreme High"]);
});

test("ResultObservation/interpretationCode/originalText/reference is the passage of the narrative it names", () => {
  assert.deepEqual(wordsOf('<interpretationCode nullFlavor="OTH"><originalText><reference value="#comment1"/></originalText></interpretationCode>'), ["Hemolyzed sample"]);
  assert.equal(wordsOf('<interpretationCode nullFlavor="OTH"><originalText><reference value="#nowhere"/></originalText></interpretationCode>'), undefined);
});

test("ResultObservation/interpretationCode/@displayName of a code that is no flag of HL7's is the resultInterpretationText", () => {
  const local = `<interpretationCode code="CH" ${LOCAL_FLAG} displayName="Critical high"/>`;
  assert.deepEqual(wordsOf(local), ["Critical high"]);
  assert.equal(flagged(local).version["cascade:resultInterpretationCode"], undefined);
  assert.equal(notCarried(add(change(source, FLAG, undefined), at, local))["result/interpretationCode/@displayName"], undefined);
  // HL7's system has no code CH, so nothing but the words says what it means.
  assert.deepEqual(wordsOf(`<interpretationCode code="CH" ${HL7_FLAG} displayName="Critical high"/>`), ["Critical high"]);
});

// C-CDA on FHIR: a displayName "represents one of the display strings defined for that code by the code system".
test("ResultObservation/interpretationCode/@displayName that is no name of its HL7 code is the resultInterpretationText, beside the code", () => {
  const labelled = (code, label) => flagged(`<interpretationCode code="${code}" ${HL7_FLAG} displayName="${label}"/>`).version;
  const potassium = labelled("N", "Critical high");
  assert.deepEqual(potassium["cascade:resultInterpretationText"], ["Critical high"]);
  assert.deepEqual(potassium["cascade:resultInterpretationCode"], [`${FLAGS}/N`]);
  assert.deepEqual(labelled("HH", "high alert")["cascade:resultInterpretationText"], ["high alert"]);
  for (const [code, name] of [["N", "Normal"], ["HH", " critical  HIGH "], ["H", "h"]]) {
    assert.equal(labelled(code, name)["cascade:resultInterpretationText"], undefined, name);
  }
});

test("ResultObservation/interpretationCode with an originalText and a displayName that differ has both as its words, each once", () => {
  const both = (words, label) => wordsOf(`<interpretationCode code="N" ${HL7_FLAG} displayName="${label}"><originalText>${words}</originalText></interpretationCode>`);
  assert.deepEqual(both("See note", "Critical high"), ["Critical high", "See note"]);
  assert.deepEqual(both("Critical high", "CRITICAL HIGH"), ["Critical high"]);
});

test("ResultObservation/interpretationCode whose words are also the name of a nullFlavor, as Trace, has them as its words", () => {
  for (const words of ["Trace", "Not present"]) {
    assert.deepEqual(wordsOf(`<interpretationCode nullFlavor="OTH"><originalText>${words}</originalText></interpretationCode>`), [words]);
    assert.deepEqual(wordsOf(`<interpretationCode code="X" ${LOCAL_FLAG} displayName="${words}"/>`), [words]);
  }
});

test("ResultObservation/interpretationCode/translation/@displayName is words of the flag too, less those that repeat its code", () => {
  const beside = (code, words) => `<interpretationCode code="${code}" ${HL7_FLAG}><translation code="P" ${LOCAL_FLAG} displayName="${words}"/></interpretationCode>`;
  assert.deepEqual(wordsOf(beside("H", "Panic value")), ["Panic value"]);
  assert.deepEqual(wordsOf(beside("H", "Panic value").replace("><translation", "><originalText>See note</originalText><translation")), ["Panic value", "See note"]);
  assert.equal(wordsOf(beside("HH", "Critical High")), undefined);
});

test("ResultObservation/interpretationCode/originalText that only repeats a flag, by its code or HL7's name for it, is not written", () => {
  const beside = (code, words) => wordsOf(`<interpretationCode code="${code}" ${HL7_FLAG}><originalText>${words}</originalText></interpretationCode>`);
  assert.equal(beside("N", "Normal"), undefined);
  assert.equal(beside("H", " high "), undefined);
  assert.equal(beside("HH", "HH"), undefined);
  assert.deepEqual(beside("H", "Critical high"), ["Critical high"]);
  assert.deepEqual(beside("N", "Normal for age"), ["Normal for age"]);
});

test("ResultObservation/interpretationCode of several: each one's words are written, less those that repeat another's flag", () => {
  const text = (words) => `<interpretationCode nullFlavor="OTH"><originalText>${words}</originalText></interpretationCode>`;
  assert.deepEqual(wordsOf(text("Critical high"), text("Repeat in a week")), ["Critical high", "Repeat in a week"]);
  assert.deepEqual(wordsOf(`<interpretationCode code="H" ${HL7_FLAG}/>`, text("High"), text("Repeat in a week")), ["Repeat in a week"]);
});

test("ResultObservation/interpretationCode with no words has no resultInterpretationText", () => {
  assert.equal(version["cascade:resultInterpretationText"], undefined);
  for (const empty of ['<interpretationCode nullFlavor="NA"/>', "<interpretationCode/>", '<interpretationCode nullFlavor="UNK"><originalText> </originalText></interpretationCode>']) {
    assert.equal(wordsOf(empty), undefined, empty);
  }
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
  assert.deepEqual(convert(older, { at }).record["rdf:type"], ["cascade:Observation"]);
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
  assert.deepEqual(appliesTo(hl7), [undefined, ["F^^http://terminology.hl7.org/CodeSystem/v3-AdministrativeGender"], undefined]);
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


// The class of a result: laboratory only where sdtc:category, its own or its Result Organizer's, says so.
const ORGANIZER = "//entry/organizer";
const OBSERVATION_CATEGORY = "2.16.840.1.113883.4.642.1.1125";
const SERVICE_SECTION = "2.16.840.1.113883.18.29";
const SERVICE_SECTION_V2 = "2.16.840.1.113883.12.74";
const CATEGORY_SYSTEM = "http://terminology.hl7.org/CodeSystem/observation-category";
const SECTION_SYSTEM = "http://terminology.hl7.org/CodeSystem/v2-0074";
const CATEGORY_GAP = "ccda:observationCategoryNotCarried";
const LAB_GAP = "ccda:laboratoryCategoryNotCarried";
const category = (code, system = OBSERVATION_CATEGORY, inside = "") =>
  `<sdtc:category code="${code}" codeSystem="${system}">${inside}</sdtc:category>`;
const categorised = (...own) => convert(add(source, at, own.join("")), { at });
const sectioned = (section, ...own) =>
  add(add(source, ORGANIZER, category(section, SERVICE_SECTION)), at, own.join(""));
const classOf = (made) => made.record["rdf:type"];
const LAB = ["cascade:LaboratoryTestResult"];
const PLAIN = ["cascade:Observation"];

test("ResultObservation/sdtc:category laboratory makes a laboratory result, which states no observationCategory", () => {
  const made = categorised(category("laboratory"));
  assert.deepEqual(classOf(made), LAB);
  assert.equal(made.version["cascade:observationCategory"], undefined);
  assert.equal(made.notes[""]?.[LAB_GAP], undefined);
});

test("ResultObservation/sdtc:category/translation saying laboratory makes a laboratory result, and the code beside it is reported", () => {
  const made = categorised(category("imaging", OBSERVATION_CATEGORY, `<translation code="laboratory" codeSystem="${OBSERVATION_CATEGORY}"/>`));
  assert.deepEqual(classOf(made), LAB);
  assert.equal(made.version["cascade:observationCategory"], undefined);
  assert.equal(made.notes[""][LAB_GAP], "imaging");
});

test("ResultOrganizer/sdtc:category LAB makes its results laboratory results, by either OID of v2 table 0074", () => {
  for (const system of [SERVICE_SECTION, SERVICE_SECTION_V2]) {
    const document = add(source, ORGANIZER, category("LAB", system));
    const made = convert(document, { at });
    assert.deepEqual(classOf(made), LAB);
    assert.equal(made.version["cascade:observationCategory"], undefined);
    assert.deepEqual(convert(document, { at: ORGANIZER }).version["cascade:reportCategory"], [`LAB^^${SECTION_SYSTEM}`]);
  }
});

test("ResultObservation/sdtc:category laboratory beside its organizer's LAB states no category and reports none", () => {
  const made = convert(sectioned("LAB", category("laboratory")), { at });
  assert.equal(made.version["cascade:observationCategory"], undefined);
  assert.equal(made.notes[""]?.[LAB_GAP], undefined);
});

test("ResultOrganizer/sdtc:category that says no laboratory is the report's category and leaves its results observations", () => {
  const document = add(source, ORGANIZER, category("RAD", SERVICE_SECTION));
  assert.deepEqual(classOf(convert(document, { at })), PLAIN);
  assert.equal(convert(document, { at }).version["cascade:observationCategory"], undefined);
  assert.deepEqual(convert(document, { at: ORGANIZER }).version["cascade:reportCategory"], [`RAD^^${SECTION_SYSTEM}`]);
});

test("ResultObservation/sdtc:category of its own wins over its organizer's LAB, and the difference is reported", () => {
  const made = convert(sectioned("LAB", category("imaging")), { at });
  assert.deepEqual(classOf(made), PLAIN);
  assert.deepEqual(made.version["cascade:observationCategory"], [`imaging^^${CATEGORY_SYSTEM}`]);
  assert.equal(made.notes[""]["ccda:organizerCategoryNotApplied"], "LAB");
});

test("ResultObservation/sdtc:category other than laboratory is the observationCategory, one for each coding", () => {
  const made = categorised(category("imaging", OBSERVATION_CATEGORY, `<translation code="X1" codeSystem="${CPT}"/>`));
  assert.deepEqual(classOf(made), PLAIN);
  assert.deepEqual(made.version["cascade:observationCategory"], [
    "X1^^http://www.ama-assn.org/go/cpt",
    `imaging^^${CATEGORY_SYSTEM}`,
  ]);
});

test("ResultObservation/sdtc:category with no code that can be written is reported with its words, never read as laboratory", () => {
  const made = categorised('<sdtc:category nullFlavor="OTH" displayName="Laboratory"/>');
  assert.deepEqual(classOf(made), PLAIN);
  assert.equal(made.version["cascade:observationCategory"], undefined);
  assert.equal(made.notes[""][CATEGORY_GAP], "Laboratory");
});

test("ResultObservation/@negationInd true is statedAbsent on a laboratory result too", () => {
  const made = convert(change(add(source, at, category("laboratory")), `${at}/@negationInd`, "true"), { at });
  assert.deepEqual(classOf(made), LAB);
  assert.deepEqual(made.version["cascade:statedAbsent"], ["true^^xsd:boolean"]);
});

// Method and site.
const METHOD = (inside = "", attributes = `code="702873001" codeSystem="${SNOMED}" displayName="Automated count"`) =>
  `<methodCode ${attributes}>${inside}</methodCode>`;
const SITE = (inside = "", attributes = `code="368208006" codeSystem="${SNOMED}" displayName="Left upper arm"`) =>
  `<targetSiteCode ${attributes}>${inside}</targetSiteCode>`;
const made = (...fragments) => convert(add(source, at, fragments.join("")), { at });

test("ResultObservation/methodCode is the observationMethodText and observationMethodCode", () => {
  const one = made(METHOD());
  assert.deepEqual(one.version["cascade:observationMethodText"], ["Automated count"]);
  assert.deepEqual(one.version["cascade:observationMethodCode"], ["http://snomed.info/id/702873001"]);
});

test("ResultObservation/methodCode/originalText that references the narrative is the observationMethodText", () => {
  const one = made(METHOD('<originalText><reference value="#testName1"/></originalText>'));
  assert.deepEqual(one.version["cascade:observationMethodText"], ["Potassium"]);
});

test("ResultObservation/methodCode/@codeSystem with no IRI form is the observationMethodCodeInOtherSystem", () => {
  const one = made(METHOD("", 'code="M1" codeSystem="2.16.840.1.113883.19.1"'));
  assert.deepEqual(one.version["cascade:observationMethodCodeInOtherSystem"], ["M1^^urn:oid:2.16.840.1.113883.19.1"]);
  assert.equal(one.version["cascade:observationMethodText"], undefined);
});

test("ResultObservation/methodCode repeated keeps each code; the later words are reported", () => {
  const one = made(METHOD(), METHOD("", `code="702874007" codeSystem="${SNOMED}" displayName="Manual count"`));
  assert.deepEqual(one.version["cascade:observationMethodText"], ["Automated count"]);
  assert.equal(one.version["cascade:observationMethodCode"].length, 2);
  assert.equal(one.notes[""]["ccda:onlyFirstCarried"], "Manual count");
});

test("ResultObservation/methodCode/@nullFlavor is why observationMethodCode is absent", () => {
  const one = made(METHOD("", 'nullFlavor="UNK"'));
  assert.equal(one.absent["cascade:observationMethodCode"], `${NULL_FLAVORS}/UNK`);
  assert.equal(one.version["cascade:observationMethodText"], undefined);
});

test("ResultObservation/targetSiteCode is the bodySiteText and bodySiteCode", () => {
  const one = made(SITE());
  assert.deepEqual(one.version["cascade:bodySiteText"], ["Left upper arm"]);
  assert.deepEqual(one.version["cascade:bodySiteCode"], ["http://snomed.info/id/368208006"]);
});

test("ResultObservation/targetSiteCode/qualifier narrows the code, so no code is carried and it is reported", () => {
  const qualifier = `<qualifier><name code="272741003" codeSystem="${SNOMED}"/><value code="7771000" codeSystem="${SNOMED}"/></qualifier>`;
  const kidney = `code="64033007" codeSystem="${SNOMED}" displayName="Kidney"`;
  const bare = made(SITE(qualifier, kidney));
  assert.equal(bare.version["cascade:bodySiteCode"], undefined);
  assert.equal(bare.version["cascade:bodySiteText"], undefined);
  assert.equal(bare.notes[""]["ccda:qualifiedCodeNotCarried"], "Kidney");
  const worded = made(SITE(`<originalText>Left kidney</originalText>${qualifier}`, kidney));
  assert.deepEqual(worded.version["cascade:bodySiteText"], ["Left kidney"]);
  assert.equal(worded.version["cascade:bodySiteCode"], undefined);
});

// Each value type the Result Observation template allows is written or reported.
const VALUE_GAP_OF_RESULT = "ccda:resultValueNotCarried";
const kindOf = (result) => result.version["cascade:resultValueKind"];
const ofValue = (fragment) => withValue(fragment);
const refusedValue = (fragment, holding, gap = VALUE_GAP_OF_RESULT) => {
  const result = ofValue(fragment);
  assert.equal(kindOf(result), undefined, fragment);
  assert.equal(result.notes[""][gap], holding, fragment);
  return result;
};

test("ResultObservation/value of type ED that references the narrative is a TextResultValue with that passage", () => {
  const passage = ofValue('<value xsi:type="ED"><reference value="#comment1"/></value>');
  assert.deepEqual(kindAndText(passage), [AS_TEXT, ["Hemolyzed sample"]]);
});

test("ResultObservation/value of type ED with its own text is a TextResultValue with it", () => {
  assert.deepEqual(kindAndText(ofValue('<value xsi:type="ED" mediaType="text/plain">Clear</value>')), [AS_TEXT, ["Clear"]]);
});

test("ResultObservation/value of type ED with text of its own beside the passage it references reports that text", () => {
  const both = ofValue('<value xsi:type="ED">Lysed<reference value="#comment1"/></value>');
  assert.deepEqual(kindAndText(both), [AS_TEXT, ["Hemolyzed sample"]]);
  assert.equal(both.notes[""]["ccda:onlyFirstCarried"], "Lysed");
});

test("ResultObservation/value of type ED that is base64 or no text is reported, not carried", () => {
  refusedValue('<value xsi:type="ED" representation="B64">Q2xlYXI=</value>', "B64");
  refusedValue('<value xsi:type="ED" mediaType="application/pdf">x</value>', "application/pdf");
  refusedValue('<value xsi:type="ED"><reference value="#nowhere"/></value>', "#nowhere");
  refusedValue('<value xsi:type="ST"/>', "ST");
});

test("ResultObservation/value of type INT or REAL is a quantity with no unit", () => {
  for (const [type, written] of [["INT", "7"], ["REAL", "0.25"]]) {
    const number = ofValue(`<value xsi:type="${type}" value="${written}"/>`);
    assert.deepEqual(kindOf(number), ["cascade:QuantityResultValue"]);
    assert.deepEqual(node(number)["cascade:writtenValue"], [written]);
    assert.equal(node(number)["cascade:ucumUnit"], undefined);
  }
  refusedValue('<value xsi:type="INT"/>', "INT");
});

test("ResultObservation/value of type BL is a BooleanResultValue", () => {
  for (const written of ["true", "false"]) {
    const flag = ofValue(`<value xsi:type="BL" value="${written}"/>`);
    assert.deepEqual(kindOf(flag), ["cascade:BooleanResultValue"]);
    assert.deepEqual(flag.version["cascade:resultValueBoolean"], [`${written}^^xsd:boolean`]);
  }
  refusedValue('<value xsi:type="BL" value="yes"/>', "yes");
});

test("ResultObservation/value of type TS is a DateTimeResultValue, typed by the precision written", () => {
  const day = ofValue('<value xsi:type="TS" value="20250701"/>');
  assert.deepEqual(kindOf(day), ["cascade:DateTimeResultValue"]);
  assert.deepEqual(day.version["cascade:resultValueDateTime"], ["2025-07-01^^xsd:date"]);
  const minute = ofValue('<value xsi:type="TS" value="202507010830"/>');
  assert.deepEqual(minute.version["cascade:resultValueDateTime"], ["2025-07-01T08:30:00^^xsd:dateTime"]);
  assert.ok(minute.version["cascade:paddedDateTime"]);
  refusedValue('<value xsi:type="TS" value="20251345"/>', "20251345");
  refusedValue('<value xsi:type="TS"/>', "TS");
});

test("ResultObservation/value of type TS with a nullFlavor is why the value kind is absent", () => {
  const unknown = ofValue('<value xsi:type="TS" nullFlavor="UNK"/>');
  assert.equal(unknown.absent["cascade:resultValueKind"], `${NULL_FLAVORS}/UNK`);
});

const period = (inside, attributes = "") => `<value xsi:type="IVL_TS" ${attributes}>${inside}</value>`;

test("ResultObservation/value of type IVL_TS is a PeriodResultValue with its start and end", () => {
  const both = ofValue(period('<low value="20250101"/><high value="202507"/>'));
  assert.deepEqual(kindOf(both), ["cascade:PeriodResultValue"]);
  assert.deepEqual(both.version["cascade:resultValuePeriodStart"], ["2025-01-01^^xsd:date"]);
  assert.deepEqual(both.version["cascade:resultValuePeriodEnd"], ["2025-07^^xsd:gYearMonth"]);
  const open = ofValue(period('<low value="20250101"/>'));
  assert.equal(open.version["cascade:resultValuePeriodEnd"], undefined);
  const unknown = ofValue(period('<low value="20250101"/><high nullFlavor="UNK"/>'));
  assert.equal(unknown.absent["cascade:resultValuePeriodEnd"], `${NULL_FLAVORS}/UNK`);
});

test("ResultObservation/value of type IVL_TS that a period cannot hold whole is refused whole", () => {
  const cases = [
    [period('<low value="20250101"/><high value="20251399"/>'), "20251399"],
    [period('<low value="20250101"/><high value="20250201" inclusive="false"/>'), "20250201", "ccda:resultBoundNotInclusive"],
    [period('<low value="20250101"/><width value="3" unit="d"/>'), "width"],
    [period("", 'value="20250101"'), "20250101"],
    [period(""), "IVL_TS"],
  ];
  for (const [fragment, holding, gap] of cases) {
    const refused = refusedValue(fragment, holding, gap);
    assert.equal(refused.version["cascade:resultValuePeriodStart"], undefined, fragment);
  }
});

test("ResultObservation/value with no xsi:type states no kind and is reported", () => {
  refusedValue('<value value="3"/>', "value");
});

test("ResultObservation/value of type CE is its originalText, else its displayName", () => {
  const ce = (inside) => `<value xsi:type="CE" code="260385009" codeSystem="${SNOMED}" displayName="Negative">${inside}</value>`;
  assert.deepEqual(ofValue(ce("<originalText>Not seen</originalText>")).version["cascade:resultValueText"], ["Not seen"]);
  assert.deepEqual(ofValue(ce("")).version["cascade:resultValueText"], ["Negative"]);
});

test("ResultObservation/referenceRange/observationRange/value coded that becomes the referenceRangeText reports its code", () => {
  const ranged = convert(
    add(change(change(change(source, RANGE_VALUE, undefined), RANGE_TEXT, undefined), RANGE_TYPE, undefined), RANGE, coded("")),
    { at },
  );
  assert.deepEqual(rangeOf(ranged)["cascade:referenceRangeText"], ["Negative"]);
  assert.equal(ranged.notes[`${RANGE_NOTE}/value`][VALUE_GAP], "260385009");
});

// Specimens. A specimen is a record of its own, named by its id, and linked from the statement that holds it.
const SPECIMEN_GAP = "ccda:specimenNameNotCarried";
const specimen = (inside, id = '<id root="2.16.840.1.113883.19.5.99999.11" extension="spec-1"/>') =>
  `<specimen typeCode="SPC"><specimenRole classCode="SPEC">${id}<specimenPlayingEntity>${inside}</specimenPlayingEntity></specimenRole></specimen>`;
const URINE = `<code code="122575003" codeSystem="${SNOMED}" displayName="Urine specimen"/>`;
const onResult = (fragment) => add(source, at, fragment);
const onOrganizer = (fragment, document = source) => add(document, ORGANIZER, fragment);
const PLAYING = "specimen/specimenRole";
const specimenOf = (document, holder = at) => convert(document, { at: `${holder}/${PLAYING}` });

test("ResultObservation/specimen/specimenRole is a Specimen record the result links", () => {
  const document = onResult(specimen(URINE));
  const sample = specimenOf(document);
  assert.deepEqual(sample.record["rdf:type"], ["cascade:Specimen"]);
  assert.deepEqual(sample.version["cascade:specimenTypeText"], ["Urine specimen"]);
  assert.deepEqual(sample.version["cascade:specimenTypeCode"], ["http://snomed.info/id/122575003"]);
  assert.deepEqual(sample.version["dct:identifier"], ["spec-1^^urn:oid:2.16.840.1.113883.19.5.99999.11"]);
  assert.ok(sample.version["cascade:patient"]);
  assert.deepEqual(convert(document, { at }).version["cascade:specimen"], [sample.record.id]);
});

test("ResultObservation/specimen/specimenRole/specimenPlayingEntity/name is the type's text where there is no code", () => {
  const sample = specimenOf(onResult(specimen("<name>Cyst fluid</name>")));
  assert.deepEqual(sample.version["cascade:specimenTypeText"], ["Cyst fluid"]);
  assert.equal(sample.notes["specimenPlayingEntity/name"], undefined);
});

test("ResultObservation/specimen/specimenRole/specimenPlayingEntity/name beside a code is reported", () => {
  const sample = specimenOf(onResult(specimen(`${URINE}<name>Cyst fluid</name>`)));
  assert.deepEqual(sample.version["cascade:specimenTypeText"], ["Urine specimen"]);
  assert.equal(sample.notes["specimenPlayingEntity/name"][SPECIMEN_GAP], "Cyst fluid");
});

test("ResultObservation/specimen/specimenRole with its words only in a translation, under a nullFlavor, keeps them", () => {
  const sample = specimenOf(onResult(specimen('<code nullFlavor="OTH"><translation displayName="Drain fluid"/></code>')));
  assert.deepEqual(sample.version["cascade:specimenTypeText"], ["Drain fluid"]);
});

test("ResultObservation/specimen/specimenRole with no id is named by its type and the act's time", () => {
  const unidentified = onResult(specimen(URINE, ""));
  const named = specimenOf(unidentified).record.id;
  assert.equal(specimenOf(change(unidentified, `${at}/id/@extension`, "result-9")).record.id, named);
  assert.notEqual(specimenOf(change(unidentified, TIME_VALUE, "20250601")).record.id, named);
});

test("ResultObservation/specimen/specimenRole with no id and nothing that names it is no record and is reported", () => {
  const nameless = onResult(specimen('<code nullFlavor="UNK"/>', ""));
  assert.throws(() => specimenOf(nameless), /no record/);
  assert.equal(convert(nameless, { at }).version["cascade:specimen"], undefined);
  assert.ok(audit(nameless).findings.some(({ gap }) => gap === "ccda:specimenNamesNothing"));
});

test("ResultOrganizer/specimen is written once, on the report", () => {
  const document = onOrganizer(specimen(URINE));
  const sample = specimenOf(document, ORGANIZER);
  assert.deepEqual(convert(document, { at: ORGANIZER }).version["cascade:specimen"], [sample.record.id]);
  assert.equal(convert(document, { at }).version["cascade:specimen"], undefined);
});

test("a specimen of one id on the organizer and on a result is one record, linked by both", () => {
  const document = onOrganizer(specimen(URINE), onResult(specimen(URINE)));
  const report = convert(document, { at: ORGANIZER }).version["cascade:specimen"];
  assert.equal(report.length, 1);
  assert.deepEqual(convert(document, { at }).version["cascade:specimen"], report);
});

// A Specimen Collection Procedure: a component of the organizer whose code is 17636008.
const collection = (time, extra = "", held = specimen("", '<id root="2.16.840.1.113883.19.5.99999.11" extension="spec-1"/>')) =>
  `<component><procedure classCode="PROC" moodCode="EVN"><templateId root="2.16.840.1.113883.10.20.22.4.415"/>
  <code code="17636008" codeSystem="${SNOMED}"/><statusCode code="completed"/>${time}${extra}${held}</procedure></component>`;
const collected = (time, extra) => onOrganizer(collection(time, extra), onOrganizer(specimen(URINE)));
const COLLECTION_GAP = "ccda:specimenCollectionDetailNotCarried";

test("Specimen Collection Procedure/effectiveTime is the specimen's specimenCollectedTime, and it is no member", () => {
  const document = collected('<effectiveTime value="20250630"/>');
  assert.deepEqual(specimenOf(document, ORGANIZER).version["cascade:specimenCollectedTime"], ["2025-06-30^^xsd:date"]);
  const report = convert(document, { at: ORGANIZER });
  assert.equal(report.version["cascade:specimen"].length, 1);
  assert.equal(report.version["obo:RO_0002351"].length, 1);
  assert.equal(report.notes["component[2]/procedure"], undefined);
});

test("Specimen Collection Procedure/effectiveTime/low is the collected time where there is no value", () => {
  const document = collected('<effectiveTime><low value="202506301015"/></effectiveTime>');
  const sample = specimenOf(document, ORGANIZER);
  assert.deepEqual(sample.version["cascade:specimenCollectedTime"], ["2025-06-30T10:15:00^^xsd:dateTime"]);
});

test("Specimen Collection Procedure's method, quantity and site are reported, not carried", () => {
  const extra = `<methodCode code="129316008" codeSystem="${SNOMED}"/><targetSiteCode code="368208006" codeSystem="${SNOMED}"/>`;
  const held = specimen(`${URINE}<quantity value="5" unit="mL"/>`);
  const document = onOrganizer(collection('<effectiveTime value="20250630"/>', extra, held));
  const notes = convert(document, { at: ORGANIZER }).notes;
  assert.equal(notes["component[2]/procedure/methodCode"][COLLECTION_GAP], "129316008");
  assert.equal(notes["component[2]/procedure/targetSiteCode"][COLLECTION_GAP], "368208006");
  assert.equal(notes["component[2]/procedure/specimen/specimenRole/specimenPlayingEntity/quantity"][COLLECTION_GAP], "5 mL");
});

test("a Specimen Collection Procedure alone gives the report its specimen, with its collected time", () => {
  const document = onOrganizer(collection('<effectiveTime value="20250630"/>', "", specimen(URINE)));
  const sample = specimenOf(document, `${ORGANIZER}/component[2]/procedure`);
  assert.deepEqual(sample.version["cascade:specimenCollectedTime"], ["2025-06-30^^xsd:date"]);
  assert.deepEqual(convert(document, { at: ORGANIZER }).version["cascade:specimen"], [sample.record.id]);
});

test("Specimen Collection Procedure: a second time for one specimen is reported, and so is a time no specimen holds", () => {
  const twice = onOrganizer(collection('<effectiveTime value="20250701"/>'), collected('<effectiveTime value="20250630"/>'));
  assert.deepEqual(specimenOf(twice, ORGANIZER).version["cascade:specimenCollectedTime"], ["2025-06-30^^xsd:date"]);
  assert.deepEqual(reported(twice, "ccda:onlyFirstCarried"), ["20250701"]);
  const nobody = onOrganizer(collection('<effectiveTime value="20250630"/>', "", ""));
  assert.ok(audit(nobody).findings.some(({ gap }) => gap === "ccda:specimenTimeNotHeld"));
});

const SECTION = (code) => category(code, SERVICE_SECTION);

test("ResultOrganizer/sdtc:category LAB gives way only to a category that says another kind", () => {
  const stays = [
    [SECTION("CH"), "CH"],
    [category("CHEM", "1.2.3.4"), "CHEM"],
    ['<sdtc:category code="laboratory"/>', "laboratory"],
    [category("vital-sign-ish"), "vital-sign-ish"],
    [SECTION("OTH"), "OTH"],
  ];
  for (const [own, held] of stays) {
    const made = convert(sectioned("LAB", own), { at });
    assert.deepEqual(classOf(made), LAB, held);
    assert.equal(made.version["cascade:observationCategory"], undefined, held);
    assert.equal(made.notes[""][LAB_GAP], held);
  }
  for (const own of [SECTION("RAD"), SECTION("EC"), category("exam"), category("imaging", "2.16.840.1.113883.4.642.4.1125")]) {
    const made = convert(sectioned("LAB", own), { at });
    assert.deepEqual(classOf(made), PLAIN, own);
    assert.equal(made.notes[""]["ccda:organizerCategoryNotApplied"], "LAB");
  }
});

test("ResultObservation/sdtc:category laboratory by FHIR R4's own OID for observation-category makes a laboratory result", () => {
  const made = categorised(category("laboratory", "2.16.840.1.113883.4.642.4.1125"));
  assert.deepEqual(classOf(made), LAB);
  assert.equal(made.notes[""]?.[LAB_GAP], undefined);
});

const ABSENT_GAP = "ccda:absentValueDetailNotCarried";
const heldUnder = (made, gap) => [].concat(made.notes[""]?.[gap] ?? []).sort();

const flavoredValue = (type, flavor, inside, attributes = "") =>
  `<value xsi:type="${type}" nullFlavor="${flavor}"${attributes}>${inside}</value>`;

test("ResultObservation/value/@nullFlavor OTH or UNC: a coded value that states words or a translation is that value", () => {
  for (const flavor of ["OTH", "UNC"]) {
    const cases = [
      [flavoredValue("CD", flavor, "<originalText>Yellow-green</originalText>"), "Yellow-green", undefined],
      [flavoredValue("CD", flavor, "", ' displayName="Yellow-green"'), "Yellow-green", undefined],
      [flavoredValue("CD", flavor, `<translation code="10828004" codeSystem="${SNOMED}" displayName="Positive"/>`), "Positive", [`${SNOMED_IRI}10828004`]],
      [flavoredValue("CD", flavor, '<translation><originalText>Cloudy</originalText></translation>'), "Cloudy", undefined],
      [flavoredValue("CD", flavor, `<translation code="Z" codeSystem="${CPT}" displayName="Trace amount"/>`), "Trace amount", undefined],
    ];
    for (const [value, text, codes] of cases) {
      const made = withValue(value);
      assert.deepEqual(made.version["cascade:resultValueKind"], ["cascade:CodedResultValue"], value);
      assert.deepEqual(made.version["cascade:resultValueText"], [text], value);
      assert.deepEqual(made.version["cascade:resultValueCode"], codes, value);
      assert.equal(made.absent["cascade:resultValueKind"], undefined, value);
      assert.equal(made.notes[""]?.[ABSENT_GAP], undefined, value);
    }
  }
});

test("ResultObservation/value/@nullFlavor OTH or UNC: a PQ's translation with a number is that number and its unit", () => {
  const cases = [
    ['<translation value="10" code="cells/hpf" codeSystem="1.2.3"/>', "cascade:unitText", "cells/hpf"],
    ['<translation value="10" code="mg/dL" codeSystem="2.16.840.1.113883.6.8"/>', "cascade:ucumUnit", "mg/dL"],
  ];
  for (const flavor of ["OTH", "UNC"]) {
    for (const [inside, term, unit] of cases) {
      const made = withValue(flavoredValue("PQ", flavor, inside));
      assert.deepEqual(made.version["cascade:resultValueKind"], ["cascade:QuantityResultValue"], inside);
      assert.equal(made.absent["cascade:resultValueKind"], undefined, inside);
      assert.deepEqual(node(made)["cascade:writtenValue"], ["10"], inside);
      assert.deepEqual(node(made)[term], [unit], inside);
    }
  }
});

test("ResultObservation/value/@nullFlavor OTH or UNC: an ST or ED with text is the text", () => {
  for (const type of ["ST", "ED"]) {
    for (const flavor of ["OTH", "UNC"]) {
      const made = withValue(flavoredValue(type, flavor, "see note"));
      assert.deepEqual(kindAndText(made), [AS_TEXT, ["see note"]], type);
      assert.equal(made.absent["cascade:resultValueKind"], undefined, type);
    }
  }
});

const assertAbsent = (value, held) => {
  const made = withValue(value);
  assert.equal(made.version["cascade:resultValueKind"], undefined, value);
  assert.equal(made.version["cascade:resultValueText"], undefined, value);
  assert.equal(made.version["cascade:resultQuantity"], undefined, value);
  assert.ok(made.absent["cascade:resultValueKind"], value);
  assert.deepEqual(heldUnder(made, ABSENT_GAP), held, value);
};

test("ResultObservation/value/@nullFlavor OTH with nothing else, or a translation that cannot be read, is absent", () => {
  assertAbsent(flavoredValue("CD", "OTH", ""), []);
  assertAbsent(flavoredValue("CD", "OTH", "", ' displayName="Other"'), ["Other"]);
  assertAbsent(flavoredValue("CD", "OTH", `<translation code="Z" codeSystem="${CPT}"/>`), ["Z"]);
  assertAbsent(flavoredValue("PQ", "OTH", '<translation value="ten" code="cells/hpf" codeSystem="1.2.3"/>'), ["cells/hpf", "ten"]);
  assertAbsent(flavoredValue("ED", "OTH", "c2Vl", ' representation="B64"'), ["c2Vl"]);
});

test("ResultObservation/value/@nullFlavor other than OTH and UNC: what else the value states is reported beside the reason", () => {
  assertAbsent(flavoredValue("CD", "NI", "<originalText>Yellow-green</originalText>"), ["Yellow-green"]);
  assertAbsent(flavoredValue("CD", "UNK", `<translation code="10828004" codeSystem="${SNOMED}" displayName="Positive"/>`), ["10828004", "Positive"]);
  assertAbsent(flavoredValue("PQ", "NI", '<translation value="10" code="cells/hpf" codeSystem="1.2.3"/>'), ["10", "cells/hpf"]);
  assertAbsent(flavoredValue("ST", "NI", "see note"), ["see note"]);
});

test("ResultObservation/value of a coded type that says nothing is no value, and is reported", () => {
  const empty = [
    '<value xsi:type="CD"><originalText/></value>',
    '<value xsi:type="CD"><originalText><reference value="#nowhere"/></originalText></value>',
    '<value xsi:type="CD" displayName=" "/>',
  ];
  for (const value of empty) {
    const made = withValue(value);
    assert.equal(made.version["cascade:resultValueKind"], undefined, value);
    assert.equal(made.version["cascade:resultValueText"], undefined, value);
    assert.equal(made.notes[""]["ccda:resultValueNotCarried"], "CD", value);
  }
});

test("ResultObservation/value/qualifier is reported", () => {
  const qualifier = `<qualifier><name code="272741003" codeSystem="${SNOMED}"/><value code="7771000" codeSystem="${SNOMED}" displayName="Left"/></qualifier>`;
  const made = withValue(coded(qualifier));
  assert.deepEqual(made.version["cascade:resultValueCode"], [NEGATIVE]);
  assert.equal(made.notes[""]["ccda:valueQualifierNotCarried"], "Left");
});

test("ResultObservation/value/width of an IVL_PQ is no value of a kind, and is reported", () => {
  const made = withValue('<value xsi:type="IVL_PQ"><low value="5" unit="mg"/><width value="3" unit="mg"/></value>');
  assert.equal(made.version["cascade:resultValueKind"], undefined);
  assert.equal(made.version["cascade:resultQuantity"], undefined);
  assert.equal(made.notes[""]["ccda:resultValueNotCarried"], "width");
});

// Results with no id, told apart by what they state.
const unnamed = (value) =>
  `<component><observation classCode="OBS" moodCode="EVN"><templateId root="2.16.840.1.113883.10.20.22.4.2"/>
  <code code="2951-2" codeSystem="${LOINC}"/><statusCode code="completed"/><effectiveTime value="20250701"/>${value}</observation></component>`;
const members = (...values) =>
  convert(add(source, ORGANIZER, values.map(unnamed).join("")), { at: ORGANIZER }).version["obo:RO_0002351"];

test("ResultObservation with no id is told apart by an IVL_TS's bounds, a CD's originalText and a referenced passage", () => {
  const pairs = [
    ['<value xsi:type="IVL_TS"><low value="2024"/></value>', '<value xsi:type="IVL_TS"><low value="2025"/></value>'],
    ['<value xsi:type="IVL_TS"><high value="2024"/></value>', '<value xsi:type="IVL_TS"><high value="2025"/></value>'],
    ['<value xsi:type="CD"><originalText>Red</originalText></value>', '<value xsi:type="CD"><originalText>Blue</originalText></value>'],
    ['<value xsi:type="ED"><reference value="#comment1"/></value>', '<value xsi:type="ED"><reference value="#panelName1"/></value>'],
    [
      '<value xsi:type="CD"><originalText><reference value="#comment1"/></originalText></value>',
      '<value xsi:type="CD"><originalText><reference value="#panelName1"/></originalText></value>',
    ],
  ];
  for (const pair of pairs) assert.equal(members(...pair).length, 3, pair[0]);
});

// Specimens a collection procedure names, and two mentions of one.
const ID = (extension) => `<id root="2.16.840.1.113883.19.5.99999.11" extension="${extension}"/>`;
const BLOOD = `<code code="119297000" codeSystem="${SNOMED}" displayName="Blood specimen"/>`;
const TIMED = '<effectiveTime value="20250630"/>';
const second = (inside) =>
  `<component><observation classCode="OBS" moodCode="EVN"><templateId root="2.16.840.1.113883.10.20.22.4.2"/>
  <id root="2.16.840.1.113883.19.5.99999.5" extension="result-2"/><code code="2951-2" codeSystem="${LOINC}"/>
  <statusCode code="completed"/><effectiveTime value="20250701"/><value xsi:type="PQ" value="140" unit="mmol/L"/>${inside}</observation></component>`;

test("Specimen Collection Procedure naming a result's specimen by id gives it the time, and the report no link", () => {
  const document = onOrganizer(collection(TIMED, "", specimen("", ID("A"))) + second(""), onResult(specimen(URINE, ID("A"))));
  const sample = specimenOf(document);
  assert.deepEqual(sample.version["cascade:specimenCollectedTime"], ["2025-06-30^^xsd:date"]);
  assert.equal(convert(document, { at: ORGANIZER }).version["cascade:specimen"], undefined);
  assert.deepEqual(convert(document, { at }).version["cascade:specimen"], [sample.record.id]);
});

test("Specimen Collection Procedure whose only match by type is a result's specimen gives it the time, and the report no link", () => {
  const document = onOrganizer(collection(TIMED, "", specimen(URINE, "")), onResult(specimen(URINE, "")));
  assert.deepEqual(specimenOf(document).version["cascade:specimenCollectedTime"], ["2025-06-30^^xsd:date"]);
  assert.equal(convert(document, { at: ORGANIZER }).version["cascade:specimen"], undefined);
});

const UNTIMED = change(source, `${ORGANIZER}/effectiveTime`, undefined);
const bloodOn = (document) => add(document, ORGANIZER, specimen(BLOOD, ""));
const bloodName = (document) => convert(document, { at: `${ORGANIZER}/specimen/specimenRole` }).record.id;

test("a specimen with no id and no time is named by its document and its place, never by its type alone", () => {
  const one = bloodOn(UNTIMED);
  const other = change(change(one, "/ClinicalDocument/id/@extension", "doc-2"), `${ORGANIZER}/id/@extension`, "panel-2");
  assert.notEqual(bloodName(one), bloodName(other));
  const panel = `<entry><organizer classCode="BATTERY" moodCode="EVN"><templateId root="2.16.840.1.113883.10.20.22.4.1"/>
    <id root="1.2.9" extension="p2"/><code code="24323-8" codeSystem="${LOINC}"/><statusCode code="completed"/>${specimen(BLOOD, "")}</organizer></entry>`;
  const two = add(one, "//section", panel);
  const reports = [
    convert(two, { at: "//entry/organizer" }),
    convert(two, { at: "//entry[2]/organizer" }),
  ].map((made) => made.version["cascade:specimen"]);
  assert.notDeepEqual(reports[0], reports[1]);
});

test("Specimen Collection Procedure that is cancelled or aborted gives no time and no specimen, and both are reported", () => {
  for (const status of ["cancelled", "aborted"]) {
    const notDone = collection(TIMED).replace('<statusCode code="completed"/>', `<statusCode code="${status}"/>`);
    const document = onOrganizer(notDone, onOrganizer(specimen(URINE)));
    assert.equal(specimenOf(document, ORGANIZER).version["cascade:specimenCollectedTime"], undefined, status);
    assert.deepEqual(reported(document, "ccda:plannedSpecimenNotCarried").sort(), ["20250630", "spec-1"], status);
  }
});

const MENTION_GAP = "ccda:specimenMentionNotCarried";

test("two mentions of one specimen are one record: every id is written, and what differs is reported", () => {
  const more = specimen(
    `${URINE}<name>Midstream</name><quantity value="5" unit="mL"/><desc>cloudy</desc>`,
    `${ID("spec-1")}<id root="2.16.840.1.113883.19.5.99999.12" extension="acc-7"/>`,
  );
  const document = onOrganizer(specimen(URINE), onResult(more));
  const sample = specimenOf(document, ORGANIZER);
  assert.equal(sample.version["dct:identifier"].length, 2);
  assert.deepEqual(reported(document, MENTION_GAP).sort(), ["5 mL", "Midstream", "cloudy"]);
});

test("two mentions of one specimen: the second's type words are carried where the first has none", () => {
  const coded = `<code code="122575003" codeSystem="${SNOMED}"/>`;
  const document = onOrganizer(specimen(coded), onResult(specimen(URINE)));
  assert.deepEqual(specimenOf(document, ORGANIZER).version["cascade:specimenTypeText"], ["Urine specimen"]);
});

test("Specimen Collection Procedure's nested observation is reported holding what it says", () => {
  const nested = `<entryRelationship typeCode="COMP"><observation classCode="OBS" moodCode="EVN">
    <code code="93047-7" codeSystem="${LOINC}"/><value xsi:type="CD" code="FROZ" codeSystem="2.16.840.1.113883.18.317" displayName="Frozen"/>
    </observation></entryRelationship>`;
  const document = onOrganizer(collection(TIMED, "", specimen("", ID("spec-1")) + nested), onOrganizer(specimen(URINE)));
  assert.deepEqual(reported(document, COLLECTION_GAP), ["Frozen"]);
});

// Under OTH a value is what its translation states, so that tells apart two with no id.
const otherwise = (type, ...attributes) => attributes.map((one) => `<value xsi:type="${type}" nullFlavor="OTH"><translation ${one}/></value>`);
const otherwiseSaid = (...words) =>
  words.map((one) => `<value xsi:type="CD" nullFlavor="OTH"><translation><originalText>${one}</originalText></translation></value>`);
const TRANSLATED = [
  otherwise("PQ", 'value="5" code="a"', 'value="6" code="a"'),
  otherwise("PQ", 'value="5" code="a"', 'value="5" code="b"'),
  otherwise("PQ", `value="5" code="a" codeSystem="${UCUM}"`, `value="5" code="a" codeSystem="${LOINC}"`),
  otherwise("CD", 'displayName="Red"', 'displayName="Blue"'),
  otherwiseSaid("Red", "Blue"),
  otherwiseSaid('<reference value="#comment1"/>', '<reference value="#panelName1"/>'),
];

test("ResultObservation with no id is told apart by its value's translation", () => {
  for (const pair of TRANSLATED) assert.equal(members(...pair).length, 3, pair[0]);
});

test("a laboratory result with no id is told apart by its value's translation", () => {
  const laboratory = (value) => value + category("laboratory");
  for (const pair of TRANSLATED) assert.equal(members(...pair.map(laboratory)).length, 3, pair[0]);
});

const timedAt = (time) => `<effectiveTime value="${time}"/>`;
const BARE = specimen(URINE, "");
const heldByBoth = onOrganizer(BARE, onResult(BARE));
const timedBy = (time, document) => onOrganizer(collection(timedAt(time), "", specimen("", "")), document);
const collectedOf = (sample) => sample.version["cascade:specimenCollectedTime"];

test("two organizers of one day, collected at two times, give two specimens with no id, each with its time", () => {
  const panel = (extension, time) =>
    `<entry><organizer classCode="BATTERY" moodCode="EVN"><templateId root="2.16.840.1.113883.10.20.22.4.1"/>
    <id root="1.2.9" extension="${extension}"/><code code="24323-8" codeSystem="${LOINC}"/><statusCode code="completed"/>
    <effectiveTime value="20250630"/>${BARE}${collection(timedAt(time), "", BARE)}</organizer></entry>`;
  const document = add(add(source, "//section", panel("p2", "202506300800")), "//section", panel("p3", "202506302000"));
  const [morning, evening] = ["//entry[2]/organizer", "//entry[3]/organizer"].map((holder) => specimenOf(document, holder));
  assert.notEqual(morning.record.id, evening.record.id);
  assert.deepEqual(collectedOf(morning), ["2025-06-30T08:00:00^^xsd:dateTime"]);
  assert.deepEqual(collectedOf(evening), ["2025-06-30T20:00:00^^xsd:dateTime"]);
});

test("a specimen with no id that a result and its organizer both hold is one record, named with its collected time", () => {
  const untimed = specimenOf(heldByBoth, ORGANIZER).record.id;
  assert.deepEqual(convert(heldByBoth, { at }).version["cascade:specimen"], [untimed]);
  assert.equal(collectedOf(specimenOf(heldByBoth, ORGANIZER)), undefined);
  const timed = timedBy("20250630", heldByBoth);
  const sample = specimenOf(timed, ORGANIZER);
  assert.notEqual(sample.record.id, untimed);
  assert.deepEqual(collectedOf(sample), ["2025-06-30^^xsd:date"]);
  assert.deepEqual(convert(timed, { at }).version["cascade:specimen"], [sample.record.id]);
  assert.deepEqual(convert(timed, { at: ORGANIZER }).version["cascade:specimen"], [sample.record.id]);
  const other = onOrganizer(specimen(BLOOD, ""), onResult(BARE));
  const two = timedBy("20250630", other);
  assert.notDeepEqual(convert(two, { at }).version["cascade:specimen"], convert(two, { at: ORGANIZER }).version["cascade:specimen"]);
});

test("two collection times for one type with no id in one organizer: no specimen takes one, and both are reported", () => {
  const untimed = specimenOf(heldByBoth, ORGANIZER).record.id;
  const twice = timedBy("202506302000", timedBy("202506300800", heldByBoth));
  const sample = specimenOf(twice, ORGANIZER);
  assert.equal(sample.record.id, untimed);
  assert.equal(collectedOf(sample), undefined);
  assert.deepEqual(convert(twice, { at }).version["cascade:specimen"], [untimed]);
  assert.deepEqual(reported(twice, "ccda:specimenTimeNotHeld").sort(), ["202506300800", "202506302000"]);
  const alone = onOrganizer(
    collection(timedAt("202506300800"), "", BARE),
    onOrganizer(collection(timedAt("202506302000"), "", BARE)),
  );
  // With no other mention, each collection says which time is its own specimen's.
  assert.equal(convert(alone, { at: ORGANIZER }).version["cascade:specimen"].length, 2);
  assert.deepEqual(collectedOf(specimenOf(alone, `${ORGANIZER}/component[2]/procedure`)), ["2025-06-30T20:00:00^^xsd:dateTime"]);
  assert.deepEqual(reported(alone, "ccda:specimenTimeNotHeld"), []);
});

test("ResultObservation/value of a PQ under OTH that states every part: each is written or reported, words whole", () => {
  const made = withValue(`<value xsi:type="PQ" nullFlavor="OTH" value="7" unit="own-unit" displayName="shown">
    <originalText>greater than 100 cells</originalText>
    <translation value="100" code="cells" codeSystem="1.2.3" displayName="Cells"><originalText>about a hundred cells</originalText></translation>
    <translation value="200" code="other-unit" displayName="Other unit"><originalText>two hundred</originalText></translation></value>`);
  const quantity = made.node(made.version["cascade:resultQuantity"]);
  assert.deepEqual([quantity["cascade:writtenValue"], quantity["cascade:unitText"]], [["100"], ["cells"]]);
  const stated = (gap) => [made.notes[""][gap]].flat().sort();
  assert.deepEqual(stated("ccda:onlyFirstCarried"), ["200", "7"]);
  assert.deepEqual(stated("ccda:resultValueNotCarried"), ["1.2.3", "Cells", "Other unit", "about a hundred cells",
    "greater than 100 cells", "other-unit", "own-unit", "shown", "two hundred"]);
});

test("a result or laboratory result that has no id is also told apart by its value's displayName", () => {
  const withoutId = change(source, `${at}/id`, undefined);
  for (const document of [withoutId, add(withoutId, at, category("laboratory"))]) {
    const named = (display) =>
      convert(add(change(document, VALUE, undefined), at, `<value xsi:type="CD" displayName="${display}"/>`), { at }).record.id;
    assert.notEqual(named("Negative"), named("Positive"));
  }
});

test("Specimen Collection Procedure with no specimen times every mention of the organizer's no-id specimen", () => {
  const sample = specimen(URINE, "");
  const document = onOrganizer(collection('<effectiveTime value="20250630"/>', "", ""), onOrganizer(sample, onResult(sample)));
  const report = convert(document, { at: ORGANIZER }).version["cascade:specimen"];
  assert.equal(report.length, 1);
  assert.deepEqual(convert(document, { at }).version["cascade:specimen"], report);
});

test("a result that has no id and a coded value is told by its code, not its displayName", () => {
  const withoutId = change(source, `${at}/id`, undefined);
  const named = (display) =>
    convert(add(change(withoutId, VALUE, undefined), at, `<value xsi:type="CD" code="10828004" codeSystem="2.16.840.1.113883.6.96" displayName="${display}"/>`), { at }).record.id;
  assert.equal(named("Positive"), named("positive"));
});

test("ResultObservation/statusCode/@code nullified is the workflowStatus entered-in-error", () => {
  assert.deepEqual(converted(STATUS, "nullified").version["cascade:workflowStatus"], ["entered-in-error"]);
});
