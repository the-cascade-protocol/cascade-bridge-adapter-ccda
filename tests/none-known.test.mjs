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
    translation: own("participant translation") + byCode("participant translation's code"),
  });
  const name = at_("participant name") ? `<name>${said}</name>` : "";
  const participant = `<participant typeCode="CSM"><participantRole classCode="MANU"><playingEntity classCode="MMAT">${code}${name}</playingEntity></participantRole></participant>`;
  const value = coded("value", at_("value code") ?? base.type, {
    display: at_("value displayName"), words: at_("value originalText"),
    translation: own("value translation") + byCode("value translation's code"),
  });
  const second = at_("second value") ? coded("value", base.type, { display: said }) : at_("second value's code") ? coded("value", said) : "";
  const note = at_("text") ? `<text>${said}</text>` : "";
  const document = add(reaction ? bareAllergy : calmAllergy, at, value + second + participant + note);
  return negated ? change(document, `${at}/@negationInd`, "true") : document;
};
const WORDED = ["participant displayName", "participant originalText", "participant translation", "participant name",
  "value displayName", "value originalText", "value translation", "second value", "text"];
const CODED = ["participant code", "participant translation's code", "value code", "value translation's code", "second value's code"];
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
    translation: at_("value translation") ? translated(said) : at_("value translation's code") ? `<translation code="${said}" codeSystem="${SNOMED}"/>` : "",
  });
  const second = at_("second value") ? coded("value", code, { display: said }) : at_("second value's code") ? coded("value", said) : "";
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
  for (const place of ["value displayName", "value originalText", "value translation", "second value", "text"]) {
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
