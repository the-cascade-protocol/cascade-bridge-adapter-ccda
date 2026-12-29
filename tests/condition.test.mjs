// How each field of a C-CDA problem is carried: a test for each field that a problem entry
// reaches, its name starting with the field's place. tests/condition.xml is converted once; a test that needs the document to
// differ converts a copy with one place changed. Places are XPath, as `change` and `add` of
// small-tests.mjs take them, and a note's place is written relative to the problem ("value/@code").
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { add, audit, change, convert, namesNothing } from "./small-tests.mjs";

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
const OTHER_SYSTEM = "2.16.840.1.113883.5.1";
const CODES = "https://ns.cascadeprotocol.org/codes";
const NO_CODE = '<value xsi:type="CD" nullFlavor="NI"/>';
const NO_STATUS = change(source, STATUS, undefined);
const withoutStatusObservation = (concernStatus) => convert(change(NO_STATUS, ACT_STATUS, concernStatus), { at });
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
  assert.deepEqual(other, ["59621000^^urn:oid:2.16.840.1.113883.5.1"]);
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
  assert.deepEqual(other, ["I10^^urn:oid:2.16.840.1.113883.5.1"]);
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
  const inactive = convert(change(flavored, ACT_STATUS, "completed"), { at });
  assert.deepEqual(inactive.version["cascade:clinicalStatus"], ["inactive"]);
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

test("ProblemObservation/@negationInd true with value 64572001 or 55607006 is noneKnownCode, and neither statedAbsent nor a condition code", () => {
  for (const code of ["64572001", "55607006"]) {
    const { version: none, notes: lost } = convert(change(change(source, NEGATION, "true"), CODE, code), { at });
    assert.deepEqual(none["cascade:noneKnownCode"], [`http://snomed.info/id/${code}`], code);
    assert.equal(none["cascade:verificationStatus"], undefined, code);
    assert.equal(none["cascade:statedAbsent"], undefined, code);
    assert.equal(none["cascade:conditionCode"], undefined, code);
    assert.equal(none["cascade:conditionCodeInOtherSystem"], undefined, code);
    assert.equal(none["cascade:conditionName"], undefined, code);
    assert.equal(lost["value/@displayName"]["ccda:noKnownProblemsNameNotCarried"], "Essential hypertension", code);
    assert.ok("ccda:noKnownProblemsNameNotCarried" in lost["value/originalText"], code);
  }
});

const negatedProblem = change(source, NEGATION, "true");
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
  const referenced = change(change(change(change(source, NEGATION, "true"), CODE, undefined), DISPLAY, undefined), TRANSLATION, undefined);
  statedAbsent(convert(referenced, { at }).version);
  namesNothing(change(referenced, `${ORIGINAL_TEXT}/reference/@value`, "#nowhere"), at);
});

test("ProblemObservation/@negationInd true with value 55607006: its translation is reported, not carried as a none-known code", () => {
  const none = convert(change(change(source, NEGATION, "true"), CODE, "55607006"), { at });
  assert.deepEqual(none.version["cascade:noneKnownCode"], [`${SNOMED_IRI}55607006`]);
  assert.equal(none.notes[""]["ccda:codeNotCarried"], "2.16.840.1.113883.6.90");
});

test("ProblemObservation/@negationInd true with value 55607006 and a second value: the second is reported, no condition code", () => {
  const second = add(change(change(source, NEGATION, "true"), CODE, "55607006"), at,
    `<value xsi:type="CD" code="38341003" codeSystem="${SNOMED}"/>`);
  const none = convert(second, { at });
  assert.deepEqual(none.version["cascade:noneKnownCode"], [`${SNOMED_IRI}55607006`]);
  assert.equal(none.version["cascade:conditionCode"], undefined);
  assert.equal(none.notes[""]["ccda:codeNotCarried"].includes(SNOMED), true);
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

test("ProblemConcernAct/statusCode/@code of completed, aborted and suspended is clinicalStatus inactive", () => {
  for (const status of ["completed", "aborted", "suspended"]) {
    assert.deepEqual(withoutStatusObservation(status).version["cascade:clinicalStatus"], ["inactive"], status);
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
  const stateless = change(change(direct, `${ACT}/observation/entryRelationship`, undefined), ACT_STATUS, "completed");
  assert.deepEqual(convert(stateless, { at: DIRECT }).version["cascade:clinicalStatus"], ["inactive"]);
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
