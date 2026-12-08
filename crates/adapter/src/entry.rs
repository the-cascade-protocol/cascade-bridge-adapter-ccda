//! The clinical statements of a document's sections that are records, and what tells one with
//! no id from the others.

use crate::naming::attribute;
use crate::SPACE;
use cascade_convert::rules::{items, member};
use cascade_convert::xml;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::{BTreeSet, HashMap};

const PROBLEM_CONCERN: &str = "2.16.840.1.113883.10.20.22.4.3";
const PROBLEM: &str = "2.16.840.1.113883.10.20.22.4.4";
const ALLERGY: &str = "2.16.840.1.113883.10.20.22.4.7";
const PROCEDURE: &str = "2.16.840.1.113883.10.20.22.4.14";
const NOTE: &str = "2.16.840.1.113883.10.20.22.4.202";
const IMMUNIZATION: &str = "2.16.840.1.113883.10.20.22.4.52";
const MEDICATION: &str = "2.16.840.1.113883.10.20.22.4.16";
const RESULT_ORGANIZER: &str = "2.16.840.1.113883.10.20.22.4.1";
const RESULT: &str = "2.16.840.1.113883.10.20.22.4.2";
/// The templates of a Results section: with entries optional, and required.
const RESULTS: [&str; 2] = [
    "2.16.840.1.113883.10.20.22.2.3",
    "2.16.840.1.113883.10.20.22.2.3.1",
];
/// The templates of a Medications section: with entries optional, and required.
const MEDICATIONS: [&str; 2] = [
    "2.16.840.1.113883.10.20.22.2.1",
    "2.16.840.1.113883.10.20.22.2.1.1",
];
/// From a substance administration to the code of what was given.
pub(crate) const MATERIAL_CODE: [&str; 4] = [
    "consumable",
    "manufacturedProduct",
    "manufacturedMaterial",
    "code",
];
pub(crate) const PROBLEM_STATUS: &str = "2.16.840.1.113883.10.20.22.4.6";

/// A statement of a section that is a record.
pub(crate) struct Statement<'d> {
    /// The statement's kind, as its table's `from` names it.
    pub(crate) kind: &'static str,
    /// From the document element to the statement.
    pub(crate) step: String,
    pub(crate) element: &'d Value,
    /// How a note is told; none for a statement of any other kind.
    pub(crate) note: Option<NoteOf>,
    pub(crate) around: Around,
}

/// Where a statement stands, each a step from the document element.
#[derive(Clone)]
pub(crate) struct Around {
    pub(crate) section: String,
    pub(crate) entry: String,
    /// The act that holds the statement, where one does.
    pub(crate) act: Option<String>,
    /// Whether the statement is the first of its entry that is a record.
    pub(crate) first_of_entry: bool,
}

/// How a patient or a statement came to be named as it is.
pub(crate) struct HowNamed {
    /// Its kind, as its table calls it.
    pub(crate) kind: String,
    /// Its id, where another of the document states the same id with other content.
    pub(crate) repeated: Option<String>,
}

/// Where each statement that is a record stands, by its step. The statements' rules ask it.
#[derive(Default)]
pub(crate) struct Statements {
    pub(crate) around: HashMap<String, Around>,
    /// The record of the document's patient, where it has one patient and no more.
    pub(crate) patient: Option<String>,
    /// How many patients the document is about.
    pub(crate) patients: usize,
    /// Whether the document states the custodian's scope and the patient's.
    pub(crate) in_scope: bool,
    /// How each patient and statement was named, by its step.
    pub(crate) named: HashMap<String, HowNamed>,
    /// The record of each statement, by its step.
    pub(crate) records: HashMap<String, String>,
    /// How each note is told, by its step.
    pub(crate) notes: HashMap<String, NoteOf>,
    /// The kept text of each section that is a note, by its step.
    pub(crate) kept: HashMap<String, String>,
    /// What stands beside every record, and the step of the record that reports it: the
    /// document's first.
    pub(crate) beside: Vec<crate::section::Beside>,
    pub(crate) first: Option<String>,
}

/// How a note is told.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum NoteOf {
    /// A Note Activity, an entry's own act.
    Activity,
    /// A section, by the text of it no statement references.
    Section,
    /// The body of an unstructured document.
    Body,
}

