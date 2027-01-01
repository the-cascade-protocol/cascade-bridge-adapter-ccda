// Whether an allergy or a problem says that none is known: a table, made here, of every place that says what an entry is
// about, times what stands in it, times whether the entry is negated and whether it has a reaction. The rule is one: an
// entry says none is known only where every code and word of it is a code or words of none known, a bare type, or nothing.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { add, audit, change, convert, reported } from "./small-tests.mjs";

const read = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
const at = "//entry/act/entryRelationship/observation";
const SNOMED = "2.16.840.1.113883.6.96";
const LOCAL = "1.2.3.4";
const IRI = "http://snomed.info/id/";
const DISAGREES = "ccda:noneKnownCodeBesideOtherWords";
const TRUE = ["true^^xsd:boolean"];

// An entry's record, or undefined where it makes none.
const recordOf = (document) => {
  try {
    return convert(document, { at });
  } catch (error) {
    assert.match(error.message, /made no record/);
    return undefined;
  }
};
const text = (words) => (words ? `<originalText>${words}</originalText>` : "");
const coded = (element, code, { display, words, translation = "", system = SNOMED } = {}) =>
  `<${element} ${element === "value" ? 'xsi:type="CD" ' : ""}${code ? `code="${code}" codeSystem="${system}"` : 'nullFlavor="NA"'}${display ? ` displayName="${display}"` : ""}>${text(words)}${translation}</${element}>`;
const nested = (held) => `<translation nullFlavor="OTH">${held}</translation>`;
const worded = (words) => `<value xsi:type="ST">${words}</value>`;
const translated = (display) => `<translation code="T1" codeSystem="${LOCAL}" displayName="${display}"/>`;

// What stands in a place, by what it says.
const THING = "thing", NONE = "none known", TYPE = "type", SILENT = "nothing", EMPTY = "left out";

const allergySource = read("./allergy.xml");
const REACTION = `${at}/entryRelationship[observation/templateId/@root='2.16.840.1.113883.10.20.22.4.9']`;
const bareAllergy = ["participant", "value", "text"].reduce((document, held) => change(document, `${at}/${held}`, undefined), allergySource);
const calmAllergy = change(bareAllergy, REACTION, undefined);

// An allergy of a base, a participant's code and a value's type, with one place filled. `said` is the words, or a code.
const allergy = (base, place, said, { negated, reaction }) => {
  const at_ = (here) => (place === here ? said : undefined);
  const own = (here) => (at_(here) ? translated(at_(here)) : "");
  const byCode = (here) => (at_(here) ? `<translation code="${at_(here)}" codeSystem="${SNOMED}"/>` : "");
  const code = coded("code", at_("participant code") ?? base.allergen, {
    display: at_("participant displayName"), words: at_("participant originalText"),
    translation: own("participant translation") + byCode("participant translation's code")
      + nested(own("participant translation of a translation") + byCode("participant translation of a translation's code")),
  });
  const name = at_("participant name") ? `<name>${said}</name>` : at_("participant desc") ? `<desc>${said}</desc>` : "";
  const participant = `<participant typeCode="CSM"><participantRole classCode="MANU"><playingEntity classCode="MMAT">${code}${name}</playingEntity></participantRole></participant>`;
  const value = coded("value", at_("value code") ?? base.type, {
    display: at_("value displayName"), words: at_("value originalText"),
    translation: own("value translation") + byCode("value translation's code")
      + nested(own("value translation of a translation") + byCode("value translation of a translation's code")),
  });
  const second = at_("second value") ? coded("value", base.type, { display: said }) : at_("second value's code") ? coded("value", said) : at_("second value of type ST") ? worded(said) : "";
  const note = at_("text") ? `<text>${said}</text>` : "";
  const document = add(reaction ? bareAllergy : calmAllergy, at, value + second + participant + note);
  return negated ? change(document, `${at}/@negationInd`, "true") : document;
};
const WORDED = ["participant displayName", "participant originalText", "participant translation", "participant translation of a translation", "participant name", "participant desc",
  "value displayName", "value originalText", "value translation", "value translation of a translation", "second value", "second value of type ST", "text"];
const CODED = ["participant code", "participant translation's code", "participant translation of a translation's code", "value code", "value translation's code",
  "value translation of a translation's code", "second value's code"];
