// How each field of a C-CDA allergy is mapped: a test for each line of vocab/ccda-carried.txt that an allergy entry
// reaches, its name starting with that line. tests/allergy.xml is converted once; a test that needs the document to
// differ converts a copy with one place changed. Places are XPath, as `read` and `change` of the Bridge's
// small-tests.mjs take them, and a note's place is written relative to the allergy ("value/@code").
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { add, change, convert, read } from "../../cascade-bridge-rs/hosts/node/small-tests.mjs";

const source = readFileSync(new URL("./allergy.xml", import.meta.url), "utf8");
const at = "//entry/act/entryRelationship/observation";
const { version, record, notes } = convert(source, { at });
const converted = (path, value) => convert(change(source, path, value), { at });

const TEMPLATE = "2.16.840.1.113883.10.20.22";
const nested = (id) => `${at}/entryRelationship[observation/templateId/@root='${TEMPLATE}.${id}']`;
const STATUS = nested("4.28");
const CRITICALITY = nested("4.145");
const SEVERITY = nested("4.8");
const REACTION = nested("4.9");
const PLAYER = "AllergyIntoleranceObservation/participant/participantRole/playingEntity";
const ENTITY = `${at}/participant/participantRole/playingEntity`;
const ENTRY = "/ClinicalDocument/component/structuredBody/component/section/entry";
const ACT = `${ENTRY}/act`;
const NDC = "2.16.840.1.113883.6.69";
const NULL_FLAVORS = "https://ns.cascadeprotocol.org/codes/nullflavor";
// An allergy written as the conformance corpus writes it, an observation directly in the concern act.
const direct = readFileSync(new URL("../fixtures/in/allergies-section.xml", import.meta.url), "utf8");
const DIRECT = "//entry/act/observation";
const UNMAPPED = `<value xsi:type="CE" code="1" codeSystem="2.16.840.1.113883.6.96"/>`;

test(
  "AllergyIntoleranceObservation = 2.16.840.1.113883.10.20.22.4.7: an observation with this template is an allergy",
  () => {
    assert.deepEqual(record["rdf:type"], ["cascade:AllergyOrIntolerance"]);
    assert.throws(
      () => convert(change(source, `${at}/templateId/@root`, "2.16.840.1.113883.10.20.22.4.99"), { at }),
      /no record/,
    );
  },
);

test(
  "AllergiesAndIntolerancesSection = 2.16.840.1.113883.10.20.22.2.6.1: an allergy is a record in any section",
  () => {
    const elsewhere = change(source, "//section/templateId/@root", "2.16.840.1.113883.10.20.22.2.5.1");
    assert.deepEqual(convert(elsewhere, { at }).record["rdf:type"], ["cascade:AllergyOrIntolerance"]);
  },
);

test(
  "AllergyConcernAct = 2.16.840.1.113883.10.20.22.4.30: the concern act wraps the allergy; its time is reported",
  () => {
    assert.deepEqual(notes[`${ACT}/effectiveTime`]["ccda:concernTime"], `${ACT}/effectiveTime`);
  },
);

test(
  "AllergyConcernAct = 2.16.840.1.113883.10.20.22.4.30: an act with this template is a concern act, whatever its code",
  () => {
    const withoutStatus = change(source, STATUS, undefined);
    const coded = convert(change(withoutStatus, `${ACT}/code/@code`, "PCPR"), { at });
    assert.deepEqual(coded.version["cascade:clinicalStatus"], ["active"]);
    assert.equal(coded.notes[`${ACT}/statusCode/@code`], undefined);
  },
);

test("AllergyIntoleranceObservation/id/@root is the start of the record's sourceRecordId", () => {
  assert.deepEqual(record["cascade:sourceRecordId"], ["2.16.840.1.113883.19.5.99999.5:allergy-1"]);
});

test(
  "AllergyIntoleranceObservation/id/@extension follows the root after a colon; with none, the root alone is the id",
  () => {
    assert.deepEqual(converted(`${at}/id/@extension`, "allergy-2").record["cascade:sourceRecordId"].length, 1);
    const rootOnly = converted(`${at}/id/@extension`, undefined);
    assert.deepEqual(rootOnly.record["cascade:sourceRecordId"], ["2.16.840.1.113883.19.5.99999.5"]);
  },
);

test("II/@root is what an id is read by: an id with no root names nothing", () => {
  const rootless = converted(`${at}/id/@root`, undefined);
  assert.equal(rootless.record["cascade:sourceRecordId"], undefined);
});

test("AllergyIntoleranceObservation/id/@root and /@extension are the sourceUrl, as an HL7 instance identifier", () => {
  assert.deepEqual(record["cascade:sourceUrl"], ["urn:hl7ii:2.16.840.1.113883.19.5.99999.5:allergy-1"]);
});

