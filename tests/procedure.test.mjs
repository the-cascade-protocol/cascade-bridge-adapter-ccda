// How each field of a C-CDA procedure is carried: a test for each field that a procedure entry
// reaches, its name starting with the field's place. tests/procedure.xml is converted once; a test that needs the document to
// differ converts a copy with one place changed. Places are XPath, as `change` and `add` of
// small-tests.mjs take them, and a note's place is written relative to the procedure ("code/@code").
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { add, audit, change, convert, records, reported } from "./small-tests.mjs";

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
const OTHER_SYSTEM = "2.16.840.1.113883.19.5";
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

// C-CDA general guidance: "If the sender wants to state "no known", a negationInd can be used on the corresponding act
// (substanceAdministration, Procedure, etc.)". SNOMED CT 71388002 is Procedure, any procedure.
test("ProcedureActivityProcedure/@negationInd of an event of the general code for a procedure says none is known: no record, reported", () => {
  const worded = change(change(alone, MOOD, "EVN"), NEGATION, "true");
  const event = change(worded, `${at}/text`, undefined);
  const coded = (inside) => add(change(event, CODE, undefined), at, `<code code="71388002" codeSystem="${SNOMED}" displayName="Procedure">${inside}</code>`);
  const made = (document) => records(document).filter(({ type }) => type === "cascade:MedicalProcedure");
  assert.deepEqual(made(coded("")), []);
  assert.equal(reported(coded(""), "ccda:noneKnownNotCarried").length, 1);
  assert.equal(made(coded("<originalText>Appendectomy</originalText>")).length, 1);
  assert.equal(made(change(coded(""), NEGATION, "false")).length, 1);
  // The entry's own text names the procedure.
  assert.equal(made(add(coded(""), at, '<text><reference value="#proc1"/></text>')).length, 1);
});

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

