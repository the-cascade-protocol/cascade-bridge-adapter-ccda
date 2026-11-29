// How each field of a C-CDA procedure is mapped: a test for each line of vocab/ccda-carried.txt that a procedure entry
// reaches, its name starting with that line. tests/procedure.xml is converted once; a test that needs the document to
// differ converts a copy with one place changed. Places are XPath, as `change` and `add` of the Bridge's
// small-tests.mjs take them, and a note's place is written relative to the procedure ("code/@code").
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { add, change, convert } from "../../cascade-bridge-rs/hosts/node/small-tests.mjs";

const source = readFileSync(new URL("./procedure.xml", import.meta.url), "utf8");
const at = "//entry/procedure";
const { version, record } = convert(source, { at });
const converted = (path, value) => convert(change(source, path, value), { at });
const carried = (path, value, term) => converted(path, value).version[term];

// The elements of the sample that a test changes or removes.
const CODE = `${at}/code`;
const TIME = `${at}/effectiveTime`;

// The places a test sets or removes, written once.
const TEMPLATE = `${at}/templateId/@root`;
const NEGATION = `${at}/@negationInd`;
const ID = `${at}/id`;
const STATUS = `${at}/statusCode/@code`;
const TEXT = `${at}/text`;
const ONSET = `${TIME}/@value`;
const CODE_VALUE = `${CODE}/@code`;
const CODE_SYSTEM = `${CODE}/@codeSystem`;
const CODE_FLAVOR = `${CODE}/@nullFlavor`;
const ORIGINAL_TEXT = `${CODE}/originalText`;
const TRANSLATION = `${CODE}/translation`;
const TRANSLATION_CODE = `${TRANSLATION}/@code`;
const TRANSLATION_SYSTEM = `${TRANSLATION}/@codeSystem`;

const CODES = "https://ns.cascadeprotocol.org/codes";
const NULL_FLAVOR_SYSTEM = "2.16.840.1.113883.5.1008";
const ABSENT_REASON_SYSTEM = "2.16.840.1.113883.4.642.4.1048";
const OTHER_SYSTEM = "2.16.840.1.113883.5.1";
const SNOMED = "2.16.840.1.113883.6.96";
const UNKNOWN = { "cascade:procedureCode": `${CODES}/nullflavor/UNK` };
const alone = change(source, TRANSLATION, undefined);
const ASKED = `<translation code="asked-unknown" codeSystem="${ABSENT_REASON_SYSTEM}"/>`;
const reasonsOf = (result) => result.node(result.version["cascade:valueAbsentForReason"])["cascade:absentReasonCode"];
const unlisted = (code) => coded(code, NULL_FLAVOR_SYSTEM);
const coded = (code, system) => convert(change(change(alone, CODE_VALUE, code), CODE_SYSTEM, system), { at });
const flavored = (flavor) =>
  convert(change(change(change(alone, CODE_VALUE, undefined), CODE_SYSTEM, undefined), CODE_FLAVOR, flavor), { at });
const timed = (fragment, document = source) => convert(add(change(document, TIME, undefined), at, fragment), { at });
const withoutId = change(source, ID, undefined);
const unnamedBy = (document) => convert(document, { at }).record.id;
const nameOf = (document) => convert(document, { at }).version["cascade:procedureName"];

test(
  "ProcedureActivityProcedure = 2.16.840.1.113883.10.20.22.4.14: a procedure with this template is a medical procedure",
  () => {
    assert.deepEqual(record["rdf:type"], ["cascade:MedicalProcedure"]);
    assert.throws(() => convert(change(source, TEMPLATE, "1.2.3"), { at }), /no record/);
  },
);

test("ProcedureActivityProcedure/text is narrativeText: the narrative the text references", () => {
  assert.deepEqual(version["cascade:narrativeText"], ["Screening colonoscopy\n14 February 2024"]);
});

test("ProcedureActivityProcedure/text written in the element, with no reference, is narrativeText as written", () => {
  assert.deepEqual(carried(TEXT, "Colonoscopy done", "cascade:narrativeText"), ["Colonoscopy done"]);
});

test("ProcedureActivityProcedure/statusCode/@code is workflowStatus, through the concept map", () => {
  assert.deepEqual(version["cascade:workflowStatus"], ["completed"]);
  assert.deepEqual(carried(STATUS, "active", "cascade:workflowStatus"), ["in-progress"]);
});

