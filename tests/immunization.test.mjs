// How each field of a C-CDA immunization is mapped: a test for each line of vocab/ccda-carried.txt that an immunization
// entry reaches, its name starting with that line. tests/immunization.xml is converted once; a test that needs the
// document to differ converts a copy with one place changed. Places are XPath, as `change` and `add` of the Bridge's
// small-tests.mjs take them, and a note's place is written relative to the immunization ("statusCode/@code").
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { add, change, convert } from "../../cascade-bridge-rs/hosts/node/small-tests.mjs";

const source = readFileSync(new URL("./immunization.xml", import.meta.url), "utf8");
const at = "//entry/substanceAdministration";
const { version, record } = convert(source, { at });
const converted = (path, value) => convert(change(source, path, value), { at });
const carried = (path, value, term) => converted(path, value).version[term];

// The elements of the sample that a test changes or removes.
const MATERIAL = `${at}/consumable/manufacturedProduct/manufacturedMaterial`;
const CODE = `${MATERIAL}/code`;
const TIME = `${at}/effectiveTime`;

// The places a test sets or removes, written once.
const TEMPLATE = `${at}/templateId/@root`;
const NEGATION = `${at}/@negationInd`;
const ID = `${at}/id`;
const ID_EXTENSION = `${ID}/@extension`;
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
const ROUTE = `${at}/routeCode/@displayName`;
const SITE = `${at}/approachSiteCode/@displayName`;
const DOSE = `${at}/doseQuantity/@value`;
const DOSE_UNIT = `${at}/doseQuantity/@unit`;

const CVX = "2.16.840.1.113883.12.292";
const CODES = "https://ns.cascadeprotocol.org/codes";
const withoutId = change(source, ID, undefined);
const unnamedBy = (path, value) => convert(change(withoutId, path, value), { at }).record.id;
const timed = (fragment, document = source) => convert(add(change(document, TIME, undefined), at, fragment), { at });
const vaccineOf = (document) => convert(document, { at }).version["cascade:vaccineName"];

test(
  "ImmunizationActivity = 2.16.840.1.113883.10.20.22.4.52: a substance administration with this template is a vaccination",
  () => {
    assert.deepEqual(record["rdf:type"], ["cascade:Vaccination"]);
    assert.throws(() => convert(change(source, TEMPLATE, "1.2.3"), { at }), /no record/);
  },
);

test("ImmunizationActivity/id/@extension follows the root after a colon in the sourceRecordId", () => {
  assert.deepEqual(record["cascade:sourceRecordId"], ["2.16.840.1.113883.19.5.99999.5:imm-1"]);
});

test("ImmunizationActivity/id/@extension: with none, the root alone is the sourceRecordId", () => {
  const rootOnly = convert(change(source, ID_EXTENSION, undefined), { at }).record;
  assert.deepEqual(rootOnly["cascade:sourceRecordId"], ["2.16.840.1.113883.19.5.99999.5"]);
});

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

test(
  "ImmunizationActivity/effectiveTime/@value is vaccinationOccurrenceTime, typed by how precisely it was written",
  () => {
    assert.deepEqual(version["cascade:vaccinationOccurrenceTime"], ["2023-10-01^^xsd:date"]);
    assert.deepEqual(carried(ONSET, "202310", "cascade:vaccinationOccurrenceTime"), ["2023-10^^xsd:gYearMonth"]);
  },
);

test(
  "ImmunizationActivity/effectiveTime/low/@value is vaccinationOccurrenceTime where the time has no value of its own",
  () => {
    const ranged = timed('<effectiveTime><low value="20231002"/></effectiveTime>');
    assert.deepEqual(ranged.version["cascade:vaccinationOccurrenceTime"], ["2023-10-02^^xsd:date"]);
  },
);