/// The id a statement is named by: its own first id; for an unstructured document's body, its
/// document's `setId`, which an amended document keeps, else, where the document states no
/// `setId` with a root, the document's id.
pub(crate) fn id_of(statement: &Statement, document: &Value) -> Option<crate::naming::Id> {
    if statement.note != Some(NoteOf::Body) {
        return crate::naming::identifier(statement.element);
    }
    let sets = items(member(document, "setId"));
    sets.iter()
        .find_map(crate::naming::identifier_of)
        .or_else(|| {
            let rooted = sets.iter().any(|set| attribute(set, "@root").is_some());
            crate::naming::identifier(document).filter(|_| !rooted)
        })
}

/// Whether an element states a template.
pub(crate) fn has_template(element: &Value, root: &str) -> bool {
    items(member(element, "templateId"))
        .iter()
        .any(|template| attribute(template, "@root") == Some(root))
}

/// Each child of a name, with its step from its parent.
pub(crate) fn each<'d>(
    parent: &'d Value,
    name: &'static str,
) -> impl Iterator<Item = (String, &'d Value)> {
    items(member(parent, name))
        .iter()
        .enumerate()
        .map(move |(at, child)| (format!("/{name}/{at}"), child))
}

/// The elements a path of names leads to from an element, each with its step from it.
pub(crate) fn along<'d, N: AsRef<str>>(element: &'d Value, path: &[N]) -> Vec<(String, &'d Value)> {
    let mut reached = vec![(String::new(), element)];
    for name in path {
        let name = name.as_ref();
        reached = reached
            .into_iter()
            .flat_map(|(step, parent)| {
                items(member(parent, name))
                    .iter()
                    .enumerate()
                    .map(move |(at, child)| (format!("{step}/{name}/{at}"), child))
            })
            .collect();
    }
    reached
}

/// The statements of a document that are records, in document order.
///
/// A statement is read in an entry of a section of the structured body. A problem is an
/// observation with the Problem Observation template, in an act with the Problem Concern Act
/// template, and an allergy an observation with the Allergy Intolerance Observation template in
/// any act: under an `entryRelationship` of the act, or directly in it. A procedure is a
/// `procedure` with the Procedure Activity Procedure template, and an immunization a
/// `substanceAdministration` with the Immunization Activity template, directly in the entry,
/// and a note an `act` with the Note Activity template there.
///
/// A medication is a `substanceAdministration` with the Medication Activity template directly
/// in an entry of a Medications section, in a mood a medication can be listed in, `INT` or
/// `EVN`, and not negated: a medication not taken is no entry on a list of what a person takes.
///
/// A report is an `organizer` with the Result Organizer template directly in an entry of a
/// Results section, and a result an observation with the Result Observation template in a
/// `component` of it.
pub(crate) fn found(document: &Value) -> Vec<Statement<'_>> {
    let mut found = Vec::new();
    let sections = ["component", "structuredBody", "component", "section"];
    for (section_step, section) in along(document, &sections) {
        let results = RESULTS.iter().any(|root| has_template(section, root));
        let listed = MEDICATIONS.iter().any(|root| has_template(section, root));
        for (entry_step, entry) in each(section, "entry") {
            let entry_step = format!("{section_step}{entry_step}");
            let within = Entry {
                section: &section_step,
                step: &entry_step,
            };
            in_entry(entry, &within, &mut found);
            for (organizer_step, organizer) in each(entry, "organizer") {
                if !results || !has_template(organizer, RESULT_ORGANIZER) {
                    continue;
                }
                within.hold(&mut found, "report", &organizer_step, organizer, None);
                for (step, observation) in along(organizer, &["component", "observation"]) {
                    if has_template(observation, RESULT) {
                        let step = format!("{organizer_step}{step}");
                        within.hold(&mut found, "result", &step, observation, None);
                    }
                }
            }
            for (step, element) in each(entry, "substanceAdministration") {
                if listed
                    && has_template(element, MEDICATION)
                    && !has_template(element, IMMUNIZATION)
                    && matches!(attribute(element, "@moodCode"), Some("INT" | "EVN"))
                    && attribute(element, "@negationInd") != Some("true")
                {
                    within.hold(&mut found, "medication", &step, element, None);
                }
            }
        }
    }
    found
}

