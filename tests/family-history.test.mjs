// How a C-CDA Family History Organizer (2.16.840.1.113883.10.20.22.4.45) is carried: one record for each relative,
// and a node for each condition a Family History Observation states. Places are XPath, as `change` and `add` of
// small-tests.mjs take them, and a note's place is written relative to the organizer.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { add, audit, change, convert, reported } from "./small-tests.mjs";

const source = readFileSync(new URL("./family-history.xml", import.meta.url), "utf8");
const at = "//entry/organizer";
const RELATED = `${at}/subject/relatedSubject`;
const RELATIVE = `${RELATED}/subject`;
const FIRST = `${at}/component[1]/observation`;
const SECOND = `${at}/component[2]/observation`;
const VALUE = `${FIRST}/value`;
const DEATH = `${FIRST}/entryRelationship[1]/observation`;
const AGE = `${FIRST}/entryRelationship[2]/observation`;
const SNOMED = "http://snomed.info/id/";
const ROLE = "http://terminology.hl7.org/CodeSystem/v3-RoleCode";
const UNK = "https://ns.cascadeprotocol.org/codes/nullflavor/UNK";

const read = (document) => convert(document, { at });
const made = read(source);
const nodes = (read) => (read.version["cascade:familyMemberCondition"] ?? []).map((id) => read.node(id));
const condition = (read, code) => nodes(read).find((node) => node["cascade:familyConditionCode"]?.includes(SNOMED + code));
const heart = (read) => condition(read, "22298006");
const absentOf = (read, node) => Object.fromEntries((node["cascade:valueAbsentForReason"] ?? []).map((id) => {
  const absent = read.node(id);
  return [absent["cascade:absentValueProperty"][0], absent["cascade:absentReasonCode"][0]];
}));

test("Family History Organizer is one FamilyMemberHistory record, linked to the patient, with its identifier", () => {
  assert.deepEqual(made.record["rdf:type"], ["cascade:FamilyMemberHistory"]);
  assert.equal(made.version["cascade:patient"].length, 1);
  assert.deepEqual(made.version["dct:identifier"], ["fam-1^^urn:oid:2.16.840.1.113883.19.5.99999.9"]);
});

test("Organizer/statusCode completed is familyHistoryStatus completed, and nullified is entered-in-error", () => {
  assert.deepEqual(made.version["cascade:familyHistoryStatus"], ["completed"]);
  const nullified = read(change(source, `${at}/statusCode/@code`, "nullified"));
  assert.deepEqual(nullified.version["cascade:familyHistoryStatus"], ["entered-in-error"]);
});

test("relatedSubject/code is relationshipToSubject, typed by its system, and its words", () => {
  assert.deepEqual(made.version["cascade:relationshipToSubject"], [`FTH^^${ROLE}`]);
  assert.deepEqual(made.version["cascade:relationshipToSubjectText"], ["father"]);
  const two = read(add(source, `${RELATED}/code`,
    '<translation code="9947008" codeSystem="2.16.840.1.113883.6.96" displayName="Biological father"/>'));
  assert.deepEqual(two.version["cascade:relationshipToSubject"].sort(), [`9947008^^http://snomed.info/sct`, `FTH^^${ROLE}`]);
});

test("relatedSubject/code with a nullFlavor alone is relationshipToSubject absent for a reason, and with OTH and words is its words", () => {
  const bare = change(change(source, `${RELATED}/code/@code`, undefined), `${RELATED}/code/@displayName`, undefined);
  const unknown = read(change(bare, `${RELATED}/code/@nullFlavor`, "UNK"));
  assert.equal(unknown.absent["cascade:relationshipToSubject"], UNK);
  const worded = read(add(change(bare, `${RELATED}/code/@nullFlavor`, "OTH"), `${RELATED}/code`,
    "<originalText>godfather</originalText>"));
  assert.deepEqual(worded.version["cascade:relationshipToSubjectText"], ["godfather"]);
  assert.equal(worded.absent["cascade:relationshipToSubject"], undefined);
});

