// How each field of a C-CDA problem is carried: a test for each field that a problem entry
// reaches, its name starting with the field's place. tests/condition.xml is converted once; a test that needs the document to
// differ converts a copy with one place changed. Places are XPath, as `change` and `add` of
// small-tests.mjs take them, and a note's place is written relative to the problem ("value/@code").
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { add, audit, change, convert, namesNothing, reported } from "./small-tests.mjs";

const source = readFileSync(new URL("./condition.xml", import.meta.url), "utf8");
const at = "//entry/act/entryRelationship/observation";
const { version, record, notes } = convert(source, { at });
const converted = (path, value) => convert(change(source, path, value), { at });
const carried = (path, value, term) => converted(path, value).version[term];
const noted = (path, value, place) => converted(path, value).notes[place];

// The elements of the sample that a test changes or removes.
const ACT = "//entry/act";
const STATUS = `${at}/entryRelationship`;
const VALUE = `${at}/value`;
const TIME = `${at}/effectiveTime`;
const TEXT = `${at}/text`;
const TRANSLATION = `${VALUE}/translation`;

// The places a test sets or removes, written once.
const OBSERVATION_TEMPLATE = `${at}/templateId/@root`;
const ACT_TEMPLATE = `${ACT}/templateId/@root`;
const ACT_STATUS = `${ACT}/statusCode/@code`;
const NEGATION = `${at}/@negationInd`;
const STATUS_VALUE = `${STATUS}/observation/value/@code`;
const STATUS_SYSTEM = `${STATUS}/observation/value/@codeSystem`;
const STATUS_DISPLAY = `${STATUS}/observation/value/@displayName`;
const CODE = `${VALUE}/@code`;
const CODE_SYSTEM = `${VALUE}/@codeSystem`;
const CODE_FLAVOR = `${VALUE}/@nullFlavor`;
const DISPLAY = `${VALUE}/@displayName`;
const ORIGINAL_TEXT = `${VALUE}/originalText`;
const TRANSLATION_CODE = `${TRANSLATION}/@code`;
const TRANSLATION_SYSTEM = `${TRANSLATION}/@codeSystem`;
const ONSET = `${TIME}/@value`;
const SECTION_CODE = "//section/code/@code";

// A note's place, relative to the problem.
const ACT_NOTE = "/ClinicalDocument/component/structuredBody/component/section/entry/act/statusCode/@code";
const STATUS_NOTE = "entryRelationship/observation/value/@code";
const STATUS_DISPLAY_NOTE = "entryRelationship/observation/value/@displayName";

const SNOMED = "2.16.840.1.113883.6.96";
const SNOMED_IRI = "http://snomed.info/id/";
const NULL_FLAVOR_SYSTEM = "2.16.840.1.113883.5.1008";
const OTHER_SYSTEM = "2.16.840.1.113883.19.5";
const CODES = "https://ns.cascadeprotocol.org/codes";
const NO_CODE = '<value xsi:type="CD" nullFlavor="NI"/>';
const NO_STATUS = change(source, STATUS, undefined);
// A problem that states no status of its own and no end, and the same with an end, in a concern act of a status.
const ONGOING = change(NO_STATUS, `${TIME}/high`, undefined);
const withoutStatusObservation = (concernStatus) => convert(change(ONGOING, ACT_STATUS, concernStatus), { at });
const ending = (high, concernStatus = "active") => convert(add(change(ONGOING, ACT_STATUS, concernStatus), TIME, high), { at });
const alone = change(source, TRANSLATION, undefined);
const ICD9 = change(change(source, CODE_SYSTEM, "2.16.840.1.113883.6.42"), TRANSLATION_SYSTEM, "2.16.840.1.113883.6.2");
const unlisted = (code) => coded(code, NULL_FLAVOR_SYSTEM);
const coded = (code, system) => convert(change(change(alone, CODE, code), CODE_SYSTEM, system), { at });
const flavored = (flavor) =>
  convert(change(change(change(alone, CODE, undefined), CODE_SYSTEM, undefined), CODE_FLAVOR, flavor), { at });
const NESTED = /<entryRelationship typeCode="SUBJ">\s*(<observation[\s\S]*<\/observation>)\s*<\/entryRelationship>/;
const direct = source.replace(NESTED, "$1");
const DIRECT = "//entry/act/observation";
const translatedOnly = (code, system) =>
  convert(change(change(change(change(source, CODE, undefined), CODE_SYSTEM, undefined), TRANSLATION_CODE, code),
    TRANSLATION_SYSTEM, system), { at });

test(
  "ProblemObservation = 2.16.840.1.113883.10.20.22.4.4: an observation with this template is a problem",
  () => {
    assert.deepEqual(record["rdf:type"], ["cascade:ProblemOrDiagnosis"]);
    assert.throws(() => convert(change(source, OBSERVATION_TEMPLATE, "1.2.3"), { at }), /no record/);
  },
);

test(
  "ProblemConcernAct = 2.16.840.1.113883.10.20.22.4.3: a problem is read only inside an act with this template",
  () => {
    assert.throws(() => convert(change(source, ACT_TEMPLATE, "1.2.3"), { at }), /no record/);
  },
);

test("ProblemObservation/text is narrativeText: the narrative the text references", () => {
  assert.deepEqual(version["cascade:narrativeText"], ["Primary hypertension\nActive"]);
});

test("ProblemObservation/text written in the element, with no reference, is narrativeText as written", () => {
  const written = change(source, TEXT, "Raised pressure");
  assert.deepEqual(convert(written, { at }).version["cascade:narrativeText"], ["Raised pressure"]);
});

test("ProblemObservation/value/originalText/reference/@value is conditionName: the narrative it references", () => {
  assert.deepEqual(version["cascade:conditionName"], ["Primary hypertension"]);
});

test("ProblemObservation/value/originalText is conditionName as written, where it has no reference", () => {
  const written = change(source, ORIGINAL_TEXT, "High blood pressure");
  assert.deepEqual(convert(written, { at }).version["cascade:conditionName"], ["High blood pressure"]);
});

test("ProblemObservation/value/@displayName is conditionName where the value has no originalText", () => {
  const displayed = change(change(source, ORIGINAL_TEXT, undefined), DISPLAY, "Raised BP");
  assert.deepEqual(convert(displayed, { at }).version["cascade:conditionName"], ["Raised BP"]);
});

test("ProblemObservation/value/@code is a conditionCode, in the IRI of its code system", () => {
  assert.ok(version["cascade:conditionCode"].includes("http://snomed.info/id/59621000"));
});

test("ProblemObservation/value/@codeSystem: a code system with no IRI stem is conditionCodeInOtherSystem", () => {
  const other = carried(CODE_SYSTEM, OTHER_SYSTEM, "cascade:conditionCodeInOtherSystem");
  assert.deepEqual(other, ["59621000^^urn:oid:2.16.840.1.113883.19.5"]);
});

test("ProblemObservation/value/@codeSystem: a code with no code system is reported, not carried", () => {
  assert.deepEqual(noted(CODE_SYSTEM, undefined, "")["ccda:codeNotCarried"], "59621000");
  assert.equal(carried(CODE_SYSTEM, undefined, "cascade:conditionCodeInOtherSystem"), undefined);
});

test("ProblemObservation/value/translation/@codeSystem: a translation with no code system is reported", () => {
  assert.deepEqual(noted(TRANSLATION_SYSTEM, undefined, "")["ccda:codeNotCarried"], "I10");
});

test("ProblemObservation/value/translation/@code is a conditionCode", () => {
  assert.ok(version["cascade:conditionCode"].includes("https://ns.cascadeprotocol.org/codes/icd10cm/I10"));
});

test("ProblemObservation/value/translation/@codeSystem: a code system with no IRI stem is in another system", () => {
  const other = carried(TRANSLATION_SYSTEM, OTHER_SYSTEM, "cascade:conditionCodeInOtherSystem");
  assert.deepEqual(other, ["I10^^urn:oid:2.16.840.1.113883.19.5"]);
});

test("ProblemObservation/value/@nullFlavor is why there is no conditionCode", () => {
  const unknown = flavored("UNK");
  assert.equal(unknown.version["cascade:conditionCode"], undefined);
  assert.deepEqual(unknown.absent, { "cascade:conditionCode": "https://ns.cascadeprotocol.org/codes/nullflavor/UNK" });
});

test("ProblemObservation/value/@nullFlavor that is no NullFlavor code is reported", () => {
  assert.equal(flavored("XYZ").notes[""]["ccda:nullFlavorNotListed"], "XYZ");
});

test("ProblemObservation/value/@code in the NullFlavor code system is the reason there is no conditionCode", () => {
  const unknown = coded("UNK", NULL_FLAVOR_SYSTEM);
  assert.equal(unknown.version["cascade:conditionCode"], undefined);
  assert.deepEqual(unknown.absent, { "cascade:conditionCode": "https://ns.cascadeprotocol.org/codes/nullflavor/UNK" });
});