const ALLERGY_BASES = {
  "716186003 No known allergy, of the type 419199007": { allergen: "716186003", type: "419199007", none: true },
  "no allergen, of the type 416098002 Allergy to drug": { type: "416098002", none: false },
};
const WORDS = { [THING]: "Penicillin", [NONE]: "NKDA (No Known Drug Allergies)", [TYPE]: "Drug allergy", [SILENT]: "Not on File", [EMPTY]: undefined };

// What an allergy is to come to: "none known", "absent", "shown" or "no record".
const expectedAllergy = (base, place, says, { negated, reaction }) => {
  if (says === THING) return negated ? "absent" : "shown";
  const words = says === NONE;
  const ofAKind = !base.none || says === TYPE && place !== "text";
  if (negated && base.none) return "no record";
  if (negated && says === SILENT && place.startsWith("participant translation")) return "absent"; // its local code
  if (reaction && ofAKind && !(words && place !== "text")) return negated ? "no record" : "shown";
  if (base.none || negated) return "none known";
  return words && place !== "text" ? "none known" : "shown";
};
const cameTo = (made) => {
  if (made === undefined) return "no record";
  const { version } = made;
  if (version["cascade:noneKnownCode"]) {
    for (const term of ["statedAbsent", "allergenName", "allergenCode", "reaction", "conditionName", "conditionCode"]) {
      assert.equal(version[`cascade:${term}`], undefined, `none known, with ${term}`);
    }
    return "none known";
  }
  if (version["cascade:statedAbsent"] === undefined) return "shown";
  assert.deepEqual(version["cascade:statedAbsent"], TRUE);
  return "absent";
};

for (const [name, base] of Object.entries(ALLERGY_BASES)) {
  for (const place of WORDED) {
    test(`AllergyIntoleranceObservation of ${name}: words in its ${place} decide whether none is known`, () => {
      for (const [says, said] of Object.entries(WORDS)) {
        for (const negated of [false, true]) {
          for (const reaction of [false, true]) {
            const told = `${says}, ${negated ? "negated" : "not negated"}, ${reaction ? "a reaction" : "no reaction"}`;
            const document = allergy(base, place, said, { negated, reaction });
            const made = recordOf(document);
            assert.equal(cameTo(made), expectedAllergy(base, place, says, { negated, reaction }), told);
            if (made === undefined) assert.ok(audit(document).findings.some(({ gap }) => gap === "ccda:negatedEntryNamesNothing"), told);
            if (cameTo(made) === "absent") assert.ok(made.version["cascade:allergenName"] ?? made.version["cascade:allergenCodeInOtherSystem"], told);
            if (says !== THING || (place === "text" && !negated && !base.none)) continue;
            assert.deepEqual(made.version["cascade:allergenName"], [said], told);
            assert.equal(made.version["cascade:reaction"]?.length, reaction ? 1 : undefined, told);
            assert.equal((made.version["cascade:allergenCode"] ?? []).includes(`${IRI}716186003`), false, told);
            if (base.none) assert.ok([made.notes[""][DISAGREES]].flat().includes(said), told);
          }
        }
      }
    });
  }
  for (const place of CODED) {
    test(`AllergyIntoleranceObservation of ${name}: a code of an allergy in its ${place} is never none known`, () => {
      for (const negated of [false, true]) {
        for (const reaction of [false, true]) {
          const { version, ...made } = recordOf(allergy(base, place, "91936005", { negated, reaction }));
          assert.equal(cameTo({ version, ...made }), negated ? "absent" : "shown");
          assert.deepEqual(version["cascade:allergenCode"], [`${IRI}91936005`]);
          assert.equal(version["cascade:reaction"]?.length, reaction ? 1 : undefined);
        }
      }
    });
  }
}

const problemSource = read("./condition.xml");
const bareProblem = change(change(problemSource, `${at}/value`, undefined), `${at}/text`, undefined);
const problem = (code, place, said, negated) => {
  const at_ = (here) => (place === here ? said : undefined);
  const value = coded("value", at_("value code") ?? code, {
    display: at_("value displayName"), words: at_("value originalText"),
    translation: at_("value translation") ? translated(said) : at_("value translation of a translation") ? nested(translated(said)) : at_("value translation's code") ? `<translation code="${said}" codeSystem="${SNOMED}"/>` : "",
  });
  const second = at_("second value") ? coded("value", code, { display: said }) : at_("second value's code") ? coded("value", said) : at_("second value of type ST") ? worded(said) : "";
  const document = add(bareProblem, at, value + second + (at_("text") ? `<text>${said}</text>` : ""));
  return negated ? change(document, `${at}/@negationInd`, "true") : document;
};
const PROBLEM_WORDS = { [THING]: "Epilepsy", [NONE]: "No known active problems.", [TYPE]: "Disease", [SILENT]: "Not on File", [EMPTY]: undefined };
const expectedProblem = (code, place, says, negated) => {
  if (says === THING) return negated ? "absent" : "shown";
  if (code === "160245001") return negated ? "no record" : "none known";
  return negated || (says === NONE && place !== "text") ? "none known" : "shown";
};