test("ImmunizationActivity/effectiveTime/@value written to the minute is padded to the second", () => {
  const padded = carried(ONSET, "202310010930-0500", "cascade:vaccinationOccurrenceTime");
  assert.deepEqual(padded, ["2023-10-01T09:30:00-05:00^^xsd:dateTime"]);
});

test("ImmunizationActivity/effectiveTime/@value written to the minute: the time as written is kept", () => {
  const minute = converted(ONSET, "202310010930-0500");
  assert.deepEqual(minute.node(minute.version["cascade:paddedDateTime"])["cascade:timeAsWritten"],
    ["202310010930-0500"]);
});

test("ImmunizationActivity/effectiveTime/@nullFlavor is why there is no vaccinationOccurrenceTime", () => {
  const unknown = timed('<effectiveTime nullFlavor="UNK"/>');
  assert.deepEqual(unknown.absent, { "cascade:vaccinationOccurrenceTime": `${CODES}/nullflavor/UNK` });
});

test("ImmunizationActivity/effectiveTime/low/@nullFlavor is why there is no vaccinationOccurrenceTime", () => {
  const unknown = timed('<effectiveTime><low nullFlavor="UNK"/></effectiveTime>');
  assert.deepEqual(unknown.absent, { "cascade:vaccinationOccurrenceTime": `${CODES}/nullflavor/UNK` });
});

test("ImmunizationActivity/effectiveTime/@nullFlavor that is no NullFlavor code is reported", () => {
  assert.equal(timed('<effectiveTime nullFlavor="QQ"/>').notes[""]["ccda:nullFlavorNotListed"], "QQ");
});

test("ImmunizationActivity/effectiveTime/high/@value is part of what names an immunization that has no id", () => {
  const ended = timed('<effectiveTime value="20231001"><high value="20231003"/></effectiveTime>', withoutId);
  assert.notEqual(ended.record.id, unnamedBy(ONSET, "20231001"));
});

test("ImmunizationActivity/routeCode/@displayName is vaccinationRouteText", () => {
  assert.deepEqual(version["cascade:vaccinationRouteText"], ["Intramuscular injection"]);
});

test("ImmunizationActivity/approachSiteCode/@displayName is vaccinationBodySiteText", () => {
  assert.deepEqual(version["cascade:vaccinationBodySiteText"], ["Left upper arm"]);
});

test("ImmunizationActivity/doseQuantity/@value and /@unit are vaccineDoseQuantityText, joined by a space", () => {
  assert.deepEqual(version["cascade:vaccineDoseQuantityText"], ["0.5 mL"]);
});

test("ImmunizationActivity/doseQuantity/@value with no unit is vaccineDoseQuantityText as written", () => {
  const unitless = convert(change(source, DOSE_UNIT, undefined), { at });
  assert.deepEqual(unitless.version["cascade:vaccineDoseQuantityText"], ["0.5"]);
  assert.deepEqual(carried(DOSE, "1", "cascade:vaccineDoseQuantityText"), ["1 mL"]);
});

