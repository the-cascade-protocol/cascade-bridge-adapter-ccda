// How each field of a C-CDA procedure is carried: a test for each field that a procedure entry
// reaches, its name starting with the field's place. tests/procedure.xml is converted once; a test that needs the document to
// differ converts a copy with one place changed. Places are XPath, as `change` and `add` of
// small-tests.mjs take them, and a note's place is written relative to the procedure ("code/@code").
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { add, audit, change, convert } from "./small-tests.mjs";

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
const MOOD = `${at}/@moodCode`;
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
const OTHER_SYSTEM = "2.16.840.1.113883.5.1";
const SNOMED = "2.16.840.1.113883.6.96";
const UNKNOWN = { "cascade:procedureCode": `${CODES}/nullflavor/UNK` };
const alone = change(source, TRANSLATION, undefined);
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

// A Planned Procedure (2.16.840.1.113883.10.20.22.4.41) is a procedure planned: HL7's CCD example writes one in RQO mood.
const PLANNED_TEMPLATE = "2.16.840.1.113883.10.20.22.4.41";
const planning = (mood) => change(change(source, TEMPLATE, PLANNED_TEMPLATE), MOOD, mood);

test("ProcedureActivityProcedure/@moodCode INT is planned true and no workflowStatus: a procedure planned is none done", () => {
  const planned = converted(MOOD, "INT").version;
  assert.deepEqual(planned["cascade:planned"], ["true^^xsd:boolean"]);
  assert.equal(planned["cascade:workflowStatus"], undefined);
  assert.deepEqual(planned["cascade:plannedTime"], ["2024-02-14^^xsd:date"]);
  assert.equal(planned["cascade:procedureDate"], undefined);
  assert.equal(version["cascade:plannedTime"], undefined);
  assert.deepEqual(planned["cascade:procedureName"], version["cascade:procedureName"]);
  assert.equal(version["cascade:planned"], undefined);
  assert.deepEqual(version["cascade:workflowStatus"], ["completed"]);
});

test("ProcedureActivityProcedure/@moodCode INT: its statusCode and its negation are reported, not carried", () => {
  assert.equal(converted(MOOD, "INT").notes["statusCode/@code"]["ccda:plannedActStateNotCarried"], "completed");
  const denied = convert(change(change(source, MOOD, "INT"), NEGATION, "true"), { at });
  assert.deepEqual(denied.version["cascade:planned"], ["true^^xsd:boolean"]);
  assert.equal(denied.version["cascade:workflowStatus"], undefined);
  assert.equal(denied.notes["@negationInd"]["ccda:plannedActStateNotCarried"], "true");
});

test("PlannedProcedure = 2.16.840.1.113883.10.20.22.4.41: a procedure planned in any of the moods of a plan or a request", () => {
  for (const mood of ["INT", "RQO", "PRP", "ARQ", "PRMS", "APT"]) {
    const planned = convert(planning(mood), { at }).version;
    assert.deepEqual(planned["cascade:plannedTime"], ["2024-02-14^^xsd:date"], mood);
    assert.equal(planned["cascade:procedureDate"], undefined, mood);
    assert.deepEqual(converted(MOOD, mood).version["cascade:planned"], ["true^^xsd:boolean"], mood);
    assert.deepEqual(planned["cascade:planned"], ["true^^xsd:boolean"], mood);
    assert.equal(planned["cascade:workflowStatus"], undefined, mood);
    assert.deepEqual(planned["cascade:procedureName"], version["cascade:procedureName"], mood);
  }
});

test("PlannedProcedure/@moodCode EVN, or none of a plan's, makes no record; one stating both templates is read once", () => {
  for (const mood of ["EVN", "DEF", "rqo"]) assert.throws(() => convert(planning(mood), { at }), /no record/, mood);
  const both = add(planning("RQO"), at, `<templateId root="2.16.840.1.113883.10.20.22.4.14"/>`);
  assert.deepEqual(convert(both, { at }).version["cascade:planned"], ["true^^xsd:boolean"]);
});