test("ProblemObservation/value/translation/@code in the NullFlavor code system is the reason there is no code", () => {
  const unknown = translatedOnly("UNK", NULL_FLAVOR_SYSTEM);
  assert.deepEqual(unknown.absent, { "cascade:conditionCode": "https://ns.cascadeprotocol.org/codes/nullflavor/UNK" });
});

test("ProblemObservation/value/@code in the NullFlavor code system, beside a code in a translation, is dropped", () => {
  const unknown = convert(change(change(source, CODE, "UNK"), CODE_SYSTEM, NULL_FLAVOR_SYSTEM), { at });
  assert.deepEqual(unknown.version["cascade:conditionCode"], [`${CODES}/icd10cm/I10`]);
  assert.deepEqual(unknown.absent, {});
});

test(
  "ProblemObservation/value/translation/@code in the NullFlavor code system, beside the value's code, is dropped",
  () => {
    const beside = convert(add(alone, VALUE, `<translation code="UNK" codeSystem="${NULL_FLAVOR_SYSTEM}"/>`), { at });
    assert.deepEqual(beside.version["cascade:conditionCode"], ["http://snomed.info/id/59621000"]);
    assert.deepEqual(beside.absent, {});
  },
);

test("ProblemObservation/value/@codeSystem: ICD-9-CM under either of its OIDs is a conditionCode", () => {
  assert.deepEqual(convert(ICD9, { at }).version["cascade:conditionCode"],
    [`${CODES}/icd9cm/59621000`, `${CODES}/icd9cm/I10`]);
});

test("ProblemStatus/value/@code: a value with no code states no status, the concern act's status is read", () => {
  const flavored = add(change(source, `${STATUS}/observation/value`, undefined), `${STATUS}/observation`, NO_CODE);
  const going = convert(change(flavored, `${TIME}/high`, undefined), { at });
  assert.deepEqual(going.version["cascade:clinicalStatus"], ["active"]);
});

test("ProblemObservation/value/@code that is no absent reason of its system is reported, not carried", () => {
  assert.equal(unlisted("FOO").version["cascade:conditionCode"], undefined);
  assert.equal(unlisted("FOO").notes["value/@code"]["ccda:absentReasonNotCarried"], "FOO");
});

test("ProblemObservation/value/translation/@code that is no absent reason of its system is reported", () => {
  const flagged = change(change(alone, CODE, undefined), CODE_SYSTEM, undefined);
  const translated = add(flagged, VALUE, `<translation code="FOO" codeSystem="${NULL_FLAVOR_SYSTEM}"/>`);
  const notes = convert(translated, { at }).notes;
  assert.equal(notes["value/translation/@code"]["ccda:absentReasonNotCarried"], "FOO");
});

test(
  "ProblemObservation/value/@code and translation/@code that are no absent reason beside a carried code are not reported",
  () => {
    const inTranslation = change(change(source, TRANSLATION_CODE, "FOO"), TRANSLATION_SYSTEM, NULL_FLAVOR_SYSTEM);
    const inValue = change(change(source, CODE, "FOO"), CODE_SYSTEM, NULL_FLAVOR_SYSTEM);
    for (const document of [inTranslation, inValue]) {
      const notes = convert(document, { at }).notes;
      assert.equal(Object.values(notes).some((note) => "ccda:absentReasonNotCarried" in note), false);
    }
  },
);

test("IVL_TS/@value is onsetDate, before a low", () => {
  assert.deepEqual(carried(ONSET, "20200301", "cascade:onsetDate"), ["2020-03-01^^xsd:date"]);
});

test("IVL_TS/low/@value is onsetDate where the time has no value of its own", () => {
  assert.deepEqual(version["cascade:onsetDate"], ["2019-03-14^^xsd:date"]);
});

test("IVL_TS/high/@value is abatementDate", () => {
  assert.deepEqual(version["cascade:abatementDate"], ["2024-06-01^^xsd:date"]);
});

// A negation says the condition is absent, and nothing about how anyone ruled it out: it is no verificationStatus.
const statedAbsent = (read, message) => {
  assert.deepEqual(read["cascade:statedAbsent"], ["true^^xsd:boolean"], message);
  assert.equal(read["cascade:verificationStatus"], undefined, message);
};

test("ProblemObservation/@negationInd true is statedAbsent, never refuted, and the condition keeps its code", () => {
  const denied = converted(NEGATION, "true").version;
  statedAbsent(denied);
  assert.deepEqual(denied["cascade:conditionCode"], version["cascade:conditionCode"]);
  assert.equal(denied["cascade:noneKnownCode"], undefined);
  assert.equal(version["cascade:statedAbsent"], undefined);
});

const textless = change(source, TEXT, undefined);
// Negated, its value one of the codes of any problem, and its words that code's.
const generic = (code, inside = "") => add(change(change(textless, VALUE, undefined), NEGATION, "true"), at,
  `<value xsi:type="CD" code="${code}" codeSystem="${SNOMED}" displayName="Problem"><originalText>Problem</originalText>${inside}</value>`);

test("ProblemObservation/@negationInd true with value 64572001 or 55607006 is noneKnownCode, and neither statedAbsent nor a condition code", () => {
  for (const code of ["64572001", "55607006"]) {
    const { version: none, notes: lost } = convert(generic(code), { at });
    assert.deepEqual(none["cascade:noneKnownCode"], [`http://snomed.info/id/${code}`], code);
    assert.equal(none["cascade:verificationStatus"], undefined, code);
    assert.equal(none["cascade:statedAbsent"], undefined, code);
    assert.equal(none["cascade:conditionCode"], undefined, code);
    assert.equal(none["cascade:conditionCodeInOtherSystem"], undefined, code);
    assert.equal(none["cascade:conditionName"], undefined, code);
    assert.equal(lost["value/@displayName"]["ccda:noKnownProblemsNameNotCarried"], "Problem", code);
    assert.ok("ccda:noKnownProblemsNameNotCarried" in lost["value/originalText"], code);
  }
});

const negatedProblem = change(textless, NEGATION, "true");
const unworded = change(change(change(negatedProblem, ORIGINAL_TEXT, undefined), DISPLAY, undefined), TRANSLATION, undefined);
const valueless = change(negatedProblem, VALUE, undefined);
const valued = (inside) => add(valueless, at, inside);

test("ProblemObservation/@negationInd true that names nothing makes no record and is reported at the entry", () => {
  for (const document of [
    change(change(unworded, CODE, undefined), CODE_FLAVOR, "UNK"),
    change(unworded, CODE, ""),
    change(unworded, CODE, "  "),
    change(change(unworded, CODE, undefined), DISPLAY, "  "),
    valueless,
    valued('<value xsi:type="CD" nullFlavor="UNK" displayName="Unknown"/>'),
    valued('<value xsi:type="CD" nullFlavor="UNK"><originalText>no information</originalText></value>'),
    valued('<value xsi:type="CD" code="UNK" codeSystem="2.16.840.1.113883.5.1008" displayName="UNKNOWN"/>'),
    valued('<value xsi:type="CD" nullFlavor="UNK"><originalText><reference value="#nowhere"/></originalText></value>'),
  ]) {
    namesNothing(document, at);
  }
});

test("ProblemObservation/@negationInd true named only by what the record does not write makes no record", () => {
  for (const inside of [
    '<value xsi:type="CD" code="X"/>',
    '<value xsi:type="CD" nullFlavor="OTH"><translation code="X"/></value>',
  ]) {
    namesNothing(valued(inside), at);
  }
});

test("ProblemObservation/@negationInd true with words or a translation's code, also under a nullFlavor, is statedAbsent", () => {
  const asthma = convert(valued('<value xsi:type="CD" nullFlavor="OTH" displayName="Asthma"/>'), { at }).version;
  statedAbsent(asthma);
  assert.deepEqual(asthma["cascade:conditionName"], ["Asthma"]);
  const translated = convert(valued(`<value xsi:type="CD" nullFlavor="OTH"><translation code="I10" codeSystem="2.16.840.1.113883.6.90"/></value>`), { at });
  statedAbsent(translated.version);
  assert.ok(translated.version["cascade:conditionCode"]);
  assert.equal(translated.version["cascade:noneKnownCode"], undefined);
});

const NOT_NAMED = "ccda:deniedConditionNotNamed";
const DIABETES = `code="44054006" codeSystem="${SNOMED}"`;
const DIABETES_NAME = "Diabetes mellitus type 2 (disorder)";
const DENIES = "No Diabetes (ruled out)";