test("ImmunizationActivity/consumable holds the vaccine: its name, code and lot", () => {
  assert.deepEqual(version["cascade:vaccineCode"], [`${CODES}/cvx/140`]);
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

test("ImmunizationMedicationInformation/manufacturedMaterial/code/translation/@displayName is not vaccineName", () => {
  const unnamed = change(change(source, ORIGINAL_TEXT, undefined), DISPLAY, undefined);
  assert.equal(vaccineOf(unnamed), undefined);
});

test(
  "ImmunizationMedicationInformation/manufacturedMaterial/code/@code is a vaccineCode where the system is CVX",
  () => {
    assert.deepEqual(carried(CODE_VALUE, "88", "cascade:vaccineCode"), [`${CODES}/cvx/88`]);
  },
);

test(
  "ImmunizationMedicationInformation/manufacturedMaterial/code/@codeSystem: a code outside CVX is no vaccineCode",
  () => {
    assert.deepEqual(carried(CODE_SYSTEM, "2.16.840.1.113883.6.88", "cascade:vaccineCode"), [`${CODES}/cvx/141`]);
  },
);

test("ImmunizationMedicationInformation/manufacturedMaterial/code/@codeSystem may be written as urn:oid:", () => {
  assert.deepEqual(carried(CODE_SYSTEM, `urn:oid:${CVX}`, "cascade:vaccineCode"), [`${CODES}/cvx/140`]);
});

test(
  "ImmunizationMedicationInformation/manufacturedMaterial/code/translation/@code is a vaccineCode where the code is no CVX",
  () => {
    const translated = change(source, CODE_SYSTEM, "2.16.840.1.113883.6.88");
    assert.deepEqual(convert(translated, { at }).version["cascade:vaccineCode"], [`${CODES}/cvx/141`]);
  },
);

test(
  "ImmunizationMedicationInformation/manufacturedMaterial/code/translation/@codeSystem: a translation outside CVX is no vaccineCode",
  () => {
    const elsewhere = change(change(source, CODE_SYSTEM, "2.16.840.1.113883.6.88"), TRANSLATION_SYSTEM,
      "2.16.840.1.113883.6.96");
    assert.equal(convert(elsewhere, { at }).version["cascade:vaccineCode"], undefined);
  },
);

test("ImmunizationMedicationInformation/manufacturedMaterial/code with no code system is reported, not carried", () => {
  const unsystemed = change(change(source, CODE_SYSTEM, undefined), TRANSLATION, undefined);
  assert.equal(convert(unsystemed, { at }).version["cascade:vaccineCode"], undefined);
  assert.equal(convert(unsystemed, { at }).notes[""]["ccda:codeNotCarried"], "140");
});

test(
  "ImmunizationMedicationInformation/manufacturedMaterial/code/@codeSystem that is no OID is reported, not carried",
  () => {
    assert.deepEqual(carried(CODE_SYSTEM, "CVX", "cascade:vaccineCode"), [`${CODES}/cvx/141`]);
    assert.equal(converted(CODE_SYSTEM, "CVX").notes[""]["ccda:codeNotCarried"], "CVX");
  },
);

test(
  "ImmunizationMedicationInformation/manufacturedMaterial/code with a system and no code is reported, not carried",
  () => {
    assert.deepEqual(carried(CODE_VALUE, undefined, "cascade:vaccineCode"), [`${CODES}/cvx/141`]);
    assert.equal(converted(CODE_VALUE, undefined).notes[""]["ccda:codeNotCarried"], CVX);
  },
);

test("ImmunizationMedicationInformation/manufacturedMaterial/code/@code of blanks is reported, not carried", () => {
  assert.deepEqual(carried(CODE_VALUE, "  ", "cascade:vaccineCode"), [`${CODES}/cvx/141`]);
  assert.equal(converted(CODE_VALUE, "  ").notes[""]["ccda:codeNotCarried"], CVX);
});

test(
  "ImmunizationMedicationInformation/manufacturedMaterial/code/translation with no code system is reported, not carried",
  () => {
    assert.deepEqual(carried(TRANSLATION_SYSTEM, undefined, "cascade:vaccineCode"), [`${CODES}/cvx/140`]);
    assert.equal(converted(TRANSLATION_SYSTEM, undefined).notes[""]["ccda:codeNotCarried"], "141");
  },
);

test("ImmunizationMedicationInformation/manufacturedMaterial/lotNumberText is vaccineLotNumber", () => {
  assert.deepEqual(version["cascade:vaccineLotNumber"], ["LOT-4471"]);
  assert.equal(convert(change(source, LOT, undefined), { at }).version["cascade:vaccineLotNumber"], undefined);
});

// Beyond the list: what the mapping does that a reader would want stated.

test("An immunization links to the patient when the document has one recordTarget", () => {
  assert.equal(version["cascade:patient"].length, 1);
});