test("ProcedureActivityProcedure/@moodCode EVN, or anything but a plan's, is no planned: the procedure is done", () => {
  for (const mood of ["EVN", "DEF", "int", 'INT"^^<urn:x> . <urn:x:a> <urn:x:b> "c']) {
    const read = convert(change(source, MOOD, mood), { at }).version;
    assert.equal(read["cascade:planned"], undefined, mood);
    assert.deepEqual(read["cascade:workflowStatus"], ["completed"], mood);
  }
});

test("a planned procedure's effectiveTime/low is plannedTime, and its high is reported, not written", () => {
  const stay = timed('<effectiveTime><low value="20260215"/><high value="20260216"/></effectiveTime>', change(source, MOOD, "INT"));
  assert.deepEqual(stay.version["cascade:plannedTime"], ["2026-02-15^^xsd:date"]);
  assert.equal(stay.version["cascade:procedureDate"], undefined);
  assert.equal(stay.version["cascade:procedureEndDate"], undefined);
  assert.equal(stay.notes["effectiveTime/high/@value"]["ccda:plannedEndNotCarried"], "20260216");
});

test("IVL_TS/low/@value is procedureDate where the time has no value of its own", () => {
  const ranged = timed('<effectiveTime><low value="20240215"/></effectiveTime>');
  assert.deepEqual(ranged.version["cascade:procedureDate"], ["2024-02-15^^xsd:date"]);
});

test("IVL_TS/@value is procedureDate", () => {
  const day = converted(ONSET, "20240214");
  assert.deepEqual(day.version["cascade:procedureDate"], ["2024-02-14^^xsd:date"]);
});

const ranged = (low, high) => timed(`<effectiveTime><low value="${low}"/><high value="${high}"/></effectiveTime>`);

test("IVL_TS/high/@value is procedureEndDate, and the low stays procedureDate", () => {
  const stay = ranged("20240214", "20240216");
  assert.deepEqual(stay.version["cascade:procedureDate"], ["2024-02-14^^xsd:date"]);
  assert.deepEqual(stay.version["cascade:procedureEndDate"], ["2024-02-16^^xsd:date"]);
});

test("IVL_TS/high/@value that is the low's is no procedureEndDate: the procedure was one moment", () => {
  assert.equal(ranged("20240214", "20240214").version["cascade:procedureEndDate"], undefined);
});

test("IVL_TS/high/@value is typed by its precision, and one short of the second is padded", () => {
  const padded = ranged("20240214", "202402160930");
  assert.deepEqual(padded.version["cascade:procedureEndDate"], ["2024-02-16T09:30:00^^xsd:dateTime"]);
  const node = padded.node(padded.version["cascade:paddedDateTime"]);
  assert.deepEqual(node["cascade:paddedDateTimeProperty"], ["cascade:procedureEndDate"]);
  assert.deepEqual(node["cascade:timeAsWritten"], ["202402160930"]);
});

test("IVL_TS/high/@nullFlavor is why procedureEndDate is absent, and IVL_TS/@value alone has no end", () => {
  const open = timed('<effectiveTime><low value="20240214"/><high nullFlavor="UNK"/></effectiveTime>');
  assert.equal(open.version["cascade:procedureEndDate"], undefined);
  assert.deepEqual(open.absent, { "cascade:procedureEndDate": "https://ns.cascadeprotocol.org/codes/nullflavor/UNK" });
  assert.equal(version["cascade:procedureEndDate"], undefined);
  assert.deepEqual(timed('<effectiveTime><low value="20240214"/></effectiveTime>').absent, {});
});

test("IVL_TS/high/@value that is the low's in other words is no procedureEndDate", () => {
  assert.equal(ranged("201402140900", "20140214090000").version["cascade:procedureEndDate"], undefined);
});