for (const code of ["160245001", "64572001", "55607006"]) {
  for (const place of ["value displayName", "value originalText", "value translation", "value translation of a translation", "second value", "second value of type ST", "text"]) {
    test(`ProblemObservation/value of ${code}: words in its ${place} decide whether none is known`, () => {
      for (const [says, said] of Object.entries(PROBLEM_WORDS)) {
        for (const negated of [false, true]) {
          const told = `${says}, ${negated ? "negated" : "not negated"}`;
          const made = recordOf(problem(code, place, said, negated));
          assert.equal(cameTo(made), expectedProblem(code, place, says, negated), told);
          const conflict = negated || code === "160245001";
          if (says !== THING || !conflict) continue;
          assert.deepEqual(made.version["cascade:conditionName"], [said], told);
          assert.equal((made.version["cascade:conditionCode"] ?? []).includes(`${IRI}${code}`), false, told);
          assert.ok([made.notes[""][DISAGREES]].flat().includes(said), told);
        }
      }
    });
  }
  for (const place of ["value code", "value translation's code", "second value's code"]) {
    test(`ProblemObservation/value of ${code}: a code of a problem in its ${place} is never none known`, () => {
      for (const negated of [false, true]) {
        const made = recordOf(problem(code, place, "84757009", negated));
        assert.equal(cameTo(made), negated ? "absent" : "shown");
        assert.ok(made.version["cascade:conditionCode"].includes(`${IRI}84757009`));
      }
    });
  }
}

const none = (document) => recordOf(document)?.version["cascade:noneKnownCode"];
const calm = { negated: false, reaction: false };
const denied = { negated: true, reaction: false };
const NO_KNOWN = ALLERGY_BASES["716186003 No known allergy, of the type 419199007"];
const SUBSTANCE = { type: "419199007" };

test("AllergyIntoleranceObservation: where the words name a kind, that kind's code is written, and a broader code reported", () => {
  for (const [words, code] of [["No known drug allergies", "409137002"], ["NKDA", "409137002"], ["No Known Food Allergies.", "429625007"], ["No known latex allergy", "1003774007"]]) {
    for (const place of ["participant originalText", "participant displayName", "value originalText"]) {
      const made = recordOf(allergy(NO_KNOWN, place, words, calm));
      assert.deepEqual(made.version["cascade:noneKnownCode"], [`${IRI}${code}`], `${words}, ${place}`);
      assert.equal(made.notes["participant/participantRole/playingEntity/code/@code"]["ccda:noKnownAllergyTypeNotTheWords"], "716186003", words);
      assert.deepEqual(none(allergy(SUBSTANCE, place, words, denied)), [`${IRI}${code}`], `negated, ${words}, ${place}`);
    }
  }
});

test("AllergyIntoleranceObservation and ProblemObservation: ordinary wordings of none known are read, whatever their space, case or full stop", () => {
  for (const words of ["NKA", "nka.", "No Known Allergies.", "No  known\u00a0allergies", "No active allergies", "None"]) {
    assert.deepEqual(none(allergy(NO_KNOWN, "participant originalText", words, calm)), [`${IRI}716186003`], words);
  }
  for (const words of ["No known active problems", "No problems on file", "No known problems."]) {
    assert.deepEqual(none(problem("160245001", "value originalText", words, false)), [`${IRI}160245001`], words);
  }
});

test("AllergyIntoleranceObservation with SNOMED CT's codes of no known animal or insect allergy is that noneKnownCode", () => {
  for (const code of ["716220001", "428197003"]) {
    assert.deepEqual(none(allergy({ allergen: code, type: "419199007" }, "", undefined, calm)), [`${IRI}${code}`]);
  }
});

// HL7's example CCD_2, "how to represent no known": the participant is 105590001 Substance, of a negated 419199007.
test("AllergyIntoleranceObservation/@negationInd true with the allergen Substance, as HL7's example writes it, is noneKnownCode", () => {
  assert.deepEqual(none(allergy({ allergen: "105590001", type: "419199007" }, "participant displayName", "Substance", denied)), [`${IRI}716186003`]);
  assert.deepEqual(none(allergy({ allergen: "410942007", type: "416098002" }, "participant displayName", "Drug or medicament", denied)), [`${IRI}409137002`]);
});

