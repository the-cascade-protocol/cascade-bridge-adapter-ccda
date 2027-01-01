//! What an allergy or a problem says of the thing it is about, by every code and every word of it,
//! and so whether it says that none is known.
//!
//! It says so only where all it says is that none is known, or a bare type, or nothing. Any other
//! code or word names a thing, whether or not the adapter knows it, and the entry is then of that
//! thing. CDA does not say which holds where a code and its words disagree, so this is the
//! adapter's choice: an allergy or a problem is never lost to a code that says there is none.

use crate::coded::{is_name, is_stated_code, key_in, read, type_of, Read, SNOMED_CT};
use crate::entry::{along, each, said};
use crate::naming::attribute;
use crate::narrative::{on_one_line, own_text_in, Anchors};
use crate::part::{held_of, is_agent};
use cascade_convert::rules::{items, member};
use cascade_convert::CodeSystems;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::LazyLock;

/// What one code or one text says.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Says {
    /// That none is known: of all, or of a kind, as this SNOMED CT code says it, or of several kinds,
    /// as these codes with a space between do.
    NoneKnown(&'static str),
    /// A type of one kind, by the code of none known of that kind.
    Kind(&'static str),
    /// A type, or a code that names no one thing.
    Type,
    Nothing,
    /// A thing.
    Thing,
}

impl Says {
    fn is_type(self) -> bool {
        matches!(self, Says::Type | Says::Kind(_))
    }
}

/// What a statement is about.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Of {
    Allergy,
    Problem,
}

/// Where a statement says a thing.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Slot {
    /// In a code or a name of a playing entity of a participant.
    Participant,
    /// In the `desc` of a playing entity.
    Description,
    /// In a qualifier of a participant's code or of a value, the causative agent it names.
    Qualifier,
    /// In the `value` of this place among its values.
    Value(usize),
    /// In its own `text`.
    Text,
}

/// One code or one text of a statement.
pub(crate) struct Said {
    pub(crate) says: Says,
    pub(crate) slot: Slot,
    /// Its place, from the statement.
    pub(crate) at: String,
    /// The code, or the words on one line.
    pub(crate) held: String,
    pub(crate) is_code: bool,
    /// Whether it is the `displayName` of a code that says none is known, which only repeats it.
    pub(crate) repeats: bool,
    /// Whether it is a code no reader can check, with no words of its own that say anything.
    mute: bool,
}

const DRUG: &str = "409137002";
const FOOD: &str = "429625007";
const ENVIRONMENT: &str = "428607008";
pub(crate) const NO_KNOWN_ALLERGY: &str = "716186003";
/// SNOMED CT's No current problems or disability.
pub(crate) const NO_CURRENT_PROBLEMS: &str = "160245001";

/// The codes whose concept is itself that no allergy is known: 716186003 and each code SNOMED CT has
/// under it (of a drug, a food, the environment, latex, an animal, an insect), and 160244002 No known
/// allergies, which C-CDA's guidance names.
const NO_ALLERGY: [&str; 8] = [
    NO_KNOWN_ALLERGY,
    "160244002",
    DRUG,
    FOOD,
    ENVIRONMENT,
    "1003774007",
    "716220001",
    "428197003",
];

/// Whether a code of none known is of allergies in general.
pub(crate) fn is_general(code: &str) -> bool {
    [NO_KNOWN_ALLERGY, "160244002"].contains(&code)
}

/// The codes that name no one thing: C-CDA's Allergy and Intolerance Type value set
/// (2.16.840.1.113883.3.88.12.3221.6.2), Allergy, the Substance and Drug or medicament that HL7's
/// own example of no known allergies states for the allergen, and Disease and Problem.
const TYPES: [(&str, Says); 14] = [
    ("419199007", Says::Type),
    ("418038007", Says::Type),
    ("420134006", Says::Type),
    ("106190000", Says::Type),
    ("105590001", Says::Type),
    ("64572001", Says::Type),
    ("55607006", Says::Type),
    ("416098002", Says::Kind(DRUG)),
    ("419511003", Says::Kind(DRUG)),
    ("59037007", Says::Kind(DRUG)),
    ("410942007", Says::Kind(DRUG)),
    ("414285001", Says::Kind(FOOD)),
    ("418471000", Says::Kind(FOOD)),
    ("235719002", Says::Kind(FOOD)),
];

