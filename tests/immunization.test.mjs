// How each field of a C-CDA immunization is carried: a test for each field that an immunization
// entry reaches, its name starting with the field's place. tests/immunization.xml is converted once; a test that needs the
// document to differ converts a copy with one place changed. Places are XPath, as `change` and `add` of
// small-tests.mjs take them, and a note's place is written relative to the immunization ("statusCode/@code").
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { add, change, convert } from "./small-tests.mjs";

const source = readFileSync(new URL("./immunization.xml", import.meta.url), "utf8");
const at = "//entry/substanceAdministration";
const { version, record, notes: notesOfSource } = convert(source, { at });
const converted = (path, value) => convert(change(source, path, value), { at });
const carried = (path, value, term) => converted(path, value).version[term];

// The elements of the sample that a test changes or removes.
const MATERIAL = `${at}/consumable/manufacturedProduct/manufacturedMaterial`;
const CODE = `${MATERIAL}/code`;
const TIME = `${at}/effectiveTime`;

// The places a test sets or removes, written once.
const TEMPLATE = `${at}/templateId/@root`;
const NEGATION = `${at}/@negationInd`;
const MOOD = `${at}/@moodCode`;
const STATUS = `${at}/statusCode/@code`;
const TEXT = `${at}/text`;
const ONSET = `${TIME}/@value`;
const CODE_VALUE = `${CODE}/@code`;
const CODE_SYSTEM = `${CODE}/@codeSystem`;
const DISPLAY = `${CODE}/@displayName`;
const ORIGINAL_TEXT = `${CODE}/originalText`;
const TRANSLATION = `${CODE}/translation`;
const TRANSLATION_SYSTEM = `${TRANSLATION}/@codeSystem`;
const LOT = `${MATERIAL}/lotNumberText`;
const DOSE = `${at}/doseQuantity/@value`;
const DOSE_UNIT = `${at}/doseQuantity/@unit`;

const CVX = "2.16.840.1.113883.12.292";
// HL7's own CCD example writes CVX as this OID, in its Immunization Activities.
const CVX_OF_THE_CCD = "2.16.840.1.113883.6.59";
const CODES = "https://ns.cascadeprotocol.org/codes";
const timed = (fragment) => convert(add(change(source, TIME, undefined), at, fragment), { at });
const doseOf = (made) => made.node(made.version["cascade:vaccineDoseQuantity"]);
const vaccineOf = (document) => convert(document, { at }).version["cascade:vaccineName"];

test(
  "ImmunizationActivity = 2.16.840.1.113883.10.20.22.4.52: a substance administration with this template is a vaccination",
  () => {
    assert.deepEqual(record["rdf:type"], ["cascade:Vaccination"]);
    assert.throws(() => convert(change(source, TEMPLATE, "1.2.3"), { at }), /no record/);
  },
);

test("ImmunizationActivity/text is narrativeText: the narrative the text references", () => {
  assert.deepEqual(version["cascade:narrativeText"], ["Influenza vaccine\nOctober 2023"]);
});

test("ImmunizationActivity/text written in the element, with no reference, is narrativeText as written", () => {
  assert.deepEqual(carried(TEXT, "Flu shot", "cascade:narrativeText"), ["Flu shot"]);
});

test("ImmunizationActivity/statusCode/@code is workflowStatus, through the concept map", () => {
  assert.deepEqual(version["cascade:workflowStatus"], ["completed"]);
  assert.deepEqual(carried(STATUS, "nullified", "cascade:workflowStatus"), ["entered-in-error"]);
});

test("ImmunizationActivity/statusCode/@code that the concept map does not hold is reported, not carried", () => {
  assert.equal(carried(STATUS, "bogus", "cascade:workflowStatus"), undefined);
  assert.equal(converted(STATUS, "bogus").notes["statusCode/@code"]["ccda:immunizationStatusNotMapped"], "bogus");
});

test("ImmunizationActivity/@negationInd true is workflowStatus not-done, whatever the statusCode", () => {
  assert.deepEqual(carried(NEGATION, "true", "cascade:workflowStatus"), ["not-done"]);
});

test("ImmunizationActivity/@negationInd false leaves workflowStatus to the statusCode", () => {
  assert.deepEqual(carried(NEGATION, "false", "cascade:workflowStatus"), ["completed"]);
});