// The first is HL7's example "Patient Does Not Have Diabetes" (C-CDA 2.1).
test("ProblemObservation/@negationInd true whose words deny the condition is called by another name the value gives it", () => {
  for (const [inside, name] of [
    [`<value xsi:type="CD" ${DIABETES} displayName="${DIABETES_NAME}"><originalText>${DENIES}</originalText></value>`, DIABETES_NAME],
    [`<value xsi:type="CD" ${DIABETES}><originalText>${DENIES}</originalText><translation displayName="Diabetes"/></value>`, "Diabetes"],
    [`<value xsi:type="CD" ${DIABETES} displayName="${DENIES}"><translation displayName="Diabetes"/></value>`, "Diabetes"],
  ]) {
    const document = valued(inside);
    const read = convert(document, { at }).version;
    statedAbsent(read);
    assert.deepEqual(read["cascade:conditionName"], [name], inside);
    assert.deepEqual(read["cascade:conditionCode"], [`${SNOMED_IRI}44054006`], inside);
    assert.deepEqual(reported(document, NOT_NAMED), [DENIES], inside);
  }
  const referenced = change(change(source, "//td[@ID='problemName1']", "No hypertension"), NEGATION, "true");
  assert.deepEqual(convert(referenced, { at }).version["cascade:conditionName"], ["Essential hypertension"]);
  assert.deepEqual(reported(referenced, NOT_NAMED), ["No hypertension"]);
});

test("ProblemObservation/@negationInd true keeps its words as its name where the name left in their place holds not every one of them, or is itself a negative", () => {
  for (const [words, display, other] of [
    ["No left breast cancer", "Breast cancer", "Cancer of left breast"],
    ["No diabetes", "Hypertension", "Diabetes mellitus"],
    ["No complication", "Diabetes mellitus without complication"],
    ["No diabetes", "Diabetes mellitus excluded (situation)"],
  ]) {
    const translation = other === undefined ? "" : `<translation displayName="${other}"/>`;
    const document = valued(`<value xsi:type="CD" ${DIABETES} displayName="${display}"><originalText>${words}</originalText>${translation}</value>`);
    const read = convert(document, { at }).version;
    statedAbsent(read);
    assert.deepEqual(read["cascade:conditionName"], [words], display);
    assert.deepEqual(reported(document, NOT_NAMED), [], display);
  }
});

test("ProblemObservation/value words stay its name where it is not denied, they say more than a denial of its other name, or it has none", () => {
  const worded = (words, display = ` displayName="${DIABETES_NAME}"`) =>
    valued(`<value xsi:type="CD" ${DIABETES}${display}><originalText>${words}</originalText></value>`);
  for (const [document, name] of [
    [change(worded(DENIES), NEGATION, "false"), DENIES],
    [worded("No diabetes, but prediabetes"), "No diabetes, but prediabetes"],
    [worded("No diabetic foot ulcer"), "No diabetic foot ulcer"],
    [worded("Type 2 diabetes"), "Type 2 diabetes"],
    [worded(DENIES, ""), DENIES],
    [worded(DENIES, ` displayName="${DENIES}"`), DENIES],
    [valued(`<value xsi:type="ST">${DENIES}</value>`), DENIES],
  ]) {
    assert.deepEqual(convert(document, { at }).version["cascade:conditionName"], [name], name);
    assert.deepEqual(reported(document, NOT_NAMED), [], name);
  }
});

test("ProblemObservation with a name only in a translation, under a nullFlavor, keeps it", () => {
  for (const inside of [
    '<translation displayName="Asthma"/>',
    '<translation><originalText>Asthma</originalText></translation>',
  ]) {
    const document = valued(`<value xsi:type="CD" nullFlavor="OTH">${inside}</value>`);
    const read = convert(document, { at }).version;
    statedAbsent(read);
    assert.deepEqual(read["cascade:conditionName"], ["Asthma"], inside);
    assert.ok(!audit(document).notCarried.some((place) => /value.*translation/.test(place)), inside);
  }
});

test("ProblemObservation/@negationInd true with 64572001 only in a translation is noneKnownCode", () => {
  const read = convert(valued(`<value xsi:type="CD" nullFlavor="OTH"><translation code="64572001" codeSystem="${SNOMED}"/></value>`), { at }).version;
  assert.deepEqual(read["cascade:noneKnownCode"], [`${SNOMED_IRI}64572001`]);
  assert.equal(read["cascade:statedAbsent"], undefined);
  assert.equal(read["cascade:conditionCode"], undefined);
});

test("ProblemObservation/@negationInd true with an originalText that is only a reference: it names a condition where the reference resolves", () => {
  const referenced = change(change(change(change(textless, NEGATION, "true"), CODE, undefined), DISPLAY, undefined), TRANSLATION, undefined);
  statedAbsent(convert(referenced, { at }).version);
  namesNothing(change(referenced, `${ORIGINAL_TEXT}/reference/@value`, "#nowhere"), at);
});

test("ProblemObservation/@negationInd true with value 55607006: a translation of it in a local code is reported, not carried as a none-known code", () => {
  const none = convert(generic("55607006", '<translation code="P0" codeSystem="1.2.3.4"/>'), { at });
  assert.deepEqual(none.version["cascade:noneKnownCode"], [`${SNOMED_IRI}55607006`]);
  assert.equal(none.notes[""]["ccda:codeNotCarried"], "1.2.3.4");
});

test("ProblemObservation/@negationInd true with value 55607006 and a second value that is a problem: that problem is statedAbsent, never none known, and is reported", () => {
  const second = add(generic("55607006"), at,
    `<value xsi:type="CD" code="38341003" codeSystem="${SNOMED}"/>`);
  const none = convert(second, { at });
  statedAbsent(none.version);
  assert.equal(none.version["cascade:noneKnownCode"], undefined);
  assert.deepEqual(none.version["cascade:conditionCode"], [`${SNOMED_IRI}38341003`]);
  assert.equal(none.notes[""]["ccda:noneKnownCodeBesideOtherWords"], "38341003");
  assert.equal(none.notes["value/@code"]["ccda:noneKnownCodeBesideOtherWords"], "55607006");
});

test("ProblemObservation/@negationInd not true, or value 64572001 of another system, never says none known", () => {
  const plain = change(source, CODE, "55607006");
  for (const value of ["false", "1", "TRUE", ""]) {
    const read = convert(change(plain, NEGATION, value), { at }).version;
    assert.equal(read["cascade:noneKnownCode"], undefined, value);
    assert.ok(read["cascade:conditionCode"].includes(`${SNOMED_IRI}55607006`), value);
  }
  const other = change(change(change(source, CODE, "64572001"), CODE_SYSTEM, "2.16.840.1.113883.6.90"), NEGATION, "true");
  const read = convert(other, { at }).version;
  assert.equal(read["cascade:noneKnownCode"], undefined);
  statedAbsent(read);
});

test("ProblemObservation/@negationInd false is no statedAbsent", () => {
  assert.equal(carried(NEGATION, "false", "cascade:statedAbsent"), undefined);
});

// CF-problems: "/author/time -> .recordedDate Earliest, if more than one", and the concern act's where only it states one.
const author = (time) => `<author><time value="${time}"/><assignedAuthor><id root="1.2.3"/></assignedAuthor></author>`;
const authored = (...times) => times.reduce((document, time) => add(document, at, author(time)), source);
const recorded = (document) => convert(document, { at }).version["cascade:recordedDate"];

test("ProblemObservation/author/time/@value is recordedDate, the earliest, whatever the document order", () => {
  assert.deepEqual(recorded(authored("20200301", "20190405")), ["2019-04-05^^xsd:date"]);
  assert.deepEqual(recorded(authored("20190405", "20200301")), ["2019-04-05^^xsd:date"]);
  assert.equal(recorded(source), undefined);
});

test("ProblemObservation/author/time of two zones is the earlier instant, and a time with no zone is compared by its day", () => {
  assert.deepEqual(recorded(authored("202001011000+0000", "202001011100+0500")), ["2020-01-01T11:00:00+05:00^^xsd:dateTime"]);
  assert.deepEqual(recorded(authored("202001022300+0000", "20200101")), ["2020-01-01^^xsd:date"]);
  assert.deepEqual(recorded(authored("20200102", "202001012300+0000")), ["2020-01-01T23:00:00Z^^xsd:dateTime"]);
});

test("ProblemObservation/author/time that is no time is reported, and the earliest of the others is written", () => {
  const read = convert(authored("20241345", "20200301"), { at });
  assert.deepEqual(read.version["cascade:recordedDate"], ["2020-03-01^^xsd:date"]);
  assert.deepEqual(Object.values(read.notes).flatMap((here) => here["ccda:timeNotRead"] ?? []), ["20241345"]);
});

test("ProblemObservation/author/time/@nullFlavor is why there is no recordedDate", () => {
  const read = convert(add(source, at, '<author><time nullFlavor="UNK"/></author>'), { at });
  assert.deepEqual(read.absent, { "cascade:recordedDate": `${CODES}/nullflavor/UNK` });
});

test("ProblemConcernAct/author/time is recordedDate only where the observation states no author", () => {
  const concern = add(source, ACT, author("20180505"));
  assert.deepEqual(recorded(concern), ["2018-05-05^^xsd:date"]);
  assert.deepEqual(recorded(add(concern, at, author("20200301"))), ["2020-03-01^^xsd:date"]);
  assert.equal(recorded(add(concern, at, "<author/>")), undefined);
});