test("AllergyIntoleranceObservation/id: the first id with a root names the record, a later one is not carried", () => {
  const twoIds = change(source, `${at}/id[2]/@root`, "2.16.840.1.113883.19.5.99999.9");
  assert.deepEqual(convert(twoIds, { at }).record["cascade:sourceRecordId"], record["cascade:sourceRecordId"]);
});

test("II/@nullFlavor: an id that is a null flavour names nothing, and the next id with a root does", () => {
  const nulled = change(source, `${at}/id[2]/@root`, "2.16.840.1.113883.19.5.99999.9");
  const nullFirst = change(nulled, `${at}/id[1]/@nullFlavor`, "UNK");
  const named = convert(change(nullFirst, `${at}/id[1]/@root`, undefined), { at });
  assert.deepEqual(named.record["cascade:sourceRecordId"], ["2.16.840.1.113883.19.5.99999.9"]);
});

test(
  "AllergyIntoleranceObservation/id: another id, another record; the same id with other content, the same record",
  () => {
    assert.notEqual(converted(`${at}/id/@extension`, "allergy-2").record.id, record.id);
    assert.equal(converted(`${at}/statusCode/@code`, "active").record.id, record.id);
  },
);

test(
  "AllergyIntoleranceObservation/id that is another statement's id with other content names the record by the document",
  () => {
    const shared = change(source, `${at}/id/@root`, "2.16.840.1.113883.19.5.99999.2");
    const repeated = convert(change(shared, `${at}/id/@extension`, "pat-1"), { at });
    assert.deepEqual(repeated.notes[""], { "ccda:entryIdRepeated": "2.16.840.1.113883.19.5.99999.2:pat-1" });
    assert.equal(repeated.record["cascade:sourceUrl"], undefined);
  },
);

test(
  "AllergyIntoleranceObservation/id in a document whose custodian has no id: no sourceUrl, and the scope is reported",
  () => {
    const unscoped = converted("//custodian/assignedCustodian/representedCustodianOrganization/id", undefined);
    assert.equal(unscoped.record["cascade:sourceUrl"], undefined);
    assert.deepEqual(unscoped.notes[""], { "ccda:namingScopeNotStated": "AllergyIntolerance" });
  },
);

test("AllergyIntoleranceObservation with no id has no sourceRecordId and is named by what it holds", () => {
  const unnamed = change(source, `${at}/id`, undefined);
  assert.equal(convert(unnamed, { at }).record["cascade:sourceRecordId"], undefined);
  const otherSeverity = change(unnamed, `${SEVERITY}/observation/value/@code`, "255604002");
  assert.equal(convert(otherSeverity, { at }).record.id, convert(unnamed, { at }).record.id);
});

test(
  "AllergyIntoleranceObservation with no id is named by its allergen's code and name, its type and its status",
  () => {
    const unnamed = change(source, `${at}/id`, undefined);
    const named = (path, value) => convert(change(unnamed, path, value), { at }).record.id;
    const was = convert(unnamed, { at }).record.id;
    assert.notEqual(named(`${ENTITY}/code/@code`, "7980"), was);
    assert.notEqual(named(`${ENTITY}/name`, "Codeine sulfate"), was);
    assert.notEqual(named(`${at}/value/@code`, "414285001"), was);
    assert.notEqual(named(`${STATUS}/observation/value/@code`, "73425007"), was);
  },
);

test("AllergyIntoleranceObservation/text is narrativeText: the narrative the text references", () => {
  assert.deepEqual(version["cascade:narrativeText"], ["Codeine\nNausea\nSevere"]);
});

test(
  "AllergyIntoleranceObservation/text written in the element, with no reference, is narrativeText as written",
  () => {
    const written = converted(`${at}/text`, "Allergic to codeine");
    assert.deepEqual(written.version["cascade:narrativeText"], ["Allergic to codeine"]);
  },
);

test("AllergyIntoleranceObservation/text with a blank reference target, or blank text, is not carried", () => {
  assert.equal(converted(`${at}/text`, "  ").version["cascade:narrativeText"], undefined);
  assert.equal(converted(`${at}/text/reference/@value`, "#nowhere").version["cascade:narrativeText"], undefined);
});

test(
  "ED/reference/@value: a reference to no element, or a bare #, is reported on the entry and carries nothing",
  () => {
    const dangling = converted(`${at}/text/reference/@value`, "#");
    assert.equal(dangling.version["cascade:narrativeText"], undefined);
    assert.deepEqual(dangling.notes[ENTRY], { "ccda:referenceReadsNothing": "#" });
  },
);