test("ImmunizationActivity/@moodCode INT is planned true and no workflowStatus: a vaccination planned is none given", () => {
  const planned = converted(MOOD, "INT").version;
  assert.deepEqual(planned["cascade:planned"], ["true^^xsd:boolean"]);
  assert.equal(planned["cascade:workflowStatus"], undefined);
  assert.deepEqual(planned["cascade:plannedTime"], ["2023-10-01^^xsd:date"]);
  assert.equal(planned["cascade:vaccinationOccurrenceTime"], undefined);
  assert.equal(version["cascade:plannedTime"], undefined);
  assert.deepEqual(planned["cascade:vaccineName"], version["cascade:vaccineName"]);
  assert.equal(version["cascade:planned"], undefined);
  assert.deepEqual(version["cascade:workflowStatus"], ["completed"]);
});

test("ImmunizationActivity/@moodCode INT: its statusCode and its negation are reported, not carried", () => {
  const planned = converted(MOOD, "INT");
  assert.equal(planned.notes["statusCode/@code"]["ccda:plannedActStateNotCarried"], "completed");
  const denied = convert(change(change(source, MOOD, "INT"), NEGATION, "true"), { at });
  assert.deepEqual(denied.version["cascade:planned"], ["true^^xsd:boolean"]);
  assert.equal(denied.version["cascade:workflowStatus"], undefined);
  assert.equal(denied.notes["@negationInd"]["ccda:plannedActStateNotCarried"], "true");
  assert.equal(version["cascade:planned"], undefined);
  assert.equal(notesOfSource["statusCode/@code"], undefined);
});

test("ImmunizationActivity/@moodCode in any mood of a plan or a request is planned", () => {
  for (const mood of ["INT", "ARQ", "PRMS", "PRP", "RQO", "APT"]) {
    const planned = converted(MOOD, mood).version;
    assert.deepEqual(planned["cascade:planned"], ["true^^xsd:boolean"], mood);
    assert.equal(planned["cascade:workflowStatus"], undefined, mood);
    assert.equal(planned["cascade:vaccinationOccurrenceTime"], undefined, mood);
    assert.deepEqual(planned["cascade:plannedTime"], ["2023-10-01^^xsd:date"], mood);
  }
});

test("a planned ImmunizationActivity/effectiveTime/low is plannedTime, and its high is reported, not written", () => {
  const intended = change(change(source, MOOD, "INT"), TIME, undefined);
  const ranged = convert(add(intended, at, '<effectiveTime><low value="20261002"/><high value="20261102"/></effectiveTime>'), { at });
  assert.deepEqual(ranged.version["cascade:plannedTime"], ["2026-10-02^^xsd:date"]);
  assert.equal(ranged.version["cascade:vaccinationOccurrenceTime"], undefined);
  assert.equal(ranged.notes["effectiveTime/high/@value"]["ccda:plannedEndNotCarried"], "20261102");
});

// CF-immunizations maps the earliest author/time to Immunization.recorded.
test("ImmunizationActivity/author/time is recordedDate, the earliest", () => {
  const author = (time) => `<author><time value="${time}"/></author>`;
  const two = add(add(source, at, author("20231105")), at, author("20231002"));
  assert.deepEqual(convert(two, { at }).version["cascade:recordedDate"], ["2023-10-02^^xsd:date"]);
  assert.equal(version["cascade:recordedDate"], undefined);
});

test("ImmunizationActivity/@moodCode EVN, or anything but a plan's, is no planned: the vaccination is given", () => {
  for (const mood of ["EVN", "DEF", "evn", "INT\"^^<urn:x> . <urn:x:a> <urn:x:b> \"c"]) {
    const read = convert(change(source, MOOD, mood), { at }).version;
    assert.equal(read["cascade:planned"], undefined, mood);
    assert.deepEqual(read["cascade:workflowStatus"], ["completed"], mood);
  }
});

test(
  "ImmunizationActivity/effectiveTime/low/@value is vaccinationOccurrenceTime where the time has no value of its own",
  () => {
    const ranged = timed('<effectiveTime><low value="20231002"/></effectiveTime>');
    assert.deepEqual(ranged.version["cascade:vaccinationOccurrenceTime"], ["2023-10-02^^xsd:date"]);
  },
);

test("ImmunizationActivity/effectiveTime/@value written to the minute is padded to the second, as written kept", () => {
  const minute = converted(ONSET, "202310010930-0500");
  const padded = ["2023-10-01T09:30:00-05:00^^xsd:dateTime"];
  assert.deepEqual(minute.version["cascade:vaccinationOccurrenceTime"], padded);
  assert.deepEqual(minute.node(minute.version["cascade:paddedDateTime"])["cascade:timeAsWritten"],
    ["202310010930-0500"]);
});

test("ImmunizationActivity/routeCode/@displayName is vaccinationRouteText", () => {
  assert.deepEqual(version["cascade:vaccinationRouteText"], ["Intramuscular injection"]);
});