test("AllergyIntoleranceObservation with a local code of no words beside a code of none known is none known, and the code is reported", () => {
  const document = add(allergy(NO_KNOWN, "", undefined, calm), `${at}/participant/participantRole/playingEntity/code`, `<translation code="X9" codeSystem="${LOCAL}"/>`);
  const made = recordOf(document);
  assert.deepEqual(made.version["cascade:noneKnownCode"], [`${IRI}716186003`]);
  assert.ok([made.notes[""]["ccda:noneKnownAllergyDetailNotCarried"]].flat().includes("X9"));
});

test("AllergyIntoleranceObservation/@negationInd true whose words except a thing is no record: what is absent cannot be told", () => {
  for (const place of ["participant name", "value originalText", "text"]) {
    const document = allergy(SUBSTANCE, place, "No known allergies except penicillin", denied);
    assert.equal(recordOf(document), undefined, place);
    assert.deepEqual(reported(document, "ccda:negatedNoKnownPhraseNotGeneral"), ["No known allergies except penicillin"], place);
  }
});

test("AllergyIntoleranceObservation/value of a local code names the allergen by its words, and is its code in another system", () => {
  const document = add(calmAllergy, at, coded("value", "PCN", { display: "Penicillin allergy", system: LOCAL }));
  const { version } = recordOf(document);
  assert.deepEqual(version["cascade:allergenName"], ["Penicillin allergy"]);
  assert.equal(version["cascade:allergenCodeInOtherSystem"].length, 1);
  const mute = recordOf(add(calmAllergy, at, coded("value", "PCN", { system: LOCAL })));
  assert.equal(mute.version["cascade:allergenCodeInOtherSystem"], undefined);
  assert.equal(mute.notes["value/@code"]["ccda:allergyTypeNotMapped"], "PCN");
});

test("an entry's own text beside a name of its value is its narrative, and no disagreement", () => {
  const made = recordOf(add(allergy(NO_KNOWN, "value originalText", "Penicillin", calm), at, "<text>Hives</text>"));
  assert.deepEqual(made.version["cascade:allergenName"], ["Penicillin"]);
  assert.equal(made.notes[""][DISAGREES], "Penicillin");
});

const RXNORM = "2.16.840.1.113883.6.88";
const negate = (document) => change(document, `${at}/@negationInd`, "true");
// The value of HL7's example "Patient Does Not Have Diabetes" (C-CDA-Examples, Problems).
test("ProblemObservation of HL7's example of no diabetes is diabetes stated absent, and the record an older file said was present", () => {
  const value = (words) => coded("value", "44054006", { display: "Type 2 diabetes mellitus", words });
  const before = recordOf(add(bareProblem, at, value()));
  const after = recordOf(negate(add(bareProblem, at, value("No Diabetes (ruled out)"))));
  assert.equal(before.version["cascade:statedAbsent"], undefined);
  assert.deepEqual(after.version["cascade:statedAbsent"], TRUE);
  assert.deepEqual(after.version["cascade:conditionCode"], [`${IRI}44054006`]);
  assert.deepEqual(after.version["cascade:conditionName"], ["Type 2 diabetes mellitus"]);
  assert.equal(after.record.id, before.record.id);
});

test("AllergyIntoleranceObservation with a reaction that says nothing is read as one with none", () => {
  const reaction = (held) => `<entryRelationship typeCode="MFST" inversionInd="true"><observation classCode="OBS" moodCode="EVN"><templateId root="2.16.840.1.113883.10.20.22.4.9"/><code code="ASSERTION" codeSystem="2.16.840.1.113883.5.4"/><statusCode code="completed"/>${held}</observation></entryRelationship>`;
  const DRUG = { type: "416098002" };
  const NO_DRUG = { allergen: "409137002", type: "416098002" };
  for (const held of ["", '<value xsi:type="CD" nullFlavor="NI"/>', coded("value", undefined, { words: "None" }), coded("value", undefined, { display: "Unknown" })]) {
    assert.deepEqual(none(add(allergy(DRUG, "", undefined, denied), at, reaction(held))), [`${IRI}409137002`], held);
    assert.deepEqual(none(add(allergy(NO_DRUG, "", undefined, calm), at, reaction(held))), [`${IRI}409137002`], held);
  }
  for (const held of [coded("value", "247472004"), coded("value", undefined, { words: "Hives" }), worded("Hives"), "<text>Hives</text>"]) {
    assert.equal(recordOf(add(allergy(DRUG, "", undefined, denied), at, reaction(held))), undefined, held);
    assert.equal(none(add(allergy(NO_DRUG, "", undefined, calm), at, reaction(held))), undefined, held);
  }
});