test(
  "AllergyIntoleranceObservation/statusCode/@code is no fact of the version; it names an allergy that has no id",
  () => {
    assert.deepEqual(converted(`${at}/statusCode/@code`, "aborted").version, version);
    const unnamed = change(source, `${at}/id`, undefined);
    const aborted = convert(change(unnamed, `${at}/statusCode/@code`, "aborted"), { at });
    assert.notEqual(aborted.record.id, convert(unnamed, { at }).record.id);
  },
);

test("AllergyIntoleranceObservation/value/@code is allergyType and allergyCategory, through the concept map", () => {
  assert.deepEqual([version["cascade:allergyType"], version["cascade:allergyCategory"]], [["allergy"], ["medication"]]);
});

test("AllergyIntoleranceObservation/value/@code of a food allergy is allergyType allergy, category food", () => {
  const food = converted(`${at}/value/@code`, "414285001");
  assert.deepEqual(
    [food.version["cascade:allergyType"], food.version["cascade:allergyCategory"]],
    [["allergy"], ["food"]],
  );
});

test("AllergyIntoleranceObservation/value/@code of an intolerance is allergyType intolerance", () => {
  const intolerance = converted(`${at}/value/@code`, "59037007");
  assert.deepEqual(intolerance.version["cascade:allergyType"], ["intolerance"]);
});

test("AllergyIntoleranceObservation/value/@code that the concept map does not hold is reported, not carried", () => {
  const unmapped = converted(`${at}/value/@code`, "1");
  assert.deepEqual(
    [unmapped.version["cascade:allergyType"], unmapped.version["cascade:allergyCategory"]],
    [undefined, undefined],
  );
  assert.deepEqual(unmapped.notes["value/@code"], { "ccda:allergyTypeNotMapped": "1" });
});

test("AllergyIntoleranceObservation/value/@codeSystem: a code outside SNOMED CT is reported, not carried", () => {
  const loinc = converted(`${at}/value/@codeSystem`, "2.16.840.1.113883.6.1");
  assert.equal(loinc.version["cascade:allergyType"], undefined);
  assert.deepEqual(loinc.notes["value/@code"], { "ccda:allergyTypeNotMapped": "416098002" });
});

test("AllergyIntoleranceObservation/value/@codeSystem may be written as urn:oid:", () => {
  const urn = converted(`${at}/value/@codeSystem`, "urn:oid:2.16.840.1.113883.6.96");
  assert.deepEqual(urn.version["cascade:allergyType"], ["allergy"]);
});

test(
  `${PLAYER}/code/originalText is allergenName: its reference`,
  () => {
    assert.deepEqual(version["cascade:allergenName"], ["Codeine"]);
  },
);

test(
  `${PLAYER}/code/originalText is allergenName as written, with no reference`,
  () => {
    const written = converted(`${ENTITY}/code/originalText`, "Codeine tablets");
    assert.deepEqual(written.version["cascade:allergenName"], ["Codeine tablets"]);
  },
);

test(
  `${PLAYER}/name is allergenName when the code has no originalText`,
  () => {
    const named = converted(`${ENTITY}/code/originalText`, undefined);
    assert.deepEqual(named.version["cascade:allergenName"], ["Codeine phosphate"]);
  },
);

test(
  `${PLAYER}/code/@displayName is allergenName after the name`,
  () => {
    const displayed = change(source, `${ENTITY}/code/originalText`, undefined);
    const last = convert(change(displayed, `${ENTITY}/name`, undefined), { at });
    assert.deepEqual(last.version["cascade:allergenName"], ["Codeine product"]);
  },
);

test(
  `${PLAYER}/code/@code is an allergenCode: the code's term in its system's table`,
  () => {
    assert.deepEqual(
      version["cascade:allergenCode"],
      ["http://snomed.info/id/387494007", "https://ns.cascadeprotocol.org/codes/rxnorm/2670"],
    );
  },
);

test(
  `${PLAYER}/code/@codeSystem: an NDC is not carried, and is reported`,
  () => {
    const ndc = converted(`${ENTITY}/code/@codeSystem`, NDC);
    assert.deepEqual(ndc.version["cascade:allergenCode"], ["http://snomed.info/id/387494007"]);
    assert.deepEqual(ndc.notes[""]["ccda:codeSystemNotMapped"], NDC);
  },
);

test(
  `${PLAYER}/code/@codeSystem UNII is carried, as its IRI`,
  () => {
    const amoxicillin = change(source, `${ENTITY}/code/@code`, "804826J2HU");
    const unii = convert(change(amoxicillin, `${ENTITY}/code/@codeSystem`, "2.16.840.1.113883.4.9"), { at });
    assert.deepEqual(
      unii.version["cascade:allergenCode"],
      ["http://snomed.info/id/387494007", "https://identifiers.org/unii:804826J2HU"],
    );
  },
);