/// HL7's ActCode, which holds the types of its ObservationIntoleranceType.
const ACT_CODE: &str = "2.16.840.1.113883.5.4";

/// The codes of ActCode's ObservationIntoleranceType: each is a type of allergy or intolerance, of
/// any agent, or of a drug, a food or the environment ("DALG: An allergy to a pharmaceutical product").
const INTOLERANCE_TYPES: [(&str, Says); 12] = [
    ("OINT", Says::Type),
    ("ALG", Says::Type),
    ("NAINT", Says::Type),
    ("DINT", Says::Kind(DRUG)),
    ("DALG", Says::Kind(DRUG)),
    ("DNAINT", Says::Kind(DRUG)),
    ("FINT", Says::Kind(FOOD)),
    ("FALG", Says::Kind(FOOD)),
    ("FNAINT", Says::Kind(FOOD)),
    ("EINT", Says::Kind(ENVIRONMENT)),
    ("EALG", Says::Kind(ENVIRONMENT)),
    ("ENAINT", Says::Kind(ENVIRONMENT)),
];

static WORDS: LazyLock<HashMap<String, Says>> = LazyLock::new(|| {
    include_str!("none-known-words.tsv")
        .lines()
        .filter(|line| !line.starts_with('#'))
        .filter_map(|line| {
            let mut cells = line.split('\t');
            let (words, sort) = (cells.next()?, cells.next()?);
            let code = cells.next().unwrap_or_default();
            let says = match sort {
                "a" => Says::NoneKnown(code),
                "a-type" => Says::Type,
                "a-kind" => Says::Kind(code),
                _ => Says::Nothing,
            };
            Some((plain(words), says))
        })
        .collect()
});

/// Words as they are compared.
fn plain(words: &str) -> String {
    let line = on_one_line(words).to_lowercase();
    line.trim_end_matches(['.', ':', '*', '!', ' ']).to_owned()
}

/// Words that name no thing before "allergy", or deny less than one: "No severe allergy" leaves one.
const LIMITS: [&str; 13] = [
    "known",
    "severe",
    "serious",
    "significant",
    "major",
    "new",
    "other",
    "further",
    "additional",
    "longer",
    "current",
    "active",
    "recent",
];

/// Whether words are wholly a denial of one allergy ("No known penicillin allergy"): beside a denial
/// they read as a double negative, so they are no name of what an entry says is absent.
///
/// Only "no", "no known" or "denies", one word and "allergy", "allergies" or "intolerance" are. Any
/// other words can hold a warning ("No penicillin - anaphylaxis"), so they are kept as the name.
pub(crate) fn denies(words: &str) -> bool {
    denied_allergen(words).is_some()
}

/// The thing of the allergy that words wholly deny: "penicillin", of "No known penicillin allergy".
fn denied_allergen(words: &str) -> Option<String> {
    let line = on_one_line(words).to_lowercase();
    let line = line.strip_suffix('.').unwrap_or(&line);
    let thing = match line.split(' ').collect::<Vec<_>>()[..] {
        ["no" | "denies", thing, "allergy" | "allergies" | "intolerance"]
        | ["no", "known", thing, "allergy" | "allergies" | "intolerance"] => thing,
        _ => return None,
    };
    let is_thing = thing.chars().all(char::is_alphabetic) && !LIMITS.contains(&thing);
    is_thing.then(|| thing.to_owned())
}

/// Whether words are wholly a denial of the allergy that a name calls by the same thing ("No known
/// penicillin allergy", of "Allergy to penicillin"), which is no negative itself.
pub(crate) fn denies_allergy(words: &str, name: &str) -> bool {
    !is_negative(name) && denied_allergen(words).is_some_and(|thing| holds(name, &thing))
}

/// The words a denial of one condition opens with, the longer before those they begin with.
const DENIALS: [&str; 5] = [
    "no history of ",
    "no evidence of ",
    "no known ",
    "no ",
    "denies ",
];

/// What words deny, where they open as a denial: "diabetes", of "No Diabetes (ruled out)".
fn denied_by(words: &str) -> Option<String> {
    let line = on_one_line(words).to_lowercase();
    let line = line.strip_suffix('.').unwrap_or(&line);
    let line = line.strip_suffix("(ruled out)").unwrap_or(line).trim_end();
    DENIALS
        .iter()
        .find_map(|opening| line.strip_prefix(opening))
        .map(str::to_owned)
}