test("ProcedureActivityProcedure/statusCode/@code of held and new, which never began, is not-done, and of suspended on-hold", () => {
  const states = ["held", "new", "suspended"].map((code) => carried(STATUS, code, "cascade:workflowStatus"));
  assert.deepEqual(states, [["not-done"], ["not-done"], ["on-hold"]]);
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

test("ProcedureActivityProcedure/@moodCode INT: its statusCode is reported, not carried", () => {
  const planned = converted(MOOD, "INT");
  assert.equal(planned.notes["statusCode/@code"]["ccda:plannedActStateNotCarried"], "completed");
});

// C-CDA on FHIR reads a negated INT as a request that it not be done (CF-medications: "set .doNotPerform=true").
test("ProcedureActivityProcedure/@negationInd true in a mood of a plan is doNotPerform, and never planned or not-done", () => {
  for (const mood of ["INT", "ARQ", "PRMS", "PRP", "RQO", "APT"]) {
    const denied = convert(change(change(source, MOOD, mood), NEGATION, "true"), { at });
    assert.deepEqual(denied.version["cascade:doNotPerform"], ["true^^xsd:boolean"], mood);
    for (const term of ["planned", "plannedTime", "workflowStatus", "procedureDate"])
      assert.equal(denied.version[`cascade:${term}`], undefined, `${mood} ${term}`);
    assert.deepEqual(denied.version["cascade:procedureName"], version["cascade:procedureName"], mood);
    assert.equal(denied.notes["@negationInd"], undefined, mood);
    assert.equal(denied.notes["statusCode/@code"]["ccda:plannedActStateNotCarried"], "completed", mood);
  }
});

// HL7's example "No Planned Tests": "a nullFlavor of OTH is used to represent the negation of any planned procedure".
const PLANS = ["INT", "RQO", "PRP", "ARQ", "PRMS", "APT"];
const unplanned = (code, { mood = "RQO", negated = "true", beside = "" } = {}) => {
  const bare = change(change(alone, CODE, undefined), TEXT, undefined);
  return add(change(change(bare, MOOD, mood), NEGATION, negated), at, code + beside);
};
const OTH = (words) => `<code nullFlavor="OTH"><originalText>${words}</originalText></code>`;
const ANY = (inside = "", display = "Procedure") => `<code code="71388002" codeSystem="${SNOMED}" displayName="${display}">${inside}</code>`;
const proceduresOf = (document) => records(document).filter(({ type }) => type === "cascade:MedicalProcedure").length;

test("ProcedureActivityProcedure/@negationInd in a mood of a plan that says none is planned makes no record, and is reported", () => {
  const none = [ANY(), ANY("<originalText>No planned procedures</originalText>"), ANY("", "No planned procedures"), OTH("No planned procedures"),
    OTH("No Planned Tests."), OTH("No procedures scheduled at this time"), OTH("None planned"), OTH("None"),
    `<code nullFlavor="OTH"><translation code="71388002" codeSystem="${SNOMED}" displayName="Procedure"/></code>`,
    `${OTH("No planned procedures")}<text>No planned procedures</text>`, '<code nullFlavor="OTH"/><text>No planned procedures</text>'];
  for (const code of none)
    for (const mood of PLANS) {
      const read = unplanned(code, { mood });
      assert.equal(proceduresOf(read), 0, `${mood} ${code}`);
      assert.equal(reported(read, "ccda:noneKnownNotCarried").length, 1, `${mood} ${code}`);
    }
});

test("ProcedureActivityProcedure/@negationInd in a mood of a plan that names a procedure anywhere is doNotPerform", () => {
  const colonoscopy = `code="73761001" codeSystem="${SNOMED}"`;
  const named = [OTH("Colonoscopy"), OTH("No planned colonoscopy"), OTH("No planned procedures except colonoscopy"), OTH("No surgery"),
    ANY("<originalText>Colonoscopy</originalText>"), ANY("", "Colonoscopy"), ANY(`<translation ${colonoscopy}/>`),
    ANY('<translation nullFlavor="OTH" displayName="Colonoscopy"/>'), `${ANY()}<text>Colonoscopy</text>`,
    `<code nullFlavor="OTH"><originalText>No planned procedures</originalText><translation ${colonoscopy}/></code>`,
    `<code code="X1" codeSystem="${OTHER_SYSTEM}"><originalText>No planned procedures</originalText></code>`,
    `${ANY()}<methodCode code="51316009" codeSystem="${SNOMED}"/>`, `${ANY()}<targetSiteCode code="181255000" codeSystem="${SNOMED}"/>`,
    '<code nullFlavor="UNK"/>'];
  for (const code of named)
    for (const mood of PLANS) {
      const read = unplanned(code, { mood });
      assert.deepEqual(convert(read, { at }).version["cascade:doNotPerform"], ["true^^xsd:boolean"], `${mood} ${code}`);
      assert.deepEqual(reported(read, "ccda:noneKnownNotCarried"), [], `${mood} ${code}`);
    }
  // Not negated, it is as it was.
  assert.equal(proceduresOf(unplanned(ANY(), { negated: "false" })), 1);
});

test("ProcedureActivityProcedure/@negationInd false, or true of an event, is no doNotPerform", () => {
  const intended = convert(change(change(source, MOOD, "INT"), NEGATION, "false"), { at }).version;
  assert.deepEqual(intended["cascade:planned"], ["true^^xsd:boolean"]);
  assert.equal(intended["cascade:doNotPerform"], undefined);
  assert.equal(carried(NEGATION, "true", "cascade:doNotPerform"), undefined);
});

test("ProcedureActivityProcedure/effectiveTime of one planned not to be done is reported, each of its times, and is no plannedTime", () => {
  const denied = change(change(source, MOOD, "INT"), NEGATION, "true");
  const notes = (document) => convert(document, { at }).notes;
  assert.ok(notes(denied)["effectiveTime/@value"]["ccda:timeNotToBeDoneNotCarried"]);
  const ranged = timed('<effectiveTime><low value="20261002"/><high value="20261102"/></effectiveTime>', denied);
  assert.equal(ranged.version["cascade:plannedTime"], undefined);
  assert.equal(ranged.notes["effectiveTime/low/@value"]["ccda:timeNotToBeDoneNotCarried"], "20261002");
  assert.equal(ranged.notes["effectiveTime/high/@value"]["ccda:timeNotToBeDoneNotCarried"], "20261102");
  const unknown = timed('<effectiveTime nullFlavor="UNK"/>', denied);
  assert.equal(unknown.version["cascade:valueAbsentForReason"], undefined);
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
    assert.deepEqual(other, ["73761001^^urn:oid:2.16.840.1.113883.19.5"]);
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
  assert.deepEqual(other, ["45378^^urn:oid:2.16.840.1.113883.19.5"]);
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

test("ProcedureActivityProcedure/id/@extension is a dct:identifier", () => {
  assert.deepEqual(version["dct:identifier"], ["proc-1^^urn:oid:2.16.840.1.113883.19.5.99999.5"]);
});

const SNOMED_IRI = "http://snomed.info/id/";
const related = (type, inside) => `<entryRelationship typeCode="${type}">${inside}</entryRelationship>`;
const site = (code, display, element = "targetSiteCode") => `<${element} code="${code}" codeSystem="${SNOMED}" displayName="${display}"/>`;
const method = (code, display) => site(code, display, "methodCode");
const HYPERTENSION = `<value xsi:type="CD" code="59621000" codeSystem="${SNOMED}" displayName="Essential hypertension"/>`;
const indication = ({ value = HYPERTENSION, id = "problem-1", status = "completed", negated = "" } = {}) =>
  related("RSON", `<observation classCode="OBS" moodCode="EVN"${negated}><templateId root="2.16.840.1.113883.10.20.22.4.19"/><id root="2.16.840.1.113883.19.5.99999.5" extension="${id}"/><code code="404684003" codeSystem="${SNOMED}"/><statusCode code="${status}"/>${value}</observation>`);
const comment = (words) =>
  related("SUBJ", `<act classCode="ACT" moodCode="EVN"><templateId root="2.16.840.1.113883.10.20.22.4.64"/><code code="48767-8" codeSystem="2.16.840.1.113883.6.1"/><text>${words}</text><statusCode code="completed"/></act>`);
const having = (fragment, document = source) => convert(add(document, at, fragment), { at });
const ENTRY_XML = source.slice(source.indexOf('<entry typeCode="DRIV">'), source.indexOf("</entry>") + "</entry>".length);
// A second procedure beside the first, with nothing the first was given.
const other = (fragment) =>
  convert(add(add(source, at, fragment), "//structuredBody/component/section", ENTRY_XML.replace('extension="proc-1"', 'extension="proc-2"')),
    { at: "//entry[2]/procedure" });
const PROBLEM = (negated = "") => `<component><section><code code="11450-4" codeSystem="2.16.840.1.113883.6.1"/><title>Problems</title><entry><act classCode="ACT" moodCode="EVN"><templateId root="2.16.840.1.113883.10.20.22.4.3"/><statusCode code="active"/><entryRelationship typeCode="SUBJ"><observation classCode="OBS" moodCode="EVN"${negated}><templateId root="2.16.840.1.113883.10.20.22.4.4"/><id root="2.16.840.1.113883.19.5.99999.5" extension="problem-1"/><code code="55607006" codeSystem="${SNOMED}"/><statusCode code="completed"/>${HYPERTENSION}</observation></entryRelationship></act></entry></section></component>`;
const withProblem = (fragment, negated) => add(add(source, at, fragment), "//structuredBody", PROBLEM(negated));
const problemIn = (document) => convert(document, { at: "//component[2]/section/entry/act/entryRelationship/observation" }).record.id;

test("ProcedureActivityProcedure/methodCode is procedureMethodText and procedureMethodCode, one for each", () => {
  const read = having(method("103699006", "Laparoscopic approach") + method("129304002", "Excision"));
  assert.deepEqual(read.version["cascade:procedureMethodText"], ["Excision", "Laparoscopic approach"]);
  assert.deepEqual(read.version["cascade:procedureMethodCode"], [`${SNOMED_IRI}103699006`, `${SNOMED_IRI}129304002`]);
  assert.equal(other(method("129304002", "Excision")).version["cascade:procedureMethodText"], undefined);
  assert.equal(having("<methodCode/>").version["cascade:procedureMethodText"], undefined);
});

test("ProcedureActivityProcedure/targetSiteCode is bodySiteText and bodySiteCode, one for each", () => {
  const read = having(site("28273000", "Bile duct") + site("71854001", "Colon"));
  assert.deepEqual(read.version["cascade:bodySiteText"], ["Bile duct", "Colon"]);
  assert.deepEqual(read.version["cascade:bodySiteCode"], [`${SNOMED_IRI}28273000`, `${SNOMED_IRI}71854001`]);
  assert.equal(other(site("71854001", "Colon")).version["cascade:bodySiteText"], undefined);
  assert.equal(having("<targetSiteCode/>").version["cascade:bodySiteText"], undefined);
});

test("ProcedureActivityProcedure/approachSiteCode is reported, and is no body site", () => {
  const read = having(site("368208006", "Left upper arm", "approachSiteCode"));
  assert.equal(read.version["cascade:bodySiteText"], undefined);
  assert.equal(read.notes["approachSiteCode/@code"]["ccda:procedureApproachSiteNotCarried"], "368208006");
});

test("Indication/value of a procedure is reasonCode and reasonText", () => {
  const read = having(indication());
  assert.deepEqual(read.version["cascade:reasonCode"], [`${SNOMED_IRI}59621000`]);
  assert.deepEqual(read.version["cascade:reasonText"], ["Essential hypertension"]);
  assert.equal(other(indication()).version["cascade:reasonCode"], undefined);
  const empty = having(indication({ value: "<value/>", id: "nothing" })).version;
  assert.equal(empty["cascade:reasonText"], undefined);
  assert.equal(empty["cascade:reasonCode"], undefined);
});

test("Indication/id naming a problem of the document is reasonCondition: that problem's record", () => {
  for (const one of [indication(), indication({ value: "" })]) {
    const document = withProblem(one);
    assert.deepEqual(convert(document, { at }).version["cascade:reasonCondition"], [problemIn(document)], one);
  }
});

test("Indication/id naming no problem that is present is no reasonCondition, and alone is reported", () => {
  for (const document of [having(indication({ value: "" })), convert(withProblem(indication({ value: "" }), ' negationInd="true"'), { at })]) {
    assert.equal(document.version["cascade:reasonCondition"], undefined);
    assert.equal(document.notes["entryRelationship/observation"]["ccda:indicationReferenceNotCarried"], "problem-1");
  }
});

test("Indication of a procedure that is negated or not done gives no reason, and is reported", () => {
  for (const one of [indication({ status: "cancelled" }), indication({ negated: ' negationInd="true"' })]) {
    const read = convert(withProblem(one), { at });
    for (const term of ["cascade:reasonCode", "cascade:reasonText", "cascade:reasonCondition"]) {
      assert.equal(read.version[term], undefined, `${term} ${one}`);
    }
    assert.equal(read.notes["entryRelationship/observation"]["ccda:reasonNotCarried"], "59621000", one);
  }
});

test("ProcedureActivityObservation = 2.16.840.1.113883.10.20.22.4.13 is a procedure with the same fields", () => {
  const entry = `<entry><observation classCode="OBS" moodCode="EVN"><templateId root="2.16.840.1.113883.10.20.22.4.13"/><id root="2.16.840.1.113883.19.5.99999.5" extension="proc-obs-1"/><code code="5880005" codeSystem="${SNOMED}" displayName="Physical examination"/><statusCode code="completed"/><effectiveTime value="20240214"/><value xsi:type="CD" nullFlavor="NA"/>${site("71854001", "Colon")}</observation></entry>`;
  const read = convert(add(source, "//structuredBody/component/section", entry), { at: "//entry[2]/observation" });
  assert.deepEqual(read.record["rdf:type"], ["cascade:MedicalProcedure"]);
  assert.deepEqual(read.version["cascade:procedureName"], ["Physical examination"]);
  assert.deepEqual(read.version["cascade:procedureDate"], ["2024-02-14^^xsd:date"]);
  assert.deepEqual(read.version["cascade:bodySiteText"], ["Colon"]);
});

test("CommentActivity of a procedure is its addedNoteText", () => {
  assert.deepEqual(having(comment("Well tolerated")).version["cascade:addedNoteText"], ["Well tolerated"]);
});

test("ProcedureActivityProcedure with no id: what tells it from another is also its method, site, reason and comment", () => {
  const unidentified = change(source, ID, undefined);
  const named = (fragment) => convert(add(unidentified, at, fragment), { at }).record.id;
  const pairs = {
    method: ["", method("129304002", "Excision")],
    "method name": [method("129304002", "Excision"), method("129304002", "Resection")],
    site: ["", site("71854001", "Colon")],
    reason: [indication(), indication({ value: HYPERTENSION.replace("Essential hypertension", "Hypertension") })],
    "reason id": [indication({ value: "" }), indication({ value: "", id: "problem-2" })],
    comment: ["", comment("Card")],
  };
  for (const [field, [one, two]] of Object.entries(pairs)) assert.notEqual(named(one), named(two), field);
});

test("Indication/value under a nullFlavor: its words are the reason; nothing is reported, and so is a nullFlavor but OTH", () => {
  const value = (inside) => indication({ value: `<value xsi:type="CD" ${inside}/>`, id: "nothing" });
  const other = having(value('nullFlavor="OTH" displayName="Fall"')).version;
  assert.deepEqual(other["cascade:reasonText"], ["Fall"]);
  assert.equal(other["cascade:valueAbsentForReason"], undefined);
  const unknown = having(value('nullFlavor="NI" displayName="Fall"'));
  assert.deepEqual(unknown.version["cascade:reasonText"], ["Fall"]);
  assert.equal(unknown.notes["entryRelationship/observation/value/@nullFlavor"]["ccda:nullFlavorBesideWordsNotCarried"], "NI");
  for (const [inside, held] of [['nullFlavor="OTH"', "OTH"]]) {
    const read = having(value(inside));
    assert.equal(read.version["cascade:reasonText"], undefined, inside);
    assert.equal(read.version["cascade:valueAbsentForReason"], undefined, inside);
    assert.equal(read.notes["entryRelationship/observation/value"]["ccda:reasonNotCarried"], held, inside);
  }
});

test("ProcedureActivityProcedure/targetSiteCode beside one that is absent states no absent reason", () => {
  const read = having(site("71854001", "Colon") + '<targetSiteCode nullFlavor="UNK"/>').version;
  assert.deepEqual(read["cascade:bodySiteText"], ["Colon"]);
  assert.equal(read["cascade:valueAbsentForReason"], undefined);
});

test("reasonCondition is a condition's record only: an id of a supporting Problem Observation is reported", () => {
  const supporting = `<entryRelationship typeCode="SPRT"><observation classCode="OBS" moodCode="EVN"><templateId root="2.16.840.1.113883.10.20.22.4.4"/><id root="2.16.840.1.113883.19.5.99999.5" extension="sup-9"/><code code="55607006" codeSystem="${SNOMED}"/><statusCode code="completed"/><value xsi:type="CD" code="271737000" codeSystem="${SNOMED}" displayName="Anemia"/></observation></entryRelationship>`;
  const document = add(withProblem(indication({ id: "sup-9" })), "//act/entryRelationship/observation", supporting);
  const read = convert(document, { at });
  assert.equal(read.version["cascade:reasonCondition"], undefined);
  assert.equal(read.notes["entryRelationship/observation"]["ccda:indicationReferenceNotCarried"], "sup-9");
});

const VISIT_ID = '<id root="2.16.840.1.113883.19.5.99999.8" extension="visit-1"/>';
const HEADER_VISIT = `<componentOf><encompassingEncounter>${VISIT_ID}<effectiveTime value="20240214"/></encompassingEncounter></componentOf>`;

test("ProcedureActivityProcedure/entryRelationship/encounter is the procedure's visit, and the header's is not", () => {
  const headed = add(source, "/ClinicalDocument", HEADER_VISIT);
  assert.equal(convert(headed, { at }).version["cascade:encounter"], undefined);
  const stated = add(headed, at, `<entryRelationship typeCode="REFR" inversionInd="true"><encounter classCode="ENC" moodCode="EVN">${VISIT_ID}</encounter></entryRelationship>`);
  const visit = convert(stated, { at: "/ClinicalDocument/componentOf/encompassingEncounter" }).record.id;
  assert.deepEqual(convert(stated, { at }).version["cascade:encounter"], [visit]);
});

test("ProcedureActivityProcedure/participant[@typeCode=LOC] playingEntity/name is the locationName", () => {
  const placed = add(source, at, '<participant typeCode="LOC"><participantRole classCode="SDLOC"><playingEntity classCode="PLC"><name>Room 4</name></playingEntity></participantRole></participant>');
  assert.deepEqual(convert(placed, { at }).version["cascade:locationName"], ["Room 4"]);
});

test("ProcedureActivityProcedure/performer is a performer, one node for each", () => {
  const performer = (family) => `<performer><assignedEntity><id nullFlavor="UNK"/><assignedPerson><name><family>${family}</family></name></assignedPerson></assignedEntity></performer>`;
  const made = convert(add(add(source, at, performer("Lind")), at, performer("Holm")), { at });
  const names = made.version["cascade:performer"].map((id) => made.node(id)["foaf:name"][0]).sort();
  assert.deepEqual(names, ["Holm", "Lind"]);
});

test("ProcedureActivityProcedure/performer of a planned procedure, or an ordering provider, is no performer, and is reported", () => {
  const performer = '<performer><assignedEntity><id nullFlavor="UNK"/><assignedPerson><name>Sue Lind</name></assignedPerson></assignedEntity></performer>';
  const planned = convert(change(add(source, at, performer), MOOD, "INT"), { at });
  assert.equal(planned.version["cascade:performer"], undefined);
  assert.equal(planned.notes["performer"]["ccda:plannedPerformerNotCarried"], "Sue Lind");
  const ordering = convert(add(source, at, performer.replace("<performer>", '<performer><functionCode code="OP" codeSystem="2.16.840.1.113883.12.443"/>')), { at });
  assert.equal(ordering.version["cascade:performer"], undefined);
  assert.equal(ordering.notes["performer"]["ccda:performerNotWhoActed"], "Sue Lind");
});

const KNOWN_ABSENT = `<qualifier><name code="408729009" codeSystem="${SNOMED}"/><value code="410516002" codeSystem="${SNOMED}"/></qualifier>`;

test("Indication/value saying it is absent gives no reason, not even its words, and is reported", () => {
  const value = `<value xsi:type="CD" code="59621000" codeSystem="${SNOMED}" displayName="Essential hypertension"><originalText>High blood pressure</originalText>${KNOWN_ABSENT}</value>`;
  const read = having(indication({ value, id: "nothing" }));
  for (const term of ["cascade:reasonCode", "cascade:reasonText", "cascade:reasonCondition"]) {
    assert.equal(read.version[term], undefined, term);
  }
  assert.equal(read.notes["entryRelationship/observation"]["ccda:reasonNotCarried"], "59621000");
});

test("Indication/id naming a problem whose value says it is absent is no reasonCondition", () => {
  const document = add(withProblem(indication({ value: "" })), "//component[2]/section/entry/act/entryRelationship/observation/value", KNOWN_ABSENT);
  assert.equal(convert(document, { at }).version["cascade:reasonCondition"], undefined);
});

test("ProcedureActivityProcedure/statusCode/@code nullified is workflowStatus entered-in-error", () => {
  assert.deepEqual(carried(STATUS, "nullified", "cascade:workflowStatus"), ["entered-in-error"]);
});

test("Indication with two values, one saying it is absent, gives the other as the reason, and reports the absent one", () => {
  const absent = `<value xsi:type="CD" code="195967001" codeSystem="${SNOMED}"><originalText>Asthma</originalText>${KNOWN_ABSENT}</value>`;
  const read = having(indication({ value: HYPERTENSION + absent, id: "nothing" }));
  assert.deepEqual(read.version["cascade:reasonText"], having(indication({ id: "nothing" })).version["cascade:reasonText"]);
  assert.equal(read.notes["entryRelationship/observation/value[2]"]["ccda:reasonNotCarried"], "195967001");
});

test("Indication/value saying it is probably not present gives no reason, and is reported", () => {
  const doubted = `<value xsi:type="CD" code="195967001" codeSystem="${SNOMED}"><originalText>Asthma</originalText>${KNOWN_ABSENT.replace("410516002", "410593006")}</value>`;
  const read = having(indication({ value: doubted, id: "nothing" }));
  assert.equal(read.version["cascade:reasonText"], undefined);
  assert.equal(read.notes["entryRelationship/observation/value"]["ccda:reasonNotCarried"], "195967001");
});