test("AllergyIntoleranceObservation and ProblemObservation: more ordinary wordings of none known, each of what it says", () => {
  const ALL = ["716186003"], MEDICINE = ["409137002"], BOTH = ["409137002", "429625007"];
  const wordings = {
    "Patient has no known allergies": ALL, "Denies allergies": ALL, "Allergies: None": ALL, "No known allergies/intolerances": ALL, "No Known Allergies!": ALL, "NKA*": ALL,
    "No known allergies to medications": MEDICINE, "No known allergies to drugs": MEDICINE, NKMA: MEDICINE, "No known food or drug allergies": BOTH, "No Known Allergies to Drugs or Food": BOTH,
  };
  for (const [words, codes] of Object.entries(wordings)) {
    const expected = codes.map((code) => `${IRI}${code}`);
    assert.deepEqual(none(allergy(SUBSTANCE, "value originalText", words, denied)), expected, words);
    assert.deepEqual(none(allergy(NO_KNOWN, "participant originalText", words, calm)), expected, words);
  }
  for (const words of ["No known health problems", "No medical problems", "No active medical problems", "No chronic problems", "No Problems indicated"]) {
    assert.deepEqual(none(problem("55607006", "text", words, true)), [`${IRI}55607006`], words);
    assert.deepEqual(none(problem("160245001", "value originalText", words, false)), [`${IRI}160245001`], words);
  }
  for (const words of ["Verified", "Confirmed", "Assertion"]) {
    for (const between of ["<br/>", " "]) {
      const row = (said) => `<content>${said}</content>${between}<content>${words}</content>`;
      assert.deepEqual(none(allergy(SUBSTANCE, "text", row("No Known Allergies"), denied)), [`${IRI}716186003`], words);
      assert.deepEqual(none(problem("55607006", "text", row("No known problems"), true)), [`${IRI}55607006`], words);
      assert.equal(cameTo(recordOf(allergy(SUBSTANCE, "text", row("Penicillin"), denied))), "absent", words);
    }
  }
});

test("AllergyIntoleranceObservation with a qualifier that names the causative agent is never none known: negated, it is that agent stated absent", () => {
  const agent = `<qualifier><name code="246075003" codeSystem="${SNOMED}"/><value code="373270004" codeSystem="${SNOMED}" displayName="Penicillin"/></qualifier>`;
  for (const place of [`${at}/value`, `${at}/participant/participantRole/playingEntity/code`]) {
    const qualified = (base, how) => add(allergy(base, "", undefined, how), place, agent);
    const absent = recordOf(qualified(SUBSTANCE, denied));
    assert.equal(cameTo(absent), "absent", place);
    assert.deepEqual(absent.version["cascade:allergenName"], ["Penicillin"], place);
    assert.equal(cameTo(recordOf(qualified(NO_KNOWN, calm))), "shown", place);
  }
});

const KNOWN_ABSENT = `<qualifier><name code="408729009" codeSystem="${SNOMED}"/><value code="410516002" codeSystem="${SNOMED}"/></qualifier>`;

test("an allergy or a problem that a qualifier alone denies reports once that HL7's texts disagree; one its entry negates does not", () => {
  for (const source of [allergySource, problemSource]) {
    const absent = add(source, `${at}/value`, KNOWN_ABSENT);
    assert.deepEqual(reported(absent, "ccda:deniedByQualifierAlone"), ["410516002"]);
    assert.deepEqual(reported(change(absent, `${at}/@negationInd`, "true"), "ccda:deniedByQualifierAlone"), []);
  }
});

test("act/@negationInd and entryRelationship/@negationInd true leave the allergy or problem shown, and are reported there", () => {
  for (const source of [allergySource, problemSource]) {
    for (const place of ["//entry/act", "//entry/act/entryRelationship[observation/templateId]"]) {
      const document = change(source, `${place}/@negationInd`, "true");
      assert.equal(recordOf(document).version["cascade:statedAbsent"], undefined);
      const told = audit(document).findings.filter(({ gap }) => gap === "ccda:negationAroundNotRead");
      assert.equal(told.length, 1, place);
      assert.match(told[0].at || told[0].record, /@negationInd$/);
      assert.deepEqual(reported(change(source, `${place}/@negationInd`, "false"), "ccda:negationAroundNotRead"), []);
    }
  }
});

