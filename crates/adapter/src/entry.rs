//! The clinical statements of a document's sections that are records, and what tells one with
//! no id from the others.

use crate::allergy::SEVERITY_WORDS;
use crate::category::{class_of, Class};
use crate::coded::{codings, is_name, system_key, writes_name};
use crate::condition;
use crate::family;
use crate::naming::{attribute, identifier_of, Id};
use crate::narrative::{lines as text_lines, on_one_line, Anchors};
use crate::part::denied;
use crate::participant;
use crate::specimen::Specimens;
use crate::SPACE;
use cascade_convert::rules::{items, member};
use cascade_convert::{xml, CodeSystems, Table};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::{BTreeSet, HashMap, HashSet};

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
    /// The steps reported as another person's.
    pub(crate) others: HashSet<String>,
    /// How many patients the document is about.
    pub(crate) patients: usize,
    /// Whether the document states the custodian's scope and the patient's.
    pub(crate) in_scope: bool,
    /// How each patient and statement was named, by its step.
    pub(crate) named: HashMap<String, HowNamed>,
    /// The record of each statement, by its step.
    pub(crate) records: HashMap<String, String>,
    /// The names in `records`.
    pub(crate) recorded: HashSet<String>,
    /// The step of the record that reads the header's visit, where the document has one.
    pub(crate) header_visit: Option<String>,
    /// The records of the visits, by each id their elements state.
    pub(crate) visits: HashMap<String, BTreeSet<String>>,
    /// The records of the visits that are planned.
    pub(crate) planned_visits: BTreeSet<String>,
    /// The custodian's scope and the patient's, where the document states both.
    pub(crate) scopes: Option<(crate::naming::Id, crate::naming::Id)>,
    /// The steps of the elements around a record that are read.
    pub(crate) read_around: Vec<String>,
    /// The records of the Problem Observations that are not negated, by each of their ids, and whether each is a
    /// condition.
    pub(crate) problems: HashMap<Id, Vec<(bool, String)>>,
    /// The steps of the dispenses that are one record, by the record's name.
    pub(crate) dispenses: HashMap<String, Vec<String>>,
    pub(crate) specimens: Specimens,
    /// What the evidence of each supporting observation that is no record names, by its step.
    pub(crate) linked: HashMap<String, crate::detail::Linked>,
    /// How each note is told, by its step.
    pub(crate) notes: HashMap<String, NoteOf>,
    /// The kept text of each section that is a note, by its step.
    pub(crate) kept: HashMap<String, crate::section::Kept>,
    /// What stands beside every record, and the step of the record that reports it: the
    /// document's first.
    pub(crate) beside: Vec<crate::section::Beside>,
    pub(crate) first: Option<String>,
}