/// The words that make a name a negative wherever they stand in it ("Diabetes mellitus excluded
/// (situation)", "Diabetes mellitus without complication").
const NEGATIVES: [&str; 4] = ["without", "excluded", "absent", "not"];

/// The words of a name, as they are compared.
fn words_of(name: &str) -> Vec<String> {
    plain(name)
        .split(|one: char| !one.is_alphanumeric())
        .map(str::to_owned)
        .collect()
}

/// Whether a name is a negative itself: beside a denial it reads as a double one.
fn is_negative(name: &str) -> bool {
    let held = words_of(name);
    denied_by(name).is_some() || held.iter().any(|one| NEGATIVES.contains(&one.as_str()))
}

/// The words that make a name one of something else than the thing in it ("Family history of
/// diabetes", "Leukemia in remission").
const OTHERWISE: [&str; 5] = ["history", "remission", "risk", "suspected", "screening"];

/// Whether every word of a thing is a word of a name, which is not one of something else.
fn holds(name: &str, thing: &str) -> bool {
    let held = words_of(name);
    !thing.is_empty()
        && !held.iter().any(|one| OTHERWISE.contains(&one.as_str()))
        && thing
            .split(' ')
            .all(|word| held.iter().any(|one| one == word))
}

/// Whether words are wholly a denial of what a name calls a condition ("No Diabetes (ruled out)", of
/// "Diabetes mellitus type 2 (disorder)"): beside a denial they read as a double negative.
///
/// They are only where each word after the denial is one of the name, which is no negative itself. Any
/// other word can say more than the name does ("No diabetes, but prediabetes", "No recurrence").
pub(crate) fn denies_what(words: &str, name: &str) -> bool {
    !is_negative(name) && denied_by(words).is_some_and(|thing| holds(name, &thing))
}

/// Those of some denials that are passed over for the name that is `shown` without them: the ones
/// it `is_denied` by, so that what is absent is never called by another thing's name, nor by a wider
/// one. The others stay, and can be what is shown. All are where nothing is shown without them.
pub(crate) fn passed_over<T>(
    mut denials: Vec<T>,
    is_denied: impl Fn(&T, &str) -> bool,
    shown: impl Fn(&[T]) -> Option<String>,
) -> Vec<T> {
    while !denials.is_empty() {
        let before = denials.len();
        let Some(name) = shown(&denials) else {
            break;
        };
        denials.retain(|one| is_denied(one, &name));
        if denials.len() == before {
            break;
        }
    }
    denials
}

/// Takes from a statement the texts and the attributes at some places in it.
pub(crate) fn take_out(statement: &mut Value, places: &[&str]) {
    for at in places {
        match at.rsplit_once('/') {
            Some((holder, name)) if name.starts_with('@') => {
                let holder = statement.pointer_mut(holder).and_then(Value::as_object_mut);
                if let Some(members) = holder {
                    members.remove(name);
                }
            }
            _ => {
                if let Some(text) = statement.pointer_mut(at) {
                    *text = json!({});
                }
            }
        }
    }
}

impl Of {
    /// What words say. "None" says it of anything; "no known problems" says it of no allergy.
    fn words(self, words: &str) -> Says {
        let plain = plain(words);
        if !is_name(words) || !plain.chars().any(char::is_alphanumeric) {
            return Says::Nothing;
        }
        match WORDS.get(&plain).copied().unwrap_or(Says::Thing) {
            Says::NoneKnown(_) if self == Of::Problem && plain.starts_with("none") => {
                Says::NoneKnown(NO_CURRENT_PROBLEMS)
            }
            Says::NoneKnown(code) if (code == NO_CURRENT_PROBLEMS) != (self == Of::Problem) => {
                Says::Thing
            }
            says => says,
        }
    }

    /// Whether words are a phrase of none known and an exception to it ("No known allergies (except
    /// penicillin)", "NKA other than latex"). One after any other words is part of what they name.
    fn excepts(self, words: &str) -> bool {
        let plain = plain(words);
        let before = |exception: &str| {
            plain.match_indices(exception).any(|(at, _)| {
                let phrase = plain[..at].trim_end_matches([' ', ',', ';', '-', '(', '[']);
                matches!(self.words(phrase), Says::NoneKnown(_))
            })
        };
        [
            "except",
            "excluding",
            "other than",
            "apart from",
            "with the exception of",
        ]
        .into_iter()
        .any(before)
    }

