//! The clinical statements of a document's sections that are records, and what tells one with
//! no id from the others.

use crate::category::{class_of, Class};
use crate::coded::{system_key, writes_name};
use crate::condition::says_none_known;
use crate::naming::attribute;
use crate::narrative::Anchors;
use crate::specimen::Specimens;
use crate::SPACE;
use cascade_convert::rules::{items, member};
use cascade_convert::{xml, CodeSystems, Table};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::{BTreeSet, HashMap};

pub(crate) const PROBLEM_STATUS: &str = "2.16.840.1.113883.10.20.22.4.6";

/// A statement of a section that is a record.
pub(crate) struct Statement<'d> {
    /// The statement's kind, as its table's `from` names it.
    pub(crate) kind: String,
    /// From the document element to the statement.
    pub(crate) step: String,
    pub(crate) element: &'d Value,
    /// How a note is told; none for a statement of any other kind.
    pub(crate) note: Option<NoteOf>,
    pub(crate) around: Around,
    /// Whether a result is a laboratory's.
    pub(crate) class: Class,
    /// What tells it from another of its kind, where its table's `key` cannot say.
    pub(crate) told: Option<Vec<String>>,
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
    pub(crate) specimens: Specimens,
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

const ACT_CODE: &str = "2.16.840.1.113883.5.6";

/// Whether an act is a concern act: one stating one of `templates`, or the code CONC of ActCode.
pub(crate) fn is_concern(act: &Value, templates: &[&str]) -> bool {
    templates.iter().any(|template| has_template(act, template))
        || items(member(act, "code")).iter().any(|code| {
            attribute(code, "@code") == Some("CONC")
                && attribute(code, "@codeSystem")
                    .is_some_and(|system| system_key(system) == ACT_CODE)
        })
}

/// Whether a statement is one its entry negates that names nothing the record would write: a
/// problem whose values name no condition and do not say none is known, or an observation whose
/// `code` names no test, whatever its `value`. It is no record: `statedAbsent` on one would
/// state an absence of nothing, and without it the record would read as present. A negated
/// allergy that names nothing says none is known.
pub(crate) fn names_nothing(
    statement: &Statement,
    anchors: &Anchors,
    systems: &CodeSystems,
) -> bool {
    let element = statement.element;
    let named = |name: &'static str| {
        each(element, name).any(|(_, held)| writes_name(held, anchors, systems))
    };
    attribute(element, "@negationInd") == Some("true")
        && match statement.kind.as_str() {
            "problem" => !says_none_known(element) && !named("value"),
            "result" | "vital-sign" | "social-history" => !named("code"),
            _ => false,
        }
}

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

/// What a table's `from` may say beside the template in its `when`, under `with`.
const CONDITIONS: [&str; 4] = ["holder", "section", "not", "mood"];

/// Why a table's `from` or `key` cannot be read, where it cannot.
pub(crate) fn refused(table: &Table) -> Option<String> {
    let unknown = table
        .with
        .keys()
        .find(|name| !CONDITIONS.contains(&name.as_str()));
    if let Some(name) = unknown {
        return Some(format!("{}: `from` takes no `{name}`", table.kind));
    }
    table
        .key
        .iter()
        .find(|line| field(line).is_none())
        .map(|line| format!("{}: `{line}` is no field of a key", table.kind))
}

/// The statements of a document that are records: for each entry of each section of the
/// structured body, the elements each table's `from` tells, in the tables' order.
///
/// A table's `at` is the path from the entry to its statements, and its `when` the template a
/// statement states. Under `with`: `holder` is a template the element directly in the entry
/// states, where the statement is under it; `section` lists the templates one of which the
/// section states; `not` lists templates the statement does not state; `mood` lists the moods
/// it is in. A statement the source negates is a record like any other: its rules read the negation.
pub(crate) fn found<'d>(document: &'d Value, tables: &[Table]) -> Vec<Statement<'d>> {
    let mut found: Vec<Statement> = Vec::new();
    let sections = ["component", "structuredBody", "component", "section"];
    for (section_step, section) in along(document, &sections) {
        for (entry_step, entry) in each_named(section, "entry") {
            let entry_step = format!("{section_step}{entry_step}");
            for table in tables {
                let (Some(kind), Some(at), Some(template)) =
                    (&table.source_type, &table.at, &table.when)
                else {
                    continue;
                };
                let said = |name: &str| table.with.get(name).map(String::as_str);
                let lists = |listed: &str, held: Option<&str>| {
                    held.is_some_and(|held| listed.split(' ').any(|one| one == held))
                };
                let in_section = said("section")
                    .is_none_or(|roots| roots.split(' ').any(|root| has_template(section, root)));
                if !in_section {
                    continue;
                }
                let names: Vec<&str> = at.split('/').collect();
                for (holder_step, holder) in each_named(entry, names[0]) {
                    let in_holder = said("holder").is_none_or(|root| has_template(holder, root));
                    for (step, element) in along(holder, &names[1..]) {
                        let matched = in_holder
                            && has_template(element, template)
                            && said("not").is_none_or(|roots| {
                                !roots.split(' ').any(|root| has_template(element, root))
                            })
                            && said("mood")
                                .is_none_or(|moods| lists(moods, attribute(element, "@moodCode")));
                        if !matched {
                            continue;
                        }
                        let first_of_entry =
                            !found.iter().any(|other| other.around.entry == entry_step);
                        let within_act = names.len() > 1 && names[0] == "act";
                        found.push(Statement {
                            kind: kind.clone(),
                            step: format!("{entry_step}{holder_step}{step}"),
                            element,
                            note: (kind == "note").then_some(NoteOf::Activity),
                            around: Around {
                                section: section_step.clone(),
                                entry: entry_step.clone(),
                                act: within_act.then(|| format!("{entry_step}{holder_step}")),
                                first_of_entry,
                            },
                            class: if kind == "result" {
                                let organizer = (names[0] == "organizer").then_some(holder);
                                class_of(element, organizer)
                            } else {
                                Class::default()
                            },
                            told: None,
                        });
                    }
                }
            }
        }
    }
    found
}

