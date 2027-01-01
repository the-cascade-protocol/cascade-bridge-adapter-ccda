// How each field of a C-CDA medication is carried: a test for each field that a medication
// entry reaches, its name starting with the field's place. tests/medication.xml is converted once; a test that needs the
// document to differ converts a copy with one place changed. Places are XPath, as `change` and `add` of
// small-tests.mjs take them, and a note's place is written relative to the medication ("statusCode/@code").
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { add, change, convert, notCarried, records, reported } from "./small-tests.mjs";

const source = readFileSync(new URL("./medication.xml", import.meta.url), "utf8");
const at = "//entry/substanceAdministration";
const { version, record } = convert(source, { at });
const converted = (path, value) => convert(change(source, path, value), { at });
const carried = (path, value, term) => converted(path, value).version[term];

// The elements of the sample that a test changes or removes.
const TIME = `${at}/effectiveTime[1]`;
const PERIODIC = `${at}/effectiveTime[2]`;
const MATERIAL = `${at}/consumable/manufacturedProduct/manufacturedMaterial`;
const CODE = `${MATERIAL}/code`;
const SIG = `${at}/entryRelationship/substanceAdministration`;

// The places a test sets or removes, written once.
const MOOD = `${at}/@moodCode`;
const NEGATION = `${at}/@negationInd`;
const TEMPLATE = `${at}/templateId/@root`;
const STATUS = `${at}/statusCode/@code`;
const TEXT = `${at}/text`;
const ONSET = `${TIME}/@value`;
const AUTHOR_TIME = `${at}/author/time/@value`;
const AUTHOR_FLAVOR = `${at}/author/time/@nullFlavor`;
const CODE_VALUE = `${CODE}/@code`;
const CODE_SYSTEM = `${CODE}/@codeSystem`;
const DISPLAY = `${CODE}/@displayName`;
const ORIGINAL_TEXT = `${CODE}/originalText`;
const NAME = `${MATERIAL}/name`;
const TRANSLATION = `${CODE}/translation`;
const TRANSLATION_CODE = `${TRANSLATION}/@code`;
const TRANSLATION_SYSTEM = `${TRANSLATION}/@codeSystem`;
const SIG_TEXT = `${SIG}/text`;
const SIG_TEMPLATE = `${SIG}/templateId/@root`;
const INDICATION = `${at}/entryRelationship/observation`;
const INDICATION_TEMPLATE = `${INDICATION}/templateId/@root`;
const REASON_SYSTEM = `${INDICATION}/value/@codeSystem`;
const DOSE = `${at}/doseQuantity`;
const ROUTE = `${at}/routeCode`;

const CODES = "https://ns.cascadeprotocol.org/codes";
const SNOMED = "2.16.840.1.113883.6.96";
const NDC = "2.16.840.1.113883.6.69";
const NCI = "2.16.840.1.113883.3.26.1.1";
const NULL_FLAVOR = `${CODES}/nullflavor/UNK`;
const ndc = (written) => carried(TRANSLATION_CODE, written, "cascade:ndcCode");
const bare = change(change(change(source, ORIGINAL_TEXT, undefined), DISPLAY, undefined), NAME, undefined);
const nameOf = (document) => convert(document, { at }).version["cascade:drugName"];

test(
  "MedicationActivity = 2.16.840.1.113883.10.20.22.4.16: a substance administration with this template is a medication",
  () => {
    assert.deepEqual(record["rdf:type"], ["cascade:PrescribedOrReportedMedication"]);
    assert.throws(() => convert(change(source, TEMPLATE, "1.2.3"), { at }), /no record/);
  },
);

test("MedicationActivity/@moodCode INT is prescribedOrReported prescribed", () => {
  assert.deepEqual(version["cascade:prescribedOrReported"], ["prescribed"]);
});

test("MedicationActivity/@moodCode EVN is prescribedOrReported reportedUse", () => {
  assert.deepEqual(carried(MOOD, "EVN", "cascade:prescribedOrReported"), ["reportedUse"]);
});

test("MedicationActivity/@moodCode that is neither INT nor EVN makes no record", () => {
  assert.throws(() => convert(change(source, MOOD, "RQO"), { at }), /no record/);
});

test("MedicationActivity/@negationInd true in INT mood is doNotPerform true, and the statusCode still says where the order stands", () => {
  const { version: asked } = converted(NEGATION, "true");
  assert.deepEqual(asked["cascade:doNotPerform"], ["true^^xsd:boolean"]);
  assert.deepEqual(asked["cascade:prescribedOrReported"], ["prescribed"]);
  assert.deepEqual(asked["cascade:workflowStatus"], ["active"]);
  assert.deepEqual(asked["cascade:drugName"], version["cascade:drugName"]);
});

test("MedicationActivity/@negationInd true in EVN mood is workflowStatus not-taken, and no doNotPerform", () => {
  const taken = convert(change(change(source, MOOD, "EVN"), NEGATION, "true"), { at }).version;
  assert.deepEqual(taken["cascade:workflowStatus"], ["not-taken"]);
  assert.deepEqual(taken["cascade:prescribedOrReported"], ["reportedUse"]);
  assert.equal(taken["cascade:doNotPerform"], undefined);
});

test("MedicationActivity/@negationInd false, or no HL7 boolean, or none, states no doNotPerform and leaves the status", () => {
  for (const value of ["false", "1", "TRUE", ""]) {
    const read = converted(NEGATION, value).version;
    assert.equal(read["cascade:doNotPerform"], undefined, value);
    assert.deepEqual(read["cascade:workflowStatus"], version["cascade:workflowStatus"], value);
  }
  assert.equal(version["cascade:doNotPerform"], undefined);
  const evn = convert(change(change(source, MOOD, "EVN"), NEGATION, "false"), { at }).version;
  assert.deepEqual(evn["cascade:workflowStatus"], ["active"]);
});

test("MedicationActivity/text is narrativeText: the narrative the text references", () => {
  assert.deepEqual(version["cascade:narrativeText"], ["Amoxicillin 500 mg capsule\nTake one capsule twice a day"]);
});

test("MedicationActivity/text written in the element, with no reference, is narrativeText as written", () => {
  assert.deepEqual(carried(TEXT, "Amoxicillin", "cascade:narrativeText"), ["Amoxicillin"]);
});

test("MedicationActivity/statusCode/@code is workflowStatus, through the concept map", () => {
  assert.deepEqual(version["cascade:workflowStatus"], ["active"]);
  assert.deepEqual(carried(STATUS, "suspended", "cascade:workflowStatus"), ["on-hold"]);
});

test(
  "MedicationActivity/statusCode/@code of aborted, completed and nullified is stopped, completed, entered-in-error",
  () => {
    const states = ["aborted", "completed",
      "nullified"].map((code) => carried(STATUS, code, "cascade:workflowStatus")[0]);
    assert.deepEqual(states, ["stopped", "completed", "entered-in-error"]);
  },
);

test("MedicationActivity/statusCode/@code that the concept map does not hold is reported, not carried", () => {
  assert.equal(carried(STATUS, "bogus", "cascade:workflowStatus"), undefined);
  assert.equal(converted(STATUS, "bogus").notes["statusCode/@code"]["ccda:medicationStatusNotMapped"], "bogus");
});

// A completed entry tells of a medication no longer taken only where the time it states has passed. C-CDA R2.1 Medication
// Activity: "Ongoing medications will not have a stop date (or will have a stop date with a suitable NULL value)"; its
// effectiveTime is "either the medication duration ... or the single-administration timestamp". The document is of 2 July 2025.
const UNFINISHED = "ccda:completedMedicationWithoutPastStop";
const completed = (times, { mood = "EVN", made } = {}) => {
  const bare = change(change(change(source, MOOD, mood), PERIODIC, undefined), TIME, undefined);
  const dated = made === undefined ? bare : change(bare, "/ClinicalDocument/effectiveTime/@value", made || undefined);
  return convert(add(change(dated, STATUS, "completed"), at, times), { at });
};
const span = (inside) => `<effectiveTime xsi:type="IVL_TS"><low value="20240101"/>${inside}</effectiveTime>`;
const until = (high) => span(`<high value="${high}"/>`);
const TWICE_A_DAY = '<effectiveTime xsi:type="PIVL_TS" operator="A"><period value="12" unit="h"/></effectiveTime>';

test("MedicationActivity/statusCode/@code completed is completed where the time the entry states has passed by the document's day", () => {
  for (const mood of ["EVN", "INT"]) {
    for (const times of [until("20240415"), until("2024"), until("20250702"), until("202507020830+0000"), until("20240415") + TWICE_A_DAY,
      until("20240415") + until("20250101"), '<effectiveTime value="20240101"/>']) {
      const read = completed(times, { mood });
      assert.deepEqual(read.version["cascade:workflowStatus"], ["completed"], `${mood} ${times}`);
      assert.equal(read.notes["statusCode/@code"], undefined, `${mood} ${times}`);
    }
  }
});

const lasting = (width, low = "20240101") => `<effectiveTime xsi:type="IVL_TS"><low value="${low}"/>${width}</effectiveTime>`;
const unread = (read, said) => {
  assert.equal(read.version["cascade:workflowStatus"], undefined, said);
  assert.equal(read.notes["statusCode/@code"][UNFINISHED], "completed", said);
};