// Every way a denied entry names a thing, times every place that words can stand in: it is that thing stated absent,
// whatever the words, for a denial that is lost leaves an older file to say it is so. Only one wording leaves no record: a phrase of
// none known with an exception after it. An entry is the fields of both.
const entity = ({ code, display, words, translation, name, desc }) =>
  `<participant typeCode="CSM"><participantRole classCode="MANU"><playingEntity classCode="MMAT">${coded("code", code?.[0], { system: code?.[1], display, words, translation })}${name ? `<name>${name}</name>` : ""}${desc ? `<desc>${desc}</desc>` : ""}</playingEntity></participantRole></participant>`;
const valued = (type, { valueCode = type, valueDisplay, valueWords, valueTranslation, second, secondText }) =>
  coded("value", valueCode?.[0], { system: valueCode?.[1], display: valueDisplay, words: valueWords, translation: valueTranslation })
  + (second ? coded("value", undefined, { display: second }) : "") + (secondText ? worded(secondText) : "");
const noted = ({ text: words }) => (words ? `<text>${words}</text>` : "");
const deniedAllergy = (fields) => negate(add(calmAllergy, at, valued(["416098002", SNOMED], fields) + noted(fields) + entity(fields)));
const deniedProblem = (fields) => negate(add(bareProblem, at, valued(undefined, fields) + noted(fields)));
const coding = (code, system) => `<translation code="${code}" codeSystem="${system}"/>`;
const inValue = (thing, code) => ({
  "a known code of its value": { valueCode: [code, SNOMED] },
  "a known code of its value's translation": { valueTranslation: coding(code, SNOMED) },
  "a local code of its value with a displayName": { valueCode: ["D1", LOCAL], valueDisplay: thing },
  "a local code of its value's translation with a displayName": { valueTranslation: translated(thing) },
  "its value's displayName alone": { valueDisplay: thing },
  "its value's originalText alone": { valueWords: thing },
  "a second value": { second: thing },
  "a second value of type ST": { secondText: thing },
  "its text": { text: thing },
});
const IN_ENTITY = {
  "a known code": { code: ["70618", RXNORM] },
  "a known code of a translation": { translation: coding("70618", RXNORM) },
  "a local code with a displayName": { code: ["PCN", LOCAL], display: "Penicillin" },
  "a local code of a translation with a displayName": { translation: translated("Penicillin") },
  "a displayName alone": { display: "Penicillin" },
  "an originalText alone": { words: "Penicillin" },
  "a name alone": { name: "Penicillin" },
  "a desc alone": { desc: "Penicillin" },
};
const VALUE_PLACES = ["valueDisplay", "valueWords", "second", "secondText", "text"];
const OTHER_WORDS = ["Not otherwise specified", "Negative affect", "Tolerated all except a high dose", "No seizures except in childhood", "Not on File"];
const WAYS = {
  AllergyIntoleranceObservation: {
    made: deniedAllergy, naming: { ...IN_ENTITY, ...inValue("Penicillin", "91936005") }, places: ["display", "words", "name", "desc", ...VALUE_PLACES],
    beside: ["Not allergic to penicillin", "No known penicillin allergy", "Denies penicillin allergy", "Penicillins, other than amoxicillin", "Nuts excluding peanuts", ...OTHER_WORDS],
    excepting: ["No known allergies (except penicillin)", "NKA other than latex"],
  },
  ProblemObservation: {
    made: deniedProblem, naming: inValue("Diabetes", "73211009"), places: VALUE_PLACES,
    beside: ["No Diabetes", "Denies diabetes", "No known diabetes", "Epilepsy, other than absence epilepsy", "Pneumonia, excluding viral", ...OTHER_WORDS],
    excepting: ["No known problems except diabetes"],
  },
};