test(
  `${PLAYER}/code/translation/@code is an allergenCode too`,
  () => {
    const withoutTranslation = converted(`${ENTITY}/code/translation`, undefined);
    assert.deepEqual(
      withoutTranslation.version["cascade:allergenCode"],
      ["https://ns.cascadeprotocol.org/codes/rxnorm/2670"],
    );
  },
);

test(
  `${PLAYER}/code/translation/@codeSystem: only the code systems the vocabulary names`,
  () => {
    const other = converted(`${ENTITY}/code/translation/@codeSystem`, "2.16.840.1.113883.5.1");
    assert.deepEqual(other.version["cascade:allergenCode"], ["https://ns.cascadeprotocol.org/codes/rxnorm/2670"]);
    assert.deepEqual(other.notes[""]["ccda:codeSystemNotMapped"], "2.16.840.1.113883.5.1");
  },
);

test("AllergyIntoleranceObservation/effectiveTime/@value is onsetDate, typed by how precisely it was written", () => {
  const year = converted(`${at}/effectiveTime/@value`, "2018");
  assert.deepEqual(year.version["cascade:onsetDate"], ["2018^^xsd:gYear"]);
  const month = converted(`${at}/effectiveTime/@value`, "201803");
  assert.deepEqual(month.version["cascade:onsetDate"], ["2018-03^^xsd:gYearMonth"]);
});

test("IVL_TS/low/@value is onsetDate where the time has no value of its own", () => {
  assert.deepEqual(version["cascade:onsetDate"], ["2019-03-14^^xsd:date"]);
});

test("IVL_TS/@value is onsetDate, before a low", () => {
  assert.deepEqual(
    converted(`${at}/effectiveTime/@value`, "20180101").version["cascade:onsetDate"],
    ["2018-01-01^^xsd:date"],
  );
});

test("IVL_TS/low/@value written to the minute is onsetDate padded to the second", () => {
  const minute = converted(`${at}/effectiveTime/low/@value`, "201903140930");
  assert.deepEqual(minute.version["cascade:onsetDate"], ["2019-03-14T09:30:00^^xsd:dateTime"]);
});

test("IVL_TS/low/@value written to the second, with an offset, is onsetDate with its offset", () => {
  const second = converted(`${at}/effectiveTime/low/@value`, "20190314093015-0500");
  assert.deepEqual(second.version["cascade:onsetDate"], ["2019-03-14T09:30:15-05:00^^xsd:dateTime"]);
});

test("IVL_TS/high/@value is not an onset; it is part of what names an allergy that has no id", () => {
  assert.deepEqual(
    converted(`${at}/effectiveTime/high/@value`, "20200101").version["cascade:onsetDate"],
    ["2019-03-14^^xsd:date"],
  );
  const unnamed = change(source, `${at}/id`, undefined);
  const ended = convert(change(unnamed, `${at}/effectiveTime/high/@value`, "20200101"), { at });
  assert.notEqual(ended.record.id, convert(unnamed, { at }).record.id);
});

test("AllergyIntoleranceObservation/effectiveTime/low/@nullFlavor is why there is no onsetDate", () => {
  const unknown = change(source, `${at}/effectiveTime/low/@value`, undefined);
  const flavoured = convert(change(unknown, `${at}/effectiveTime/low/@nullFlavor`, "UNK"), { at });
  assert.deepEqual(flavoured.absent, { "cascade:onsetDate": `${NULL_FLAVORS}/UNK` });
  assert.equal(flavoured.version["cascade:onsetDate"], undefined);
});

test("AllergyIntoleranceObservation/effectiveTime/@nullFlavor is why there is no onsetDate", () => {
  const empty = change(source, `${at}/effectiveTime`, undefined);
  const flavoured = convert(change(empty, `${at}/effectiveTime/@nullFlavor`, "NI"), { at });
  assert.deepEqual(flavoured.absent, { "cascade:onsetDate": `${NULL_FLAVORS}/NI` });
});

test("AllergyIntoleranceObservation/effectiveTime/low/@nullFlavor that is no HL7 NullFlavor code is reported", () => {
  const odd = change(source, `${at}/effectiveTime/low/@value`, undefined);
  const flavoured = convert(change(odd, `${at}/effectiveTime/low/@nullFlavor`, "ZZZ"), { at });
  assert.deepEqual(flavoured.absent, {});
  assert.deepEqual(flavoured.notes[""]["ccda:nullFlavorNotListed"], "ZZZ");
});

test("AllergyIntoleranceObservation/effectiveTime/@nullFlavor that is no HL7 NullFlavor code is reported", () => {
  const empty = change(source, `${at}/effectiveTime`, undefined);
  const flavoured = convert(change(empty, `${at}/effectiveTime/@nullFlavor`, "ZZZ"), { at });
  assert.deepEqual(flavoured.notes[""], { "ccda:nullFlavorNotListed": "ZZZ" });
});