test("relatedSubject/subject/name is the relative's name, its parts in order, or its text", () => {
  assert.deepEqual(made.version["foaf:name"], ["Adam Meridian"]);
  const aunt = read(add(change(source, `${RELATIVE}/name`, undefined), RELATIVE, "<name>Aunt Susan</name>"));
  assert.deepEqual(aunt.version["foaf:name"], ["Aunt Susan"]);
  const textual = add(change(source, `${RELATIVE}/name`, undefined), RELATIVE, "<name>Aunt Susan</name>");
  assert.deepEqual(audit(textual).notCarried.filter((place) => place.includes("subject/name")), []);
});

test("relatedSubject/subject/name's use, period and a part's qualifier are listed as not carried", () => {
  const named = add(
    change(source, `${RELATIVE}/name`, undefined),
    RELATIVE,
    '<name use="L"><given qualifier="CL">Ad</given><family nullFlavor="UNK"/><validTime><low value="1950"/></validTime></name>',
  );
  assert.deepEqual(read(named).version["foaf:name"], ["Ad"]);
  const lost = audit(named).notCarried.filter((place) => place.includes("subject/name/"));
  assert.deepEqual(lost, [
    "family-history/subject/relatedSubject/subject/name/@use",
    "family-history/subject/relatedSubject/subject/name/family",
    "family-history/subject/relatedSubject/subject/name/given/@qualifier",
    "family-history/subject/relatedSubject/subject/name/validTime",
  ]);
});

test("a second name, and a name with a nullFlavor alone, are reported", () => {
  const two = read(add(source, RELATIVE, "<name>Ad</name>"));
  assert.deepEqual(two.version["foaf:name"], ["Adam Meridian"]);
  assert.equal(two.notes["subject/relatedSubject/subject/name[2]"]["ccda:relativeNameNotCarried"], "Ad");
  const unknown = read(add(change(source, `${RELATIVE}/name`, undefined), RELATIVE, '<name nullFlavor="UNK"/>'));
  assert.equal(unknown.version["foaf:name"], undefined);
  assert.equal(unknown.notes["subject/relatedSubject/subject/name"]["ccda:relativeNameNotCarried"], "UNK");
});

test("the relative's administrativeGenderCode and birthTime are administrativeGender and dateOfBirth", () => {
  assert.deepEqual(made.version["cascade:administrativeGender"], ["male"]);
  assert.deepEqual(made.version["cascade:dateOfBirth"], ["1938^^xsd:gYear"]);
});

test("sdtc:deceasedInd and sdtc:deceasedTime are deceased and dateOfDeath", () => {
  assert.deepEqual(made.version["cascade:deceased"], ["true^^xsd:boolean"]);
  assert.deepEqual(made.version["cascade:dateOfDeath"], ["1995^^xsd:gYear"]);
  const alive = change(change(source, `${RELATIVE}/sdtc:deceasedTime`, undefined), `${RELATIVE}/sdtc:deceasedInd/@value`, "false");
  assert.deepEqual(read(alive).version["cascade:deceased"], ["false^^xsd:boolean"]);
});

test("sdtc:deceasedInd that is no boolean is reported, and says nothing", () => {
  const bare = change(source, `${RELATIVE}/sdtc:deceasedTime`, undefined);
  const odd = read(change(bare, `${RELATIVE}/sdtc:deceasedInd/@value`, "maybe"));
  assert.equal(odd.version["cascade:deceased"], undefined);
  assert.equal(odd.notes["subject/relatedSubject/subject/sdtc:deceasedInd"]["ccda:relativeDeathNotCarried"], "maybe");
  const denied = read(change(source, `${RELATIVE}/sdtc:deceasedInd/@value`, "false"));
  assert.deepEqual(denied.version["cascade:deceased"], ["true^^xsd:boolean"]);
  assert.equal(denied.notes["subject/relatedSubject/subject/sdtc:deceasedInd"]["ccda:relativeDeathNotCarried"], "false");
});