/// Each child of a name, with its step from its parent.
fn each_named<'d>(parent: &'d Value, name: &str) -> Vec<(String, &'d Value)> {
    along(parent, &[name])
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
    template: &'d str,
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

/// A field of a key as a table writes it, `name=path`: its name, the names of the elements
/// down to the one that holds it, and what it is there, an attribute or `text()`. None where
/// the line is not written so. An attribute may carry a condition, `@negationInd=true` (the field
/// is held only where it is `true`) or `@moodCode!=EVN` (only where it is not `EVN`).
fn field(line: &str) -> Option<(&str, Vec<&str>, &str)> {
    let (name, path) = line.split_once('=')?;
    let mut steps: Vec<&str> = path.split('/').collect();
    let last = steps.pop()?;
    let read = ["text()", "passage()", "whole()"].contains(&last) || last.starts_with('@');
    (!name.is_empty() && read).then_some((name, steps, last))
}

/// Adds the fields a table's `key` names that an element holds, each as `name=value`.
fn keyed(element: &Value, lines: &[String], anchors: &Anchors, fields: &mut Vec<String>) {
    for (name, steps, last) in lines.iter().filter_map(|line| field(line)) {
        let mut reached = vec![element];
        for step in steps {
            let (child, template) = match step.split_once('[') {
                Some((child, template)) => (child, Some(template.trim_end_matches(']'))),
                None => (step, None),
            };
            reached = reached
                .into_iter()
                .flat_map(|parent| items(member(parent, child)))
                .filter(|held| template.is_none_or(|root| has_template(held, root)))
                .collect();
        }
        // An attribute may be followed by `=value` or `!=value`: the field is then held only
        // where the attribute is, or is not, that value.
        let (attribute_name, only) = match last.split_once("!=") {
            Some((name, other)) => (name, Some((false, other))),
            None => match last.split_once('=') {
                Some((name, same)) => (name, Some((true, same))),
                None => (last, None),
            },
        };
        for held in reached {
            if last == "whole()" {
                fields.extend(members(held).map(|all| format!("{name}={all}")));
                let passages = descendants("", held)
                    .into_iter()
                    .filter(|(name, _)| *name == "reference")
                    .filter_map(|(_, reference)| attribute(reference, "@value"))
                    .filter_map(|written| anchors.passage(written));
                fields.extend(passages.map(|text| format!("{name}={text}")));
            } else if last == "text()" {
                fields.extend(said(held).map(|text| format!("{name}={text}")));
            } else if last == "passage()" {
                let passages = items(member(held, "reference"))
                    .iter()
                    .filter_map(|reference| attribute(reference, "@value"))
                    .filter_map(|written| anchors.passage(written));
                fields.extend(passages.map(|text| format!("{name}={text}")));
            } else if let Some(value) = attribute(held, attribute_name) {
                if only.is_none_or(|(is, listed)| (value == listed) == is) {
                    fields.push(format!("{name}={value}"));
                }
            }
        }
    }
}

/// What tells a statement with no id from the others of its kind: the fields its table's `key`
/// names and those the table of every kind does. Values listed in another order, or stated
/// twice, give one key.
///
/// A section that is a note is told by its code and code system and its kept text, so the same
/// section sent again in a later document is the same note, and one whose kept text has
/// changed is another. An unstructured document's body is told by its document's code, code
/// system and time.
pub(crate) fn key(
    statement: &Statement,
    document: &Value,
    kept: Option<&str>,
    of_every_kind: &[String],
    of_its_kind: &[String],
    anchors: &Anchors,
) -> Option<String> {
    if let Some(told) = &statement.told {
        return fingerprint(told.iter().cloned());
    }
    let mut fields = Vec::new();
    let code = [
        "code=code/@code".to_owned(),
        "codeSystem=code/@codeSystem".to_owned(),
    ];
    match statement.note {
        Some(NoteOf::Section) => keyed(statement.element, &code, anchors, &mut fields),
        Some(NoteOf::Body) => {
            keyed(document, &code, anchors, &mut fields);
            keyed(
                document,
                &["effectiveTime=effectiveTime/@value".to_owned()],
                anchors,
                &mut fields,
            );
        }
        _ => {
            keyed(statement.element, of_every_kind, anchors, &mut fields);
            keyed(statement.element, of_its_kind, anchors, &mut fields);
            return fingerprint(fields);
        }
    }
    fields.extend(kept.map(|kept| format!("text={kept}")));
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