test("ProcedureActivityProcedure/statusCode/@code of aborted and cancelled is stopped and not-done", () => {
  const states = ["aborted", "cancelled"].map((code) => carried(STATUS, code, "cascade:workflowStatus")[0]);
  assert.deepEqual(states, ["stopped", "not-done"]);
});

test("ProcedureActivityProcedure/statusCode/@code that the concept map does not hold is reported, not carried", () => {
  assert.equal(carried(STATUS, "bogus", "cascade:workflowStatus"), undefined);
  assert.equal(converted(STATUS, "bogus").notes["statusCode/@code"]["ccda:procedureStatusNotMapped"], "bogus");
});

test("ProcedureActivityProcedure/@negationInd true is workflowStatus not-done, whatever the statusCode", () => {
  assert.deepEqual(carried(NEGATION, "true", "cascade:workflowStatus"), ["not-done"]);
});

test("ProcedureActivityProcedure/@negationInd false leaves workflowStatus to the statusCode", () => {
  assert.deepEqual(carried(NEGATION, "false", "cascade:workflowStatus"), ["completed"]);
});

test("IVL_TS/@value is procedureDate, typed by how precisely it was written", () => {
  assert.deepEqual(version["cascade:procedureDate"], ["2024-02-14^^xsd:date"]);
  assert.deepEqual(carried(ONSET, "2024", "cascade:procedureDate"), ["2024^^xsd:gYear"]);
});

test("IVL_TS/low/@value is procedureDate where the time has no value of its own", () => {
  const ranged = timed('<effectiveTime><low value="20240215"/></effectiveTime>');
  assert.deepEqual(ranged.version["cascade:procedureDate"], ["2024-02-15^^xsd:date"]);
});

test("IVL_TS/@value written to the minute is padded to the second", () => {
  const padded = carried(ONSET, "202402141030-0500", "cascade:procedureDate");
  assert.deepEqual(padded, ["2024-02-14T10:30:00-05:00^^xsd:dateTime"]);
});

test("IVL_TS/@value written to the minute: the time as written is kept", () => {
  const minute = converted(ONSET, "202402141030-0500");
  assert.deepEqual(minute.node(minute.version["cascade:paddedDateTime"])["cascade:timeAsWritten"],
    ["202402141030-0500"]);
});

test("ProcedureActivityProcedure/effectiveTime/@nullFlavor is why there is no procedureDate", () => {
  const unknown = timed('<effectiveTime nullFlavor="UNK"/>');
  assert.deepEqual(unknown.absent, { "cascade:procedureDate": `${CODES}/nullflavor/UNK` });
});

test("ProcedureActivityProcedure/effectiveTime/low/@nullFlavor is why there is no procedureDate", () => {
  const unknown = timed('<effectiveTime><low nullFlavor="UNK"/></effectiveTime>');
  assert.deepEqual(unknown.absent, { "cascade:procedureDate": `${CODES}/nullflavor/UNK` });
});

test("ProcedureActivityProcedure/effectiveTime/@nullFlavor that is no NullFlavor code is reported", () => {
  assert.equal(timed('<effectiveTime nullFlavor="QQ"/>').notes[""]["ccda:nullFlavorNotListed"], "QQ");
});

// Kept beside allergy's IVL_TS/high/@value: the procedure's own date is the field that names it.
test("IVL_TS/@value is part of what names a procedure that has no id", () => {
  const later = change(withoutId, ONSET, "20250214");
  assert.notEqual(unnamedBy(later), unnamedBy(withoutId));
});

test("ProcedureActivityProcedure/code/originalText is procedureName: the narrative it references", () => {
  assert.deepEqual(version["cascade:procedureName"], ["Screening colonoscopy"]);
});

test("ProcedureActivityProcedure/code/originalText written in the element is procedureName as written", () => {
  assert.deepEqual(nameOf(change(source, ORIGINAL_TEXT, "Colonoscopy exam")), ["Colonoscopy exam"]);
});

test("ProcedureActivityProcedure/code/@displayName is procedureName where the code has no originalText", () => {
  assert.deepEqual(nameOf(change(source, ORIGINAL_TEXT, undefined)), ["Colonoscopy"]);
});