impl Statements {
    /// The record of the visit an id names: the document's visit that states it, where one
    /// does, or, of a planned visit and another, the one that is `planned` as what names it is;
    /// else the record a visit with that id is named, unless the document gives the id's
    /// name to another record.
    pub(crate) fn visit_named(&self, id: &crate::naming::Id, planned: bool) -> Option<String> {
        if let Some(names) = self.visits.get(&id.written()) {
            if names.len() == 1 {
                return names.first().cloned();
            }
            let mut alike = names
                .iter()
                .filter(|name| self.planned_visits.contains(*name) == planned);
            return alike.next().filter(|_| alike.next().is_none()).cloned();
        }
        let (custodian, patient) = self.scopes.as_ref()?;
        let named = crate::naming::named(&crate::naming::Naming {
            document: "",
            selector: "",
            custodian: Some(custodian),
            patient: Some(patient),
            id: Some(id),
            repeated: false,
            told: None,
        });
        (!self.recorded.contains(&named.name)).then_some(named.name)
    }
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

/// Whether a statement is a problem a visit holds, in its Encounter Diagnosis.
///
/// The C-CDA companion guide has one id for "the same piece of information", so a problem of the problem list and a
/// visit's diagnosis with its id are one problem, and each record of the two has the identifier. They are two records
/// by choice: a record's newest version stands for the whole of it, and the visit's statement is not the whole. The
/// status is its Problem Concern Act's, which a visit's diagnosis does not have.
pub(crate) fn is_visits(statement: &Statement) -> bool {
    statement.kind == "problem" && statement.step.contains("/encounter/")
}

/// What tells a visit's diagnosis with an id from the other records of its patient: the id, and that a visit holds it.
/// What it says is no part of it, so one that a later document corrects is the same record.
pub(crate) fn visits_key(id: &Id) -> Option<String> {
    fingerprint([format!("visitDiagnosis={}", id.written())])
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
/// problem whose values name no condition and do not say none is known, or deny that none is, or an observation whose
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
    let negated = attribute(element, "@negationInd") == Some("true");
    match statement.kind.as_str() {
        "problem" => condition::is_no_record(element, anchors, systems),
        "result" | "vital-sign" | "social-history" => negated && !named("code"),
        _ => false,
    }
}

const ROLE_CODE: &str = "2.16.840.1.113883.5.111";

/// The ids of the document's patient: its `patientRole`'s, and its `sdtc:id`.
fn patient_ids(document: &Value) -> Vec<Id> {
    let roles = along(document, &["recordTarget", "patientRole"]);
    roles
        .iter()
        .flat_map(|(_, role)| {
            let persons = items(member(role, "patient"));
            items(member(role, "id"))
                .iter()
                .chain(persons.iter().flat_map(|one| items(member(one, "sdtc:id"))))
        })
        .filter_map(identifier_of)
        .collect()
}

/// Whom a `relatedSubject` says it is: the patient (true), by its classCode PAT, by SELF or ONESELF, of RoleCode or
/// of no system, in its code or a translation, or by the patient's own id; another person (false), by any other
/// code or words of one, a name or another id; or nobody, where it states none of these.
fn says_patient(related: &Value, document: &Value) -> Option<bool> {
    let codings: Vec<&Value> = items(member(related, "code"))
        .iter()
        .flat_map(codings)
        .collect();
    let persons = items(member(related, "subject"));
    let ids: Vec<&Value> = persons
        .iter()
        .flat_map(|person| items(member(person, "sdtc:id")))
        .collect();
    let patient = patient_ids(document);
    if attribute(related, "@classCode") == Some("PAT")
        || codings.iter().any(|code| {
            matches!(attribute(code, "@code"), Some("SELF" | "ONESELF"))
                && attribute(code, "@codeSystem")
                    .is_none_or(|system| system_key(system) == ROLE_CODE)
        })
        || ids
            .iter()
            .filter_map(|id| identifier_of(id))
            .any(|id| patient.contains(&id))
    {
        return Some(true);
    }
    let another = codings.iter().any(|code| {
        attribute(code, "@code").is_some()
            || attribute(code, "@displayName").is_some()
            || member(code, "originalText").is_some()
    }) || ids.iter().any(|id| identifier_of(id).is_some())
        || family::names_someone(related);
    another.then_some(false)
}

/// Whom some `subject`s, an element's member, say a statement is about: the patient (true), another person
/// (false), or nobody.
pub(crate) fn whose(subjects: Option<&Value>, document: &Value) -> Option<bool> {
    items(subjects)
        .iter()
        .flat_map(|subject| items(member(subject, "relatedSubject")))
        .filter_map(|related| says_patient(related, document))
        .reduce(|one, other| one && other)
}

/// Whether some `subject`s say a statement is about someone else than the patient.
pub(crate) fn is_another(subjects: Option<&Value>, document: &Value) -> bool {
    whose(subjects, document) == Some(false)
}

/// Whose a statement is, where it is not the patient's: the `subject` nearest to it that says whose it is, its own
/// or else that of the closest element around it, as a section's holds for its entries, where that one is another
/// person. None where the statement is the patient's. `step` is the path from the document element to the
/// statement.
pub(crate) fn subject_of<'d>(document: &'d Value, step: &str) -> Option<&'d Value> {
    let said = |element: &'d Value| {
        let subjects = member(element, "subject")?;
        Some((subjects, whose(Some(subjects), document)?))
    };
    let mut element = document;
    let mut nearest = said(document);
    let mut steps = step.split('/').skip(1);
    while let (Some(name), Some(at)) = (steps.next(), steps.next()) {
        let child = at
            .parse()
            .ok()
            .and_then(|at: usize| items(member(element, name)).get(at));
        let Some(child) = child else {
            break;
        };
        element = child;
        nearest = said(element).or(nearest);
    }
    nearest
        .filter(|(_, patient)| !patient)
        .map(|(subjects, _)| subjects)
}