test("MedicationActivity/statusCode/@code completed of an event that states no stop, or none that has passed, is reported and no status", () => {
  for (const times of [span(""), span('<high nullFlavor="UNK"/>'), span('<high nullFlavor="NA"/>'), until("20250703"), until("20260101"),
    until("202507022359+0000"), until("2025"), until("202507"), until("20241345"), until("20240415") + span(""), span("") + TWICE_A_DAY,
    '<effectiveTime value="20240101"/>' + TWICE_A_DAY, '<effectiveTime value="20260101"/>', '<effectiveTime nullFlavor="UNK"/>', ""]) {
    unread(completed(times), times);
  }
});

// C-CDA on FHIR CF-medications, of INT: "completed" "but containing dates in the future ... may more align with a FHIR
// status of "active"". An order of no later date is completed as it says: no stop on a prescription is no use still going on.
test("MedicationActivity/statusCode/@code completed of an intended one is completed, but where a date it states is later than the document", () => {
  for (const times of [span(""), span('<high nullFlavor="UNK"/>'), span("") + TWICE_A_DAY, until("2025"), '<effectiveTime value="20240101"/>' + TWICE_A_DAY, ""]) {
    const read = completed(times, { mood: "INT" });
    assert.deepEqual(read.version["cascade:workflowStatus"], ["completed"], times);
    assert.equal(read.notes["statusCode/@code"], undefined, times);
  }
  for (const times of [until("20250703"), until("20260101"), '<effectiveTime value="20260101"/>', lasting("", "20250801"),
    lasting('<width value="10" unit="d"/>', "20250628")]) unread(completed(times, { mood: "INT" }), times);
});

// CDA R2 IVL_TS states an interval by its low and its high, or by its low and its width.
test("MedicationActivity/effectiveTime/width of a completed one with no high is its stop: completed where low and width have passed", () => {
  for (const mood of ["EVN", "INT"]) {
    for (const times of [lasting('<width value="10" unit="d"/>'), lasting('<width value="2" unit="wk"/>'), lasting('<width value="1" unit="mo"/>'),
      lasting('<width value="1" unit="a"/>'), lasting('<width value="36" unit="h"/>'), lasting('<width value="10" unit="d"/>', "20250622"),
      lasting('<width value="10" unit="d"/>', "2024"), lasting('<width value="10" unit="d"/>') + TWICE_A_DAY]) {
      assert.deepEqual(completed(times, { mood }).version["cascade:workflowStatus"], ["completed"], `${mood} ${times}`);
    }
  }
  for (const times of [lasting('<width value="10" unit="d"/>', "20250623"), lasting('<width value="2" unit="a"/>'), lasting('<width value="10" unit="d"/>', "2025"),
    lasting('<width value="10"/>'), lasting('<width value="10" unit="{dose}"/>'), lasting('<width value="-10" unit="d"/>'), lasting('<width nullFlavor="UNK"/>'),
    lasting('<high nullFlavor="UNK"/><width value="10" unit="d"/>'), '<effectiveTime xsi:type="IVL_TS"><width value="10" unit="d"/></effectiveTime>']) {
    unread(completed(times), times);
  }
});

test("MedicationActivity/statusCode/@code completed of an event in a document that states no time it was made is reported and no status", () => {
  for (const made of ["", "20241345"]) {
    const read = completed(until("20240415"), { made });
    assert.equal(read.version["cascade:workflowStatus"], undefined, made);
    assert.equal(read.notes["statusCode/@code"][UNFINISHED], "completed", made);
  }
});

test("MedicationActivity/statusCode/@code of any other word is read whatever stop the entry states", () => {
  for (const times of [span(""), until("20240415"), until("20260101")]) {
    for (const [code, status] of [["active", "active"], ["aborted", "stopped"], ["suspended", "on-hold"]]) {
      const entry = change(change(change(source, MOOD, "EVN"), TIME, undefined), STATUS, code);
      assert.deepEqual(convert(add(entry, at, times), { at }).version["cascade:workflowStatus"], [status], `${code} ${times}`);
    }
  }
});

// C-CDA general guidance, its "No Known Medications Example": a negated event of SNOMED CT 410942007 "drug or medication".
const GENERAL = `<code nullFlavor="OTH"><translation code="410942007" displayName="drug or medication" codeSystem="${SNOMED}"/></code>`;
const general = (inside, { mood = "EVN", negated = "true", text = "<text>No known medications</text>" } = {}) => {
  const said = add(change(source, TEXT, undefined), at, text);
  return add(change(change(change(change(said, NAME, undefined), CODE, undefined), MOOD, mood), NEGATION, negated), MATERIAL, inside);
};
const NONE_KNOWN = "ccda:noneKnownNotCarried";

test("MedicationActivity/@negationInd of an event of the general code for a drug says no medication is known: no record, reported", () => {
  const own = `<code code="410942007" displayName="drug or medication" codeSystem="${SNOMED}"/>`;
  const worded = own.replace("/>", "><originalText>No known medications</originalText></code>");
  for (const inside of [GENERAL, own, worded]) {
    const read = general(inside);
    assert.deepEqual(records(read).filter(({ type }) => type === "cascade:PrescribedOrReportedMedication"), [], inside);
    assert.equal(reported(read, NONE_KNOWN).length, 1, inside);
  }
});

test("MedicationActivity/@negationInd of an event that names a drug beside the general code is that drug, not taken", () => {
  for (const inside of [`${GENERAL}<name>Amoxil</name>`, GENERAL.replace("<translation", "<originalText>Amoxil</originalText><translation"),
    GENERAL.replace("</code>", '<translation code="308191" codeSystem="2.16.840.1.113883.6.88"/></code>')]) {
    assert.deepEqual(convert(general(inside), { at }).version["cascade:workflowStatus"], ["not-taken"], inside);
    assert.deepEqual(reported(general(inside), NONE_KNOWN), [], inside);
  }
  for (const said of [{ mood: "INT" }, { negated: "false" }]) assert.deepEqual(reported(general(GENERAL, said), NONE_KNOWN), []);
  // The entry's own text names it, here or in the narrative.
  for (const text of ["<text>Amoxil</text>", '<text><reference value="#med1"/></text>']) {
    assert.deepEqual(convert(general(GENERAL, { text }), { at }).version["cascade:workflowStatus"], ["not-taken"], text);
    assert.deepEqual(reported(general(GENERAL, { text }), NONE_KNOWN), [], text);
  }
});

// A Medication Activity of an event tells of use; one intended plans it (C-CDA on FHIR CF-medications maps its
// effectiveTime low and high to Dosage.timing.repeat.boundsPeriod).
const taken = change(source, MOOD, "EVN");
const USE = ["cascade:medicationUseStartDate", "cascade:medicationUseEndDate"];

test("MedicationActivity/effectiveTime/low/@value of an event is medicationUseStartDate", () => {
  assert.deepEqual(convert(taken, { at }).version["cascade:medicationUseStartDate"], ["2024-01-15^^xsd:date"]);
});

// One time of an event is when it was used, not when a course of use began.
test("MedicationActivity/effectiveTime/@value of an event is medicationUseTime, no start of a course and no dosageEvent", () => {
  const written = change(change(change(taken, `${TIME}/low`, undefined), `${TIME}/high`, undefined), ONSET, "2020");
  const read = convert(written, { at });
  assert.deepEqual(read.version["cascade:medicationUseTime"], ["2020^^xsd:gYear"]);
  assert.equal(read.version["cascade:medicationUseStartDate"], undefined);
  assert.equal(read.node(read.version["cascade:structuredDosage"])?.["cascade:dosageEvent"], undefined);
  const odd = convert(change(written, ONSET, "20241345"), { at });
  assert.deepEqual(odd.notes["effectiveTime/@value"], { "ccda:timeNotRead": "20241345" });
  assert.equal(version["cascade:medicationUseTime"], undefined);
});

test("MedicationActivity/effectiveTime/@nullFlavor of an event that states a low or a high is no reason for a use time", () => {
  for (const written of [change(taken, `${PERIODIC}/period`, undefined), taken]) {
    assert.deepEqual(convert(change(written, `${PERIODIC}/@nullFlavor`, "UNK"), { at }).absent, {});
    assert.deepEqual(convert(change(change(written, `${TIME}/high`, undefined), `${TIME}/@nullFlavor`, "UNK"), { at }).absent, {});
  }
});

test("MedicationActivity/effectiveTime/@value: of several single times of an event, the first is medicationUseTime and each other is reported", () => {
  const first = change(change(change(taken, `${TIME}/low`, undefined), `${TIME}/high`, undefined), ONSET, "20240101");
  const read = convert(add(first, at, '<effectiveTime value="20240201"/>'), { at });
  assert.deepEqual(read.version["cascade:medicationUseTime"], ["2024-01-01^^xsd:date"]);
  assert.deepEqual(read.notes["effectiveTime[3]/@value"], { "ccda:onlyFirstCarried": "20240201" });
});

test("MedicationActivity/effectiveTime/high/@value of an event is medicationUseEndDate, and no bounds", () => {
  const read = convert(taken, { at });
  assert.deepEqual(read.version["cascade:medicationUseEndDate"], ["2024-04-15^^xsd:date"]);
  const held = read.node(read.version["cascade:structuredDosage"]);
  assert.equal(held["cascade:dosageBoundsPeriodStart"], undefined);
  assert.equal(held["cascade:dosageBoundsPeriodEnd"], undefined);
});