// CF-problems: the Date of Diagnosis act (77975-1) effectiveTime is Condition's assertedDate.
const diagnosed = (time, code = "77975-1") => `<entryRelationship typeCode="COMP"><act classCode="ACT" moodCode="EVN">
  <templateId root="2.16.840.1.113883.10.20.22.4.502" extension="2022-06-01"/>
  <code code="${code}" codeSystem="2.16.840.1.113883.6.1"/><statusCode code="completed"/>
  <effectiveTime value="${time}"/></act></entryRelationship>`;

test("DateOfDiagnosisAct/effectiveTime is assertedDate, the earliest of several; another act's time is none", () => {
  const two = add(add(source, at, diagnosed("20200301")), at, diagnosed("20190320"));
  assert.deepEqual(convert(two, { at }).version["cascade:assertedDate"], ["2019-03-20^^xsd:date"]);
  assert.equal(convert(add(source, at, diagnosed("20190320", "48765-2")), { at }).version["cascade:assertedDate"], undefined);
  assert.equal(version["cascade:assertedDate"], undefined);
});

test("ProblemObservation/entryRelationship holds the Problem Status Observation", () => {
  assert.deepEqual(version["cascade:clinicalStatus"], ["active"]);
  assert.equal(notes[STATUS_NOTE], undefined);
});

test("ProblemStatus =2.16.840.1.113883.10.20.22.4.6: its value is clinicalStatus", () => {
  assert.deepEqual(carried(STATUS_VALUE, "413322009", "cascade:clinicalStatus"), ["resolved"]);
});

test("ProblemStatus/value/@code of a code the concept map lacks is reported, not carried", () => {
  assert.equal(carried(STATUS_VALUE, "12345", "cascade:clinicalStatus"), undefined);
  assert.equal(noted(STATUS_VALUE, "12345", STATUS_NOTE)["ccda:problemStatusNotMapped"], "12345");
});

test("ProblemStatus/value/@code the concept map lacks is reported at its own entryRelationship, not the first", () => {
  const other = '<entryRelationship typeCode="REFR"><observation classCode="OBS" moodCode="EVN"/></entryRelationship>';
  const earlier = add(NO_STATUS, at, other);
  const status = `<entryRelationship typeCode="REFR"><observation classCode="OBS" moodCode="EVN">
    <templateId root="2.16.840.1.113883.10.20.22.4.6"/><value xsi:type="CD" code="12345" codeSystem="${SNOMED}"/>
  </observation></entryRelationship>`;
  const second = convert(add(earlier, at, status), { at });
  assert.deepEqual(second.notes["entryRelationship[2]/observation/value/@code"], { "ccda:problemStatusNotMapped": "12345" });
  assert.equal(second.version["cascade:clinicalStatus"], undefined);
});

test("ProblemStatus/value/@code that the map lacks: the concern act's status is not used", () => {
  assert.equal(noted(STATUS_VALUE, "12345", ACT_NOTE)["ccda:concernStatusNotCarriedBesideUnmappedStatus"], "active");
});

test("ProblemStatus/value/@codeSystem: a code outside SNOMED CT is reported, not carried", () => {
  assert.equal(carried(STATUS_SYSTEM, "2.16.840.1.113883.6.1", "cascade:clinicalStatus"), undefined);
  assert.equal(noted(STATUS_SYSTEM, "2.16.840.1.113883.6.1", STATUS_NOTE)["ccda:problemStatusNotMapped"], "55561003");
});

test(
  "ProblemConcernAct/statusCode/@code is clinicalStatus where the problem states no Problem Status Observation",
  () => {
    assert.deepEqual(withoutStatusObservation("active").version["cascade:clinicalStatus"], ["active"]);
  },
);

// C-CDA R2.1 Problem Concern Act: "The statusCode of the Problem Concern Act is the definitive indication of the status of
// the concern, whereas the effectiveTime of the nested Problem Observation is the definitive indication of whether or not
// the underlying condition is resolved." The document is of 2 July 2025.
test("ProblemConcernAct/statusCode/@code of a concern that is over says nothing of a problem with no end: no clinicalStatus, reported", () => {
  for (const status of ["completed", "aborted", "suspended"]) {
    const read = withoutStatusObservation(status);
    assert.equal(read.version["cascade:clinicalStatus"], undefined, status);
    assert.equal(read.notes[ACT_NOTE]["ccda:concernStatusNotMapped"], status);
  }
});

test("IVL_TS/high of a problem that has ended is clinicalStatus inactive, whatever its concern act's status, which is reported", () => {
  for (const high of ['<high value="20240601"/>', '<high value="2025"/>', '<high value="20250702"/>', '<high nullFlavor="UNK"/>']) {
    for (const concern of ["active", "completed"]) {
      const read = ending(high, concern);
      assert.deepEqual(read.version["cascade:clinicalStatus"], ["inactive"], `${high} ${concern}`);
      assert.deepEqual(read.notes[ACT_NOTE], { "ccda:concernStatusNotCarriedBesideEnd": concern }, high);
    }
  }
  const undated = change(change(NO_STATUS, "/ClinicalDocument/effectiveTime/@value", undefined), ACT_STATUS, "active");
  assert.deepEqual(convert(undated, { at }).version["cascade:clinicalStatus"], ["inactive"]);
});

test("IVL_TS/high that is later than the document, no time, or of a nullFlavor other than UNK is no end that has come: the concern act's status is read", () => {
  for (const high of ['<high value="20250703"/>', '<high value="2026"/>', '<high value="20241345"/>', '<high nullFlavor="NA"/>', '<high nullFlavor="NI"/>', "<high/>"]) {
    const read = ending(high);
    assert.deepEqual(read.version["cascade:clinicalStatus"], ["active"], high);
    assert.equal(read.notes[ACT_NOTE], undefined, high);
    assert.equal(ending(high, "completed").version["cascade:clinicalStatus"], undefined, high);
  }
});

test("IVL_TS/high of a problem beside a Problem Status Observation leaves the status it states", () => {
  for (const [code, status] of [["55561003", "active"], ["413322009", "resolved"], ["277022003", "remission"]]) {
    assert.deepEqual(carried(STATUS_VALUE, code, "cascade:clinicalStatus"), [status], code);
  }
});

test("ProblemConcernAct/statusCode/@code of a concern act is not read where a status observation states one", () => {
  assert.deepEqual(carried(ACT_STATUS, "completed", "cascade:clinicalStatus"), ["active"]);
});

test("ProblemConcernAct/statusCode/@code that the concern map does not hold is reported, not carried", () => {
  const bogus = withoutStatusObservation("bogus");
  assert.equal(bogus.version["cascade:clinicalStatus"], undefined);
  assert.equal(bogus.notes[ACT_NOTE]["ccda:concernStatusNotMapped"], "bogus");
});

test("ProblemConcernAct/entryRelationship holds the problem, which has one sourceUrl", () => {
  assert.equal(record["cascade:sourceUrl"].length, 1);
});

test(
  "ProblemConcernAct/entryRelationship is how R2.1 nests the problem: an observation directly in the act is read",
  () => {
    const read = convert(direct, { at: DIRECT }).version;
    assert.deepEqual(read["cascade:conditionName"], version["cascade:conditionName"]);
    assert.deepEqual(read["cascade:onsetDate"], version["cascade:onsetDate"]);
  },
);

test("ProblemConcernAct/statusCode/@code beside an unmapped status of a problem held directly is reported", () => {
  const unmapped = change(direct, `${ACT}/observation/entryRelationship/observation/value/@code`, "12345");
  const notes = convert(unmapped, { at: DIRECT }).notes;
  assert.equal(notes[ACT_NOTE]["ccda:concernStatusNotCarriedBesideUnmappedStatus"], "active");
});

test("ProblemConcernAct/statusCode/@code of an act holding the problem directly is clinicalStatus", () => {
  const stateless = change(change(direct, `${ACT}/observation/entryRelationship`, undefined), `${ACT}/observation/effectiveTime/high`, undefined);
  assert.deepEqual(convert(stateless, { at: DIRECT }).version["cascade:clinicalStatus"], ["active"]);
});

// C-CDA R2.1 Encounter Diagnosis "wraps relevant problems or diagnoses at the close of a visit or that need to be followed
// after the visit", so an end there may be the visit's own last day.
const visit = readFileSync(new URL("./encounter.xml", import.meta.url), "utf8");
const DIAGNOSIS = "//act/entryRelationship/observation";
const SEEN = '<low value="20240214"/>';
const followed = (high, own = "") =>
  convert(add(visit, DIAGNOSIS, `<effectiveTime>${SEEN}${high}</effectiveTime>${own}`), { at: DIAGNOSIS });
