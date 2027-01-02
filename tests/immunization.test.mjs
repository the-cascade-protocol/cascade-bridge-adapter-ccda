// How each field of a C-CDA immunization is carried: a test for each field that an immunization
// entry reaches, its name starting with the field's place. tests/immunization.xml is converted once; a test that needs the
// document to differ converts a copy with one place changed. Places are XPath, as `change` and `add` of
// small-tests.mjs take them, and a note's place is written relative to the immunization ("statusCode/@code").
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { add, change, convert, records, reported } from "./small-tests.mjs";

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
const timed = (fragment, document = source) => convert(add(change(document, TIME, undefined), at, fragment), { at });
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

test("ImmunizationActivity/statusCode/@code of an act that never began, cancelled, held or new, is not-done", () => {
  for (const code of ["cancelled", "held", "new"]) {
    const made = converted(STATUS, code);
    assert.deepEqual(made.version["cascade:workflowStatus"], ["not-done"], code);
    assert.equal(made.notes["statusCode/@code"], undefined, code);
  }
});

test("ImmunizationActivity/statusCode/@code of active, suspended and aborted says neither that it was given nor that it was not", () => {
  const states = ["active", "suspended", "aborted"].map((code) => carried(STATUS, code, "cascade:workflowStatus"));
  assert.deepEqual(states, [["in-progress"], ["on-hold"], ["stopped"]]);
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

test("ImmunizationActivity/@moodCode INT: its statusCode is reported, not carried", () => {
  const planned = converted(MOOD, "INT");
  assert.equal(planned.notes["statusCode/@code"]["ccda:plannedActStateNotCarried"], "completed");
});

// C-CDA on FHIR reads a negated INT as a request that it not be done (CF-medications: "set .doNotPerform=true").
test("ImmunizationActivity/@negationInd true in a mood of a plan is doNotPerform, and never planned or not-done", () => {
  for (const mood of ["INT", "ARQ", "PRMS", "PRP", "RQO", "APT"]) {
    const denied = convert(change(change(source, MOOD, mood), NEGATION, "true"), { at });
    assert.deepEqual(denied.version["cascade:doNotPerform"], ["true^^xsd:boolean"], mood);
    for (const term of ["planned", "plannedTime", "workflowStatus", "vaccinationOccurrenceTime"])
      assert.equal(denied.version[`cascade:${term}`], undefined, `${mood} ${term}`);
    assert.deepEqual(denied.version["cascade:vaccineName"], version["cascade:vaccineName"], mood);
    assert.equal(denied.notes["@negationInd"], undefined, mood);
    assert.equal(denied.notes["statusCode/@code"]["ccda:plannedActStateNotCarried"], "completed", mood);
  }
});

// As of a procedure, whose tests hold each way of saying it.
test("ImmunizationActivity/@negationInd in a mood of a plan that says none is planned makes no record, and is reported", () => {
  const planned = change(change(source, MOOD, "INT"), NEGATION, "true");
  const bare = [CODE, TEXT, LOT].reduce((document, path) => change(document, path, undefined), planned);
  const worded = (words, beside = "", document = bare) => add(document, MATERIAL, `<code nullFlavor="OTH"><originalText>${words}</originalText></code>${beside}`);
  const made = (document) => records(document).filter(({ type }) => type === "cascade:Vaccination").length;
  for (const words of ["No planned immunizations", "No vaccines planned", "None planned"]) {
    assert.equal(made(worded(words)), 0, words);
    assert.equal(reported(worded(words), "ccda:noneKnownNotCarried").length, 1, words);
  }
  const none = "No planned immunizations";
  for (const document of [worded("Influenza vaccine"), worded("No planned influenza vaccine"), worded("No vaccines"), worded(none, "<name>Fluzone</name>"),
    worded(none, "<lotNumberText>LOT-4471</lotNumberText>"), add(worded(none), at, "<text>Influenza vaccine</text>"), change(worded(none), MOOD, "EVN")]) {
    assert.equal(made(document), 1);
    assert.deepEqual(reported(document, "ccda:noneKnownNotCarried"), []);
  }
});

// A Planned Immunization Activity (2.16.840.1.113883.10.20.22.4.120): HL7's examples write one in INT mood, with an active status.
const planning = (mood, document = source) => change(change(change(document, TEMPLATE, "2.16.840.1.113883.10.20.22.4.120"), MOOD, mood), STATUS, "active");

test("PlannedImmunizationActivity = 2.16.840.1.113883.10.20.22.4.120: a vaccination planned, in any mood of a plan, and never given", () => {
  for (const mood of ["INT", "RQO", "PRP", "ARQ", "PRMS", "APT"]) {
    const { record: made, version: planned } = convert(planning(mood), { at });
    assert.deepEqual(made["rdf:type"], ["cascade:Vaccination"], mood);
    assert.deepEqual(planned["cascade:planned"], ["true^^xsd:boolean"], mood);
    assert.deepEqual(planned["cascade:plannedTime"], ["2023-10-01^^xsd:date"], mood);
    assert.deepEqual(planned["cascade:vaccineName"], version["cascade:vaccineName"], mood);
    assert.deepEqual(planned["cascade:vaccineCode"], version["cascade:vaccineCode"], mood);
    for (const term of ["workflowStatus", "vaccinationOccurrenceTime", "doNotPerform"]) assert.equal(planned[`cascade:${term}`], undefined, `${mood} ${term}`);
  }
});

test("PlannedImmunizationActivity/@negationInd true is doNotPerform, and one that says none is planned makes no record", () => {
  const denied = change(planning("INT"), NEGATION, "true");
  const { version: asked } = convert(denied, { at });
  assert.deepEqual(asked["cascade:doNotPerform"], ["true^^xsd:boolean"]);
  for (const term of ["planned", "plannedTime", "workflowStatus"]) assert.equal(asked[`cascade:${term}`], undefined, term);
  const bare = [CODE, TEXT, LOT].reduce((document, path) => change(document, path, undefined), denied);
  const none = add(bare, MATERIAL, '<code nullFlavor="OTH"><originalText>No planned immunizations</originalText></code>');
  assert.throws(() => convert(none, { at }), /no record/);
  assert.equal(reported(none, "ccda:noneKnownNotCarried").length, 1);
});

test("PlannedImmunizationActivity/@moodCode EVN, or none of a plan's, makes no record; one stating both templates is read once", () => {
  for (const mood of ["EVN", "DEF", "int"]) assert.throws(() => convert(planning(mood), { at }), /no record/, mood);
  const both = add(planning("INT"), at, '<templateId root="2.16.840.1.113883.10.20.22.4.52"/>');
  assert.deepEqual(convert(both, { at }).version["cascade:planned"], ["true^^xsd:boolean"]);
  assert.equal(records(both).filter(({ type }) => type === "cascade:Vaccination").length, 1);
});

test("ImmunizationActivity/@negationInd false, or true of an event, is no doNotPerform", () => {
  const intended = convert(change(change(source, MOOD, "INT"), NEGATION, "false"), { at }).version;
  assert.deepEqual(intended["cascade:planned"], ["true^^xsd:boolean"]);
  assert.equal(intended["cascade:doNotPerform"], undefined);
  assert.equal(carried(NEGATION, "true", "cascade:doNotPerform"), undefined);
});

test("ImmunizationActivity/effectiveTime of one planned not to be done is reported, each of its times, and is no plannedTime", () => {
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

test("ImmunizationActivity/approachSiteCode is the bodySiteText and bodySiteCode", () => {
  assert.deepEqual(version["cascade:bodySiteText"], ["Left upper arm"]);
  assert.deepEqual(version["cascade:bodySiteCode"], [`http://snomed.info/id/368208006`]);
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
const SNOMED = "2.16.840.1.113883.6.96";
const SNOMED_IRI = "http://snomed.info/id/";
const NCI = "urn:oid:2.16.840.1.113883.3.26.1.1";
const ACT_REASON = "urn:oid:2.16.840.1.113883.5.8";
const related = (type, inside) => `<entryRelationship typeCode="${type}">${inside}</entryRelationship>`;
const observation = (template, inside, status = "completed", negated = "") =>
  `<observation classCode="OBS" moodCode="EVN"${negated}><templateId root="2.16.840.1.113883.10.20.22.4.${template}"/>${inside}<statusCode code="${status}"/></observation>`;
const refusalCode = '<code code="PATOBJ" codeSystem="2.16.840.1.113883.5.8" displayName="Patient objection"/>';
const refusal = (code = refusalCode, status, negated) => related("RSON", observation("53", code, status, negated));
const reaction = ({ type = "MFST", status, negated, time = '<effectiveTime><low value="20231002"/></effectiveTime>', value = `<value xsi:type="CD" code="386661006" codeSystem="${SNOMED}" displayName="Fever"/>` } = {}) =>
  related(type, `<observation classCode="OBS" moodCode="EVN"${negated ?? ""}><templateId root="2.16.840.1.113883.10.20.22.4.9"/><code code="ASSERTION" codeSystem="2.16.840.1.113883.5.4"/><statusCode code="${status ?? "completed"}"/>${time}${value}</observation>`);
const series = (number, status = "completed") =>
  `<entryRelationship typeCode="COMP" inversionInd="true"><sequenceNumber value="${number}"/><act classCode="ACT" moodCode="EVN"><templateId root="2.16.840.1.113883.10.20.22.4.118"/><code code="416118004" codeSystem="${SNOMED}"/><statusCode code="${status}"/></act></entryRelationship>`;
const comment = (words) =>
  related("SUBJ", `<act classCode="ACT" moodCode="EVN"><templateId root="2.16.840.1.113883.10.20.22.4.64"/><code code="48767-8" codeSystem="2.16.840.1.113883.6.1"/><text>${words}</text><statusCode code="completed"/></act>`);
const having = (fragment, document = source) => convert(add(document, at, fragment), { at });
const protocolOf = (made) => made.node(made.version["cascade:protocolApplied"]);
const reactionOf = (made) => made.node(made.version["cascade:vaccinationReaction"]);
// A second immunization beside the first, with nothing the first was given.
const SECOND = source
  .slice(source.indexOf('<entry typeCode="DRIV">'), source.indexOf("</entry>") + "</entry>".length)
  .replace('extension="imm-1"', 'extension="imm-2"');
const other = (fragment) =>
  convert(add(add(source, at, fragment), "//structuredBody/component/section", SECOND), { at: "//entry[2]/substanceAdministration" });

test("ImmunizationActivity/routeCode is vaccinationRouteCode, beside its text", () => {
  assert.deepEqual(version["cascade:vaccinationRouteCodeInOtherSystem"], [`C28161^^${NCI}`]);
  assert.deepEqual(version["cascade:vaccinationRouteText"], ["Intramuscular injection"]);
});

test("ImmunizationRefusalReason/code of the No Immunization Reason value set is the statusReason", () => {
  const read = having(refusal());
  assert.deepEqual(read.version["cascade:statusReasonText"], ["Patient objection"]);
  assert.deepEqual(read.version["cascade:statusReasonCodeInOtherSystem"], [`PATOBJ^^${ACT_REASON}`]);
  assert.equal(other(refusal()).version["cascade:statusReasonText"], undefined);
});

test("ImmunizationRefusalReason/value is the statusReason where its code is not of the value set", () => {
  const coded = `<code code="71798-3" codeSystem="2.16.840.1.113883.6.1" displayName="Reason"/><value xsi:type="CD" code="105480006" codeSystem="${SNOMED}" displayName="Refusal of treatment by patient"/>`;
  const read = having(refusal(coded)).version;
  assert.deepEqual(read["cascade:statusReasonText"], ["Refusal of treatment by patient"]);
  assert.deepEqual(read["cascade:statusReasonCode"], [`${SNOMED_IRI}105480006`]);
});

test("ImmunizationRefusalReason that is negated or not done is reported, and an empty one writes nothing", () => {
  for (const one of [refusal(refusalCode, "cancelled"), refusal(refusalCode, "completed", ' negationInd="true"')]) {
    const read = having(one);
    assert.equal(read.version["cascade:statusReasonText"], undefined, one);
    assert.equal(read.notes["entryRelationship/observation"]["ccda:reasonNotCarried"], "PATOBJ", one);
  }
  const empty = having(refusal("<code/><value/>")).version;
  assert.equal(empty["cascade:statusReasonText"], undefined);
  assert.equal(empty["cascade:statusReasonCode"], undefined);
});

test("ReactionObservation of an immunization, by MFST or CAUS, is its vaccinationReaction", () => {
  for (const type of ["MFST", "CAUS"]) {
    const read = having(reaction({ type }));
    const node = reactionOf(read);
    assert.deepEqual(node["cascade:reactionManifestationText"], ["Fever"], type);
    assert.deepEqual(node["cascade:reactionManifestationCode"], [`${SNOMED_IRI}386661006`], type);
    assert.deepEqual(node["cascade:vaccinationReactionDate"], ["2023-10-02^^xsd:date"], type);
    assert.equal(other(reaction({ type })).version["cascade:vaccinationReaction"], undefined, type);
  }
});

test("ReactionObservation of an immunization that is negated, not done or empty makes no reaction", () => {
  for (const one of [reaction({ status: "cancelled" }), reaction({ negated: ' negationInd="true"' })]) {
    const read = having(one);
    assert.equal(read.version["cascade:vaccinationReaction"], undefined, one);
    assert.ok("ccda:vaccinationReactionNotCarried" in read.notes["entryRelationship/observation"], one);
  }
  const empty = having(reaction({ time: "", value: "" })).version;
  assert.equal(empty["cascade:vaccinationReaction"], undefined);
});

test("ImmunizationActivity/repeatNumber of an event is the doseNumber of its protocolApplied; of a plan it is none", () => {
  const given = having('<repeatNumber value="2"/>');
  assert.deepEqual(protocolOf(given)["cascade:doseNumber"], ["2^^xsd:integer"]);
  const planned = having('<repeatNumber value="2"/>', change(source, MOOD, "INT")).version;
  assert.equal(planned["cascade:protocolApplied"], undefined);
  assert.equal(other('<repeatNumber value="2"/>').version["cascade:protocolApplied"], undefined);
  assert.equal(having("<repeatNumber/>").version["cascade:protocolApplied"], undefined);
});

test("SubstanceAdministeredAct sequenceNumber is the doseNumber, and a differing one beside repeatNumber is reported", () => {
  assert.deepEqual(protocolOf(having(series(3)))["cascade:doseNumber"], ["3^^xsd:integer"]);
  const both = having('<repeatNumber value="2"/>' + series(3));
  assert.deepEqual(protocolOf(both)["cascade:doseNumber"], ["2^^xsd:integer"]);
  assert.equal(both.notes["entryRelationship"]?.["ccda:doseNumberNotCarried"], "3");
  assert.equal(other(series(3)).version["cascade:protocolApplied"], undefined);
  const cancelled = having(series(3, "cancelled"));
  assert.equal(cancelled.version["cascade:protocolApplied"], undefined);
  assert.equal(cancelled.notes["entryRelationship"]?.["ccda:doseNumberNotCarried"], "3");
});

test("ImmunizationActivity/repeatNumber/@nullFlavor is why doseNumber is absent", () => {
  const read = having('<repeatNumber nullFlavor="UNK"/>');
  const node = protocolOf(read);
  assert.equal(node["cascade:doseNumber"], undefined);
  const absent = read.node(node["cascade:valueAbsentForReason"]);
  assert.deepEqual(absent["cascade:absentValueProperty"], ["cascade:doseNumber"]);
});

test("CommentActivity of an immunization is its addedNoteText", () => {
  assert.deepEqual(having(comment("Given at the school clinic")).version["cascade:addedNoteText"], ["Given at the school clinic"]);
});

test("ImmunizationActivity with no id: what tells it from another is also its route, site, reasons, reaction, dose and comment", () => {
  const unidentified = change(source, `${at}/id`, undefined);
  const named = (document) => convert(document, { at }).record.id;
  const added = (fragment) => add(unidentified, at, fragment);
  const value = (display) => `<code/><value xsi:type="CD" displayName="${display}"/>`;
  const pairs = {
    route: [unidentified, change(unidentified, `${at}/routeCode/@displayName`, "By mouth")],
    site: [unidentified, change(unidentified, `${at}/approachSiteCode/@displayName`, "Right arm")],
    refusal: [added(refusal()), added(refusal(refusalCode.replace("PATOBJ", "RELIG")))],
    "refusal value": [added(refusal(value("A"))), added(refusal(value("B")))],
    reaction: [unidentified, added(reaction())],
    "reaction time": [added(reaction()), added(reaction({ time: '<effectiveTime value="20231003"/>' }))],
    repeat: [unidentified, added('<repeatNumber value="2"/>')],
    "no repeat": [unidentified, added('<repeatNumber nullFlavor="UNK"/>')],
    series: [unidentified, added(series(3))],
    comment: [unidentified, added(comment("Card"))],
  };
  for (const [field, [one, two]] of Object.entries(pairs)) assert.notEqual(named(one), named(two), field);
});

test("ImmunizationActivity/id/@extension is a dct:identifier", () => {
  assert.deepEqual(version["dct:identifier"], ["imm-1^^urn:oid:2.16.840.1.113883.19.5.99999.5"]);
});

test("ImmunizationRefusalReason/value beside a code of the value set is reported, and the code is the reason", () => {
  const both = `${refusalCode}<value xsi:type="CD" code="105480006" codeSystem="${SNOMED}"/>`;
  const read = having(refusal(both));
  assert.deepEqual(read.version["cascade:statusReasonText"], ["Patient objection"]);
  assert.equal(read.version["cascade:statusReasonCode"], undefined);
  assert.equal(read.notes["entryRelationship/observation/value"]["ccda:reasonNotCarried"], "105480006");
});

const refusedBy = (inside) => having(refusal(inside));

test("ImmunizationRefusalReason/code outside the value set with no value is reported: its code, else its words", () => {
  const act = 'codeSystem="2.16.840.1.113883.5.8"';
  const cases = [
    [`<code code="XYZ" ${act} displayName="Because"/>`, "XYZ"],
    [`<code code="patobj" ${act}/>`, "patobj"],
    ['<code code="PATOBJ"/>', "PATOBJ"],
    ['<code nullFlavor="OTH"><originalText>Too young</originalText></code>', "Too young"],
  ];
  for (const [code, held] of cases) {
    assert.equal(refusedBy(code).notes["entryRelationship/observation/code"]["ccda:reasonNotCarried"], held, code);
  }
});

test("a reason's originalText under a nullFlavor is its text, and the nullFlavor reported", () => {
  const read = refusedBy('<code code="71798-3" codeSystem="2.16.840.1.113883.6.1"/><value xsi:type="CD" nullFlavor="UNK"><originalText>She said no</originalText></value>');
  assert.deepEqual(read.version["cascade:statusReasonText"], ["She said no"]);
  assert.equal(read.notes["entryRelationship/observation/value/@nullFlavor"]["ccda:nullFlavorBesideWordsNotCarried"], "UNK");
});

const indication = (value) => related("RSON", observation("19", `<id root="2.16.840.1.113883.19.5.99999.6" extension="why-1"/><code code="404684003" codeSystem="${SNOMED}"/>${value}`));

test("an immunization's Indication is its reasonText and reasonCode", () => {
  const read = having(indication(`<value xsi:type="CD" code="195967001" codeSystem="${SNOMED}" displayName="Asthma"/>`)).version;
  assert.deepEqual(read["cascade:reasonText"], ["Asthma"]);
  assert.deepEqual(read["cascade:reasonCode"], [`${SNOMED_IRI}195967001`]);
  const unknown = having(indication('<value xsi:type="CD" nullFlavor="UNK"><originalText>cough</originalText></value>')).version;
  assert.deepEqual(unknown["cascade:reasonText"], ["cough"]);
});

test("ImmunizationActivity with no id is named by its Indication too", () => {
  const unidentified = change(source, `${at}/id`, undefined);
  const named = (document) => convert(document, { at }).record.id;
  const why = (code) => add(unidentified, at, indication(`<value xsi:type="CD" code="${code}" codeSystem="${SNOMED}"/>`));
  assert.notEqual(named(why("195967001")), named(why("49727002")));
  assert.equal(named(change(unidentified, `${at}/routeCode/@codeSystemName`, "NCI")), named(unidentified));
});

test("an immunization that has no id is told by its route's and site's words without their case or spacing", () => {
  const withoutId = change(change(change(source, `${at}/id`, undefined), `${at}/routeCode`, undefined), `${at}/approachSiteCode`, undefined);
  const named = (route, site) =>
    convert(add(withoutId, at, `<routeCode code="C28161" codeSystem="2.16.840.1.113883.3.26.1.1" displayName="${route}"/><approachSiteCode code="368208006" codeSystem="2.16.840.1.113883.6.96" displayName="${site}"/>`), { at }).record.id;
  assert.equal(named("Intramuscular", "Left upper arm"), named("INTRAMUSCULAR", "left  upper arm"));
  assert.notEqual(named("Intramuscular", "Left upper arm"), named("Intramuscular", "Right upper arm"));
});