test("AllergyStatusObservation = 2.16.840.1.113883.10.20.22.4.28: its value is clinicalStatus", () => {
  assert.deepEqual(version["cascade:clinicalStatus"], ["active"]);
});

test("AllergyStatusObservation/value/@code of resolved and inactive are clinicalStatus resolved and inactive", () => {
  assert.deepEqual(
    converted(`${STATUS}/observation/value/@code`, "413322009").version["cascade:clinicalStatus"],
    ["resolved"],
  );
  assert.deepEqual(
    converted(`${STATUS}/observation/value/@code`, "73425007").version["cascade:clinicalStatus"],
    ["inactive"],
  );
});

test(
  "AllergyStatusObservation/value/@code that the map lacks is reported; the concern act's status is not used",
  () => {
    const unmapped = converted(`${STATUS}/observation/value/@code`, "1");
    assert.equal(unmapped.version["cascade:clinicalStatus"], undefined);
    assert.deepEqual(
      unmapped.notes["entryRelationship/observation/value/@code"],
      { "ccda:allergyStatusNotMapped": "1" },
    );
    assert.deepEqual(
      unmapped.notes[`${ACT}/statusCode/@code`],
      { "ccda:concernStatusNotCarriedBesideUnmappedStatus": "active" },
    );
  },
);

test("AllergyStatusObservation/value/@codeSystem: a code outside SNOMED CT is reported, not carried", () => {
  const loinc = converted(`${STATUS}/observation/value/@codeSystem`, "2.16.840.1.113883.6.1");
  assert.equal(loinc.version["cascade:clinicalStatus"], undefined);
});

test(
  "AllergyConcernAct/statusCode/@code is clinicalStatus where the allergy states no Allergy Status Observation",
  () => {
    const withoutStatus = change(source, STATUS, undefined);
    const completed = convert(change(withoutStatus, `${ACT}/statusCode/@code`, "completed"), { at });
    assert.deepEqual(completed.version["cascade:clinicalStatus"], ["inactive"]);
    assert.deepEqual(convert(withoutStatus, { at }).version["cascade:clinicalStatus"], ["active"]);
  },
);

test("AllergyConcernAct/statusCode/@code of a concern act is not read where a status observation states one", () => {
  const completed = converted(`${ACT}/statusCode/@code`, "completed");
  assert.deepEqual(completed.version["cascade:clinicalStatus"], ["active"]);
  assert.equal(converted(`${ACT}/statusCode/@code`, "nullified").notes[`${ACT}/statusCode/@code`], undefined);
});

test("AllergyConcernAct/statusCode/@code of aborted and suspended is clinicalStatus inactive, as completed is", () => {
  const withoutStatus = change(source, STATUS, undefined);
  const aborted = convert(change(withoutStatus, `${ACT}/statusCode/@code`, "aborted"), { at });
  const suspended = convert(change(withoutStatus, `${ACT}/statusCode/@code`, "suspended"), { at });
  assert.deepEqual(
    [aborted.version["cascade:clinicalStatus"], suspended.version["cascade:clinicalStatus"]],
    [["inactive"], ["inactive"]],
  );
});

test(
  "AllergyConcernAct = 2.16.840.1.113883.10.20.22.4.30 and CONC each make a concern act: unmapped status is reported",
  () => {
    const unstated = change(change(source, STATUS, undefined), `${ACT}/statusCode/@code`, "held");
    const templateOnly = convert(change(unstated, `${ACT}/code/@code`, "PCPR"), { at });
    const codeOnly = convert(change(unstated, `${ACT}/templateId/@root`, "1.2.3"), { at });
    const reported = { "ccda:allergyConcernStatusNotMapped": "held" };
    assert.deepEqual(
      [templateOnly.notes[`${ACT}/statusCode/@code`], codeOnly.notes[`${ACT}/statusCode/@code`]],
      [reported, reported],
    );
  },
);

test(
  "AllergyConcernAct = 2.16.840.1.113883.10.20.22.4.30 and CONC: its status is not carried beside an unmapped one",
  () => {
    const unmapped = change(source, `${STATUS}/observation/value/@code`, "1");
    const templateOnly = convert(change(unmapped, `${ACT}/code/@code`, "PCPR"), { at });
    const codeOnly = convert(change(unmapped, `${ACT}/templateId/@root`, "1.2.3"), { at });
    const reported = { "ccda:concernStatusNotCarriedBesideUnmappedStatus": "active" };
    assert.deepEqual(
      [templateOnly.notes[`${ACT}/statusCode/@code`], codeOnly.notes[`${ACT}/statusCode/@code`]],
      [reported, reported],
    );
  },
);

