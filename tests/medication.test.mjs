// How each field of a C-CDA medication is carried: a test for each field that a medication
// entry reaches, its name starting with the field's place. tests/medication.xml is converted once; a test that needs the
// document to differ converts a copy with one place changed. Places are XPath, as `change` and `add` of
// small-tests.mjs take them, and a note's place is written relative to the medication ("statusCode/@code").
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { change, convert } from "./small-tests.mjs";

const source = readFileSync(new URL("./medication.xml", import.meta.url), "utf8");
const at = "//entry/substanceAdministration";
const { version, record } = convert(source, { at });
const converted = (path, value) => convert(change(source, path, value), { at });
const carried = (path, value, term) => converted(path, value).version[term];

// The elements of the sample that a test changes or removes.
const TIME = `${at}/effectiveTime`;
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

const CODES = "https://ns.cascadeprotocol.org/codes";
const SNOMED = "2.16.840.1.113883.6.96";
const NDC = "2.16.840.1.113883.6.69";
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

test("MedicationActivity/effectiveTime/low/@value is medicationUseStartDate", () => {
  assert.deepEqual(version["cascade:medicationUseStartDate"], ["2024-01-15^^xsd:date"]);
});

test("MedicationActivity/effectiveTime/@value is medicationUseStartDate where the time has no low", () => {
  const written = change(change(change(source, `${TIME}/low`, undefined), `${TIME}/high`, undefined), ONSET, "2020");
  assert.deepEqual(convert(written, { at }).version["cascade:medicationUseStartDate"], ["2020^^xsd:gYear"]);
});

test("MedicationActivity/effectiveTime/high/@value is medicationUseEndDate", () => {
  assert.deepEqual(version["cascade:medicationUseEndDate"], ["2024-04-15^^xsd:date"]);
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
    assert.equal(listed.notes["author/time/@value"]["ccda:listedMedicationAuthorTime"], "20240110");
  },
);

test("MedicationActivity/author/time/@nullFlavor of a listed medication is no reason and no report", () => {
  const listed = convert(change(change(change(source, MOOD, "EVN"), AUTHOR_TIME, undefined), AUTHOR_FLAVOR, "UNK"),
    { at });
  assert.deepEqual(listed.absent, {});
});

test(
  "MedicationFreeTextSig = 2.16.840.1.113883.10.20.22.4.147: only an entryRelationship with this template is a sig",
  () => {
    assert.equal(carried(SIG_TEMPLATE, "1.2.3", "cascade:dosageInstructionText"), undefined);
  },
);

test("MedicationFreeTextSig/text is dosageInstructionText: the narrative the text references", () => {
  assert.deepEqual(version["cascade:dosageInstructionText"], ["Take one capsule twice a day"]);
});

test("MedicationFreeTextSig/text written in the element is dosageInstructionText as written", () => {
  assert.deepEqual(carried(SIG_TEXT, "Take daily", "cascade:dosageInstructionText"), ["Take daily"]);
});

test("a sig is a dosage node's text", () => {
  const { node } = convert(source, { at });
  const link = version["cascade:structuredDosage"];
  assert.equal(link.length, 1);
  assert.match(link[0], /#structured-dosage-[A-Za-z0-9_-]{16}$/);
  assert.deepEqual(node(link[0])["cascade:dosageText"], ["Take one capsule twice a day"]);
  assert.deepEqual(version["cascade:dosageInstructionText"], ["Take one capsule twice a day"]);
});

test("a medication with no sig has no dosage node", () => {
  assert.equal(carried(SIG_TEMPLATE, "1.2.3", "cascade:structuredDosage"), undefined);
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