    /// What a line of an entry's own text says: words of none known say so with a word that says
    /// nothing after them, which another cell of the row can hold ("No known allergies Verified").
    fn line(self, line: &str) -> Says {
        let says = self.words(line);
        let before = on_one_line(line)
            .rsplit_once(' ')
            .filter(|(_, last)| says == Says::Thing && self.words(last) == Says::Nothing)
            .map(|(before, _)| self.line(before));
        match before {
            Some(none @ Says::NoneKnown(_)) => none,
            _ => says,
        }
    }

    /// What a code says by itself, where it is one of SNOMED CT's that name no thing.
    fn code(self, coding: &Value) -> Option<Says> {
        let key = key_in(coding, SNOMED_CT)?;
        let none = NO_ALLERGY
            .into_iter()
            .chain([NO_CURRENT_PROBLEMS])
            .find(|code| *code == key);
        if let Some(code) = none {
            let own = (code == NO_CURRENT_PROBLEMS) == (self == Of::Problem);
            return Some(if own {
                Says::NoneKnown(code)
            } else {
                Says::Type
            });
        }
        TYPES
            .iter()
            .find(|(code, _)| *code == key)
            .map(|(_, says)| *says)
    }

    /// What the thing of a statement is called and coded as: every code and every text of its
    /// playing entities, where it is an allergy, and of its values, each line of its own text, and the
    /// causative agent that a qualifier of an allergy names.
    pub(crate) fn said(
        self,
        statement: &Value,
        anchors: Option<&Anchors>,
        systems: &CodeSystems,
    ) -> Vec<Said> {
        let mut found = Found {
            of: self,
            anchors,
            systems,
            said: Vec::new(),
        };
        if self == Of::Allergy {
            let path = ["participant", "participantRole", "playingEntity"];
            for (step, entity) in along(statement, &path) {
                for (within, name) in each(entity, "name") {
                    for words in said(name) {
                        found.words(words, format!("{step}{within}"), Slot::Participant);
                    }
                }
                for (within, code) in each(entity, "code") {
                    found.element(code, format!("{step}{within}"), Slot::Participant);
                    found.agents(code, &format!("{step}{within}"));
                }
                for (within, words) in each(entity, "desc") {
                    for words in said(words) {
                        found.words(words, format!("{step}{within}"), Slot::Description);
                    }
                }
            }
        }
        for (place, (step, value)) in each(statement, "value").enumerate() {
            if self == Of::Allergy {
                found.agents(value, &step);
            }
            found.element(value, step, Slot::Value(place));
        }
        let text = member(statement, "text").and_then(|texts| own_text_in(texts, anchors));
        // A row's line of a date or a number is of the entry, not of what it is about.
        let worded = |line: &&str| line.chars().any(char::is_alphabetic);
        for line in text.iter().flat_map(|text| text.lines()).filter(worded) {
            found.words(line, "/text".to_owned(), Slot::Text);
            if let Some(one) = found.said.last_mut() {
                one.says = self.line(line);
            }
        }
        let mut said = found.said;
        let none = said
            .iter()
            .any(|one| matches!(one.says, Says::NoneKnown(_)));
        for one in said.iter_mut().filter(|one| one.mute && none) {
            one.says = Says::Nothing;
        }
        said
    }

    /// A coded element without what of it names no thing: each code and text that says none is
    /// known, and, where it is `strict`, each that is a type or says nothing. Where that takes
    /// anything from the element itself and it is read for its `name`, its translations are read
    /// as those of an element that has a `nullFlavor` are. A translation of a translation stands
    /// after the element's own, and the text of a value of type `ST` is its `originalText`, where the
    /// rules that read a coded element read them.
    pub(crate) fn naming(
        self,
        element: &Value,
        strict: bool,
        name: bool,
        anchors: Option<&Anchors>,
    ) -> Value {
        let goes = |says: Says| match says {
            Says::NoneKnown(_) => true,
            Says::Type | Says::Kind(_) | Says::Nothing => strict,
            Says::Thing => false,
        };
        let mut kept = element.clone();
        let Some(members) = kept.as_object_mut() else {
            return kept;
        };
        if name && member(element, "originalText").is_none() {
            if let Some(words) = string_of(element) {
                members.insert("originalText".to_owned(), json!([{ "#text": words }]));
            }
        }
        let mut taken = false;
        if self.code(element).is_some_and(goes) {
            members.remove("@code");
            members.remove("@codeSystem");
            taken = true;
        }
        if attribute(element, "@displayName").is_some_and(|words| goes(self.words(words))) {
            members.remove("@displayName");
            taken = true;
        }
        if let Some(Value::Array(texts)) = members.get_mut("originalText") {
            for text in texts {
                if words_in(text, anchors)
                    .first()
                    .is_some_and(|words| goes(self.words(words)))
                {
                    *text = json!({});
                    taken = true;
                }
            }
        }
        if let Some(Value::Array(translations)) = members.get_mut("translation") {
            let mut nested = Vec::new();
            for translation in translations.iter_mut() {
                *translation = self.naming(translation, strict, false, anchors);
                let inside = translation
                    .as_object_mut()
                    .and_then(|members| members.remove("translation"));
                if let Some(Value::Array(inside)) = inside {
                    nested.extend(inside);
                }
            }
            translations.extend(nested);
        }
        if taken && name {
            members.insert("@nullFlavor".to_owned(), json!("OTH"));
        }
        kept
    }