test("AllergyConcernAct/statusCode/@code that the concern map does not hold is reported at the act", () => {
  const withoutStatus = change(source, STATUS, undefined);
  const odd = convert(change(withoutStatus, `${ACT}/statusCode/@code`, "held"), { at });
  assert.equal(odd.version["cascade:clinicalStatus"], undefined);
  assert.deepEqual(odd.notes[`${ACT}/statusCode/@code`], { "ccda:allergyConcernStatusNotMapped": "held" });
});

test("AllergiesAndIntolerancesSection/entry/act/code/@code CONC is a concern act with no concern template", () => {
  const untemplated = change(source, STATUS, undefined);
  const noTemplate = convert(change(untemplated, `${ACT}/templateId/@root`, "1.2.3"), { at });
  assert.deepEqual(noTemplate.version["cascade:clinicalStatus"], ["active"]);
  assert.equal(noTemplate.notes[`${ACT}/statusCode/@code`], undefined);
});

test(
  "AllergiesAndIntolerancesSection/entry/act/code/@codeSystem: CONC is read in the ActClass code system only",
  () => {
    const untemplated = change(change(source, STATUS, undefined), `${ACT}/templateId/@root`, "1.2.3");
    const other = convert(change(untemplated, `${ACT}/code/@codeSystem`, "2.16.840.1.113883.6.1"), { at });
    assert.equal(other.version["cascade:clinicalStatus"], undefined);
  },
);

test(
  "AllergiesAndIntolerancesSection/entry/act/statusCode/@code of an act that is no concern act is reported only",
  () => {
    const other = change(change(source, STATUS, undefined), `${ACT}/templateId/@root`, "1.2.3");
    const plainAct = convert(change(other, `${ACT}/code/@code`, "PCPR"), { at });
    assert.equal(plainAct.version["cascade:clinicalStatus"], undefined);
    assert.deepEqual(plainAct.notes[`${ACT}/statusCode/@code`], { "ccda:actStatusNotCarried": "active" });
  },
);

test("AllergiesAndIntolerancesSection/entry/act/entryRelationship holds the allergy, in an act of any template", () => {
  assert.equal(read(source, `${ACT}/entryRelationship/observation/templateId/@root`), "2.16.840.1.113883.10.20.22.4.7");
  const plainAct = convert(change(source, `${ACT}/templateId/@root`, "1.2.3"), { at });
  assert.deepEqual(plainAct.record["rdf:type"], ["cascade:AllergyOrIntolerance"]);
});

test("AllergyConcernAct/entryRelationship holds the allergy; the record is the allergy, not the act", () => {
  assert.deepEqual(record["cascade:sourceRecordId"], ["2.16.840.1.113883.19.5.99999.5:allergy-1"]);
  assert.deepEqual(record["rdf:type"], ["cascade:AllergyOrIntolerance"]);
});

test(
  "AllergyConcernAct/entryRelationship is how R2.1 nests the allergy; an observation directly in the act is read too",
  () => {
    const penicillin = convert(direct, { at: DIRECT });
    assert.deepEqual(
      [penicillin.version["cascade:allergenName"], penicillin.version["cascade:clinicalStatus"]],
      [["Penicillin"], ["active"]],
    );
    const unmapped = convert(change(direct, `${DIRECT}/value/@code`, "1"), { at: DIRECT });
    assert.deepEqual(unmapped.notes["value/@code"], { "ccda:allergyTypeNotMapped": "1" });
  },
);

test(
  "AllergyConcernAct/statusCode/@code of an act holding the allergy directly is reported where the map lacks it",
  () => {
    const held = convert(change(direct, `${ACT}/statusCode/@code`, "held"), { at: DIRECT });
    assert.deepEqual(held.notes[`${ACT}/statusCode/@code`], { "ccda:allergyConcernStatusNotMapped": "held" });
  },
);

test(
  "AllergiesAndIntolerancesSection/entry/act/statusCode/@code of a direct act that is no concern act is reported",
  () => {
    const plainAct = change(change(direct, `${ACT}/templateId/@root`, "1.2.3"), `${ACT}/code/@code`, "PCPR");
    const reported = convert(plainAct, { at: DIRECT }).notes[`${ACT}/statusCode/@code`];
    assert.deepEqual(reported, { "ccda:actStatusNotCarried": "active" });
    assert.equal(convert(direct, { at: DIRECT }).notes[`${ACT}/statusCode/@code`], undefined);
  },
);