/// The words of what a statement names at a path: a coded element's and its translations', else a name's text.
fn words_at(element: &Value, path: &[&str], anchors: &Anchors) -> Option<String> {
    along(element, path).into_iter().find_map(|(_, held)| {
        std::iter::once(held)
            .chain(items(member(held, "translation")))
            .find_map(|coding| words_of_coding(coding, anchors))
            .or_else(|| {
                items(member(held, "code")).iter().find_map(|code| {
                    std::iter::once(code)
                        .chain(items(member(code, "translation")))
                        .find_map(|coding| words_of_coding(coding, anchors))
                })
            })
            .or_else(|| {
                items(member(held, "name"))
                    .iter()
                    .find_map(|name| words_of_text(name, anchors))
            })
    })
}

/// The words a statement that is not written is reported with: an observation of a test's are the test's name and
/// its value with the unit, any other's those `named_words` gives. A negated one begins "Not present: ".
pub(crate) fn reported_words(kind: &str, element: &Value, anchors: &Anchors) -> Option<String> {
    let test = matches!(
        kind,
        "result" | "vital-sign" | "social-history" | "supporting-observation"
    );
    let words = test
        .then(|| measured(element, anchors))
        .flatten()
        .or_else(|| named_words(kind, element, anchors))?;
    Some(if denied(element) {
        format!("Not present: {words}")
    } else {
        words
    })
}

/// An observation's test name and its value: the value's words, else its `@value` and unit, else its text.
fn measured(element: &Value, anchors: &Anchors) -> Option<String> {
    let name = words_at(element, &["code"], anchors);
    let value = words_at(element, &["value"], anchors).or_else(|| {
        items(member(element, "value")).iter().find_map(|value| {
            let text = || {
                said(value)
                    .next()
                    .map(|text| on_one_line(text.trim_matches(SPACE)))
            };
            quantity(value).or_else(text)
        })
    });
    match (name, value) {
        (Some(name), Some(value)) => Some(format!("{name} {value}")),
        (name, value) => name.or(value),
    }
}

fn quantity(value: &Value) -> Option<String> {
    let written = attribute(value, "@value")?;
    let unit = attribute(value, "@unit");
    Some(unit.map_or_else(|| written.to_owned(), |unit| format!("{written} {unit}")))
}

/// The words of what a statement names: those of its drug, product or substance, else of its value, else of its
/// code; a note's are its text. One that names nothing in words gives its text, else its code.
fn named_words(kind: &str, element: &Value, anchors: &Anchors) -> Option<String> {
    let text = || {
        items(member(element, "text"))
            .iter()
            .find_map(|text| words_of_text(text, anchors))
    };
    let named: [&[&str]; 5] = [
        &["consumable", "manufacturedProduct", "manufacturedMaterial"],
        &["product", "manufacturedProduct", "manufacturedMaterial"],
        &["participant", "participantRole", "playingEntity"],
        &["value"],
        &["code"],
    ];
    let note = if kind == "note" { text() } else { None };
    note.or_else(|| {
        named
            .iter()
            .find_map(|path| words_at(element, path, anchors))
    })
    .or_else(text)
    .or_else(|| {
        ["value", "code"].iter().find_map(|name| {
            items(member(element, name))
                .iter()
                .find_map(|held| attribute(held, "@code").map(str::to_owned))
        })
    })
}