    /// The playing entity of an allergen as `naming` gives a coded element.
    pub(crate) fn naming_entity(
        self,
        entity: &Value,
        strict: bool,
        anchors: Option<&Anchors>,
    ) -> Value {
        let mut kept = entity.clone();
        if let Some(Value::Array(names)) = kept.get_mut("name") {
            for name in names {
                let says = said(name).next().map(|words| self.words(words));
                let goes = says.is_some_and(|says| {
                    matches!(says, Says::NoneKnown(_)) || strict && says != Says::Thing
                });
                if goes {
                    *name = json!({});
                }
            }
        }
        if let Some(Value::Array(codes)) = kept.get_mut("code") {
            for code in codes {
                *code = self.naming(code, strict, true, anchors);
            }
        }
        kept
    }

    /// The words a coding names a thing by, its `originalText` before its `displayName`, and the
    /// step to what holds them: none for the text of a value of type `ST`.
    pub(crate) fn thing_in(
        self,
        coding: &Value,
        anchors: Option<&Anchors>,
    ) -> Option<(&'static str, String)> {
        self.things_in(coding, anchors).into_iter().next()
    }

    /// Each of the words that `thing_in` takes the first of.
    pub(crate) fn things_in(
        self,
        coding: &Value,
        anchors: Option<&Anchors>,
    ) -> Vec<(&'static str, String)> {
        items(member(coding, "originalText"))
            .iter()
            .flat_map(|text| words_in(text, anchors))
            .map(|words| ("/originalText", words))
            .chain(attribute(coding, "@displayName").map(|words| ("/@displayName", words)))
            .chain(string_of(coding).map(|words| ("", words)))
            .filter(|(_, words)| self.words(words) == Says::Thing)
            .map(|(member, words)| (member, on_one_line(words)))
            .collect()
    }

    /// The words that name a causative agent, its `displayName` before its `originalText`, and before
    /// those of a translation: none that say nothing or that none is known, and no number.
    pub(crate) fn agent_words(self, coding: &Value, anchors: Option<&Anchors>) -> Option<String> {
        attribute(coding, "@displayName")
            .into_iter()
            .chain(
                items(member(coding, "originalText"))
                    .iter()
                    .flat_map(|text| words_in(text, anchors)),
            )
            .find(|words| {
                words.chars().any(char::is_alphabetic)
                    && !matches!(self.words(words), Says::Nothing | Says::NoneKnown(_))
            })
            .map(on_one_line)
            .or_else(|| {
                each(coding, "translation").find_map(|(_, inner)| self.agent_words(inner, anchors))
            })
    }

    /// Whether a coding is a code that says none is known.
    pub(crate) fn says_none_known(self, coding: &Value) -> bool {
        matches!(self.code(coding), Some(Says::NoneKnown(_)))
    }

    /// Whether a coding is a code that names no thing.
    pub(crate) fn is_generic(self, coding: &Value) -> bool {
        self.code(coding).is_some()
    }
}

/// The text of a value of type `ST`.
pub(crate) fn string_of(value: &Value) -> Option<&str> {
    (type_of(value) == "ST")
        .then(|| said(value).next())
        .flatten()
}