for (const [kind, { made, naming, places, beside, excepting }] of Object.entries(WAYS)) {
  for (const [way, named] of Object.entries(naming)) {
    test(`${kind}/@negationInd true that names a thing by ${way} is that thing stated absent, whatever other words it has but none known with an exception`, () => {
      assert.equal(cameTo(recordOf(made(named))), "absent");
      for (const place of places.filter((one) => named[one] === undefined)) {
        for (const words of beside) assert.equal(cameTo(recordOf(made({ ...named, [place]: words }))), "absent", `${place}: ${words}`);
        for (const words of excepting) assert.equal(recordOf(made({ ...named, [place]: words })), undefined, `${place}: ${words}`);
      }
    });
  }
  test(`${kind}/@negationInd true is the thing its words name, stated absent, whatever the words, by themselves or as the name of a local code`, () => {
    for (const words of beside) {
      for (const place of places) {
        if (words !== "Not on File") assert.equal(cameTo(recordOf(made({ [place]: words }))), "absent", `${place}: ${words}`);
      }
      const local = kind === "ProblemObservation"
        ? [{ valueCode: ["D1", LOCAL], valueDisplay: words }, { valueCode: ["D1", LOCAL], valueWords: words }]
        : [{ code: ["D1", LOCAL], display: words }, { code: ["D1", LOCAL], words }];
      for (const fields of local) assert.equal(cameTo(recordOf(made(fields))), "absent", words);
    }
  });
}

test("ProblemObservation/@negationInd true of a local code with a display name that is only a type is stated absent", () => {
  assert.equal(cameTo(recordOf(deniedProblem({ valueCode: ["D1", LOCAL], valueDisplay: "Condition" }))), "absent");
});

test("AllergyIntoleranceObservation and ProblemObservation: what a later file denies is the older file's record, whatever the words of the later", () => {
  const EPILEPSY = { valueCode: ["84757009", SNOMED], valueDisplay: "Epilepsy" };
  const PENICILLIN = { code: ["70618", RXNORM], display: "Penicillin" };
  const local = (valueDisplay) => ({ valueCode: ["D1", LOCAL], valueDisplay });
  const DENIED = [
    [deniedProblem, EPILEPSY, { ...EPILEPSY, valueWords: "Epilepsy, other than absence epilepsy" }],
    [deniedProblem, EPILEPSY, { ...EPILEPSY, text: "Epilepsy - no seizures except in childhood" }],
    [deniedProblem, local("Pneumonia, excluding viral"), local("Pneumonia, excluding viral")],
    [deniedProblem, local("Diabetes"), local("No Diabetes")],
    [deniedProblem, local("Diabetes"), { ...local(undefined), valueWords: "No Diabetes" }],
    [deniedProblem, { valueWords: "Negative affect" }, { valueWords: "Negative affect" }],
    [deniedProblem, local("Not otherwise specified dementia"), local("Not otherwise specified dementia")],
    [deniedAllergy, PENICILLIN, { ...PENICILLIN, words: "Penicillins, other than amoxicillin" }],
    [deniedAllergy, PENICILLIN, { ...PENICILLIN, text: "Not allergic, tolerated all except high dose" }],
    [deniedAllergy, { name: "Nuts excluding peanuts" }, { name: "Nuts excluding peanuts" }],
    [deniedAllergy, { code: ["PCN", LOCAL], display: "Penicillin" }, { code: ["PCN", LOCAL], display: "Penicillin", words: "Not allergic to penicillin" }],
    [deniedAllergy, { name: "Penicillin" }, { name: "Penicillin", words: "Not allergic to penicillin" }],
  ];
  for (const [made, older, later] of DENIED) {
    const before = recordOf(change(made(older), `${at}/@negationInd`, "false"));
    const after = recordOf(made(later));
    assert.equal(cameTo(before), "shown");
    assert.equal(cameTo(after), "absent", JSON.stringify(later));
    assert.equal(after.record.id, before.record.id);
  }
});

test("AllergyIntoleranceObservation/@negationInd true: a phrase of none known with an exception after it is no record, whatever names the thing", () => {
  for (const words of ["NKA except penicillin", "No known allergies (except penicillin)", "No known allergies, except: penicillin", "No known allergies other than penicillin",
    "No known allergies apart from penicillin", "No known allergies, excluding penicillin", "Allergies: NKA except penicillin", "No known allergies with the exception of penicillin"]) {
    for (const place of ["words", "display", "valueWords", "text"]) {
      for (const named of [{ code: ["70618", RXNORM] }, { valueCode: ["91936005", SNOMED] }]) {
        const document = deniedAllergy({ ...named, [place]: words });
        assert.equal(recordOf(document), undefined, `${place}: ${words}`);
        assert.deepEqual(reported(document, "ccda:negatedNoKnownPhraseNotGeneral"), [words]);
      }
    }
  }
});