/// What an observation or a supply that is not read is reported with: the words of its value, else its value and
/// unit, else the words `named_words` gives.
pub(crate) fn value_of(element: &Value, anchors: &Anchors) -> Option<String> {
    words_at(element, &["value"], anchors)
        .or_else(|| items(member(element, "value")).iter().find_map(quantity))
        .or_else(|| named_words("", element, anchors))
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
/// down to the one that holds it, and what it is there, an attribute, `text()`, `passage()`, or
/// what a record writes of the element: `coded()` of a coded one, `words()` of a text,
/// `severity()` of a Severity Observation, `who()`, `actor()` and `supplier()` of a
/// participation, as `participant::told_by` says, `organization()` of an organization. None where the line is not written so.
///
/// A name with `+` before it is a detail: it tells apart statements with no id, and does not
/// make an id that two statements state "repeated". A step may carry conditions in brackets: a
/// template its element states, or `[@attribute=value]`, `[child@attribute=value]`, with `!=`
/// for is not and `|` between values, or `[!@attribute]` where it states none.
///
/// An attribute may carry a condition, `@negationInd=true` (the field
/// is held only where it is `true`) or `@moodCode!=EVN` (only where it is not `EVN`).
fn field(line: &str) -> Option<(&str, Vec<&str>, &str)> {
    let (name, path) = line.split_once('=')?;
    let mut steps: Vec<&str> = path.split('/').collect();
    let last = steps.pop()?;
    let read = [
        "text()",
        "passage()",
        "coded()",
        "words()",
        "severity()",
        "who()",
        "actor()",
        "supplier()",
        "organization()",
    ]
    .contains(&last)
        || last.starts_with('@');
    (!name.is_empty() && read).then_some((name, steps, last))
}

/// Whether an element meets a condition a step of a key carries in brackets.
fn meets(element: &Value, condition: &str) -> bool {
    if let Some(name) = condition.strip_prefix("!@") {
        return attribute(element, &format!("@{name}")).is_none();
    }
    let Some((child, test)) = condition.split_once('@') else {
        return has_template(element, condition);
    };
    let (name, is, listed) = match test.split_once("!=") {
        Some((name, listed)) => (name, false, listed),
        None => match test.split_once('=') {
            Some((name, listed)) => (name, true, listed),
            None => return false,
        },
    };
    let name = format!("@{name}");
    let held = if child.is_empty() {
        std::slice::from_ref(element)
    } else {
        items(member(element, child))
    };
    let found = held.iter().any(|held| {
        attribute(held, &name).is_some_and(|value| listed.split('|').any(|one| one == value))
    });
    found == is
}

/// The words of a text element on one line: the passage its `reference` names, else what is
/// written in it.
pub(crate) fn words_of_text(text: &Value, anchors: &Anchors) -> Option<String> {
    let passage = items(member(text, "reference"))
        .iter()
        .filter_map(|reference| attribute(reference, "@value"))
        .find_map(|written| anchors.passage(written))
        .map(str::to_owned);
    let words = passage.unwrap_or_else(|| text_lines(text));
    let words = on_one_line(&words).trim_matches(SPACE).to_owned();
    (!words.is_empty()).then_some(words)
}

/// The words a record writes of one coding: its `originalText`, else its `displayName`.
fn words_of_coding(coding: &Value, anchors: &Anchors) -> Option<String> {
    items(member(coding, "originalText"))
        .iter()
        .find_map(|original| words_of_text(original, anchors))
        .filter(|words| is_name(words))
        .or_else(|| {
            attribute(coding, "@displayName")
                .map(|display| display.trim_matches(SPACE).to_owned())
                .filter(|display| is_name(display))
        })
}

/// What a record writes of a coded element: each code and code system of it and of its
/// translations, its words, of a translation where it has a `nullFlavor` and none, and the
/// `nullFlavor`. No code system's name or version, and no `displayName` beside an
/// `originalText`. The words are told apart without case or spacing.
fn written_of_code(element: &Value, anchors: &Anchors) -> Vec<String> {
    let translations = items(member(element, "translation"));
    let mut written = Vec::new();
    for coding in std::iter::once(element).chain(translations) {
        if let Some(code) = attribute(coding, "@code") {
            let system = attribute(coding, "@codeSystem").map(system_key);
            written.push(format!(
                "{} {}",
                code.trim_matches(SPACE),
                system.unwrap_or_default()
            ));
        }
    }
    let flavor = attribute(element, "@nullFlavor");
    let words = words_of_coding(element, anchors).or_else(|| {
        flavor?;
        translations
            .iter()
            .find_map(|one| words_of_coding(one, anchors))
    });
    written.extend(words.map(|words| {
        let words: Vec<&str> = words.split_whitespace().collect();
        words.join(" ").to_lowercase()
    }));
    written.extend(flavor.map(str::to_lowercase));
    written
}

/// The severity a Severity Observation's text states where its value states none: a word the
/// vocabulary holds, under a value that has a `nullFlavor` and no code.
fn severity_of_text(observation: &Value, anchors: &Anchors) -> Option<&'static str> {
    let unvalued = items(member(observation, "value")).iter().any(|value| {
        attribute(value, "@nullFlavor").is_some() && attribute(value, "@code").is_none()
    });
    let words = items(member(observation, "text"))
        .iter()
        .find_map(|text| words_of_text(text, anchors))?;
    SEVERITY_WORDS
        .into_iter()
        .find(|known| unvalued && words.eq_ignore_ascii_case(known))
}

/// What a key is read with: the narrative's anchors.
#[derive(Clone, Copy)]
pub(crate) struct Keying<'a> {
    pub(crate) anchors: &'a Anchors,
}