/// The words of a text: the passages it references, and those written in it.
fn words_in<'a>(text: &'a Value, anchors: Option<&'a Anchors>) -> Vec<&'a str> {
    items(member(text, "reference"))
        .iter()
        .filter_map(|reference| attribute(reference, "@value"))
        .filter_map(|held| anchors?.passage(held))
        .chain(said(text))
        .collect()
}

struct Found<'a> {
    of: Of,
    anchors: Option<&'a Anchors>,
    systems: &'a CodeSystems,
    said: Vec<Said>,
}

impl Found<'_> {
    fn words(&mut self, words: &str, at: String, slot: Slot) {
        self.said.push(Said {
            says: self.of.words(words),
            slot,
            at,
            held: on_one_line(words),
            is_code: false,
            repeats: false,
            mute: false,
        });
    }

    /// The causative agents that the qualifiers of a coded element name.
    fn agents(&mut self, element: &Value, at: &str) {
        for (within, qualifier) in each(element, "qualifier").filter(|(_, one)| is_agent(one)) {
            self.said.push(Said {
                says: Says::Thing,
                slot: Slot::Qualifier,
                at: format!("{at}{within}"),
                held: held_of(qualifier).unwrap_or_default().to_owned(),
                is_code: true,
                repeats: false,
                mute: false,
            });
        }
    }

    /// A coded element. A code no reader can check whose words say nothing says nothing beside a type in
    /// the same element, which is the same concept in another code.
    fn element(&mut self, element: &Value, at: String, slot: Slot) {
        let first = self.said.len();
        self.coding(element, &at, slot);
        let typed = self.said[first..].iter().any(|one| one.says.is_type());
        for one in self.said[first..].iter_mut() {
            if one.mute && typed {
                one.says = Says::Nothing;
            }
        }
    }

    fn coding(&mut self, coding: &Value, at: &str, slot: Slot) {
        let first = self.said.len();
        let display = attribute(coding, "@displayName");
        if let Some(words) = display {
            self.words(words, format!("{at}/@displayName"), slot);
        }
        for (within, text) in each(coding, "originalText") {
            for words in words_in(text, self.anchors) {
                self.words(words, format!("{at}{within}"), slot);
            }
        }
        if let Some(words) = string_of(coding) {
            self.words(words, at.to_owned(), slot);
        }
        let worded = self.said[first..]
            .iter()
            .any(|one| one.says != Says::Nothing);
        if let Some((says, mute)) = self.code(coding, worded) {
            if display.is_some() && matches!(says, Says::NoneKnown(_)) {
                self.said[first].repeats = true;
            }
            self.said.push(Said {
                says,
                slot,
                at: format!("{at}/@code"),
                held: attribute(coding, "@code").unwrap_or_default().to_owned(),
                is_code: true,
                repeats: false,
                mute,
            });
        }
        for (within, translation) in each(coding, "translation") {
            self.coding(translation, &format!("{at}{within}"), slot);
        }
    }

    /// What a coding's code says, and whether it is mute; nothing where it states none, or only why
    /// there is none. A code in a system with no IRI form for its codes is what its words say. Where
    /// they say nothing it is a type, where ActCode has it as one of allergy, else a thing.
    fn code(&self, coding: &Value, worded: bool) -> Option<(Says, bool)> {
        if !is_stated_code(coding) {
            return None;
        }
        if let Some(says) = self.of.code(coding) {
            return Some((says, false));
        }
        let intolerance = key_in(coding, ACT_CODE).and_then(|key| {
            let mut types = INTOLERANCE_TYPES.iter();
            let found = types.find(|(code, _)| code.eq_ignore_ascii_case(&key));
            found.map(|(_, says)| *says)
        });
        if let Some(says) = intolerance.filter(|_| self.of == Of::Allergy && !worded) {
            return Some((says, false));
        }
        let system = attribute(coding, "@codeSystem").unwrap_or_default();
        let code = attribute(coding, "@code").unwrap_or_default();
        // No code of SNOMED CT has a letter.
        let is_read = key_in(coding, SNOMED_CT)
            .is_none_or(|key| key.bytes().all(|byte| byte.is_ascii_digit()));
        match read(self.systems, system, code).filter(|_| is_read) {
            Some(Read::AbsentReason(_) | Read::NotListed(_)) => None,
            Some(Read::Carried(_, true)) => Some((Says::Thing, false)),
            _ if worded => None,
            _ => Some((Says::Thing, true)),
        }
    }
}