test("ImmunizationActivity/approachSiteCode/@displayName is vaccinationBodySiteText", () => {
  assert.deepEqual(version["cascade:vaccinationBodySiteText"], ["Left upper arm"]);
});

test("ImmunizationActivity/doseQuantity/@value and /@unit are the vaccineDoseQuantity's value and UCUM unit and unit text", () => {
  const dose = doseOf(convert(source, { at }));
  assert.equal(dose["rdf:type"], undefined);
  assert.deepEqual(dose["cascade:decimalValue"], ["0.5^^xsd:decimal"]);
  assert.deepEqual(dose["cascade:writtenValue"], ["0.5"]);
  assert.deepEqual(dose["cascade:ucumUnit"], ["mL"]);
  assert.deepEqual(dose["cascade:unitText"], ["mL"]);
  assert.equal(dose["cascade:quantityComparator"], undefined);
  assert.equal(version["cascade:vaccineDoseQuantityText"], undefined);
});

test("ImmunizationActivity/doseQuantity/@value with no unit is a vaccineDoseQuantity with a value only", () => {
  const unitless = doseOf(convert(change(source, DOSE_UNIT, undefined), { at }));
  assert.deepEqual(unitless["cascade:writtenValue"], ["0.5"]);
  assert.equal(unitless["cascade:ucumUnit"], undefined);
  assert.equal(unitless["cascade:unitText"], undefined);
  const blank = doseOf(converted(DOSE_UNIT, " "));
  assert.equal(blank["cascade:ucumUnit"], undefined);
  assert.equal(blank["cascade:unitText"], undefined);
  assert.deepEqual(doseOf(converted(DOSE, "1"))["cascade:decimalValue"], ["1^^xsd:decimal"]);
});

test("ImmunizationActivity/doseQuantity/@value that is no decimal is no quantity; reported, holding it", () => {
  const odd = converted(DOSE, "half");
  assert.equal(odd.version["cascade:vaccineDoseQuantity"], undefined);
  assert.equal(odd.notes[""]["ccda:vaccineDoseQuantityRefused"], "half");
  assert.equal(converted(DOSE, "1E50").version["cascade:vaccineDoseQuantity"], undefined);
});

test("ImmunizationActivity/doseQuantity with a nullFlavor and no value is no quantity and no finding", () => {
  const flavored = convert(change(change(source, DOSE, undefined), `${at}/doseQuantity/@nullFlavor`, "UNK"), { at });
  assert.equal(flavored.version["cascade:vaccineDoseQuantity"], undefined);
  assert.equal(flavored.notes[""]?.["ccda:vaccineDoseQuantityRefused"], undefined);
});

test(
  "ImmunizationMedicationInformation/manufacturedMaterial/code/originalText is vaccineName: the narrative it references",
  () => {
    assert.deepEqual(version["cascade:vaccineName"], ["Influenza vaccine"]);
  },
);

test(
  "ImmunizationMedicationInformation/manufacturedMaterial/code/originalText written in the element is vaccineName",
  () => {
    assert.deepEqual(vaccineOf(change(source, ORIGINAL_TEXT, "Flu vaccine")), ["Flu vaccine"]);
  },
);

test(
  "ImmunizationMedicationInformation/manufacturedMaterial/code/@displayName is vaccineName without an originalText",
  () => {
    assert.deepEqual(vaccineOf(change(source, ORIGINAL_TEXT, undefined)), ["Influenza, seasonal, injectable"]);
  },
);

test(
  "ImmunizationMedicationInformation/manufacturedMaterial/code/@displayName: none, the translation's is no name",
  () => {
    const unnamed = change(change(source, ORIGINAL_TEXT, undefined), DISPLAY, undefined);
    assert.equal(vaccineOf(unnamed), undefined);
  },
);

test(
  "ImmunizationMedicationInformation/manufacturedMaterial/code/@code is a vaccineCode where the system is CVX",
  () => {
    assert.deepEqual(carried(CODE_VALUE, "88", "cascade:vaccineCode"), [`${CODES}/cvx/88`]);
  },
);

test(
  "ImmunizationMedicationInformation/manufacturedMaterial/code/@codeSystem 2.16.840.1.113883.6.59 is CVX too: the same vaccineCode",
  () => {
    for (const written of [CVX_OF_THE_CCD, `urn:oid:${CVX_OF_THE_CCD}`, ` ${CVX_OF_THE_CCD}\n`]) {
      const read = converted(CODE_SYSTEM, written);
      assert.deepEqual(read.version["cascade:vaccineCode"], [`${CODES}/cvx/140`], written);
      assert.equal(read.notes[""]?.["ccda:codeNotCarried"], undefined, written);
    }
    const translated = convert(change(change(source, CODE_SYSTEM, "2.16.840.1.113883.6.88"), TRANSLATION_SYSTEM,
      CVX_OF_THE_CCD), { at });
    assert.deepEqual(translated.version["cascade:vaccineCode"], [`${CODES}/cvx/141`]);
  },
);