/// Adds the fields a table's `key` names that an element holds, each as `name=value`: those
/// that are details to `details`, the others to `fields`.
fn keyed(
    element: &Value,
    lines: &[String],
    with: Keying,
    fields: &mut Vec<String>,
    details: &mut Vec<String>,
) {
    let anchors = with.anchors;
    for (name, steps, last) in lines.iter().filter_map(|line| field(line)) {
        let mut reached = vec![element];
        for step in steps {
            let mut parts = step.split('[');
            let child = parts.next().unwrap_or_default();
            let conditions: Vec<&str> = parts.map(|part| part.trim_end_matches(']')).collect();
            reached = reached
                .into_iter()
                .flat_map(|parent| items(member(parent, child)))
                .filter(|held| conditions.iter().all(|condition| meets(held, condition)))
                .collect();
        }
        let (name, detail) = match name.strip_prefix('+') {
            Some(name) => (name, true),
            None => (name, false),
        };
        let into = if detail { &mut *details } else { &mut *fields };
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
            let values: Vec<String> = match last {
                "who()" | "actor()" | "supplier()" => participant::told_by(last, held, element)
                    .into_iter()
                    .collect(),
                "organization()" => participant::organization_told_by(held)
                    .into_iter()
                    .collect(),
                "coded()" => written_of_code(held, anchors),
                "words()" => words_of_text(held, anchors).into_iter().collect(),
                "severity()" => severity_of_text(held, anchors)
                    .map(str::to_owned)
                    .into_iter()
                    .collect(),
                "text()" => Some(on_one_line(&said(held).collect::<Vec<_>>().join(" ")))
                    .filter(|words| !words.is_empty())
                    .into_iter()
                    .collect(),
                "passage()" => items(member(held, "reference"))
                    .iter()
                    .filter_map(|reference| attribute(reference, "@value"))
                    .filter_map(|written| anchors.passage(written))
                    .map(str::to_owned)
                    .collect(),
                _ => attribute(held, attribute_name)
                    .filter(|value| only.is_none_or(|(is, listed)| (*value == listed) == is))
                    .map(|value| {
                        let value = if detail {
                            value.trim_matches(SPACE)
                        } else {
                            value
                        };
                        value.to_owned()
                    })
                    .into_iter()
                    .collect(),
            };
            into.extend(values.into_iter().map(|value| format!("{name}={value}")));
        }
    }
}

/// The fields a table's `key` names that an element holds, details among them.
pub(crate) fn fields_of(element: &Value, lines: [&[String]; 2], with: Keying) -> BTreeSet<String> {
    let (mut fields, mut details) = (Vec::new(), Vec::new());
    for lines in lines {
        keyed(element, lines, with, &mut fields, &mut details);
    }
    fields.into_iter().chain(details).collect()
}

/// What tells a statement with no id from the others of its kind: the fields its table's `key`
/// names and those the table of every kind does. Values listed in another order, or stated
/// twice, give one key.
///
/// A section that is a note is told by its code and code system and its kept text, each cell of
/// a table on a line of its own, so the same section sent again in a later document is the same
/// note, and one whose kept text has changed is another. An unstructured document's body is told
/// by its document's code, code system and time.
///
/// Gives two numbers: the key, and what of it makes an id repeated, which leaves the details
/// out. A statement that holds nothing but details has neither.
pub(crate) fn key(
    statement: &Statement,
    element: &Value,
    document: &Value,
    kept: Option<&str>,
    of_every_kind: &[String],
    of_its_kind: &[String],
    with: Keying,
) -> (Option<String>, Option<String>) {
    if let Some(told) = &statement.told {
        let told = fingerprint(told.iter().cloned());
        return (told.clone(), told);
    }
    let mut fields = Vec::new();
    let mut details = Vec::new();
    let code = [
        "code=code/@code".to_owned(),
        "codeSystem=code/@codeSystem".to_owned(),
    ];
    match statement.note {
        Some(NoteOf::Section) => keyed(element, &code, with, &mut fields, &mut details),
        Some(NoteOf::Body) => {
            keyed(document, &code, with, &mut fields, &mut details);
            keyed(
                document,
                &["effectiveTime=effectiveTime/@value".to_owned()],
                with,
                &mut fields,
                &mut details,
            );
        }
        _ => {
            for lines in [of_every_kind, of_its_kind] {
                keyed(element, lines, with, &mut fields, &mut details);
            }
            let told = fingerprint(fields.iter().cloned());
            let key = told
                .is_some()
                .then(|| fingerprint(fields.into_iter().chain(details)))
                .flatten();
            return (key, told);
        }
    }
    fields.extend(kept.map(|kept| format!("text={kept}")));
    let told = fingerprint(fields);
    (told.clone(), told)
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