test("Family History Observation is a condition node of the version, with its words and code, and no term of the person's", () => {
  assert.equal(nodes(made).length, 2);
  for (const id of made.version["cascade:familyMemberCondition"]) assert.match(id, /#family-member-condition-[A-Za-z0-9_-]{16}$/);
  assert.deepEqual(heart(made)["cascade:familyConditionText"], ["Myocardial infarction"]);
  for (const term of ["cascade:conditionName", "cascade:conditionCode", "cascade:clinicalStatus", "cascade:onsetDate"]) {
    assert.equal(made.version[term], undefined, term);
    assert.equal(heart(made)[term], undefined, term);
  }
});

test("Family History Observation/text is the version's narrativeText, each observation's passage a line", () => {
  assert.deepEqual(made.version["cascade:narrativeText"], ["Father\nHeart attack at 57\nFather\nDiabetes at 40"]);
});

test("Family History Death Observation under CAUS is contributedToDeath true, and no other condition states it", () => {
  assert.deepEqual(heart(made)["cascade:contributedToDeath"], ["true^^xsd:boolean"]);
  assert.equal(condition(made, "44054006")["cascade:contributedToDeath"], undefined);
});

test("Family History Death Observation that is negated, not under CAUS, or of another value states nothing, and is reported", () => {
  for (const document of [
    change(source, `${DEATH}/@negationInd`, "true"),
    change(source, `${FIRST}/entryRelationship[1]/@typeCode`, "SUBJ"),
    change(source, `${DEATH}/@moodCode`, "INT"),
    change(source, `${DEATH}/value/@code`, "438949009"),
  ]) {
    const without = read(document);
    assert.equal(heart(without)["cascade:contributedToDeath"], undefined);
    assert.ok(without.notes["component/observation/entryRelationship/observation"]["ccda:deathObservationNotCarried"] !== undefined);
  }
});

test("Age Observation is the condition's ageAtOnset, its unit a UCUM code of age", () => {
  const age = made.node(heart(made)["cascade:ageAtOnset"]);
  assert.deepEqual(age["cascade:decimalValue"], ["57^^xsd:decimal"]);
  assert.deepEqual(age["cascade:ucumUnit"], ["a"]);
});

test("Age Observation/value/@unit in words is written with its words, and no UCUM code", () => {
  const worded = read(change(source, `${AGE}/value/@unit`, "years"));
  const age = worded.node(heart(worded)["cascade:ageAtOnset"]);
  assert.deepEqual(age["cascade:unitText"], ["years"]);
  assert.equal(age["cascade:ucumUnit"], undefined);
});

test("Age Observation that is negated is no age, and is reported", () => {
  const negated = read(change(source, `${AGE}/@negationInd`, "true"));
  assert.equal(heart(negated)["cascade:ageAtOnset"], undefined);
  assert.equal(negated.notes["component/observation/entryRelationship[2]/observation"]["ccda:ageAtOnsetNotCarried"], "57");
});

test("Family History Observation/effectiveTime is reported, and names no onset", () => {
  assert.equal(made.notes["component/observation/effectiveTime"]["ccda:relativeConditionTimeNotCarried"], "1995");
  assert.equal(heart(made)["cascade:onsetPeriodStart"], undefined);
});

test("Family History Observation that is negated, not an event or not completed is no condition, and is reported", () => {
  for (const [place, value] of [[`${SECOND}/@negationInd`, "true"], [`${SECOND}/@moodCode`, "INT"], [`${SECOND}/statusCode/@code`, "nullified"]]) {
    const without = read(change(source, place, value));
    assert.equal(nodes(without).length, 1, place);
    assert.equal(without.notes["component[2]/observation"]["ccda:relativeConditionNotCarried"], "44054006");
  }
});

test("Family History Observation/value with a nullFlavor alone is a code absent for a reason, and with words is its words", () => {
  const bare = change(change(source, `${VALUE}/@code`, undefined), `${VALUE}/@displayName`, undefined);
  const unknown = read(change(bare, `${VALUE}/@nullFlavor`, "UNK"));
  const node = nodes(unknown).find((one) => one["cascade:contributedToDeath"]);
  assert.equal(absentOf(unknown, node)["cascade:familyConditionCode"], UNK);
  const worded = read(add(change(bare, `${VALUE}/@nullFlavor`, "OTH"), VALUE, "<originalText>heart trouble</originalText>"));
  const said = nodes(worded).find((one) => one["cascade:contributedToDeath"]);
  assert.deepEqual(said["cascade:familyConditionText"], ["heart trouble"]);
  assert.equal(said["cascade:valueAbsentForReason"], undefined);
});

test("Family History Observation with no value is no condition, and is reported", () => {
  const without = read(change(source, `${SECOND}/value`, undefined));
  assert.equal(nodes(without).length, 1);
  assert.ok("ccda:relativeConditionNotCarried" in without.notes["component[2]/observation"]);
});

test("a comment of a Family History Observation is the condition's addedNoteText", () => {
  const noted = read(add(source, SECOND, `<entryRelationship typeCode="SUBJ"><act classCode="ACT" moodCode="EVN">
    <templateId root="2.16.840.1.113883.10.20.22.4.64"/><code code="48767-8" codeSystem="2.16.840.1.113883.6.1"/>
    <text>Diet controlled</text><statusCode code="completed"/></act></entryRelationship>`));
  assert.deepEqual(condition(noted, "44054006")["cascade:addedNoteText"], ["Diet controlled"]);
});

test("a Family History Observation with no relative is reported, and its organizer is no record", () => {
  const unrelated = change(source, `${at}/subject`, undefined);
  assert.throws(() => read(unrelated), /no record/);
  assert.deepEqual(reported(unrelated, "ccda:familyObservationWithoutRelative").sort(), ["22298006", "44054006"]);
  const alone = add(source, "//section", `<entry><observation classCode="OBS" moodCode="EVN">
    <templateId root="2.16.840.1.113883.10.20.22.4.46"/><statusCode code="completed"/>
    <value xsi:type="CD" code="73211009" codeSystem="2.16.840.1.113883.6.96"/></observation></entry>`);
  assert.deepEqual(reported(alone, "ccda:familyObservationWithoutRelative"), ["73211009"]);
});

test("an organizer in a mood other than EVN is no record", () => {
  assert.throws(() => read(change(source, `${at}/@moodCode`, "INT")), /no record/);
});

test("two relatives with no id that differ only in a condition are two records", () => {
  const entry = source.slice(source.indexOf('<entry typeCode="DRIV">'), source.indexOf("</entry>") + "</entry>".length)
    .replace(/<id root="2\.16\.840\.1\.113883\.19\.5\.99999\.9" extension="fam-1"\/>/, "");
  const other = entry.replace('code="44054006"', 'code="73211009"');
  const two = add(change(source, `${at}/id`, undefined), "//section", other);
  const [first, second] = [at, "//entry[2]/organizer"].map((place) => convert(two, { at: place }));
  assert.notEqual(first.record.id, second.record.id);
});

const QUALIFIED = (value) => `<qualifier><name code="408729009" codeSystem="2.16.840.1.113883.6.96" displayName="Finding context"/>${value}</qualifier>`;
const KNOWN_ABSENT = QUALIFIED('<value code="410516002" codeSystem="2.16.840.1.113883.6.96" displayName="Known absent"/>');

test("a relative's condition whose value a qualifier says is absent is no condition", () => {
  const absent = add(source, VALUE, KNOWN_ABSENT);
  assert.equal(nodes(read(absent)).length, 1);
  assert.ok("ccda:relativeConditionNotCarried" in read(absent).notes["component/observation"]);
  const worded = add(add(source, VALUE, "<originalText>Myocardial infarction</originalText>"), VALUE, KNOWN_ABSENT);
  assert.equal(nodes(read(worded)).length, 1);
});

test("a relative's condition that a qualifier says is definitely or probably not present is no condition", () => {
  for (const code of ["410594000", "410593006"]) {
    const worded = add(add(source, VALUE, "<originalText>Myocardial infarction</originalText>"), VALUE,
      KNOWN_ABSENT.replace("410516002", code));
    assert.equal(nodes(read(worded)).length, 1, code);
  }
});

test("a relative's condition narrowed by a qualifier is its originalText alone, and the qualifier is reported", () => {
  const laterality = QUALIFIED('<value code="7771000" codeSystem="2.16.840.1.113883.6.96" displayName="Left"/>');
  const worded = read(add(add(source, VALUE, "<originalText>left side infarction</originalText>"), VALUE, laterality));
  const node = nodes(worded).find((one) => one["cascade:contributedToDeath"]);
  assert.deepEqual(node["cascade:familyConditionText"], ["left side infarction"]);
  assert.equal(node["cascade:familyConditionCode"], undefined);
  assert.equal(worded.notes["component/observation/value"]["ccda:qualifiedCodeNotCarried"], "Myocardial infarction");
});

test("a value that says no condition is known is none of the relative's, and is reported", () => {
  // condition.rs's codes of no known problems, and SNOMED CT 160266009, No family history of (International 20260701).
  for (const code of ["160266009", "64572001", "55607006"]) {
    const said = change(source, `${SECOND}/value/@code`, code);
    assert.equal(nodes(read(said)).length, 1, code);
    assert.equal(read(said).notes["component[2]/observation"]["ccda:relativeConditionNotCarried"], code);
    const translated = add(change(change(change(source, `${SECOND}/value/@code`, undefined), `${SECOND}/value/@codeSystem`, undefined),
      `${SECOND}/value/@nullFlavor`, "OTH"), `${SECOND}/value`, `<translation code="${code}" codeSystem="2.16.840.1.113883.6.96"/>`);
    assert.equal(nodes(read(translated)).length, 1, `translation ${code}`);
  }
});

test("an observation of another template in a Family History Organizer is reported with its value", () => {
  const smoker = `<component><observation classCode="OBS" moodCode="EVN"><templateId root="2.16.840.1.113883.10.20.22.4.78"/>
    <code code="72166-2" codeSystem="2.16.840.1.113883.6.1"/><statusCode code="completed"/>
    <value xsi:type="CD" code="449868002" codeSystem="2.16.840.1.113883.6.96" displayName="Current every day smoker"/></observation></component>`;
  assert.deepEqual(reported(add(source, at, smoker), "ccda:nestedStatementNotRead"), ["Current every day smoker"]);
  const nested = add(source, SECOND, `<entryRelationship typeCode="SUBJ"><observation classCode="OBS" moodCode="EVN">
    <templateId root="2.16.840.1.113883.10.20.22.4.5"/><code code="11323-3" codeSystem="2.16.840.1.113883.6.1"/>
    <value xsi:type="CD" code="81323004" codeSystem="2.16.840.1.113883.6.96" displayName="Alive and well"/></observation></entryRelationship>`);
  assert.deepEqual(reported(nested, "ccda:nestedStatementNotRead"), ["Alive and well"]);
});

test("an organizer whose relatedSubject says nothing is no record, and its observations are reported", () => {
  const subject = `${at}/subject`;
  for (const empty of ['<subject><relatedSubject classCode="PRS"/></subject>',
    '<subject><relatedSubject classCode="PRS"><code/><subject><name/></subject></relatedSubject></subject>']) {
    const said = add(change(source, subject, undefined), at, empty);
    assert.throws(() => read(said), /no record/, empty);
    assert.deepEqual(reported(said, "ccda:familyObservationWithoutRelative").sort(), ["22298006", "44054006"]);
  }
  for (const named of [`<subject><relatedSubject><code nullFlavor="UNK"/></relatedSubject></subject>`,
    "<subject><relatedSubject><subject><name>Aunt Susan</name></subject></relatedSubject></subject>"]) {
    assert.equal(nodes(read(add(change(source, subject, undefined), at, named))).length, 2, named);
  }
});