/// Every code and text of a statement, and what they come to.
pub(crate) struct Stated {
    pub(crate) all: Vec<Said>,
    /// Whether a code or words of it say that none is known. Its own text alone says so only of a
    /// denied statement: a line of a row can be of something else ("Reaction: none").
    pub(crate) none_known: bool,
}

impl Stated {
    pub(crate) fn of(
        of: Of,
        statement: &Value,
        denied: bool,
        anchors: Option<&Anchors>,
        systems: &CodeSystems,
    ) -> Stated {
        let mut all = of.said(statement, anchors, systems);
        let none_known = all.iter().any(|one| {
            matches!(one.says, Says::NoneKnown(_)) && (denied || one.slot != Slot::Text)
        });
        // What a statement's own text says beside a name is carried as its narrative.
        if !none_known && !denied {
            all.retain(|one| one.slot != Slot::Text);
        }
        Stated { all, none_known }
    }

    pub(crate) fn things(&self) -> impl Iterator<Item = &Said> {
        self.all.iter().filter(|one| one.says == Says::Thing)
    }

    /// The codes of none known of each kind that a type of it names.
    pub(crate) fn kinds(&self) -> Vec<String> {
        let kind = |one: &Said| match one.says {
            Says::Kind(code) => Some(code.to_owned()),
            _ => None,
        };
        let mut kinds: Vec<String> = self.all.iter().filter_map(kind).collect();
        kinds.sort();
        kinds.dedup();
        kinds
    }

    /// The first code that says none is known.
    pub(crate) fn none_known_code(&self) -> Option<&Said> {
        self.all
            .iter()
            .find(|one| one.is_code && matches!(one.says, Says::NoneKnown(_)))
    }

    /// The words that except a thing from none known, where any do: what follows may be so, and what a
    /// denied statement of them says is absent cannot be told.
    pub(crate) fn exception(&self, of: Of) -> Option<String> {
        self.things()
            .find(|one| !one.is_code && of.excepts(&one.held))
            .map(|one| one.held.clone())
    }

    /// Whether its own text names a thing.
    pub(crate) fn text_names(&self) -> bool {
        self.things().any(|one| one.slot == Slot::Text)
    }
}

/// A statement's own text, on one line.
pub(crate) fn text_of(statement: &Value, anchors: Option<&Anchors>) -> Option<String> {
    own_text_in(member(statement, "text")?, anchors).map(|text| on_one_line(&text))
}

#[cfg(test)]
mod tests {
    use super::{Of, Says, NO_CURRENT_PROBLEMS, NO_KNOWN_ALLERGY};

    #[test]
    fn ordinary_wordings_of_none_known_are_read_whatever_their_space_case_or_full_stop() {
        for words in [
            "No Known Allergies.",
            "no  known\u{a0}allergies",
            " NKA ",
            "None",
        ] {
            let says = Of::Allergy.words(words);
            let Says::NoneKnown(code) = says else {
                panic!("{words}: {says:?}");
            };
            assert!(super::is_general(code), "{words}");
        }
        assert_eq!(
            Of::Allergy.words("NKDA (No Known Drug Allergies)"),
            Says::NoneKnown("409137002")
        );
        for words in ["No known active problems", "No problems on file", "None"] {
            assert_eq!(
                Of::Problem.words(words),
                Says::NoneKnown(NO_CURRENT_PROBLEMS),
                "{words}"
            );
        }
        assert_eq!(
            Of::Allergy.words("No known allergy"),
            Says::NoneKnown(NO_KNOWN_ALLERGY)
        );
    }

    #[test]
    fn words_that_are_not_listed_whole_name_a_thing() {
        for words in [
            "No known allergies except penicillin",
            "No known allergies to penicillin",
            "No known allergies (penicillin)",
            "No known problems",
            "Penicillin",
        ] {
            assert_eq!(Of::Allergy.words(words), Says::Thing, "{words}");
        }
        assert_eq!(Of::Problem.words("No known allergies"), Says::Thing);
        for words in ["Not on File", "Unknown", "--", ""] {
            assert_eq!(Of::Allergy.words(words), Says::Nothing, "{words}");
        }
    }