test(
  "AllergyConcernAct/statusCode/@code of an act holding the allergy directly is not carried beside an unmapped status",
  () => {
    const template = `<templateId root="${TEMPLATE}.4.28"/>`;
    const status = `<entryRelationship><observation>${template}${UNMAPPED}</observation></entryRelationship>`;
    const beside = convert(add(direct, DIRECT, status), { at: DIRECT });
    assert.equal(beside.version["cascade:clinicalStatus"], undefined);
    assert.deepEqual(
      beside.notes[`${ACT}/statusCode/@code`],
      { "ccda:concernStatusNotCarriedBesideUnmappedStatus": "active" },
    );
  },
);

test(
  "AllergyIntoleranceObservation/entryRelationship holds the nested observations: status, criticality, severity",
  () => {
    assert.deepEqual(
      [version["cascade:clinicalStatus"], version["cascade:allergyCriticality"], version["cascade:allergySeverity"]],
      [["active"], ["high"], ["severe"]],
    );
    assert.deepEqual(version["cascade:reactionManifestationText"], ["Nausea"]);
  },
);

test("CriticalityObservation = 2.16.840.1.113883.10.20.22.4.145: its value is allergyCriticality", () => {
  assert.deepEqual(version["cascade:allergyCriticality"], ["high"]);
});

test(
  "CriticalityObservation/value/@code of low and unable-to-assess are allergyCriticality low and unable-to-assess",
  () => {
    assert.deepEqual(
      converted(`${CRITICALITY}/observation/value/@code`, "CRITL").version["cascade:allergyCriticality"],
      ["low"],
    );
    const unable = converted(`${CRITICALITY}/observation/value/@code`, "CRITU");
    assert.deepEqual(unable.version["cascade:allergyCriticality"], ["unable-to-assess"]);
  },
);

test("CriticalityObservation/value/@code that the concept map does not hold is reported, not carried", () => {
  const unmapped = converted(`${CRITICALITY}/observation/value/@code`, "CRITX");
  assert.equal(unmapped.version["cascade:allergyCriticality"], undefined);
  assert.deepEqual(
    unmapped.notes["entryRelationship[2]/observation/value/@code"],
    { "ccda:criticalityNotMapped": "CRITX" },
  );
});

test("CriticalityObservation/value/@codeSystem: a code outside HL7 ObservationValue is reported, not carried", () => {
  const other = converted(`${CRITICALITY}/observation/value/@codeSystem`, "2.16.840.1.113883.6.96");
  assert.equal(other.version["cascade:allergyCriticality"], undefined);
});

test("SeverityObservation = 2.16.840.1.113883.10.20.22.4.8: its value is allergySeverity", () => {
  assert.deepEqual(version["cascade:allergySeverity"], ["severe"]);
});

test("SeverityObservation/value/@code of mild and moderate are allergySeverity mild and moderate", () => {
  assert.deepEqual(
    converted(`${SEVERITY}/observation/value/@code`, "255604002").version["cascade:allergySeverity"],
    ["mild"],
  );
  assert.deepEqual(
    converted(`${SEVERITY}/observation/value/@code`, "6736007").version["cascade:allergySeverity"],
    ["moderate"],
  );
});

test(
  "SeverityObservation/value/@code of the first reaction is allergySeverity where the allergy states none of its own",
  () => {
    const reactionOnly = converted(SEVERITY, undefined);
    assert.deepEqual(reactionOnly.version["cascade:allergySeverity"], ["moderate"]);
  },
);

test(
  "SeverityObservation/value/@code that the concept map does not hold is reported, and the reaction's severity is used",
  () => {
    const unmapped = converted(`${SEVERITY}/observation/value/@code`, "1");
    assert.deepEqual(unmapped.version["cascade:allergySeverity"], ["moderate"]);
    assert.deepEqual(unmapped.notes["entryRelationship[3]/observation/value/@code"], { "ccda:severityNotMapped": "1" });
  },
);

test(
  "SeverityObservation/value/@code of a reaction that the concept map does not hold is reported at the reaction",
  () => {
    const unmapped = converted(`${REACTION}/observation/entryRelationship/observation/value/@code`, "1");
    const place = "entryRelationship[4]/observation/entryRelationship/observation/value/@code";
    assert.deepEqual(unmapped.notes[place], { "ccda:severityNotMapped": "1" });
  },
);

test("SeverityObservation/value/@codeSystem: a code outside SNOMED CT is reported, not carried", () => {
  const withoutOwn = change(source, SEVERITY, undefined);
  const other = convert(
    change(
      withoutOwn,
      `${REACTION}/observation/entryRelationship/observation/value/@codeSystem`,
      "2.16.840.1.113883.6.1",
    ),
    { at },
  );
  assert.equal(other.version["cascade:allergySeverity"], undefined);
});

test(
  "SeverityObservation/value/@displayName that is not the concept map's label is reported, and the code is carried",
  () => {
    const renamed = converted(`${SEVERITY}/observation/value/@displayName`, "Very bad");
    assert.deepEqual(renamed.version["cascade:allergySeverity"], ["severe"]);
    assert.deepEqual(
      renamed.notes["entryRelationship[3]/observation/value/@displayName"],
      { "ccda:observationValueDisplayNameNotCarried": "Very bad" },
    );
  },
);