const STATED = `<entryRelationship typeCode="REFR"><observation classCode="OBS" moodCode="EVN"><templateId root="2.16.840.1.113883.10.20.22.4.6"/>
  <value xsi:type="CD" code="413322009" codeSystem="${SNOMED}"/></observation></entryRelationship>`;

test("IVL_TS/high of a visit's diagnosis is its abatementDate and no clinicalStatus, reported: the end may be the visit's", () => {
  const read = followed('<high value="20240214"/>');
  assert.equal(read.version["cascade:clinicalStatus"], undefined);
  assert.deepEqual(read.version["cascade:abatementDate"], ["2024-02-14^^xsd:date"]);
  assert.deepEqual(read.notes["effectiveTime/high/@value"], { "ccda:visitDiagnosisEndNotStatus": "20240214" });
  const unknown = followed('<high nullFlavor="UNK"/>');
  assert.equal(unknown.version["cascade:clinicalStatus"], undefined);
  assert.deepEqual(unknown.notes["effectiveTime/high/@nullFlavor"], { "ccda:visitDiagnosisEndNotStatus": "UNK" });
});

test("IVL_TS/high of a visit's diagnosis that states a status of its own, or an end that has not come, is not reported", () => {
  const stated = followed('<high value="20240214"/>', STATED);
  assert.deepEqual(stated.version["cascade:clinicalStatus"], ["resolved"]);
  assert.equal(stated.notes["effectiveTime/high/@value"], undefined);
  for (const high of ["", '<high value="20260101"/>']) {
    const read = followed(high);
    assert.equal(read.version["cascade:clinicalStatus"], undefined, high);
    assert.equal(read.notes["effectiveTime/high/@value"], undefined, high);
  }
});

// The CDA R2 schema says of IVL_TS that "only two of the three properties high, low, and width need to be stated and the third
// can be derived", and that a width is "the difference between high and low boundary".
const lasting = (width, low = "20140401", document = ONGOING) =>
  convert(add(change(document, `${TIME}/low/@value`, low), TIME, width), { at });
const WIDTH = "effectiveTime/width/@value";
const endOf = (read) => read.version["cascade:abatementDate"];

test("IVL_TS/width beside a low is the end, as a high is: the abatementDate, and inactive where it has come", () => {
  for (const [width, low, end] of [['value="3" unit="d"', "20140401", "2014-04-04"], ['value="2" unit="wk"', "20140401", "2014-04-15"],
    ['value="72" unit="h"', "20140401", "2014-04-04"], ['value="3" unit="d"', "201404012330-0500", "2014-04-04"],
    ['value="0" unit="d"', "20140401", "2014-04-01"]]) {
    const read = lasting(`<width ${width}/>`, low);
    assert.deepEqual(endOf(read), [`${end}^^xsd:date`], width);
    assert.deepEqual(read.version["cascade:clinicalStatus"], ["inactive"], width);
    assert.equal(read.notes[ACT_NOTE]["ccda:concernStatusNotCarriedBesideEnd"], "active", width);
  }
});

test("IVL_TS/width that has passed, and whose last day is not known, is inactive with no abatementDate", () => {
  for (const [width, low] of [['value="1" unit="mo"', "20140401"], ['value="1" unit="a"', "20140401"], ['value="5" unit="h"', "20140401"],
    ['value="3" unit="d"', "201404"], ['value="3" unit="d"', "2014"]]) {
    const read = lasting(`<width ${width}/>`, low);
    assert.equal(endOf(read), undefined, width);
    assert.deepEqual(read.version["cascade:clinicalStatus"], ["inactive"], width);
  }
});

test("IVL_TS/width that gives no end, or one that has not come, leaves the concern's status", () => {
  for (const width of ['value="3"', 'value="3" unit="1"', 'value="3" unit="{episode}"', 'value="-3" unit="d"', 'unit="d"', 'nullFlavor="UNK"']) {
    const read = lasting(`<width ${width}/>`);
    assert.equal(endOf(read), undefined, width);
    assert.deepEqual(read.version["cascade:clinicalStatus"], ["active"], width);
  }
  const later = lasting('<width value="10000" unit="d"/>');
  assert.deepEqual(endOf(later), ["2041-08-17^^xsd:date"]);
  assert.deepEqual(later.version["cascade:clinicalStatus"], ["active"]);
  const noLow = convert(add(change(ONGOING, `${TIME}/low`, undefined), TIME, '<width value="3" unit="d"/>'), { at }).version;
  assert.deepEqual([noLow["cascade:abatementDate"], noLow["cascade:clinicalStatus"]], [undefined, ["active"]]);
});

test("IVL_TS/width of a concern act is the concern's, and never the problem's end", () => {
  const concern = change(ONGOING, `${ACT}/effectiveTime/low/@value`, "20140401");
  const over = add(concern, `${ACT}/effectiveTime`, '<width value="3" unit="d"/>');
  const ongoing = convert(over, { at }).version;
  assert.deepEqual([ongoing["cascade:abatementDate"], ongoing["cascade:clinicalStatus"]], [undefined, ["active"]]);
  const longer = add(concern, `${ACT}/effectiveTime`, '<width value="10000" unit="d"/>');
  const ended = lasting('<width value="3" unit="d"/>', "20140401", longer).version;
  assert.deepEqual([ended["cascade:abatementDate"], ended["cascade:clinicalStatus"]], [["2014-04-04^^xsd:date"], ["inactive"]]);
});

test("IVL_TS/width of a visit's diagnosis is its abatementDate and no clinicalStatus, reported as a high is", () => {
  const read = followed('<width value="1" unit="d"/>');
  assert.equal(read.version["cascade:clinicalStatus"], undefined);
  assert.deepEqual(endOf(read), ["2024-02-15^^xsd:date"]);
  assert.deepEqual(read.notes[WIDTH], { "ccda:visitDiagnosisEndNotStatus": "1" });
});

// What the adapter does besides, that a reader would want stated.

test("POCD_MT000040.Section/code/@code of the problem list is conditionCategory problem-list-item", () => {
  assert.deepEqual(version["cascade:conditionCategory"], ["problem-list-item"]);
});

test(
  "POCD_MT000040.Section/code/@code of an encounter diagnoses section is conditionCategory encounter-diagnosis",
  () => {
    assert.deepEqual(carried(SECTION_CODE, "46240-8", "cascade:conditionCategory"), ["encounter-diagnosis"]);
  },
);

test("POCD_MT000040.Section/code/@code that the concept map does not hold is no conditionCategory", () => {
  assert.equal(carried(SECTION_CODE, "99999-9", "cascade:conditionCategory"), undefined);
});

test("ProblemStatus/value/@displayName that is not the concept map's label is reported, the code carried", () => {
  assert.deepEqual(carried(STATUS_DISPLAY, "Going", "cascade:clinicalStatus"), ["active"]);
  assert.equal(noted(STATUS_DISPLAY, "Going", STATUS_DISPLAY_NOTE)["ccda:observationValueDisplayNameNotCarried"],
    "Going");
});

test("ProblemConcernAct/id is not read: the condition is named by its own id", () => {
  assert.equal(convert(change(source, `${ACT}/id/@extension`, "concern-2"), { at }).record.id, record.id);
});

test("IVL_TS/low/@value is part of what names a problem that has no id", () => {
  const withoutId = change(source, `${at}/id`, undefined);
  const later = change(withoutId, `${TIME}/low/@value`, "20190315");
  assert.notEqual(convert(later, { at }).record.id, convert(withoutId, { at }).record.id);
});

test("a problem that has no id is named by its value's code, code system and text, negation and status", () => {
  const withoutId = change(source, `${at}/id`, undefined);
  const named = convert(withoutId, { at }).record.id;
  const nameWith = (path, value) => convert(change(withoutId, path, value), { at }).record.id;
  assert.notEqual(nameWith(CODE, "38341003"), named, "code");
  assert.notEqual(nameWith(CODE_SYSTEM, OTHER_SYSTEM), named, "code system");
  assert.notEqual(nameWith(ORIGINAL_TEXT, "High blood pressure"), named, "text");
  assert.notEqual(nameWith(NEGATION, "true"), named, "negation");
  assert.notEqual(nameWith(STATUS_VALUE, "73425007"), named, "status");
});

// A second problem entry beside the first, without what the first was given.
const SECOND = () => {
  const entry = source.slice(source.indexOf('<entry typeCode="DRIV">'), source.indexOf("</entry>") + "</entry>".length);
  return entry.replace('extension="concern-1"', 'extension="concern-2"').replace('extension="problem-1"', 'extension="problem-2"');
};
const beside = (document) => add(document, "//structuredBody/component/section", SECOND());
const first = (document) => convert(beside(document), { at: "//entry/act/entryRelationship/observation" });
const second = (document) => convert(beside(document), { at: "//entry[2]/act/entryRelationship/observation" });