test("MedicationActivity/effectiveTime/low and high of an intended one are its dosage's bounds, no use dates", () => {
  const planned = change(change(source, `${TIME}/low/@value`, "20260301"), `${TIME}/high/@value`, "20260930");
  const read = convert(planned, { at });
  const held = read.node(read.version["cascade:structuredDosage"]);
  assert.deepEqual(held["cascade:dosageBoundsPeriodStart"], ["2026-03-01^^xsd:date"]);
  assert.deepEqual(held["cascade:dosageBoundsPeriodEnd"], ["2026-09-30^^xsd:date"]);
  for (const term of USE) assert.equal(read.version[term], undefined, term);
});

test("MedicationActivity/effectiveTime/high/@value of an intended one, padded, is kept as written", () => {
  const read = converted(`${TIME}/high/@value`, "202609300830");
  const held = read.node(read.version["cascade:structuredDosage"]);
  assert.deepEqual(held["cascade:dosageBoundsPeriodEnd"], ["2026-09-30T08:30:00^^xsd:dateTime"]);
  const padded = read.node(held["cascade:paddedDateTime"]);
  assert.deepEqual(padded["cascade:paddedDateTimeProperty"], ["cascade:dosageBoundsPeriodEnd"]);
  assert.deepEqual(padded["cascade:timeAsWritten"], ["202609300830"]);
  assert.equal(read.version["cascade:paddedDateTime"], undefined);
});

test("MedicationActivity/effectiveTime/high/@nullFlavor of an intended one is no reason, and is listed", () => {
  const unknown = change(change(source, `${TIME}/high/@value`, undefined), `${TIME}/high/@nullFlavor`, "UNK");
  assert.deepEqual(convert(unknown, { at }).absent, {});
  assert.ok(Object.keys(notCarried(unknown)).some((place) => place.endsWith("effectiveTime/high/@nullFlavor")));
});

test("TS/@value of the author's time of a prescription is prescriptionWrittenDate", () => {
  assert.deepEqual(version["cascade:prescriptionWrittenDate"], ["2024-01-10^^xsd:date"]);
});

test("TS/@value of the author's time of a prescription that is no time is reported at the value", () => {
  const odd = converted(AUTHOR_TIME, "20241345");
  assert.equal(odd.version["cascade:prescriptionWrittenDate"], undefined);
  assert.deepEqual(odd.notes["author/time/@value"], { "ccda:timeNotRead": "20241345" });
});

test("MedicationActivity/author/time/@nullFlavor of a prescription is why there is no prescriptionWrittenDate", () => {
  const unknown = convert(change(change(source, AUTHOR_TIME, undefined), AUTHOR_FLAVOR, "UNK"), { at });
  assert.deepEqual(unknown.absent, { "cascade:prescriptionWrittenDate": NULL_FLAVOR });
});

test(
  "TS/@value of the author's time of a listed medication is no prescriptionWrittenDate, and is reported",
  () => {
    const listed = converted(MOOD, "EVN");
    assert.equal(listed.version["cascade:prescriptionWrittenDate"], undefined);
    assert.deepEqual(listed.version["cascade:recordedDate"], ["2024-01-10^^xsd:date"]);
    assert.equal(listed.notes["author/time/@value"], undefined);
    assert.equal(version["cascade:recordedDate"], undefined);
  },
);

test("the earliest author/time is the date, a prescription's written date and a listed medication's recorded date", () => {
  const two = add(source, at, '<author><time value="20231224"/></author>');
  assert.deepEqual(convert(two, { at }).version["cascade:prescriptionWrittenDate"], ["2023-12-24^^xsd:date"]);
  assert.deepEqual(convert(change(two, MOOD, "EVN"), { at }).version["cascade:recordedDate"], ["2023-12-24^^xsd:date"]);
});

test("MedicationActivity/author/time/@nullFlavor of a listed medication is why there is no recordedDate", () => {
  const listed = convert(change(change(change(source, MOOD, "EVN"), AUTHOR_TIME, undefined), AUTHOR_FLAVOR, "UNK"),
    { at });
  assert.deepEqual(listed.absent, { "cascade:recordedDate": NULL_FLAVOR });
});

// What the medication's one dosage node holds, and the node a member of it points at.
const dosageOf = (converted_) => converted_.node(converted_.version["cascade:structuredDosage"]);
const dosage = (path, value) => dosageOf(converted(path, value));
const added = (fragment, path = at, document = source) => convert(add(document, path, fragment), { at });
const without = (...paths) => paths.reduce((document, path) => change(document, path, undefined), source);
const amount = (read, member) => {
  const node = read.node(dosageOf(read)[member]);
  return ["cascade:writtenValue", "cascade:ucumUnit", "cascade:unitText"].map((term) => node[term]?.[0]);
};
const [XSD_DECIMAL, XSD_INTEGER, XSD_BOOLEAN] = ["decimal", "integer", "boolean"].map((type) => `^^xsd:${type}`);

test(
  "MedicationFreeTextSig = 2.16.840.1.113883.10.20.22.4.147: only an entryRelationship with this template is a sig",
  () => {
    assert.equal(dosage(SIG_TEMPLATE, "1.2.3")["cascade:dosageText"], undefined);
  },
);

test("MedicationFreeTextSig/text is the dosage's dosageText: the narrative the text references", () => {
  const read = convert(source, { at });
  assert.deepEqual(dosageOf(read)["cascade:dosageText"], ["Take one capsule twice a day"]);
  assert.equal(read.version["cascade:dosageInstructionText"], undefined);
});

test("MedicationFreeTextSig/text written in the element is dosageText as written", () => {
  assert.deepEqual(dosage(SIG_TEXT, "Take daily")["cascade:dosageText"], ["Take daily"]);
});