/// An entry: where it and its section stand, each a step from the document element.
struct Entry<'a> {
    section: &'a str,
    step: &'a str,
}

impl Entry<'_> {
    /// Adds a statement of the entry, at `step` from it and in the act at `act` where one holds
    /// it. It is the first of its entry where none found before it is of that entry.
    fn hold<'d>(
        &self,
        found: &mut Vec<Statement<'d>>,
        kind: &'static str,
        step: &str,
        element: &'d Value,
        act: Option<&str>,
    ) {
        let first_of_entry = !found.iter().any(|other| other.around.entry == self.step);
        found.push(Statement {
            kind,
            step: format!("{}{step}", self.step),
            element,
            note: (kind == "note").then_some(NoteOf::Activity),
            around: Around {
                section: self.section.to_owned(),
                entry: self.step.to_owned(),
                act: act.map(|act| format!("{}{act}", self.step)),
                first_of_entry,
            },
        });
    }
}

fn in_entry<'d>(entry: &'d Value, within: &Entry, found: &mut Vec<Statement<'d>>) {
    let direct = [
        ("procedure", PROCEDURE, "procedure"),
        ("act", NOTE, "note"),
        ("substanceAdministration", IMMUNIZATION, "immunization"),
    ];
    for (name, template, kind) in direct {
        for (step, element) in each(entry, name) {
            if has_template(element, template) {
                within.hold(found, kind, &step, element, None);
            }
        }
    }
    for (act_step, act) in each(entry, "act") {
        let nested = along(act, &["entryRelationship", "observation"]);
        for (step, observation) in nested.into_iter().chain(each(act, "observation")) {
            let kind = if has_template(observation, ALLERGY) {
                "allergy"
            } else if has_template(observation, PROBLEM) && has_template(act, PROBLEM_CONCERN) {
                "problem"
            } else {
                continue;
            };
            let step = format!("{act_step}{step}");
            within.hold(found, kind, &step, observation, Some(&act_step));
        }
    }
}

/// Every element at or under an element, the element first and under `name`, each with its
/// name.
pub(crate) fn descendants<'d>(name: &'d str, element: &'d Value) -> Vec<(&'d str, &'d Value)> {
    fn walk<'d>(name: &'d str, element: &'d Value, found: &mut Vec<(&'d str, &'d Value)>) {
        let Some(inside) = element.as_object() else {
            return;
        };
        found.push((name, element));
        for (member, value) in inside {
            if !member.starts_with(['@', '#']) {
                for child in items(Some(value)) {
                    walk(member, child, found);
                }
            }
        }
    }
    let mut found = Vec::new();
    walk(name, element, &mut found);
    found
}

/// Some texts as one number, whatever their order and however often each is stated: the sum of
/// the first 48 bits of each distinct text's SHA-256. No text gives none.
pub(crate) fn fingerprint(texts: impl IntoIterator<Item = String>) -> Option<String> {
    let distinct: BTreeSet<String> = texts.into_iter().collect();
    if distinct.is_empty() {
        return None;
    }
    let sum: u64 = distinct
        .iter()
        .map(|text| {
            let digest = Sha256::digest(text.as_bytes());
            digest[..6]
                .iter()
                .fold(0u64, |sum, octet| (sum << 8) | u64::from(*octet))
        })
        .sum();
    Some(sum.to_string())
}

/// The runs of text directly inside an element that hold more than white space.
pub(crate) fn said(element: &Value) -> impl Iterator<Item = &str> {
    xml::runs(element)
        .into_iter()
        .filter(|run| !run.trim_matches(SPACE).is_empty())
}

/// The value codes of the status observations a statement holds: each `value` with a code, of
/// each observation with `template` under an `entryRelationship` of the statement, with its
/// step from the statement.
pub(crate) fn status_values<'d>(
    statement: &'d Value,
    template: &'static str,
) -> impl Iterator<Item = (String, &'d Value)> {
    each(statement, "entryRelationship").flat_map(move |(relationship_step, relationship)| {
        each(relationship, "observation")
            .filter(move |(_, observation)| has_template(observation, template))
            .flat_map(move |(observation_step, observation)| {
                let relationship_step = relationship_step.clone();
                each(observation, "value").map(move |(value_step, value)| {
                    (
                        format!("{relationship_step}{observation_step}{value_step}"),
                        value,
                    )
                })
            })
    })
}