test(
  "ImmunizationMedicationInformation/manufacturedMaterial/code/@codeSystem: a code outside CVX is no vaccineCode",
  () => {
    const rxnorm = "2.16.840.1.113883.6.88";
    assert.deepEqual(carried(CODE_SYSTEM, rxnorm, "cascade:vaccineCode"), [`${CODES}/cvx/141`]);
    assert.equal(converted(CODE_SYSTEM, rxnorm).notes[""]["ccda:codeNotCarried"], rxnorm);
  },
);

test(
  "ImmunizationMedicationInformation/manufacturedMaterial/code/translation/@code is a vaccineCode beside non-CVX code",
  () => {
    const translated = change(source, CODE_SYSTEM, "2.16.840.1.113883.6.88");
    assert.deepEqual(convert(translated, { at }).version["cascade:vaccineCode"], [`${CODES}/cvx/141`]);
  },
);

test(
  "ImmunizationMedicationInformation/manufacturedMaterial/code/translation/@codeSystem outside CVX is no vaccineCode",
  () => {
    const elsewhere = change(change(source, CODE_SYSTEM, "2.16.840.1.113883.6.88"), TRANSLATION_SYSTEM,
      "2.16.840.1.113883.6.96");
    assert.equal(convert(elsewhere, { at }).version["cascade:vaccineCode"], undefined);
  },
);

test("ImmunizationMedicationInformation/manufacturedMaterial/code/@codeSystem: none, the code is reported", () => {
  const unsystemed = change(change(source, CODE_SYSTEM, undefined), TRANSLATION, undefined);
  assert.equal(convert(unsystemed, { at }).version["cascade:vaccineCode"], undefined);
  assert.equal(convert(unsystemed, { at }).notes[""]["ccda:codeNotCarried"], "140");
});

test(
  "ImmunizationMedicationInformation/manufacturedMaterial/code/@code: none, the system is reported, not carried",
  () => {
    assert.deepEqual(carried(CODE_VALUE, undefined, "cascade:vaccineCode"), [`${CODES}/cvx/141`]);
    assert.equal(converted(CODE_VALUE, undefined).notes[""]["ccda:codeNotCarried"], CVX);
  },
);

test(
  "ImmunizationMedicationInformation/manufacturedMaterial/code/translation/@codeSystem: none, it is reported",
  () => {
    assert.deepEqual(carried(TRANSLATION_SYSTEM, undefined, "cascade:vaccineCode"), [`${CODES}/cvx/140`]);
    assert.equal(converted(TRANSLATION_SYSTEM, undefined).notes[""]["ccda:codeNotCarried"], "141");
  },
);

test("ImmunizationMedicationInformation/manufacturedMaterial/lotNumberText is vaccineLotNumber", () => {
  assert.deepEqual(version["cascade:vaccineLotNumber"], ["LOT-4471"]);
  assert.equal(convert(change(source, LOT, undefined), { at }).version["cascade:vaccineLotNumber"], undefined);
});

test("IVL_TS/@value is part of what names an immunization that has no id", () => {
  const withoutId = change(source, `${at}/id`, undefined);
  const later = change(withoutId, ONSET, "20231002");
  assert.notEqual(convert(later, { at }).record.id, convert(withoutId, { at }).record.id);
});

test("an immunization that has no id is named by its vaccine's code, code system, text and lot, negation and mood", () => {
  const withoutId = change(source, `${at}/id`, undefined);
  const named = convert(withoutId, { at }).record.id;
  const nameWith = (path, value) => convert(change(withoutId, path, value), { at }).record.id;
  assert.notEqual(nameWith(CODE_VALUE, "88"), named, "code");
  assert.notEqual(nameWith(CODE_SYSTEM, "2.16.840.1.113883.6.96"), named, "code system");
  assert.notEqual(nameWith(ORIGINAL_TEXT, "Flu shot"), named, "text");
  assert.notEqual(nameWith(LOT, "LOT-4472"), named, "lot");
  assert.notEqual(nameWith(NEGATION, "true"), named, "negation");
  assert.notEqual(nameWith(MOOD, "INT"), named, "mood");
});

test("an immunization that has no id is named by its mood only where it is not EVN: an EVN keeps the name of one with no mood", () => {
  const withoutId = change(source, `${at}/id`, undefined);
  const without = convert(change(withoutId, MOOD, undefined), { at }).record.id;
  assert.equal(convert(change(withoutId, MOOD, "EVN"), { at }).record.id, without);
});