test("ProcedureActivityProcedure/code/@code is a procedureCode, in the IRI of its code system", () => {
  assert.deepEqual(version["cascade:procedureCode"], ["http://snomed.info/id/73761001", `${CODES}/cpt/45378`]);
});

test(
  "ProcedureActivityProcedure/code/@codeSystem: a code system with no IRI stem is procedureCodeInOtherSystem",
  () => {
    const other = carried(CODE_SYSTEM, OTHER_SYSTEM, "cascade:procedureCodeInOtherSystem");
    assert.deepEqual(other, ["73761001^^urn:oid:2.16.840.1.113883.5.1"]);
  },
);

test("ProcedureActivityProcedure/code/@codeSystem: ICD-9-CM procedure codes are a procedureCode", () => {
  const icd9 = carried(CODE_SYSTEM, "2.16.840.1.113883.6.104", "cascade:procedureCode");
  assert.deepEqual(icd9, [`${CODES}/cpt/45378`, `${CODES}/icd9cm/73761001`]);
});

test("ProcedureActivityProcedure/code/@codeSystem: a code with no code system is reported, not carried", () => {
  assert.equal(converted(CODE_SYSTEM, undefined).notes[""]["ccda:codeNotCarried"], "73761001");
});

test("ProcedureActivityProcedure/code/translation/@code is a procedureCode", () => {
  assert.ok(version["cascade:procedureCode"].includes(`${CODES}/cpt/45378`));
});

test("ProcedureActivityProcedure/code/translation/@codeSystem: a system with no IRI stem is in another system", () => {
  const other = carried(TRANSLATION_SYSTEM, OTHER_SYSTEM, "cascade:procedureCodeInOtherSystem");
  assert.deepEqual(other, ["45378^^urn:oid:2.16.840.1.113883.5.1"]);
});

test("ProcedureActivityProcedure/code/translation/@codeSystem: a SNOMED CT translation is a second code", () => {
  const twice = change(change(source, TRANSLATION_CODE, "34000"), TRANSLATION_SYSTEM, SNOMED);
  assert.deepEqual(convert(twice, { at }).version["cascade:procedureCode"],
    ["http://snomed.info/id/34000", "http://snomed.info/id/73761001"]);
});

test("ProcedureActivityProcedure/code/translation/@codeSystem: a CPT translation is a second CPT code", () => {
  const twice = change(change(source, CODE_VALUE, "99213"), CODE_SYSTEM, "2.16.840.1.113883.6.12");
  const codes = convert(twice, { at }).version["cascade:procedureCode"];
  assert.deepEqual(codes, [`${CODES}/cpt/45378`, `${CODES}/cpt/99213`]);
});

test("ProcedureActivityProcedure/code/@nullFlavor is why there is no procedureCode", () => {
  const unknown = flavored("UNK");
  assert.equal(unknown.version["cascade:procedureCode"], undefined);
  assert.deepEqual(unknown.absent, UNKNOWN);
});

test("ProcedureActivityProcedure/code/@nullFlavor that is no NullFlavor code is reported", () => {
  assert.equal(flavored("XYZ").notes[""]["ccda:nullFlavorNotListed"], "XYZ");
});

test(
  "ProcedureActivityProcedure/code/@code in the NullFlavor code system is the reason there is no procedureCode",
  () => {
    assert.deepEqual(coded("UNK", NULL_FLAVOR_SYSTEM).absent, UNKNOWN);
  },
);

test(
  "ProcedureActivityProcedure/code/@code in the data-absent-reason code system is the reason there is no procedureCode",
  () => {
    const asked = coded("asked-unknown", ABSENT_REASON_SYSTEM);
    assert.deepEqual(asked.absent, { "cascade:procedureCode": `${CODES}/data-absent-reason/asked-unknown` });
  },
);

test(
  "ProcedureActivityProcedure/code/@code in the NullFlavor code system, beside a code in a translation, is dropped",
  () => {
    const unknown = convert(change(change(source, CODE_VALUE, "UNK"), CODE_SYSTEM, NULL_FLAVOR_SYSTEM), { at });
    assert.deepEqual(unknown.version["cascade:procedureCode"], [`${CODES}/cpt/45378`]);
    assert.deepEqual(unknown.absent, {});
  },
);