// A code names a thing, and a local one may be of one allergy, so that none known would say too much.
test("AllergyIntoleranceObservation/@negationInd true whose value is only a local code is that code stated absent, and the record an older file said was present", () => {
  const older = recordOf(change(deniedAllergy({ code: ["70618", RXNORM], display: "Penicillin" }), `${at}/@negationInd`, "false"));
  for (const [fields, mute] of [
    [{ valueCode: ["D1", LOCAL] }, "value/@code"],
    [{ valueCode: ["D1", LOCAL], valueWords: "Not on File" }, "value/@code"],
    [{ valueCode: [], valueTranslation: coding("D1", LOCAL) }, "value/translation/@code"],
  ]) {
    const document = deniedAllergy(fields);
    const made = recordOf(document);
    assert.equal(cameTo(made), "absent", JSON.stringify(fields));
    assert.deepEqual(made.version["cascade:allergenCodeInOtherSystem"], [`D1^^urn:oid:${LOCAL}`]);
    assert.equal(made.version["cascade:allergenName"], undefined);
    assert.equal(made.notes[mute]?.["ccda:allergyTypeNotMapped"], undefined, "what is carried is not also reported");
    assert.equal(made.record.id, older.record.id);
  }
  const both = recordOf(deniedAllergy({ valueCode: ["D1", LOCAL], text: "Penicillin" }));
  assert.deepEqual(both.version["cascade:allergenName"], ["Penicillin"], "a name is before a code of no words");
});

// HL7 ActCode, ObservationIntoleranceType: DALG is "An allergy to a pharmaceutical product", EALG "An allergy to a substance
// other than a drug or a food", FALG "An allergy to a substance generally consumed for nutritional purposes".
test("AllergyIntoleranceObservation/@negationInd true of a type alone, in HL7's ActCode or in the words of a local code, or of no value, is none known of that kind", () => {
  const ACT = "2.16.840.1.113883.5.4";
  const ALL = "716186003", MEDICINE = "409137002", FOOD = "429625007", ENVIRONMENT = "428607008";
  const types = { ALG: ALL, OINT: ALL, NAINT: ALL, DALG: MEDICINE, DINT: MEDICINE, DNAINT: MEDICINE, FALG: FOOD, FINT: FOOD, FNAINT: FOOD, EALG: ENVIRONMENT, EINT: ENVIRONMENT, ENAINT: ENVIRONMENT };
  for (const [fields, code] of [
    ...Object.entries(types).map(([type, code]) => [{ valueCode: [type, ACT] }, code]),
    [{ valueCode: ["DALG", ACT], valueDisplay: "Drug Allergy" }, MEDICINE],
    [{ valueCode: ["DA", LOCAL], valueDisplay: "Drug Allergy" }, MEDICINE],
    [{ valueCode: ["FA", LOCAL], valueWords: "Food allergy" }, FOOD],
    [{ valueCode: ["A", LOCAL], valueDisplay: "Allergy" }, ALL],
    [{ valueCode: ["DALG", ACT], valueTranslation: coding("X9", LOCAL) }, MEDICINE],
    [{ valueCode: [] }, ALL],
    [{ valueCode: [], valueWords: "Not on File" }, ALL],
  ]) {
    const told = JSON.stringify(fields);
    const made = recordOf(deniedAllergy(fields));
    assert.equal(cameTo(made), "none known", told);
    assert.deepEqual(made.version["cascade:noneKnownCode"], [`${IRI}${code}`], told);
    assert.equal(cameTo(recordOf(change(deniedAllergy(fields), `${at}/@negationInd`, "false"))), "shown", told);
  }
  assert.equal(cameTo(recordOf(deniedAllergy({ valueCode: ["DALG", ACT], valueDisplay: "Allergy to penicillin" }))), "absent");
});

// The first two are the words of two vendors' sample files.
test("AllergyIntoleranceObservation: words that there is no data on allergies name none, and do not say that none is known", () => {
  for (const words of ["No allergy data is applicable", "Allergy excluded/not available", "No information about allergies"]) {
    for (const place of ["participant originalText", "participant name", "value originalText", "value displayName"]) {
      const shown = recordOf(allergy(SUBSTANCE, place, words, calm));
      assert.equal(cameTo(shown), "shown", words);
      assert.deepEqual(none(allergy(SUBSTANCE, place, words, denied)), [`${IRI}716186003`], words);
      assert.deepEqual(none(allergy(NO_KNOWN, place, words, calm)), [`${IRI}716186003`], words);
    }
    assert.equal(recordOf(allergy(SUBSTANCE, "value originalText", words, calm)).version["cascade:allergenName"], undefined, words);
  }
});