test("ReactionObservation = 2.16.840.1.113883.10.20.22.4.9: its value is reactionManifestationText and Code", () => {
  assert.deepEqual(
    [version["cascade:reactionManifestationText"], version["cascade:reactionManifestationCode"]],
    [["Nausea"], ["http://snomed.info/id/422587007"]],
  );
});

test("ReactionObservation/value/@displayName and /@code are carried for every reaction, not the first alone", () => {
  const rash = `<value xsi:type="CD" code="271807003" codeSystem="2.16.840.1.113883.6.96" displayName="Rash"/>`;
  const template = `<templateId root="${TEMPLATE}.4.9"/>`;
    const reaction = `<entryRelationship><observation>${template}${rash}</observation></entryRelationship>`;
  const two = convert(add(source, at, reaction), { at });
  assert.deepEqual(two.version["cascade:reactionManifestationText"], ["Nausea", "Rash"]);
  assert.deepEqual(
    two.version["cascade:reactionManifestationCode"],
    ["http://snomed.info/id/271807003", "http://snomed.info/id/422587007"],
  );
});

test("ReactionObservation/value/@code is reactionManifestationCode, in a code system the vocabulary names", () => {
  const loinc = converted(`${REACTION}/observation/value/@codeSystem`, "2.16.840.1.113883.6.1");
  assert.deepEqual(loinc.version["cascade:reactionManifestationCode"], ["http://loinc.org/rdf/422587007"]);
});

test("ReactionObservation/value/@codeSystem: an NDC is not carried as a manifestation, and is reported", () => {
  const ndc = converted(`${REACTION}/observation/value/@codeSystem`, NDC);
  assert.equal(ndc.version["cascade:reactionManifestationCode"], undefined);
  assert.deepEqual(ndc.notes[""]["ccda:codeSystemNotMapped"], NDC);
});

test("ReactionObservation/entryRelationship holds the reaction's severity", () => {
  const reactionOnly = converted(SEVERITY, undefined);
  assert.deepEqual(reactionOnly.version["cascade:allergySeverity"], ["moderate"]);
});

test("*/templateId/@extension: a template's version does not change what is carried", () => {
  const older = converted(`${at}/templateId/@extension`, "2006-10-01");
  assert.deepEqual(older.version, version);
});

test("*/@xsi:type: a value's data type does not change what is carried", () => {
  const retyped = converted(`${at}/value/@xsi:type`, "CE");
  assert.deepEqual(retyped.version, version);
});

// Beyond the list: what the mapping does that a reader would want stated.

test("No place of tests/allergy.xml is left unaccounted; one the adapter has no entry for is reported", () => {
  const bodies = (result) => Object.values(result.notes).flatMap(Object.keys);
  const unaccounted = (result) => bodies(result).filter((body) => body.endsWith("NotAccounted"));
  assert.deepEqual(unaccounted(convert(source, { at })), []);
  const odd = convert(add(source, at, '<priorityCode code="R"/>'), { at });
  assert.deepEqual(unaccounted(odd), ["cascade:SourcePathNotAccounted"]);
});

test("AllergyIntoleranceObservation/text/@representation B64 is not narrativeText: encoded text is not read", () => {
  const encoded = change(source, `${at}/text`, "QWxsZXJnaWMgdG8gY29kZWluZQ==");
  const b64 = convert(change(encoded, `${at}/text/@representation`, "B64"), { at });
  assert.equal(b64.version["cascade:narrativeText"], undefined);
});

test("An allergy's concern act id is reported at the act: the record takes the allergy's id", () => {
  assert.deepEqual(notes[ACT]["ccda:concernActId"], "2.16.840.1.113883.19.5.99999.4:concern-1");
});

test("An allergy's own code is reported at the code: no term says what kind of statement it is", () => {
  assert.deepEqual(notes["code"]["ccda:statementCode"], `${ACT}/entryRelationship/observation/code/@code`);
});

test("An allergy links to the patient when the document has one recordTarget", () => {
  assert.equal(version["cascade:patient"].length, 1);
});

test("An allergy in a document with two recordTargets links to no patient, and says how many there are", () => {
  const twoPatients = change(
    source,
    "/ClinicalDocument/recordTarget[2]/patientRole/id/@root",
    "2.16.840.1.113883.19.5.99999.8",
  );
  const unlinked = convert(twoPatients, { at });
  assert.equal(unlinked.version["cascade:patient"], undefined);
  assert.equal(unlinked.notes[""]["ccda:patientOfStatementNotStated"], "2^^xsd:integer");
});