test(
  "ProcedureActivityProcedure/code/translation/@code in the NullFlavor code system, beside the code, is dropped",
  () => {
    const beside = convert(add(alone, CODE, `<translation code="UNK" codeSystem="${NULL_FLAVOR_SYSTEM}"/>`), { at });
    assert.deepEqual(beside.version["cascade:procedureCode"], ["http://snomed.info/id/73761001"]);
    assert.deepEqual(beside.absent, {});
  },
);

test(
  "ProcedureActivityProcedure/code/translation/@code in the NullFlavor code system is the reason there is no code",
  () => {
    const sole = change(change(change(source, CODE_VALUE, undefined), CODE_SYSTEM, undefined), TRANSLATION_CODE, "UNK");
    const unknown = convert(change(sole, TRANSLATION_SYSTEM, NULL_FLAVOR_SYSTEM), { at });
    assert.deepEqual(unknown.absent, UNKNOWN);
  },
);

test("ProcedureActivityProcedure/code/@code that is no absent reason of its system is reported, not carried", () => {
  assert.equal(unlisted("FOO").version["cascade:procedureCode"], undefined);
  assert.equal(unlisted("FOO").notes["code/@code"]["ccda:absentReasonNotCarried"], "FOO");
});

test("ProcedureActivityProcedure/code/@code of an absent reason in lower case is reported, not carried", () => {
  assert.equal(unlisted("unk").version["cascade:procedureCode"], undefined);
  assert.equal(unlisted("unk").notes["code/@code"]["ccda:absentReasonNotCarried"], "unk");
});

// Beyond the list: what the mapping does that a reader would want stated.

test("ProcedureActivityProcedure/code/@code: a reason in each code system is carried, both as the reason", () => {
  const both = convert(add(change(change(alone, CODE_VALUE, "UNK"), CODE_SYSTEM, NULL_FLAVOR_SYSTEM), CODE, ASKED),
    { at });
  assert.deepEqual(reasonsOf(both), [`${CODES}/data-absent-reason/asked-unknown`, `${CODES}/nullflavor/UNK`]);
});

test("IVL_TS/@value written to the hour is padded to the second", () => {
  const hour = carried(ONSET, "2023053114-0500", "cascade:procedureDate");
  assert.deepEqual(hour, ["2023-05-31T14:00:00-05:00^^xsd:dateTime"]);
});

const bare = change(change(alone, CODE_VALUE, undefined), CODE_SYSTEM, undefined);
const reasoned = (...codes) => add(bare, CODE, codes.map((code) => `<translation code="${code}" codeSystem="${NULL_FLAVOR_SYSTEM}"/>`).join(""));
const bound = (name) => `<effectiveTime><${name} nullFlavor="QQ"/></effectiveTime>`;

test("ProcedureActivityProcedure/code/translation/@code that is no absent reason of its system is reported", () => {
  const notes = convert(reasoned("FOO", "BAR"), { at }).notes;
  assert.equal(notes["code/translation/@code"]["ccda:absentReasonNotCarried"], "FOO");
  assert.equal(notes["code/translation[2]/@code"]["ccda:absentReasonNotCarried"], "BAR");
});

test("ProcedureActivityProcedure/code/translation/@code that is no absent reason beside a carried code", () => {
  const beside = add(alone, CODE, `<translation code="FOO" codeSystem="${NULL_FLAVOR_SYSTEM}"/>`);
  assert.equal(convert(beside, { at }).notes["code/translation/@code"], undefined);
});

test("ProcedureActivityProcedure/code/@code that is no absent reason beside a carried translation", () => {
  const beside = convert(change(change(source, CODE_VALUE, "FOO"), CODE_SYSTEM, NULL_FLAVOR_SYSTEM), { at });
  assert.equal(beside.notes["code/@code"], undefined);
});

test("ProcedureActivityProcedure/code/translation/@codeSystem: no code system is reported, not carried", () => {
  assert.equal(converted(TRANSLATION_SYSTEM, undefined).notes[""]["ccda:codeNotCarried"], "45378");
});

test("IVL_TS/low/@nullFlavor that is no NullFlavor code is reported, not carried", () => {
  assert.equal(timed(bound("low")).notes[""]["ccda:nullFlavorNotListed"], "QQ");
});

test("IVL_TS/high/@nullFlavor that is no NullFlavor code is reported, not carried", () => {
  assert.equal(timed(bound("high")).notes[""]["ccda:nullFlavorNotListed"], "QQ");
});