test("MedicationActivity: its sig, doseQuantity, routeCode and period are one dosage node", () => {
  const read = convert(source, { at });
  const link = read.version["cascade:structuredDosage"];
  assert.equal(link.length, 1);
  assert.match(link[0], /#structured-dosage-[A-Za-z0-9_-]{16}$/);
  const held = dosageOf(read);
  assert.deepEqual(held["cascade:dosageText"], ["Take one capsule twice a day"]);
  assert.deepEqual(amount(read, "cascade:dosageDoseQuantity"), ["2", "{tablet}", undefined]);
  assert.deepEqual(held["cascade:dosageRouteCodeInOtherSystem"], [`C38288^^urn:oid:${NCI}`]);
  assert.deepEqual(held["cascade:dosageRepeatPeriod"], [`12${XSD_DECIMAL}`]);
  assert.deepEqual(held["cascade:dosageRepeatPeriodUnit"], ["h"]);
  assert.deepEqual(held["cascade:dosageRepeatFrequency"], [`1${XSD_INTEGER}`]);
});

test("MedicationActivity with nothing of a dosage has no dosage node", () => {
  const bare = without(SIG_TEMPLATE, PERIODIC, ROUTE, DOSE, `${TIME}/low`, `${TIME}/high`);
  assert.equal(convert(bare, { at }).version["cascade:structuredDosage"], undefined);
});

test("MedicationActivity/doseQuantity/@value bare takes the administrationUnitCode's displayName as unitText", () => {
  const form = `<administrationUnitCode code="C48542" codeSystem="${NCI}" displayName="Tablet"/>`;
  const bare = change(source, `${DOSE}/@unit`, undefined);
  assert.deepEqual(amount(added(form, at, bare), "cascade:dosageDoseQuantity"), ["2", undefined, "Tablet"]);
  const worded = `<administrationUnitCode code="C48542" codeSystem="${NCI}" displayName="Tablet">` +
    "<originalText>tab</originalText></administrationUnitCode>";
  assert.deepEqual(amount(added(worded, at, bare), "cascade:dosageDoseQuantity"), ["2", undefined, "tab"]);
  const unity = change(source, `${DOSE}/@unit`, "1");
  assert.deepEqual(amount(added(form, at, unity), "cascade:dosageDoseQuantity"), ["2", "1", "Tablet"]);
});

const FORM_CODE = "cascade:medicationFormCodeInOtherSystem";
const tablet = (inside = "", attributes = `code="C48542" codeSystem="${NCI}" displayName="Tablet"`) =>
  `<administrationUnitCode ${attributes}>${inside}</administrationUnitCode>`;

test("MedicationActivity/administrationUnitCode/@code is medicationForm's code, its words the bare dose's unit", () => {
  const bare = added(tablet(), at, change(source, `${DOSE}/@unit`, undefined));
  assert.deepEqual(bare.version[FORM_CODE], [`C48542^^urn:oid:${NCI}`]);
  assert.deepEqual(bare.version["cascade:medicationFormText"], ["Tablet"]);
  assert.equal(bare.notes["administrationUnitCode"], undefined);
  const snomed = added(tablet("", 'code="385049006" codeSystem="2.16.840.1.113883.6.96"'));
  assert.deepEqual(snomed.version["cascade:medicationFormCode"], ["http://snomed.info/id/385049006"]);
});

test("MedicationActivity/administrationUnitCode beside a dose with a unit, or no dose, is the form, words and code", () => {
  const both = added(tablet());
  assert.deepEqual(amount(both, "cascade:dosageDoseQuantity"), ["2", "{tablet}", undefined]);
  assert.deepEqual(both.version[FORM_CODE], [`C48542^^urn:oid:${NCI}`]);
  assert.deepEqual(both.version["cascade:medicationFormText"], ["Tablet"]);
  assert.equal(both.notes["administrationUnitCode"], undefined);
  const none = added(tablet("<originalText>tab</originalText>"), at, without(DOSE));
  assert.deepEqual(none.version["cascade:medicationFormText"], ["tab"]);
});

test("MedicationActivity/administrationUnitCode with a nullFlavor is a form absent for a reason, unless words stand with it", () => {
  const unknown = added(tablet("", 'nullFlavor="UNK"'));
  assert.equal(unknown.absent["cascade:medicationFormCode"], NULL_FLAVOR);
  const worded = added(tablet("<originalText>metric drop</originalText>", 'nullFlavor="OTH"'));
  assert.deepEqual(worded.version["cascade:medicationFormText"], ["metric drop"]);
  assert.equal(worded.absent["cascade:medicationFormCode"], undefined);
});

test("MedicationActivity/administrationUnitCode/@code with no code system, and an empty one, are reported", () => {
  const unsystemed = added(tablet("", 'code="C48542"'));
  assert.equal(unsystemed.version[FORM_CODE], undefined);
  assert.equal(unsystemed.notes["administrationUnitCode"]["ccda:codeNotCarried"], "C48542");
  assert.ok("ccda:codeNotCarried" in added("<administrationUnitCode/>").notes["administrationUnitCode"]);
});

const VEHICLE = (entity, attributes = 'typeCode="CSM"') => `<participant ${attributes}><participantRole classCode="MANU">
  <templateId root="2.16.840.1.113883.10.20.22.4.24"/><code code="412307009" codeSystem="2.16.840.1.113883.6.96"/>
  <playingEntity classCode="MMAT">${entity}</playingEntity></participantRole></participant>`;
const SALINE = '<code code="313002" codeSystem="2.16.840.1.113883.6.88" displayName="sodium chloride 0.9 %"/>';
const ingredients = (read) => (read.version["cascade:ingredient"] ?? []).map((id) => read.node(id));

test("Drug Vehicle is an ingredient of the medication that is not active", () => {
  const read = added(VEHICLE(SALINE));
  const [node] = ingredients(read);
  assert.match(read.version["cascade:ingredient"][0], /#ingredient-[A-Za-z0-9_-]{16}$/);
  assert.deepEqual(node["cascade:ingredientCode"], [`${CODES}/rxnorm/313002`]);
  assert.deepEqual(node["cascade:ingredientText"], ["sodium chloride 0.9 %"]);
  assert.deepEqual(node["cascade:ingredientIsActive"], ["false^^xsd:boolean"]);
});

test("Drug Vehicle named in words alone is its words, and a name its originalText replaces is reported", () => {
  assert.deepEqual(ingredients(added(VEHICLE("<name>Saline</name>")))[0]["cascade:ingredientText"], ["Saline"]);
  const two = added(VEHICLE('<code><originalText>Normal saline</originalText></code><name>NS</name>'));
  assert.deepEqual(ingredients(two)[0]["cascade:ingredientText"], ["Normal saline"]);
  assert.equal(two.notes["participant/participantRole"]["ccda:onlyFirstCarried"], "NS");
});

test("Drug Vehicle code with a nullFlavor alone is an ingredient whose code is absent for a reason", () => {
  const read = added(VEHICLE('<code nullFlavor="UNK"/>'));
  const [node] = ingredients(read);
  const absent = read.node(node["cascade:valueAbsentForReason"]);
  assert.deepEqual(absent["cascade:absentValueProperty"], ["cascade:ingredientCode"]);
  assert.deepEqual(absent["cascade:absentReasonCode"], [NULL_FLAVOR]);
});

test("Drug Vehicle that names nothing is no ingredient, and is reported", () => {
  const read = added(VEHICLE(""));
  assert.equal(read.version["cascade:ingredient"], undefined);
  assert.ok("ccda:vehicleNamesNothing" in read.notes["participant/participantRole"]);
});

test("MedicationActivity: two with no id that differ only in their vehicle are two records", () => {
  const entry = source.slice(source.indexOf('<entry typeCode="DRIV">'), source.indexOf("</entry>") + "</entry>".length)
    .replace('<id root="2.16.840.1.113883.19.5.99999.5" extension="med-1"/>', "");
  const vehicle = (name) => entry.replace("</substanceAdministration>\n          </entry>",
    `${VEHICLE(`<name>${name}</name>`)}</substanceAdministration>\n          </entry>`);
  const two = add(add(change(source, "//section/entry", undefined), "//structuredBody/component/section", vehicle("Saline")),
    "//structuredBody/component/section", vehicle("Dextrose"));
  const [first, second] = ["//entry/substanceAdministration", "//entry[2]/substanceAdministration"]
    .map((place) => convert(two, { at: place }));
  assert.notEqual(first.record.id, second.record.id);
});

test("MedicationActivity/doseQuantity/@value that is no decimal is reported, and no dose", () => {
  const read = converted(`${DOSE}/@value`, "two");
  assert.equal(dosageOf(read)["cascade:dosageDoseQuantity"], undefined);
  assert.equal(read.notes["doseQuantity"]["ccda:dosageQuantityNotCarried"], "two");
});

const RANGE = '<doseQuantity><low value="1" unit="mg"/><high value="2" unit="mg"/></doseQuantity>';

test("MedicationActivity/doseQuantity/low and high are the dose's range, and no dose quantity", () => {
  const read = added(RANGE, at, without(DOSE));
  assert.equal(dosageOf(read)["cascade:dosageDoseQuantity"], undefined);
  assert.deepEqual(amount(read, "cascade:dosageDoseRangeLow"), ["1", "mg", undefined]);
  assert.deepEqual(amount(read, "cascade:dosageDoseRangeHigh"), ["2", "mg", undefined]);
});

test("MedicationActivity/doseQuantity/low/@inclusive false: neither bound is carried, and it is reported", () => {
  const open = added(RANGE.replace('value="1"', 'value="1" inclusive="false"'), at, without(DOSE));
  assert.equal(open.version["cascade:structuredDosage"].length, 1);
  assert.equal(dosageOf(open)["cascade:dosageDoseRangeHigh"], undefined);
  assert.equal(open.notes["doseQuantity/low"]["ccda:dosageQuantityNotCarried"], "1");
});

test("MedicationActivity/rateQuantity is the dosage's rate, and its low and high a rate range", () => {
  assert.deepEqual(amount(added('<rateQuantity value="100" unit="mL/h"/>'), "cascade:dosageRateQuantity"),
    ["100", "mL/h", undefined]);
  const range = added('<rateQuantity><low value="50" unit="mL/h"/><high value="100" unit="mL/h"/></rateQuantity>');
  assert.deepEqual(amount(range, "cascade:dosageRateRangeLow"), ["50", "mL/h", undefined]);
  assert.deepEqual(amount(range, "cascade:dosageRateRangeHigh"), ["100", "mL/h", undefined]);
});

test("MedicationActivity/maxDoseQuantity is the maximum dose per period, both parts or neither", () => {
  const ratio = '<maxDoseQuantity><numerator value="8"/><denominator value="1" unit="d"/></maxDoseQuantity>';
  const read = added(ratio);
  assert.deepEqual(amount(read, "cascade:dosageMaxDosePerPeriodNumerator"), ["8", undefined, undefined]);
  assert.deepEqual(amount(read, "cascade:dosageMaxDosePerPeriodDenominator"), ["1", "d", undefined]);
  const half = added('<maxDoseQuantity><numerator value="8"/></maxDoseQuantity>');
  assert.equal(dosageOf(half)["cascade:dosageMaxDosePerPeriodNumerator"], undefined);
  assert.equal(half.notes["maxDoseQuantity/numerator"]["ccda:dosageQuantityNotCarried"], "8");
});

test("MedicationActivity/routeCode in SNOMED CT is a dosageRouteCode, its translation beside it", () => {
  const read = added(`<translation code="26643006" codeSystem="${SNOMED}"/>`, ROUTE);
  assert.deepEqual(dosageOf(read)["cascade:dosageRouteCode"], ["http://snomed.info/id/26643006"]);
  assert.deepEqual(dosageOf(read)["cascade:dosageRouteCodeInOtherSystem"], [`C38288^^urn:oid:${NCI}`]);
});

const site = (code, words) => `<approachSiteCode code="${code}" codeSystem="${SNOMED}">` +
  `<originalText>${words}</originalText></approachSiteCode>`;

test("MedicationActivity/approachSiteCode is the dosage's site: its codes and its originalText, once if repeated", () => {
  for (const sites of [site("368208006", "left arm"), site("368208006", "left arm").repeat(2)]) {
    const held = dosageOf(added(sites));
    assert.deepEqual(held["cascade:dosageSiteCode"], ["http://snomed.info/id/368208006"]);
    assert.deepEqual(held["cascade:dosageSiteText"], ["left arm"]);
  }
});

// Dosage.site is 0..1, and the codings of one concept are one site, so two sites are never one.
test("MedicationActivity/approachSiteCode: of two different sites neither is written, and each is reported", () => {
  const read = added(site("368208006", "left arm") + site("368209003", "right arm"));
  assert.equal(dosageOf(read)["cascade:dosageSiteCode"], undefined);
  assert.equal(dosageOf(read)["cascade:dosageSiteText"], undefined);
  assert.equal(read.notes["approachSiteCode"]["ccda:severalDosageSitesNotCarried"], "left arm");
  assert.equal(read.notes["approachSiteCode[2]"]["ccda:severalDosageSitesNotCarried"], "right arm");
});

test("PIVL_TS/@institutionSpecified true: no period, frequency or unit, and it is reported", () => {
  const read = converted(`${PERIODIC}/@institutionSpecified`, "true");
  for (const term of ["dosageRepeatPeriod", "dosageRepeatPeriodUnit", "dosageRepeatFrequency"]) {
    assert.equal(dosageOf(read)[`cascade:${term}`], undefined, term);
  }
  assert.equal(read.notes["effectiveTime[2]"]["ccda:timingInstitutionSpecified"], "12 h");
});

test("PIVL_TS/@operator that is not A, or none, whose default is I, is not written and is reported", () => {
  for (const [value, held] of [["I", "I"], [undefined, "I"]]) {
    const read = converted(`${PERIODIC}/@operator`, value);
    assert.equal(dosageOf(read)["cascade:dosageRepeatPeriod"], undefined);
    assert.equal(read.notes["effectiveTime[2]"]["ccda:timingOperatorNotA"], held);
  }
});

const PERIOD = `${PERIODIC}/period`;
const INTERVAL = '<period><low value="4" unit="h"/><high value="6" unit="h"/></period>';

test("PIVL_TS/period/low and high are the period and its maximum", () => {
  const read = added(INTERVAL, PERIODIC, without(PERIOD));
  assert.deepEqual(dosageOf(read)["cascade:dosageRepeatPeriod"], [`4${XSD_DECIMAL}`]);
  assert.deepEqual(dosageOf(read)["cascade:dosageRepeatPeriodMax"], [`6${XSD_DECIMAL}`]);
  const lowOnly = added('<period><low value="4" unit="h"/></period>', PERIODIC, without(PERIOD));
  assert.equal(dosageOf(lowOnly)["cascade:dosageRepeatPeriod"], undefined);
  assert.equal(lowOnly.notes["effectiveTime[2]/period"]["ccda:timingPartNotCarried"], "4 h");
});

test("PIVL_TS/period/@unit that is not one of FHIR's units of time: no timing, reported", () => {
  const read = converted(`${PERIOD}/@unit`, "hr");
  assert.equal(dosageOf(read)["cascade:dosageRepeatPeriod"], undefined);
  assert.equal(dosageOf(read)["cascade:dosageRepeatFrequency"], undefined);
  assert.equal(read.notes["effectiveTime[2]/period"]["ccda:timingPartNotCarried"], "12 hr");
});

const event = (code, offset = "") => '<effectiveTime xsi:type="EIVL_TS" operator="A">' +
  `<event code="${code}" codeSystem="2.16.840.1.113883.5.139"/>${offset}</effectiveTime>`;
const eventful = (code, offset) => added(event(code, offset), at, without(PERIODIC));

test("EIVL_TS/event/@code is when, and its offset is minutes", () => {
  const read = eventful("AC", '<offset value="0.5" unit="h"/>');
  assert.deepEqual(dosageOf(read)["cascade:dosageWhen"], ["AC"]);
  assert.deepEqual(dosageOf(read)["cascade:dosageOffset"], [`30${XSD_INTEGER}`]);
  const same = eventful("HS", '<offset><low value="10" unit="min"/><high value="10" unit="min"/></offset>');
  assert.deepEqual(dosageOf(same)["cascade:dosageOffset"], [`10${XSD_INTEGER}`]);
});

test("EIVL_TS/offset that is an interval, or beside a meal that allows none, is reported", () => {
  const interval = eventful("AC", '<offset><low value="10" unit="min"/><high value="20" unit="min"/></offset>');
  const wide = eventful("AC", '<offset><width value="10" unit="min"/></offset>');
  const meal = eventful("CM", '<offset value="10" unit="min"/>');
  for (const [read, held] of [[interval, "10 min"], [wide, "10 min"], [meal, "10 min"]]) {
    assert.equal(dosageOf(read)["cascade:dosageOffset"], undefined);
    assert.equal(read.notes["effectiveTime[2]/offset"]["ccda:timingPartNotCarried"], held);
  }
});

test("EIVL_TS/event/@code outside FHIR's EventTiming is reported", () => {
  const read = eventful("ICM");
  assert.equal(dosageOf(read)["cascade:dosageWhen"], undefined);
  assert.equal(read.notes["effectiveTime[2]/event"]["ccda:timingPartNotCarried"], "ICM");
});

test("IVL_TS/width and a second periodic effectiveTime are not written, and are reported", () => {
  const wide = added('<width value="10" unit="d"/>', TIME);
  assert.equal(wide.notes["effectiveTime/width"]["ccda:timingPartNotCarried"], "10 d");
  const twice = added('<effectiveTime xsi:type="PIVL_TS" operator="A"><period value="1" unit="d"/></effectiveTime>');
  assert.deepEqual(dosageOf(twice)["cascade:dosageRepeatPeriod"], [`12${XSD_DECIMAL}`]);
  assert.equal(twice.notes["effectiveTime[3]"]["ccda:timingPartNotCarried"], "PIVL_TS");
});

test("MedicationActivity/effectiveTime[1]/@value alone is a dosageEvent, padded where short of the second", () => {
  const single = change(without(`${TIME}/low`, `${TIME}/high`), ONSET, "202401150830");
  const read = convert(single, { at });
  assert.deepEqual(dosageOf(read)["cascade:dosageEvent"], ["2024-01-15T08:30:00^^xsd:dateTime"]);
  const padded = read.node(dosageOf(read)["cascade:paddedDateTime"]);
  assert.deepEqual(padded["cascade:timeAsWritten"], ["202401150830"]);
  assert.equal(dosageOf(convert(source, { at }))["cascade:dosageEvent"], undefined);
  assert.equal(read.version["cascade:medicationUseStartDate"], undefined);
  const odd = convert(change(single, ONSET, "20241345"), { at });
  assert.equal(odd.notes["effectiveTime/@value"]["ccda:timeNotRead"], "20241345");
});

const precondition = (inside) => '<precondition typeCode="PRCN"><criterion>' +
  '<templateId root="2.16.840.1.113883.10.20.22.4.25" extension="2014-06-09"/>' +
  `<code code="ASSERTION" codeSystem="2.16.840.1.113883.5.4"/>${inside}</criterion></precondition>`;

test("Precondition/criterion/value is the dosage's as-needed reason, and no Boolean beside it", () => {
  const read = added(precondition(`<value xsi:type="CD" code="25064002" codeSystem="${SNOMED}" displayName="Headache"/>`));
  assert.deepEqual(dosageOf(read)["cascade:dosageAsNeededReasonCode"], ["http://snomed.info/id/25064002"]);
  assert.equal(dosageOf(read)["cascade:dosageAsNeeded"], undefined);
  assert.equal(dosageOf(read)["cascade:dosageAsNeededReasonText"], undefined);
});

test("Precondition/criterion/value/originalText is the reason's text; a displayName alone is where no code is", () => {
  const worded = added(precondition('<value xsi:type="CD"><originalText>for pain</originalText></value>'));
  assert.deepEqual(dosageOf(worded)["cascade:dosageAsNeededReasonText"], ["for pain"]);
  const named = added(precondition('<value xsi:type="CD" displayName="Pain"/>'));
  assert.deepEqual(dosageOf(named)["cascade:dosageAsNeededReasonText"], ["Pain"]);
});

test("Precondition with no reason is dosageAsNeeded true; no precondition is no statement", () => {
  const bare = added(precondition('<value xsi:type="CD" nullFlavor="UNK"/>'));
  assert.deepEqual(dosageOf(bare)["cascade:dosageAsNeeded"], [`true${XSD_BOOLEAN}`]);
  assert.equal(dosageOf(convert(source, { at }))["cascade:dosageAsNeeded"], undefined);
});

// Dosage.asNeeded[x] is 0..1: a code of one precondition is never labelled with another's words.
test("Precondition: of two different reasons neither is written, each is reported, and the dose is as needed", () => {
  const coded = precondition(`<value xsi:type="CD" code="56018004" codeSystem="${SNOMED}" displayName="Wheezing"/>`);
  const worded = precondition('<value xsi:type="CD"><originalText>fever</originalText></value>');
  const read = added(coded + worded);
  assert.equal(dosageOf(read)["cascade:dosageAsNeededReasonCode"], undefined);
  assert.equal(dosageOf(read)["cascade:dosageAsNeededReasonText"], undefined);
  assert.deepEqual(dosageOf(read)["cascade:dosageAsNeeded"], [`true${XSD_BOOLEAN}`]);
  assert.equal(read.notes["precondition/criterion"]["ccda:severalAsNeededReasonsNotCarried"], "56018004");
  assert.equal(read.notes["precondition[2]/criterion"]["ccda:severalAsNeededReasonsNotCarried"], "fever");
});

test("Precondition: a reason stated twice is one reason", () => {
  const worded = precondition('<value xsi:type="CD"><originalText>fever</originalText></value>');
  assert.deepEqual(dosageOf(added(worded.repeat(2)))["cascade:dosageAsNeededReasonText"], ["fever"]);
});

const instruction = (text, negated = "") => '<entryRelationship typeCode="SUBJ" inversionInd="true">' +
  `<act classCode="ACT" moodCode="INT"${negated}><templateId root="2.16.840.1.113883.10.20.22.4.20"/>` +
  `<code code="171044003" codeSystem="${SNOMED}" displayName="Immunization education">` +
  `<originalText>Education</originalText></code>${text}<statusCode code="completed"/></act></entryRelationship>`;

test("InstructionActivity/text is the patient instruction, and its code an additional instruction", () => {
  const held = dosageOf(added(instruction("<text>Take with food</text>")));
  assert.deepEqual(held["cascade:dosagePatientInstructionText"], ["Take with food"]);
  assert.deepEqual(held["cascade:dosageAdditionalInstructionCode"], ["http://snomed.info/id/171044003"]);
  assert.equal(held["cascade:dosageAdditionalInstructionText"], undefined);
});

test("InstructionActivity/code/originalText is the patient instruction where it has no text", () => {
  assert.deepEqual(dosageOf(added(instruction("")))["cascade:dosagePatientInstructionText"], ["Education"]);
});

test("InstructionActivity: of two, neither is written and each is reported", () => {
  const read = added(instruction("<text>One</text>") + instruction("<text>Two</text>"));
  assert.equal(dosageOf(read)["cascade:dosagePatientInstructionText"], undefined);
  assert.equal(dosageOf(read)["cascade:dosageAdditionalInstructionCode"], undefined);
  assert.equal(read.notes["entryRelationship[3]/act"]["ccda:instructionsNotJoined"], "One");
  assert.equal(read.notes["entryRelationship[4]/act"]["ccda:instructionsNotJoined"], "Two");
});

test("InstructionActivity/@negationInd true writes no instruction, and is reported", () => {
  const read = added(instruction("<text>With food</text>", ' negationInd="true"'));
  assert.equal(dosageOf(read)["cascade:dosagePatientInstructionText"], undefined);
  assert.equal(dosageOf(read)["cascade:dosageAdditionalInstructionCode"], undefined);
  assert.equal(read.notes["entryRelationship[3]/act"]["ccda:negatedInstructionNotCarried"], "With food");
});

test("Indication = 2.16.840.1.113883.10.20.22.4.19: only an observation with this template is a reason", () => {
  assert.equal(carried(INDICATION_TEMPLATE, "1.2.3", "cascade:reasonCode"), undefined);
});

test("Indication/value/@code in SNOMED CT is a reasonCode", () => {
  assert.ok(version["cascade:reasonCode"].includes("http://snomed.info/id/43878008"));
});

test("Indication/value/translation/@code in ICD-10-CM is a reasonCode", () => {
  assert.ok(version["cascade:reasonCode"].includes(`${CODES}/icd10cm/J02.0`));
});

test("Indication/value/@codeSystem: a code in another system is reasonCodeInOtherSystem", () => {
  const own = carried(REASON_SYSTEM, "2.16.840.1.113883.19.5.99999.8", "cascade:reasonCodeInOtherSystem");
  assert.deepEqual(own, ["43878008^^urn:oid:2.16.840.1.113883.19.5.99999.8"]);
});

test("Indication/@negationInd true writes no reason, and is reported", () => {
  const read = converted(`${INDICATION}/@negationInd`, "true");
  assert.equal(read.version["cascade:reasonCode"], undefined);
  assert.equal(read.version["cascade:reasonCodeInOtherSystem"], undefined);
  assert.equal(read.notes["entryRelationship[2]/observation"]["ccda:negatedIndicationNotCarried"], "43878008");
});

test("Indication with no value, only the id of a problem stated elsewhere, is reported", () => {
  const read = converted(`${INDICATION}/value`, undefined);
  assert.equal(read.version["cascade:reasonCode"], undefined);
  assert.equal(read.notes["entryRelationship[2]/observation"]["ccda:indicationReferenceNotCarried"], "problem-1");
});

const PROBLEM = (negated = "") => `<component><section><templateId root="2.16.840.1.113883.10.20.22.2.5.1"/>
  <code code="11450-4" codeSystem="2.16.840.1.113883.6.1"/><entry><act classCode="ACT" moodCode="EVN">
  <templateId root="2.16.840.1.113883.10.20.22.4.3"/><id root="2.16.840.1.113883.19.5.99999.6" extension="concern-1"/>
  <statusCode code="active"/><entryRelationship typeCode="SUBJ"><observation classCode="OBS" moodCode="EVN" ${negated}>
  <templateId root="2.16.840.1.113883.10.20.22.4.4"/><id root="2.16.840.1.113883.19.5.99999.6" extension="problem-1"/>
  <code code="55607006" codeSystem="2.16.840.1.113883.6.96"/><statusCode code="completed"/>
  <value xsi:type="CD" code="43878008" codeSystem="2.16.840.1.113883.6.96"/></observation></entryRelationship></act></entry>
  </section></component>`;

test("Indication/id that names a problem of the document is reasonCondition, the problem's record", () => {
  const document = add(source, "//structuredBody", PROBLEM());
  const read = convert(document, { at });
  const problem = convert(document, { at: "//entryRelationship/observation[templateId/@root='2.16.840.1.113883.10.20.22.4.4']"
    .replace(/.*/, "//act/entryRelationship/observation") });
  assert.deepEqual(read.version["cascade:reasonCondition"], [problem.record.id]);
  assert.equal(read.notes["entryRelationship[2]/observation"], undefined);
});

test("Indication/id that names no condition of the document is reported, its codes carried all the same", () => {
  for (const document of [source, add(source, "//structuredBody", PROBLEM('negationInd="true"'))]) {
    const read = convert(document, { at });
    assert.equal(read.version["cascade:reasonCondition"], undefined);
    assert.ok(read.version["cascade:reasonCode"].includes("http://snomed.info/id/43878008"));
    assert.equal(read.notes["entryRelationship[2]/observation"]["ccda:indicationReferenceNotCarried"], "problem-1");
  }
});

test("Indication/value's words are reasonText", () => {
  assert.deepEqual(version["cascade:reasonText"], ["Streptococcal sore throat"]);
});

test("Indication/value with a nullFlavor alone is reported, and writes no reason and no absent reason", () => {
  const value = `${INDICATION}/value`;
  const bare = change(change(change(source, `${value}/@code`, undefined), `${value}/@displayName`, undefined), `${value}/translation`, undefined);
  const read = convert(change(bare, `${value}/@nullFlavor`, "UNK"), { at });
  assert.equal(read.version["cascade:reasonCode"], undefined);
  assert.equal(read.version["cascade:valueAbsentForReason"], undefined);
  assert.equal(read.notes["entryRelationship[2]/observation/value"]["ccda:reasonNotCarried"], "UNK");
  const worded = convert(add(change(bare, `${value}/@nullFlavor`, "OTH"), value, "<originalText>sore</originalText>"), { at });
  assert.deepEqual(worded.version["cascade:reasonText"], ["sore"]);
  assert.equal(worded.version["cascade:valueAbsentForReason"], undefined);
});

const ORDERED = (material) => `<entryRelationship typeCode="REFR"><supply classCode="SPLY" moodCode="INT">
  <templateId root="2.16.840.1.113883.10.20.22.4.17"/><statusCode code="active"/><quantity value="30"/>
  <product><manufacturedProduct classCode="MANU"><manufacturedMaterial>${material}</manufacturedMaterial>
  </manufacturedProduct></product></supply></entryRelationship>`;
const differs = (read) => Object.values(read.notes).flatMap((note) => note["ccda:supplyProductDiffers"] ?? []);

test("SupplyOrder/product with the medication's own code, or its translation's, adds nothing", () => {
  for (const code of ['<code code="308191" codeSystem="2.16.840.1.113883.6.88"/>',
    `<code code="0093-3109-01" codeSystem="${NDC}"/>`, "<name>Amoxil</name>"]) {
    assert.deepEqual(differs(added(ORDERED(code))), [], code);
  }
});

test("SupplyOrder/product with another code, or only another name, is reported", () => {
  assert.deepEqual(differs(added(ORDERED('<code code="314076" codeSystem="2.16.840.1.113883.6.88"/>'))), ["314076"]);
  assert.deepEqual(differs(added(ORDERED("<name>Penicillin</name>"))), ["Penicillin"]);
});

test("MedicationActivity: two that differ only in dose are two records, each with its own dosage", () => {
  const entry = source.slice(source.indexOf('<entry typeCode="DRIV">'), source.indexOf("</entry>") + "</entry>".length);
  const other = entry.replace('extension="med-1"', 'extension="med-2"').replace('<doseQuantity value="2"', '<doseQuantity value="1"');
  const two = add(source, "//structuredBody/component/section", other);
  const [first, second] = [at, "//entry[2]/substanceAdministration"].map((place) => convert(two, { at: place }));
  assert.notEqual(first.record.id, second.record.id);
  assert.notEqual(first.version["cascade:structuredDosage"][0].split("#")[1],
    second.version["cascade:structuredDosage"][0].split("#")[1]);
  assert.deepEqual(amount(second, "cascade:dosageDoseQuantity"), ["1", "{tablet}", undefined]);
});

test("MedicationInformation/manufacturedMaterial/code/originalText is drugName: the narrative it references", () => {
  assert.deepEqual(version["cascade:drugName"], ["Amoxicillin 500 mg capsule"]);
});

test(
  "MedicationInformation/manufacturedMaterial/code/originalText written in the element is drugName as written",
  () => {
    assert.deepEqual(carried(ORIGINAL_TEXT, "Amoxicillin", "cascade:drugName"), ["Amoxicillin"]);
  },
);

test("MedicationInformation/manufacturedMaterial/name is drugName where the code has no originalText", () => {
  assert.deepEqual(nameOf(change(change(source, ORIGINAL_TEXT, undefined), NAME, "Amoxil Forte")), ["Amoxil Forte"]);
});

test("MedicationInformation/manufacturedMaterial/code/@displayName is drugName after the material's name", () => {
  const named = change(source, ORIGINAL_TEXT, undefined);
  assert.deepEqual(nameOf(change(named, NAME, undefined)), ["amoxicillin 500 MG Oral Capsule"]);
  assert.deepEqual(nameOf(named), ["Amoxil"]);
});

test("MedicationInformation/manufacturedMaterial/code/translation/@displayName is drugName last", () => {
  assert.deepEqual(nameOf(bare), ["Amoxicillin capsule"]);
});

test("MedicationInformation/manufacturedMaterial/code/@code is an rxNormCode where the code system is RxNorm", () => {
  assert.deepEqual(version["cascade:rxNormCode"], [`${CODES}/rxnorm/308191`]);
});

test("MedicationInformation/manufacturedMaterial/code/@codeSystem: NDC is an ndcCode", () => {
  const coded = change(change(source, CODE_VALUE, "0093-3109-01"), CODE_SYSTEM, NDC);
  assert.deepEqual(convert(coded, { at }).version["cascade:ndcCode"], [`${CODES}/ndc11/00093310901`]);
});

test(
  "MedicationInformation/manufacturedMaterial/code/@codeSystem: a code in another system is medicationCodeInOtherSystem",
  () => {
    const other = carried(CODE_SYSTEM, SNOMED, "cascade:medicationCodeInOtherSystem");
    assert.deepEqual(other, ["308191^^http://snomed.info/sct"]);
  },
);

test("MedicationInformation/manufacturedMaterial/code/translation/@code is an ndcCode where its system is NDC", () => {
  assert.deepEqual(version["cascade:ndcCode"], [`${CODES}/ndc11/00093310901`]);
});

test(
  "MedicationInformation/manufacturedMaterial/code/translation/@code of an NDC written in 5-3-2 gets its zero",
  () => {
    assert.deepEqual(ndc("00093-310-01"), [`${CODES}/ndc11/00093031001`]);
  },
);

test(
  "MedicationInformation/manufacturedMaterial/code/translation/@code of an NDC written in 5-4-1 gets its zero",
  () => {
    assert.deepEqual(ndc("00093-3109-1"), [`${CODES}/ndc11/00093310901`]);
  },
);

test(
  "MedicationInformation/manufacturedMaterial/code/translation/@code of an NDC written in 5-4-2 loses its hyphens",
  () => {
    assert.deepEqual(ndc("00093-3109-01"), [`${CODES}/ndc11/00093310901`]);
  },
);

test(
  "MedicationInformation/manufacturedMaterial/code/translation/@code of an NDC of 11 digits is carried as written",
  () => {
    assert.deepEqual(ndc("00093310901"), [`${CODES}/ndc11/00093310901`]);
  },
);

test("MedicationInformation/manufacturedMaterial/code/translation/@code of ten digits is reported, not carried", () => {
  assert.equal(ndc("0093310901"), undefined);
  assert.equal(converted(TRANSLATION_CODE, "0093310901").notes[""]["ccda:ndcNotNormalised"], "0093310901");
});

test(
  "MedicationInformation/manufacturedMaterial/code/translation/@code of an NDC written in URN:OID: is reported",
  () => {
    const capitals = change(change(source, TRANSLATION_SYSTEM, `URN:OID:${NDC}`), TRANSLATION_CODE, "12345");
    assert.equal(convert(capitals, { at }).notes[""]["ccda:ndcNotNormalised"], "12345");
  },
);

test(
  "MedicationInformation/manufacturedMaterial/code/translation/@code of an NDC with spaces around is not reported",
  () => {
    const padded = converted(TRANSLATION_CODE, " 0093-3109-01 ");
    assert.deepEqual(padded.version["cascade:ndcCode"], [`${CODES}/ndc11/00093310901`]);
    assert.equal(padded.notes[""]?.["ccda:ndcNotNormalised"], undefined);
  },
);

test("MedicationInformation/manufacturedMaterial/code/translation/@codeSystem: RxNorm is an rxNormCode", () => {
  const rxnorm = change(change(source, TRANSLATION_CODE, "197361"), TRANSLATION_SYSTEM, "2.16.840.1.113883.6.88");
  assert.deepEqual(convert(rxnorm, { at }).version["cascade:rxNormCode"],
    [`${CODES}/rxnorm/197361`, `${CODES}/rxnorm/308191`]);
});

test(
  "MedicationInformation/manufacturedMaterial/code/translation/@codeSystem: another system is medicationCodeInOtherSystem",
  () => {
    const other = carried(TRANSLATION_SYSTEM, SNOMED, "cascade:medicationCodeInOtherSystem");
    assert.deepEqual(other, ["0093-3109-01^^http://snomed.info/sct"]);
  },
);

// What the adapter does besides, that a reader would want stated.

test(
  "MedicationInformation/manufacturedMaterial/code/@codeSystem: a system of the source's own is typed by its OID",
  () => {
    const own = carried(CODE_SYSTEM, "2.16.840.1.113883.19.5.99999.9", "cascade:medicationCodeInOtherSystem");
    assert.deepEqual(own, ["308191^^urn:oid:2.16.840.1.113883.19.5.99999.9"]);
  },
);

test("MedicationInformation/manufacturedMaterial/code/@codeSystem: no code system is reported, not carried", () => {
  const unsystemed = convert(change(source, CODE_SYSTEM, undefined), { at });
  assert.equal(unsystemed.notes[""]["ccda:codeNotCarried"], "308191");
});

test("IVL_TS/low/@value is part of what names a medication that has no id", () => {
  const withoutId = change(source, `${at}/id`, undefined);
  const later = change(withoutId, `${TIME}/low/@value`, "20240116");
  assert.notEqual(convert(later, { at }).record.id, convert(withoutId, { at }).record.id);
});

test("a medication that has no id is named by its mood, negation, and its drug's code, code system and name", () => {
  const withoutId = change(source, `${at}/id`, undefined);
  const named = convert(withoutId, { at }).record.id;
  const nameWith = (path, value) => convert(change(withoutId, path, value), { at }).record.id;
  assert.notEqual(nameWith(MOOD, "EVN"), named, "mood");
  assert.notEqual(nameWith(NEGATION, "true"), named, "negation");
  assert.notEqual(nameWith(CODE_VALUE, "197696"), named, "code");
  assert.notEqual(nameWith(CODE_SYSTEM, SNOMED), named, "code system");
  assert.notEqual(nameWith(NAME, "Amoxicillin"), named, "name");
});

test("a medication that has no id is named by its negation only where it is true: a false or none keeps the name", () => {
  const withoutId = change(source, `${at}/id`, undefined);
  const without = convert(withoutId, { at }).record.id;
  assert.equal(convert(change(withoutId, NEGATION, "false"), { at }).record.id, without);
});
const SECTION_TEMPLATE = "//structuredBody/component/section/templateId/@root";

test("a medication activity in a Medications section of the template without entries required is a medication", () => {
  const older = convert(change(source, SECTION_TEMPLATE, "2.16.840.1.113883.10.20.22.2.1"), { at });
  assert.deepEqual(older.record["rdf:type"], ["cascade:PrescribedOrReportedMedication"]);
});

test("a medication activity in a section that is not a Medications section is no medication", () => {
  const problems = change(source, SECTION_TEMPLATE, "2.16.840.1.113883.10.20.22.2.5.1");
  assert.throws(() => convert(problems, { at }), /no record/);
});

// HL7's own example of a CCD, with the US Realm Header's template the audit puts in, at its first medication.
const example = add(
  readFileSync(new URL("./audit/C-CDA_R2-1_CCD.xml", import.meta.url), "utf8"),
  "/ClinicalDocument",
  '<templateId root="2.16.840.1.113883.10.20.22.1.1"/>',
);

test("the CCD example's medication: 2 Puff by inhalation, as needed for wheezing, its timing institutional", () => {
  const read = convert(example, { at: "//component[8]/section/entry/substanceAdministration" });
  const held = dosageOf(read);
  assert.deepEqual(amount(read, "cascade:dosageDoseQuantity"), ["2", undefined, "Puff"]);
  assert.deepEqual(held["cascade:dosageRouteCodeInOtherSystem"], [`C38216^^urn:oid:${NCI}`]);
  assert.equal(held["cascade:dosageRepeatPeriod"], undefined);
  assert.equal(read.notes["effectiveTime[2]"]["ccda:timingInstitutionSpecified"], "6 h");
  assert.deepEqual(held["cascade:dosageAsNeededReasonCode"], ["http://snomed.info/id/56018004"]);
  assert.equal(held["cascade:dosageAsNeeded"], undefined);
  assert.equal(held["cascade:dosagePatientInstructionText"], undefined);
  assert.deepEqual(read.version["cascade:reasonCode"], ["http://snomed.info/id/195967001"]);
});

test("MedicationActivity/id/@extension is a dct:identifier", () => {
  assert.deepEqual(version["dct:identifier"], ["med-1^^urn:oid:2.16.840.1.113883.19.5.99999.5"]);
});

test("CommentActivity of a medication is its addedNoteText", () => {
  const comment = `<entryRelationship typeCode="SUBJ"><act classCode="ACT" moodCode="EVN"><templateId root="2.16.840.1.113883.10.20.22.4.64"/><code code="48767-8" codeSystem="2.16.840.1.113883.6.1"/><text>Taken with food</text><statusCode code="completed"/></act></entryRelationship>`;
  assert.deepEqual(convert(add(source, at, comment), { at }).version["cascade:addedNoteText"], ["Taken with food"]);
  const named = (document) => convert(change(document, `${at}/id`, undefined), { at }).record.id;
  assert.notEqual(named(add(source, at, comment)), named(source));
});

const INDICATED = "entryRelationship[2]/observation";
const PROBLEM_ID = `${INDICATION}/id`;
const NO_PROBLEM_ID = '<id root="2.16.840.1.113883.19.5.99999.6" extension="other-9"/>';
const unnamed = change(source, `${at}/id`, undefined);
const nameOfRecord = (document) => convert(document, { at }).record.id;

test("Indication/id: each that names no condition is reported, beside one that does", () => {
  const two = add(change(source, PROBLEM_ID, undefined), INDICATION,
    `${NO_PROBLEM_ID}<id root="2.16.840.1.113883.19.5.99999.6" extension="problem-1"/>`);
  const read = convert(add(two, "//structuredBody", PROBLEM()), { at });
  assert.equal(read.version["cascade:reasonCondition"].length, 1);
  assert.deepEqual(read.notes[INDICATED]["ccda:indicationReferenceNotCarried"], "other-9");
});

test("the key of a medication with no id holds an Indication's id only where it names a condition", () => {
  const renumbered = (extension) => change(unnamed, `${PROBLEM_ID}/@extension`, extension);
  assert.equal(nameOfRecord(renumbered("problem-1")), nameOfRecord(renumbered("problem-9")));
  const named = add(unnamed, "//structuredBody", PROBLEM());
  const other = add(renumbered("problem-9"), "//structuredBody", PROBLEM());
  assert.notEqual(nameOfRecord(named), nameOfRecord(other));
});

test("the key of a medication with no id holds nothing of an Indication the record does not write", () => {
  const none = change(unnamed, `${at}/entryRelationship[2]`, undefined);
  for (const [place, value] of [[`${INDICATION}/@negationInd`, "true"], [`${INDICATION}/@moodCode`, "INT"],
    [`${INDICATION}/statusCode/@code`, "nullified"]]) {
    assert.equal(nameOfRecord(change(unnamed, place, value)), nameOfRecord(none), place);
  }
  const theirs = add(unnamed, INDICATION,
    '<subject><relatedSubject><code code="MTH" codeSystem="2.16.840.1.113883.5.111"/></relatedSubject></subject>');
  assert.equal(nameOfRecord(theirs), nameOfRecord(none), "another person's");
});

test("an Indication that is nullified, or in another mood, writes no reason and is reported", () => {
  for (const [place, value] of [[`${INDICATION}/statusCode/@code`, "nullified"], [`${INDICATION}/@moodCode`, "INT"]]) {
    const read = converted(place, value);
    assert.equal(read.version["cascade:reasonCode"], undefined, place);
    assert.equal(read.version["cascade:reasonCondition"], undefined, place);
    assert.equal(read.notes[INDICATED]["ccda:reasonNotCarried"], "43878008", place);
  }
});

test("an Indication's value a qualifier says is absent gives no reason", () => {
  const read = added('<qualifier><name code="408729009" codeSystem="2.16.840.1.113883.6.96"/>' +
    '<value code="410516002" codeSystem="2.16.840.1.113883.6.96"/></qualifier>', `${INDICATION}/value`);
  assert.equal(read.version["cascade:reasonCode"], undefined);
  assert.equal(read.version["cascade:reasonText"], undefined);
  assert.equal(read.version["cascade:reasonCondition"], undefined);
  assert.equal(read.notes[INDICATED]["ccda:reasonNotCarried"], "43878008");
});

test("an Indication with two values, one a qualifier says is absent, gives the other as the reason", () => {
  const absent = '<value xsi:type="CD" code="195967001" codeSystem="2.16.840.1.113883.6.96"><originalText>Asthma</originalText><qualifier>' +
    '<name code="408729009" codeSystem="2.16.840.1.113883.6.96"/><value code="410516002" codeSystem="2.16.840.1.113883.6.96"/></qualifier></value>';
  const read = added(absent, INDICATION);
  assert.deepEqual(read.version["cascade:reasonText"], version["cascade:reasonText"]);
  assert.deepEqual(read.version["cascade:reasonCode"], version["cascade:reasonCode"]);
  assert.equal(read.notes[`${INDICATED}/value[2]`]["ccda:reasonNotCarried"], "195967001");
});

test("an Indication's words are its reason where a qualifier says something else is absent", () => {
  const aura = '<value xsi:type="CD" code="37796009" codeSystem="2.16.840.1.113883.6.96"><originalText>Migraine</originalText><qualifier>' +
    '<name code="18618006" codeSystem="2.16.840.1.113883.6.96"/><value code="2667000" codeSystem="2.16.840.1.113883.6.96"/></qualifier></value>';
  assert.ok(added(aura, INDICATION).version["cascade:reasonText"].includes("Migraine"));
});

const ofAmoxicillin = (code) => differs(added(ORDERED(code)));

test("SupplyOrder/product named by reference is followed, on both sides", () => {
  const pointed = (id) => `<code nullFlavor="OTH"><originalText><reference value="#${id}"/></originalText></code>`;
  assert.deepEqual(ofAmoxicillin(pointed("sig1")), ["Take one capsule twice a day"]);
  assert.deepEqual(ofAmoxicillin(pointed("drug1")), []);
  assert.deepEqual(ofAmoxicillin("<name>Amoxicillin 500 mg capsule</name>"), []);
  assert.deepEqual(ofAmoxicillin(pointed("nothing")), ["#nothing"]);
});

test("SupplyOrder/product: an NDC is the same without its hyphens only where its segments are known to be the same", () => {
  const ndcOf = (code) => ofAmoxicillin(`<code code="${code}" codeSystem="${NDC}"/>`);
  assert.deepEqual(ndcOf("00093310901"), []);
  assert.deepEqual(ndcOf("00093-3109-01"), []);
  assert.deepEqual(ndcOf("0093310901"), ["0093310901"]);
  assert.deepEqual(ndcOf("0093-3109-02"), ["0093-3109-02"]);
});

test("an observation or a supply that no rule reads is reported with its value, beside one that is read", () => {
  const reaction = `<entryRelationship typeCode="CAUS"><observation classCode="OBS" moodCode="EVN">
    <templateId root="2.16.840.1.113883.10.20.22.4.9"/><code code="ASSERTION" codeSystem="2.16.840.1.113883.5.4"/>
    <value xsi:type="CD" code="422587007" codeSystem="${SNOMED}" displayName="Nausea"/></observation></entryRelationship>`;
  const supply = `<entryRelationship typeCode="REFR"><supply classCode="SPLY" moodCode="INT"><quantity value="9"/>
    <product><manufacturedProduct><manufacturedMaterial><code code="197361" codeSystem="2.16.840.1.113883.6.88" displayName="Amlodipine 5 MG"/>
    </manufacturedMaterial></manufacturedProduct></product></supply></entryRelationship>`;
  const read = added(`${reaction}${supply}${ORDERED('<code code="308191" codeSystem="2.16.840.1.113883.6.88"/>')}`);
  const values = Object.values(read.notes).flatMap((note) => note["ccda:nestedStatementNotRead"] ?? []);
  assert.deepEqual(values.sort(), ["Amlodipine 5 MG", "Nausea"]);
});

test("a precondition that says nothing, or a criterion that does not apply, does not make a dose as needed", () => {
  for (const inside of ["<precondition typeCode=\"PRCN\"/>", '<precondition typeCode="PRCN"><criterion/></precondition>',
    precondition('<value xsi:type="CD" code="25064002" codeSystem="' + SNOMED + '"/>').replace("<criterion>", '<criterion nullFlavor="NA">')]) {
    const dosage = dosageOf(added(inside));
    assert.equal(dosage["cascade:dosageAsNeeded"], undefined, inside);
    assert.equal(dosage["cascade:dosageAsNeededReasonCode"], undefined, inside);
  }
});

test("where the dose takes the form's words, medicationFormText keeps them too", () => {
  const form = '<administrationUnitCode code="C48542" codeSystem="2.16.840.1.113883.3.26.1.1" displayName="Tablet"/>';
  const read = convert(add(change(source, DOSE, undefined), at, `<doseQuantity value="1"/>${form}`), { at });
  assert.deepEqual(read.version["cascade:medicationFormText"], ["Tablet"]);
  assert.deepEqual(amount(read, "cascade:dosageDoseQuantity"), ["1", undefined, "Tablet"]);
});

test("a criterion whose value is not applicable, or that holds null flavors alone, does not make a dose as needed", () => {
  const coded = precondition('<value xsi:type="CD" nullFlavor="NA"/>');
  for (const inside of [coded, coded.replace(/<code [^>]*>/, '<code nullFlavor="NA"/>'),
    '<precondition typeCode="PRCN"><criterion><value xsi:type="CD" nullFlavor="NI"/></criterion></precondition>']) {
    assert.equal(dosageOf(added(inside))["cascade:dosageAsNeeded"], undefined, inside);
  }
});