    #[test]
    fn only_words_that_are_wholly_a_denial_of_one_allergy_deny_what_they_name() {
        for words in [
            "No known penicillin allergy",
            "No known sulfa allergies.",
            "NO penicillin allergy",
            "Denies penicillin allergy",
            "No lactose intolerance",
        ] {
            assert!(super::denies(words), "{words}");
        }
        for words in [
            "No penicillin - anaphylaxis",
            "Not to be given penicillin: anaphylaxis",
            "No known penicillin allergy, but amoxicillin caused hives",
            "No known penicillin allergy, but amoxicillin causes an allergy",
            "No known penicillin allergy but amoxicillin allergy",
            "No known penicillin allergy except amoxicillin allergy",
            "No penicillin: allergy",
            "No penicillin (allergy)",
            "No penicillin. Allergy",
            "No penicillin due to allergy",
            "No penicillin severe allergy",
            "No severe allergy",
            "No longer allergy",
            "No known allergy",
            "No known penicillin allergy*",
            "No alergico a penicilina",
            "Not allergic to penicillin",
            "Patient has no known penicillin allergy",
            "No Doz",
            "No-see-um bite",
            "Penicillin allergy",
            "Penicillin",
            "No",
            "",
        ] {
            assert!(!super::denies(words), "{words}");
        }
    }

    #[test]
    fn only_words_that_are_wholly_a_denial_of_a_name_deny_what_it_names() {
        let diabetes = "Diabetes mellitus type 2 (disorder)";
        for (words, name) in [
            ("No Diabetes (ruled out)", diabetes),
            ("NO  diabetes mellitus.", diabetes),
            ("Denies diabetes", diabetes),
            ("No known diabetes", diabetes),
            ("No history of diabetes", diabetes),
            ("No evidence of heart failure", "Congestive heart failure"),
        ] {
            assert!(super::denies_what(words, name), "{words}");
        }
        for (words, name) in [
            ("No diabetes, but prediabetes", diabetes),
            ("No diabetes - prediabetes", diabetes),
            ("No diabetes (ruled out) prediabetes", diabetes),
            ("No diabetes*", diabetes),
            ("No family history of diabetes", diabetes),
            ("No longer diabetes", diabetes),
            ("No recurrence", "Breast cancer"),
            ("No severe asthma", "Asthma"),
            ("No asthma", diabetes),
            ("No Diabetes", "No diabetes mellitus"),
            ("No complication", "Diabetes mellitus without complication"),
            ("No diabetes", "Diabetes mellitus excluded (situation)"),
            ("No diabetes", "Diabetes mellitus absent"),
            ("No diabetes", "Diabetes mellitus not present"),
            ("No diabetes", "Family history of diabetes"),
            ("No leukemia", "Leukemia in remission"),
            ("No remission", "Leukemia in remission"),
            ("Not diabetes", diabetes),
            ("Diabetes", diabetes),
            ("Nodular diabetes", diabetes),
            ("No (ruled out)", diabetes),
            ("No", diabetes),
            ("", diabetes),
            ("No Diabetes", ""),
        ] {
            assert!(!super::denies_what(words, name), "{words}");
        }
    }

    #[test]
    fn denials_are_passed_over_only_where_the_name_left_holds_what_each_denies() {
        let passed = |names: &[&'static str]| {
            let denials = names.iter().copied().filter(|one| one.starts_with("No "));
            super::passed_over(
                denials.collect(),
                |one: &&str, name| super::denies_what(one, name),
                |passed| {
                    let left = names.iter().find(|one| !passed.contains(one));
                    left.map(|one| one.to_string())
                },
            )
        };
        assert_eq!(passed(&["No asthma", "Asthma"]), ["No asthma"]);
        assert_eq!(passed(&["No asthma"]), ["No asthma"]);
        for names in [
            ["No left breast cancer", "No breast cancer", "Breast cancer"],
            ["No asthma", "Hypertension", "Asthma"],
        ] {
            assert!(passed(&names).is_empty(), "{names:?}");
        }
    }

    #[test]
    fn only_a_phrase_of_none_known_has_an_exception() {
        for words in [
            "NKA except penicillin",
            "Allergies: NKA except latex",
            "No known allergies (other than penicillin)",
            "No known allergies with the exception of penicillin",
        ] {
            assert!(Of::Allergy.excepts(words), "{words}");
        }
        for words in [
            "No known penicillin allergy",
            "Penicillins, other than amoxicillin",
            "Not allergic, tolerated all except high dose",
            "Exceptional pain",
        ] {
            assert!(!Of::Allergy.excepts(words), "{words}");
        }
        assert!(Of::Problem.excepts("No known problems except diabetes"));
    }
}