const related = (inside, type = 'typeCode="SUBJ" inversionInd="true"') => `<entryRelationship ${type}>${inside}</entryRelationship>`;
const comment = ({ text = "<text>Seen at home</text>", status = "completed", negated = "" } = {}) =>
  related(`<act classCode="ACT" moodCode="EVN"${negated}><templateId root="2.16.840.1.113883.10.20.22.4.64"/><code code="48767-8" codeSystem="2.16.840.1.113883.6.1"/>${text}<statusCode code="${status}"/></act>`);
const aged = ({ value = '<value xsi:type="PQ" value="57" unit="a"/>', status = "completed", negated = "" } = {}) =>
  related(`<observation classCode="OBS" moodCode="EVN"${negated}><templateId root="2.16.840.1.113883.10.20.22.4.31"/><code code="445518008" codeSystem="${SNOMED}"/><statusCode code="${status}"/>${value}</observation>`);
const support = (status = "completed") =>
  related(`<observation classCode="OBS" moodCode="EVN"><templateId root="2.16.840.1.113883.10.20.22.4.2"/><id root="2.16.840.1.113883.19.5.99999.8" extension="sup-1"/><code code="8480-6" codeSystem="2.16.840.1.113883.6.1" displayName="Systolic blood pressure"/><statusCode code="${status}"/><value xsi:type="PQ" value="150" unit="mm[Hg]"/></observation>`, 'typeCode="SPRT"');
const qualifier = (name, code, display) =>
  `<qualifier><name code="${name}" codeSystem="${SNOMED}"/><value code="${code}" codeSystem="${SNOMED}" displayName="${display}"/></qualifier>`;
const ARM = qualifier("363698007", "368208006", "Left upper arm");
const LEFT = qualifier("272741003", "7771000", "Left");
const qualified = (qualifiers) => convert(add(source, VALUE, qualifiers), { at });

test("ProblemObservation/id/@extension is a dct:identifier typed by its root", () => {
  assert.deepEqual(version["dct:identifier"], ["problem-1^^urn:oid:2.16.840.1.113883.19.5.99999.5"]);
});

test("ProblemObservation/id that is a bare UUID is the sourceRecordId and not repeated as an identifier; a second one is", () => {
  const bare = change(change(source, `${at}/id/@extension`, undefined), `${at}/id/@root`, "F9E8D7C6-1111-4222-8333-444455556666");
  assert.equal(convert(bare, { at }).version["dct:identifier"], undefined);
  const two = convert(add(bare, at, '<id root="0A0B0C0D-1111-4222-8333-444455556666"/>'), { at }).version;
  assert.deepEqual(two["dct:identifier"], ["urn:uuid:0a0b0c0d-1111-4222-8333-444455556666^^urn:ietf:rfc:3986"]);
});

test("ProblemObservation/id whose root is neither an OID nor a UUID is reported: it has no system", () => {
  const odd = convert(add(source, at, '<id root="not-an-oid" extension="X-1"/>'), { at });
  assert.deepEqual(odd.version["dct:identifier"], version["dct:identifier"]);
  assert.equal(odd.notes[""]["ccda:identifierNoSystem"], "X-1");
});

test("ProblemObservation/code is the conditionTypeText and conditionTypeCode, never a problem-list item", () => {
  assert.deepEqual(version["cascade:conditionTypeText"], ["Problem"]);
  assert.deepEqual(version["cascade:conditionTypeCode"], [`${SNOMED_IRI}55607006`]);
  assert.deepEqual(version["cascade:conditionCategory"], ["problem-list-item"]);
  const empty = convert(add(change(source, `${at}/code`, undefined), at, "<code/>"), { at }).version;
  assert.equal(empty["cascade:conditionTypeText"], undefined);
  assert.equal(empty["cascade:conditionTypeCode"], undefined);
});

test("coded-part: words beside a nullFlavor other than OTH or UNC are carried, and the nullFlavor reported", () => {
  const coded = (flavor) =>
    convert(add(change(source, `${at}/code`, undefined), at, `<code nullFlavor="${flavor}" displayName="Complaint"/>`), { at });
  assert.deepEqual(coded("NI").version["cascade:conditionTypeText"], ["Complaint"]);
  assert.equal(coded("NI").version["cascade:valueAbsentForReason"], undefined);
  assert.equal(coded("NI").notes["code/@nullFlavor"]["ccda:nullFlavorBesideWordsNotCarried"], "NI");
  assert.deepEqual(coded("OTH").version["cascade:conditionTypeText"], ["Complaint"]);
  assert.equal(coded("OTH").version["cascade:valueAbsentForReason"], undefined);
  const beside = convert(add(change(source, `${at}/code`, undefined), at, `<code nullFlavor="UNK" code="55607006" codeSystem="${SNOMED}" displayName="Problem"/>`), { at });
  assert.deepEqual(beside.version["cascade:conditionTypeText"], ["Problem"]);
});

test("ProblemObservation/value/qualifier naming a finding site is the bodySite; another qualifier is reported", () => {
  const read = first(add(source, VALUE, ARM + LEFT));
  assert.deepEqual(read.version["cascade:bodySiteText"], ["Left upper arm"]);
  assert.deepEqual(read.version["cascade:bodySiteCode"], [`${SNOMED_IRI}368208006`]);
  assert.equal(read.notes.value["ccda:valueQualifierNotCarried"], "Left");
  assert.equal(second(add(source, VALUE, ARM)).version["cascade:bodySiteText"], undefined);
});

test("ProblemObservation/value/qualifier: a finding site's name with no codeSystem, as HL7's CCD writes it", () => {
  const bare = '<qualifier><name code="363698007"/><value code="41224006" displayName="Left lower lobe of lung"/></qualifier>';
  assert.deepEqual(qualified(bare).version["cascade:bodySiteText"], ["Left lower lobe of lung"]);
});

test("ProblemObservation/value/qualifier: two finding sites are two texts, and an empty one nothing", () => {
  const two = qualified(ARM + qualifier("363698007", "64033007", "Kidney")).version;
  assert.deepEqual(two["cascade:bodySiteText"], ["Kidney", "Left upper arm"]);
  const none = qualified("<qualifier/>").version;
  assert.equal(none["cascade:bodySiteText"], undefined);
  assert.equal(none["cascade:bodySiteCode"], undefined);
});

test("AgeObservation/value is ageAtOnset, beside the onsetDate the problem also states", () => {
  const read = first(add(source, at, aged()));
  const age = read.node(read.version["cascade:ageAtOnset"]);
  assert.deepEqual(age["cascade:decimalValue"], ["57^^xsd:decimal"]);
  assert.deepEqual(age["cascade:ucumUnit"], ["a"]);
  assert.deepEqual(read.version["cascade:onsetDate"], version["cascade:onsetDate"]);
  assert.equal(second(add(source, at, aged())).version["cascade:ageAtOnset"], undefined);
});

test("AgeObservation alone, with no onset time, is ageAtOnset and no onsetDate", () => {
  const read = convert(add(change(source, TIME, undefined), at, aged()), { at }).version;
  assert.ok(read["cascade:ageAtOnset"]);
  assert.equal(read["cascade:onsetDate"], undefined);
});

test("AgeObservation that is negated or not done is reported, and an empty one writes nothing", () => {
  for (const age of [aged({ status: "cancelled" }), aged({ negated: ' negationInd="true"' })]) {
    const read = convert(add(source, at, age), { at });
    assert.equal(read.version["cascade:ageAtOnset"], undefined, age);
    assert.equal(read.notes["entryRelationship[2]/observation"]["ccda:ageAtOnsetNotCarried"], "57", age);
  }
  const empty = convert(add(source, at, aged({ value: '<value xsi:type="PQ"/>' })), { at }).version;
  assert.equal(empty["cascade:ageAtOnset"], undefined);
});

test("AgeObservation/value/@nullFlavor writes no age and is reported: no age is absent for a reason", () => {
  const read = convert(add(source, at, aged({ value: '<value xsi:type="PQ" nullFlavor="UNK"/>' })), { at });
  assert.equal(read.version["cascade:ageAtOnset"], undefined);
  assert.equal(read.version["cascade:valueAbsentForReason"], undefined);
  assert.equal(read.notes["entryRelationship[2]/observation"]["ccda:ageAtOnsetNotCarried"], "UNK");
});

test("CommentActivity/text is the addedNoteText of the record it comments on, and of no other", () => {
  const two = comment() + comment({ text: '<text><reference value="#problem1"/></text>' });
  const read = first(add(source, at, two));
  assert.deepEqual(read.version["cascade:addedNoteText"], ["Primary hypertension\nActive", "Seen at home"]);
  assert.equal(second(add(source, at, two)).version["cascade:addedNoteText"], undefined);
});

test("CommentActivity that is negated or not done is reported, and an empty one writes nothing", () => {
  for (const one of [comment({ status: "cancelled" }), comment({ negated: ' negationInd="true"' })]) {
    const read = convert(add(source, at, one), { at });
    assert.equal(read.version["cascade:addedNoteText"], undefined, one);
    assert.equal(read.notes["entryRelationship[2]/act"]["ccda:commentNotCarried"], "Seen at home", one);
  }
  const empty = convert(add(source, at, comment({ text: "<text/>" })), { at }).version;
  assert.equal(empty["cascade:addedNoteText"], undefined);
});