/// What every entry's key holds: each effectiveTime's value, low and high, and its statusCode.
fn times_and_status(statement: &Value, fields: &mut Vec<String>) {
    for time in items(member(statement, "effectiveTime")) {
        if let Some(value) = attribute(time, "@value") {
            fields.push(format!("effectiveTime={value}"));
        }
        for bound in ["low", "high"] {
            for held in items(member(time, bound)) {
                if let Some(value) = attribute(held, "@value") {
                    fields.push(format!("effectiveTime{bound}={value}"));
                }
            }
        }
    }
    for status in items(member(statement, "statusCode")) {
        if let Some(code) = attribute(status, "@code") {
            fields.push(format!("statusCode={code}"));
        }
    }
}

/// What tells a statement with no id from the others of its kind. Values listed in another
/// order, or stated twice, give one key.
///
/// For every kind, its effectiveTime and statusCode. For a problem, also its value's code, code
/// system and original text, its negationInd, and the value of its Problem Status Observation.
/// For a procedure, also its code's code, code system and original text, and its negationInd.
/// For an immunization, the same of the code of what was given, and its lot number. For a
/// medication, also its mood, its drug's code and code system, and the drug's name. For a
/// result, also its code and code system, and each value's value, unit, code and text. For a
/// report and a Note Activity, also its code and code system, its translations', and each
/// time an author states.
///
/// A section that is a note is told by its code and code system and its kept text, so the same
/// section sent again in a later document is the same note, and one whose kept text has
/// changed is another. An unstructured document's body is told by its document's code, code
/// system and time.
/// For an allergy, also its allergen's code, code system and name, its value's code, and the
/// value of its Allergy Status Observation.
pub(crate) fn key(statement: &Statement, document: &Value, kept: Option<&str>) -> Option<String> {
    let element = statement.element;
    let mut fields = Vec::new();
    let told = statement.note;
    if let Some(NoteOf::Section | NoteOf::Body) = told {
        let coded = match told {
            Some(NoteOf::Body) => document,
            _ => element,
        };
        for code in items(member(coded, "code")) {
            for (name, attribute_name) in [("code", "@code"), ("codeSystem", "@codeSystem")] {
                if let Some(held) = attribute(code, attribute_name) {
                    fields.push(format!("{name}={held}"));
                }
            }
        }
        if let Some(NoteOf::Body) = told {
            for time in items(member(document, "effectiveTime")) {
                if let Some(value) = attribute(time, "@value") {
                    fields.push(format!("effectiveTime={value}"));
                }
            }
        }
        fields.extend(kept.map(|kept| format!("text={kept}")));
        return fingerprint(fields);
    }
    times_and_status(element, &mut fields);
    if statement.kind == "allergy" {
        let entities = items(member(element, "participant"))
            .iter()
            .flat_map(|participant| items(member(participant, "participantRole")))
            .flat_map(|role| items(member(role, "playingEntity")));
        for entity in entities {
            for code in items(member(entity, "code")) {
                let named = [
                    ("allergenCode", "@code"),
                    ("allergenCodeSystem", "@codeSystem"),
                ];
                for (name, attribute_name) in named {
                    if let Some(held) = attribute(code, attribute_name) {
                        fields.push(format!("{name}={held}"));
                    }
                }
            }
            for name in items(member(entity, "name")) {
                fields.extend(said(name).map(|text| format!("allergenName={text}")));
            }
        }
        for value in items(member(element, "value")) {
            if let Some(code) = attribute(value, "@code") {
                fields.push(format!("type={code}"));
            }
        }
        for (_, value) in status_values(element, crate::allergy::ALLERGY_STATUS) {
            if let Some(code) = attribute(value, "@code") {
                fields.push(format!("status={code}"));
            }
        }
        return fingerprint(fields);
    }
    if statement.kind == "medication" {
        if let Some(mood) = attribute(element, "@moodCode") {
            fields.push(format!("mood={mood}"));
        }
        for (_, code) in along(element, &MATERIAL_CODE) {
            for (name, attribute_name) in [("drugCode", "@code"), ("drugCodeSystem", "@codeSystem")]
            {
                if let Some(held) = attribute(code, attribute_name) {
                    fields.push(format!("{name}={held}"));
                }
            }
        }
        let name = [MATERIAL_CODE[0], MATERIAL_CODE[1], MATERIAL_CODE[2], "name"];
        for (_, name) in along(element, &name) {
            fields.extend(said(name).map(|text| format!("drugName={text}")));
        }
        return fingerprint(fields);
    }
    if statement.kind == "report" || statement.kind == "note" {
        for code in items(member(element, "code")) {
            for (name, attribute_name) in [("code", "@code"), ("codeSystem", "@codeSystem")] {
                if let Some(held) = attribute(code, attribute_name) {
                    fields.push(format!("{name}={held}"));
                }
            }
            for translation in items(member(code, "translation")) {
                let named = [
                    ("translationCode", "@code"),
                    ("translationCodeSystem", "@codeSystem"),
                ];
                for (name, attribute_name) in named {
                    if let Some(held) = attribute(translation, attribute_name) {
                        fields.push(format!("{name}={held}"));
                    }
                }
            }
        }
        for (_, time) in along(element, &["author", "time"]) {
            if let Some(value) = attribute(time, "@value") {
                fields.push(format!("authorTime={value}"));
            }
        }
        return fingerprint(fields);
    }
    if statement.kind == "result" {
        for code in items(member(element, "code")) {
            for (name, attribute_name) in [("code", "@code"), ("codeSystem", "@codeSystem")] {
                if let Some(held) = attribute(code, attribute_name) {
                    fields.push(format!("{name}={held}"));
                }
            }
        }
        for value in items(member(element, "value")) {
            let named = [
                ("value", "@value"),
                ("unit", "@unit"),
                ("valueCode", "@code"),
            ];
            for (name, attribute_name) in named {
                if let Some(held) = attribute(value, attribute_name) {
                    fields.push(format!("{name}={held}"));
                }
            }
            fields.extend(said(value).map(|text| format!("valueText={text}")));
        }
        return fingerprint(fields);
    }
    let coded: &[&str] = match statement.kind {
        "procedure" => &["code"],
        "immunization" => &MATERIAL_CODE,
        _ => &["value"],
    };
    if statement.kind == "immunization" {
        let lot = [
            MATERIAL_CODE[0],
            MATERIAL_CODE[1],
            MATERIAL_CODE[2],
            "lotNumberText",
        ];
        for (_, lot) in along(element, &lot) {
            fields.extend(said(lot).map(|text| format!("lotNumberText={text}")));
        }
    }
    for (_, value) in along(element, coded) {
        for (name, attribute_name) in [("code", "@code"), ("codeSystem", "@codeSystem")] {
            if let Some(held) = attribute(value, attribute_name) {
                fields.push(format!("{name}={held}"));
            }
        }
        for original in items(member(value, "originalText")) {
            fields.extend(said(original).map(|text| format!("originalText={text}")));
        }
    }
    if let Some(negation) = attribute(element, "@negationInd") {
        fields.push(format!("negationInd={negation}"));
    }
    for (_, value) in status_values(element, PROBLEM_STATUS) {
        if let Some(code) = attribute(value, "@code") {
            fields.push(format!("status={code}"));
        }
    }
    fingerprint(fields)
}

/// Everything a statement holds, for one with no id whose key holds nothing: each attribute of
/// each element in it, by the element's name and its own, and each element's text, by the
/// element's name. Not an `ID`, nor a reference's value: they point into the narrative and move
/// when nothing else does. Members listed in another order give one number.
pub(crate) fn members(statement: &Value) -> Option<String> {
    let mut held = Vec::new();
    for (name, element) in descendants("", statement) {
        for (member, value) in element.as_object().into_iter().flatten() {
            match (member.as_str(), value) {
                ("@ID", _) => {}
                ("@value", _) if name == "reference" => {}
                ("#text", Value::String(text)) => held.push(format!("{name}={text}")),
                (_, Value::String(text)) => held.push(format!("{name}{member}={text}")),
                _ => {}
            }
        }
    }
    fingerprint(held)
}