test("a second IVL_TS whose low is the first's high does not drop the first's end", () => {
  const two = timed('<effectiveTime><low value="20240214"/><high value="20240216"/></effectiveTime><effectiveTime><low value="20240216"/></effectiveTime>');
  assert.deepEqual(two.version["cascade:procedureEndDate"], ["2024-02-16^^xsd:date"]);
});

test("IVL_TS/high/@value that is no time is reported, not carried", () => {
  const unread = ranged("20240214", "2024-02-16");
  assert.equal(unread.version["cascade:procedureEndDate"], undefined);
  assert.equal(unread.notes["effectiveTime/high/@value"]["ccda:timeNotRead"], "2024-02-16");
});

// Kept beside allergy's IVL_TS/high/@value: the procedure's own date is the field that names it.
test("IVL_TS/@value is part of what names a procedure that has no id", () => {
  const later = change(withoutId, ONSET, "20250214");
  assert.notEqual(unnamedBy(later), unnamedBy(withoutId));
});

test("a procedure that has no id is named by its code, code system, text, negation and mood", () => {
  const named = unnamedBy(withoutId);
  assert.notEqual(unnamedBy(change(withoutId, CODE_VALUE, "310861008")), named, "code");
  assert.notEqual(unnamedBy(change(withoutId, CODE_SYSTEM, "2.16.840.1.113883.6.12")), named, "code system");
  assert.notEqual(unnamedBy(change(withoutId, ORIGINAL_TEXT, "Colonoscopy")), named, "text");
  assert.notEqual(unnamedBy(change(withoutId, NEGATION, "true")), named, "negation");
  assert.notEqual(unnamedBy(change(withoutId, MOOD, "INT")), named, "mood");
});

test("a procedure that has no id is named by its mood only where it is not EVN: an EVN keeps the name of one with no mood", () => {
  assert.equal(unnamedBy(change(withoutId, MOOD, "EVN")), unnamedBy(change(withoutId, MOOD, undefined)));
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

// What the adapter does besides, that a reader would want stated.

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

const SPECIMEN = `<specimen typeCode="SPC"><specimenRole classCode="SPEC">
  <id root="a6d7b927-2b70-43c7-bdf3-0e7c4133062c"/>
  <specimenPlayingEntity><code code="57259009" codeSystem="${SNOMED}" displayName="gallbladder bile"/></specimenPlayingEntity>
</specimenRole></specimen>`;

test("ProcedureActivityProcedure/specimen/specimenRole is a Specimen record the procedure links", () => {
  const document = add(source, at, SPECIMEN);
  const sample = convert(document, { at: `${at}/specimen/specimenRole` });
  assert.deepEqual(sample.record["rdf:type"], ["cascade:Specimen"]);
  assert.deepEqual(sample.version["cascade:specimenTypeText"], ["gallbladder bile"]);
  assert.deepEqual(convert(document, { at }).version["cascade:specimen"], [sample.record.id]);
});

test("ProcedureActivityProcedure/specimen of a planned procedure is no specimen taken, and is reported", () => {
  const planned = change(add(source, at, SPECIMEN), MOOD, "INT");
  assert.equal(convert(planned, { at }).version["cascade:specimen"], undefined);
  assert.throws(() => convert(planned, { at: `${at}/specimen/specimenRole` }), /no record/);
  assert.ok(audit(planned).findings.some(({ gap }) => gap === "ccda:plannedSpecimenNotCarried"));
});

test("ProcedureActivityProcedure/specimen of a cancelled or aborted procedure is no specimen taken, and is reported", () => {
  for (const status of ["cancelled", "aborted"]) {
    const notDone = change(add(source, at, SPECIMEN), STATUS, status);
    assert.equal(convert(notDone, { at }).version["cascade:specimen"], undefined, status);
    assert.ok(audit(notDone).findings.some(({ gap }) => gap === "ccda:plannedSpecimenNotCarried"), status);
  }
});