const SUPPORTED = "//entry/act/entryRelationship/observation/entryRelationship[2]/observation";

test("ProblemObservation/entryRelationship[@typeCode=SPRT] is a record of its own, the detail of an evidence", () => {
  const document = add(source, at, support());
  const problem = first(document);
  const supporting = convert(beside(document), { at: SUPPORTED });
  assert.deepEqual(supporting.record["rdf:type"], ["cascade:Observation"]);
  assert.deepEqual(supporting.version["cascade:testCode"], ["http://loinc.org/rdf/8480-6"]);
  assert.equal(supporting.version["cascade:observationCategory"], undefined);
  assert.deepEqual(problem.node(problem.version["cascade:evidence"])["cascade:evidenceDetail"], [supporting.record.id]);
  assert.equal(second(document).version["cascade:evidence"], undefined);
});

test("ProblemObservation/entryRelationship[@typeCode=SPRT] that is not done is evidence of nothing, and is reported", () => {
  const read = convert(add(source, at, support("cancelled")), { at });
  assert.equal(read.version["cascade:evidence"], undefined);
  assert.ok("ccda:evidenceNotLinked" in read.notes["entryRelationship[2]/observation"]);
  const empty = convert(add(source, at, related("<observation/>", 'typeCode="SPRT"')), { at });
  assert.equal(empty.version["cascade:evidence"], undefined);
});

test("ProblemObservation with no id: what tells it from another is also its type, site, age, evidence and comment", () => {
  const unidentified = change(source, `${at}/id`, undefined);
  const named = (document) => convert(document, { at }).record.id;
  const pairs = {
    "type name": [unidentified, change(unidentified, `${at}/code/@displayName`, "Complaint")],
    site: [add(unidentified, VALUE, ARM), add(unidentified, VALUE, ARM.replace("Left upper arm", "Arm"))],
    age: [add(unidentified, at, aged()), add(unidentified, at, aged({ value: '<value xsi:type="PQ" value="58" unit="a"/>' }))],
    evidence: [unidentified, add(unidentified, at, support())],
    comment: [unidentified, add(unidentified, at, comment())],
  };
  for (const [field, [one, other]] of Object.entries(pairs)) assert.notEqual(named(one), named(other), field);
});

test("AgeObservation: the first of two ages is ageAtOnset, and a differing second is reported", () => {
  const older = aged({ value: '<value xsi:type="PQ" value="58" unit="a"/>' });
  const read = convert(add(source, at, aged() + older), { at });
  assert.equal(read.version["cascade:ageAtOnset"].length, 1);
  assert.deepEqual(read.node(read.version["cascade:ageAtOnset"])["cascade:decimalValue"], ["57^^xsd:decimal"]);
  assert.equal(read.notes["entryRelationship[3]/observation"]["ccda:onlyFirstCarried"], "58");
});

// Supporting observations: what each is beside the other statements of the document.
const SPRT = 'typeCode="SPRT"';
const SUPPORT_ID = '<id root="2.16.840.1.113883.19.5.99999.8" extension="sup-1"/>';
const RESULT = `<observation classCode="OBS" moodCode="EVN"><templateId root="2.16.840.1.113883.10.20.22.4.2"/>${SUPPORT_ID}<code code="8480-6" codeSystem="2.16.840.1.113883.6.1" displayName="Systolic blood pressure"/><statusCode code="completed"/><value xsi:type="PQ" value="150" unit="mm[Hg]"/></observation>`;
const RESULTS = `<component><section><templateId root="2.16.840.1.113883.10.20.22.2.3.1"/><code code="30954-2" codeSystem="2.16.840.1.113883.6.1"/><title>Results</title><text/><entry><organizer classCode="BATTERY" moodCode="EVN"><templateId root="2.16.840.1.113883.10.20.22.4.1"/><id root="2.16.840.1.113883.19.5.99999.8" extension="org"/><code code="1" codeSystem="${SNOMED}"/><statusCode code="completed"/><component>${RESULT}</component></organizer></entry></section></component>`;
const withResult = (document) => add(document, "//structuredBody", RESULTS);
const RESULT_AT = "//organizer/component/observation";
const detail = (made) => [].concat(made.version["cascade:evidence"] ?? []).flatMap((node) => made.node(node)["cascade:evidenceDetail"]);
const pointer = related(`<observation classCode="OBS" moodCode="EVN">${SUPPORT_ID}<code code="8480-6" codeSystem="2.16.840.1.113883.6.1"/><statusCode code="completed"/></observation>`, SPRT);
const mood = (code) => support().replace('moodCode="EVN"', `moodCode="${code}"`);

test("a supporting observation with the id of a result is that record: none is made, and the result keeps its name", () => {
  const alone = convert(withResult(source), { at: RESULT_AT }).record.id;
  for (const one of [support(), pointer]) {
    const document = withResult(add(source, at, one));
    const read = convert(document, { at });
    const result = convert(document, { at: RESULT_AT });
    assert.equal(result.record.id, alone);
    assert.deepEqual(detail(read), [alone]);
    assert.deepEqual(reported(document, "ccda:entryIdRepeated"), []);
    assert.deepEqual(reported(document, "ccda:evidenceMentionNotCarried"), []);
  }
  const differing = withResult(add(source, at, support().replace('value="150"', 'value="90"')));
  assert.equal(convert(differing, { at: RESULT_AT }).record.id, alone);
  assert.equal(reported(differing, "ccda:evidenceMentionNotCarried").length, 1);
});

test("a supporting observation with the id of a listed problem is that problem, which keeps its name", () => {
  const listed = convert(beside(source), { at: "//entry[2]/act/entryRelationship/observation" }).record.id;
  const same = related(`<observation classCode="OBS" moodCode="EVN"><templateId root="2.16.840.1.113883.10.20.22.4.4"/><id root="2.16.840.1.113883.19.5.99999.5" extension="problem-2"/><code code="55607006" codeSystem="${SNOMED}"/><statusCode code="completed"/><value xsi:type="CD" code="59621000" codeSystem="${SNOMED}"/></observation>`, SPRT);
  const document = beside(add(source, at, same));
  assert.equal(second(add(source, at, same)).record.id, listed);
  assert.deepEqual(detail(convert(document, { at: "//entry/act/entryRelationship/observation" })), [listed]);
});

test("a supporting observation holding only an id and a code nothing else states is named by its id, with no record", () => {
  const read = convert(add(source, at, pointer), { at });
  assert.equal(detail(read).length, 1);
  assert.match(detail(read)[0], /^urn:uuid:/);
  assert.deepEqual(detail(read), detail(convert(add(source, at, support()), { at })));
  assert.throws(() => convert(add(source, at, pointer), { at: SUPPORTED }), /no record/);
});

test("a supporting observation in a mood other than EVN is no record and no evidence, and is reported", () => {
  for (const code of ["INT", "GOL"]) {
    const document = add(source, at, mood(code));
    assert.equal(convert(document, { at }).version["cascade:evidence"], undefined, code);
    assert.throws(() => convert(document, { at: SUPPORTED }), /no record/, code);
    assert.deepEqual(reported(document, "ccda:evidenceNotLinked"), [code]);
  }
});

test("what a key does not write leaves a problem's name, and what this adds makes no id repeated", () => {
  const unidentified = change(source, `${at}/id`, undefined);
  const named = (document) => convert(document, { at }).record.id;
  const supported = add(unidentified, at, support());
  const commented = add(unidentified, at, comment());
  const typed = add(source, at, support());
  const same = {
    "status displayName": [unidentified, change(unidentified, STATUS_DISPLAY, "active")],
    "type codeSystemName": [unidentified, change(unidentified, `${at}/code/@codeSystemName`, "SNOMED")],
    "another observation": [unidentified, add(unidentified, at, related('<observation classCode="OBS" moodCode="EVN"><code code="75328-5" codeSystem="2.16.840.1.113883.6.1"/><value xsi:type="CD" code="67334001" codeSystem="2.16.840.1.113883.6.96"/></observation>', 'typeCode="REFR"'))],
    "comment white space": [commented, add(unidentified, at, comment({ text: "<text>\n  Seen at home\n </text>" }))],
    "support codeSystemName": [supported, add(unidentified, at, support().replace('displayName="Systolic', 'codeSystemName="LOINC" displayName="Systolic'))],
  };
  for (const [field, [one, other]] of Object.entries(same)) assert.equal(named(other), named(one), field);
  for (const detailed of [comment(), aged(), support()]) {
    const twice = add(add(source, at, detailed), "//structuredBody/component/section", SECOND().replace('extension="problem-2"', 'extension="problem-1"'));
    assert.deepEqual(reported(twice, "ccda:entryIdRepeated"), [], detailed);
  }
  assert.equal(named(typed), record.id);
});

test("ProblemConcernAct/effectiveTime/high: a nullFlavor other than UNK says nothing resolved, and is reported", () => {
  const high = (flavor) => change(change(source, `${TIME}/high/@value`, undefined), `${TIME}/high/@nullFlavor`, flavor);
  assert.equal(convert(high("UNK"), { at }).absent["cascade:abatementDate"], `${CODES}/nullflavor/UNK`);
  for (const flavor of ["NA", "NI", "PINF"]) {
    assert.equal(convert(high(flavor), { at }).absent["cascade:abatementDate"], undefined, flavor);
    assert.deepEqual(reported(high(flavor), "ccda:endNullFlavorNotCarried"), [flavor]);
  }
});

test("ProblemObservation/value/@code of NullFlavor under another code system is why the code is absent, and no code", () => {
  const read = convert(change(change(source, `${VALUE}/translation`, undefined), CODE, "UNK"), { at });
  assert.equal(read.version["cascade:conditionCode"], undefined);
  assert.equal(read.absent["cascade:conditionCode"], "https://ns.cascadeprotocol.org/codes/nullflavor/UNK");
});

// SNOMED CT: 408729009 Finding context; 410516002 Known absent, 410594000 Definitely not present, a kind of it, 410515003 Known present.
const context = (code) => qualifier("408729009", code, "Finding context");
const ABSENT = context("410516002");

test("ProblemObservation/value/qualifier saying Known absent or Definitely not present is statedAbsent, and the condition keeps its name and code", () => {
  for (const code of ["410516002", "410594000"]) {
    const read = qualified(context(code));
    statedAbsent(read.version, code);
    assert.deepEqual(read.version["cascade:conditionName"], version["cascade:conditionName"], code);
    assert.deepEqual(read.version["cascade:conditionCode"], version["cascade:conditionCode"], code);
    assert.equal(read.notes.value?.["ccda:valueQualifierNotCarried"], undefined, code);
    assert.equal(read.record.id, record.id, code);
  }
  assert.equal(qualified(context("410515003")).version["cascade:statedAbsent"], undefined);
});

test("ProblemObservation/value/qualifier saying it is absent: with no id, it is named as a negated problem is, never as a present one", () => {
  const withoutId = change(source, `${at}/id`, undefined);
  const named = (document) => convert(document, { at }).record.id;
  const absent = named(add(withoutId, VALUE, ABSENT));
  assert.notEqual(absent, named(withoutId));
  assert.equal(absent, named(change(withoutId, NEGATION, "true")));
});

// C-CDA gives "no known conditions" to a negationInd of true with 64572001 Disease, and to nothing else.
test("ProblemObservation/value/qualifier saying 64572001 is absent is that statedAbsent, never none known", () => {
  const read = convert(add(change(source, CODE, "64572001"), VALUE, ABSENT), { at }).version;
  statedAbsent(read);
  assert.equal(read["cascade:noneKnownCode"], undefined);
});

test("ProblemObservation/value/qualifier saying absent on a value that names nothing makes no record", () => {
  namesNothing(add(change(textless, VALUE, undefined), at, `<value xsi:type="CD" nullFlavor="NI">${ABSENT}</value>`), at);
});

// Shown as a problem with no qualifier is, and each qualifier reported.
const shown = (document, held, told) => {
  const read = convert(document, { at });
  assert.equal(read.version["cascade:statedAbsent"], undefined, told);
  assert.deepEqual(read.version["cascade:conditionName"], version["cascade:conditionName"], told);
  assert.deepEqual(read.notes.value["ccda:valueQualifierNotCarried"], held, told);
};

test("ProblemObservation/value/qualifier saying Probably not present is a possibility: the problem is shown, and the qualifier reported", () => {
  shown(add(source, VALUE, context("410593006")), "Finding context");
});

test("ProblemObservation/value/qualifier saying something else than the finding is absent leaves the problem shown, and is reported", () => {
  shown(add(source, VALUE, qualifier("246112005", "2667000", "Severity")), "Severity", "another name");
  shown(add(source, VALUE, `<qualifier><name nullFlavor="UNK"/><value code="2667000" codeSystem="${SNOMED}" displayName="Absent"/></qualifier>`), "Absent", "a name that is not known");
});

// 2667000 Absent is no value of a finding's context in SNOMED CT, and a qualifier with no name, or a name of no
// code system, says no context.
test("ProblemObservation/value/qualifier that is not SNOMED CT's finding context and a value of it leaves the problem shown", () => {
  shown(add(source, VALUE, context("2667000")), "Finding context");
  for (const name of ["", '<name code="408729009"/>']) {
    shown(add(source, VALUE, `<qualifier>${name}<value code="410516002" codeSystem="${SNOMED}"/></qualifier>`), "410516002", name);
  }
});

test("ProblemObservation/value/qualifier saying absent beside one that contradicts or narrows it leaves the problem shown", () => {
  for (const [other, held] of [[context("410515003"), "Finding context"], [LEFT, ["Finding context", "Left"]], [qualifier("408731000", "410513005", "In the past"), ["Finding context", "In the past"]]]) {
    shown(add(source, VALUE, ABSENT + other), held, other);
  }
});

// SNOMED CT's context of a finding is three: whether it is present, when, and of whom.
test("ProblemObservation/value/qualifier saying absent, now, of the patient, or at a site the record carries, is statedAbsent", () => {
  const now = qualifier("408731000", "410512000", "Current or specified");
  const self = qualifier("408732007", "410604004", "Subject of record");
  statedAbsent(qualified(ABSENT + now + self).version);
  const site = qualified(ABSENT + ARM).version;
  statedAbsent(site);
  assert.deepEqual(site["cascade:bodySiteText"], ["Left upper arm"]);
});

test("ProblemObservation/value: one of two values absent leaves the problem shown; both absent is statedAbsent", () => {
  const second = (inside) => `<value xsi:type="CD" code="38341003" codeSystem="${SNOMED}" displayName="Hypertension">${inside}</value>`;
  shown(add(source, at, second(ABSENT)), "Finding context");
  const one = add(source, VALUE, ABSENT);
  assert.equal(convert(add(one, at, second("")), { at }).version["cascade:statedAbsent"], undefined);
  statedAbsent(convert(add(one, at, second(ABSENT)), { at }).version);
  statedAbsent(convert(add(one, at, '<value xsi:type="CD" nullFlavor="NI"/>'), { at }).version);
});

test("ProblemObservation/@negationInd true with a value saying absent is statedAbsent, and the qualifier is reported", () => {
  const read = convert(add(change(source, NEGATION, "true"), VALUE, ABSENT), { at });
  statedAbsent(read.version);
  assert.equal(read.notes.value["ccda:valueQualifierNotCarried"], "Finding context");
});

test("ProblemObservation/participant saying what it names is absent is no denial of the problem", () => {
  const pollen = `<participant typeCode="CSM"><participantRole classCode="MANU"><playingEntity classCode="MMAT"><code code="256277009" codeSystem="${SNOMED}">${ABSENT}</code></playingEntity></participantRole></participant>`;
  assert.equal(convert(add(source, at, pollen), { at }).version["cascade:statedAbsent"], undefined);
});

// C-CDA's guidance allows 160245001 No current problems or disability.
test("ProblemObservation/value of 160245001 is noneKnownCode, and no condition of that name; negated, it makes no record", () => {
  const none = add(change(textless, VALUE, undefined), at, `<value xsi:type="CD" code="160245001" codeSystem="${SNOMED}" displayName="No current problems or disability"/>`);
  const read = convert(none, { at }).version;
  assert.deepEqual(read["cascade:noneKnownCode"], [`${SNOMED_IRI}160245001`]);
  for (const term of ["conditionName", "conditionCode", "statedAbsent"]) assert.equal(read[`cascade:${term}`], undefined, term);
  namesNothing(change(none, NEGATION, "true"), at);
  const both = convert(add(none, at, `<value xsi:type="CD" code="38341003" codeSystem="${SNOMED}" displayName="Hypertension"/>`), { at }).version;
  assert.equal(both["cascade:noneKnownCode"], undefined);
  assert.ok(both["cascade:conditionCode"].includes(`${SNOMED_IRI}38341003`));
});

test("ProblemObservation/value of 160245001 whose words name a problem is that problem, never none known, and the disagreement is reported", () => {
  const read = convert(add(change(textless, VALUE, undefined), at,
    `<value xsi:type="CD" code="160245001" codeSystem="${SNOMED}"><originalText>Epilepsy</originalText></value>`), { at });
  assert.equal(read.version["cascade:noneKnownCode"], undefined);
  assert.deepEqual(read.version["cascade:conditionName"], ["Epilepsy"]);
  assert.equal(read.notes[""]["ccda:noneKnownCodeBesideOtherWords"], "Epilepsy");
});
