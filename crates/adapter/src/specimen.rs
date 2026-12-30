//! Specimens. Each is a record of its own, however many statements hold it: which there are, what
//! a Specimen Collection Procedure says of them, and the rules that write them and their links.

use crate::absent::write_absent;
use crate::coded::{codings, is_name, is_stated_code, key_in, system_key, words_of, SNOMED_CT};
use crate::entry::{each, is_another, reported_words, said, Around, Statement, Statements};
use crate::naming::{attribute, identifier, identifiers, Id};
use crate::narrative::{on_one_line, referenced, Anchors};
use crate::section::Beside;
use crate::time::write_time;
use crate::NULL_FLAVORS;
use cascade_convert::rules::{items, member};
use cascade_convert::term;
use cascade_convert::{Ctx, Make, Out, Params, Rule};
use serde_json::Value;
use std::collections::{HashMap, HashSet};

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "specimens" => SpecimenLinks::make,
        "specimen-type-text" => TypeText::make,
        "specimen-collected" => CollectedTime::make,
        "specimen-collection" => Collection::make,
        "specimen-other-identifiers" => OtherIdentifiers::make,
        "specimen-other-type-text" => OtherTypeText::make,
        _ => return None,
    })
}

/// SNOMED CT's Specimen collection: the code of a Specimen Collection Procedure.
const COLLECTION: &str = "17636008";

/// What of a Specimen Collection Procedure tells what it is, or is read. Anything else it states
/// is reported.
const READ_OF_COLLECTION: [&str; 5] = [
    "templateId",
    "code",
    "statusCode",
    "effectiveTime",
    "specimen",
];

fn is_collection(procedure: &Value) -> bool {
    items(member(procedure, "code"))
        .iter()
        .flat_map(codings)
        .any(|coding| key_in(coding, SNOMED_CT).as_deref() == Some(COLLECTION))
}

/// A procedure that was done: in no mood but the event's, not negated, and of no status but
/// completed or active, so not cancelled or aborted.
fn is_done(procedure: &Value) -> bool {
    attribute(procedure, "@moodCode").is_none_or(|mood| mood == "EVN")
        && attribute(procedure, "@negationInd") != Some("true")
        && items(member(procedure, "statusCode"))
            .iter()
            .filter_map(|status| attribute(status, "@code"))
            .all(|code| ["completed", "active"].contains(&code))
}

/// What a procedure that was not done names, to report: each specimen, holding its id, else its
/// type's code.
fn not_taken<'d>(procedure: &'d Value, step: &str) -> impl Iterator<Item = Beside> + 'd {
    let step = step.to_owned();
    roles(procedure).map(move |(role_step, role)| {
        let coded = || {
            items(member(role, "specimenPlayingEntity"))
                .iter()
                .flat_map(|entity| items(member(entity, "code")))
                .find_map(|code| attribute(code, "@code").map(str::to_owned))
        };
        Beside {
            gap: "planned-specimen",
            at: format!("{step}{role_step}"),
            holding: identifier(role)
                .map(|id| {
                    if id.extension.is_empty() {
                        id.root
                    } else {
                        id.extension
                    }
                })
                .or_else(coded),
        }
    })
}

/// A time a procedure states: as written, or why there is none.
#[derive(Clone, PartialEq, Eq)]
pub(crate) enum Time {
    Written(String),
    Absent(String),
}

/// The time of an act: its `effectiveTime`'s value, else its low.
fn time_of(act: &Value) -> Option<Time> {
    let time = items(member(act, "effectiveTime")).first()?;
    let low = items(member(time, "low")).first();
    let places = [Some(time), low].into_iter().flatten();
    places
        .clone()
        .find_map(|place| attribute(place, "@value"))
        .map(|written| Time::Written(written.to_owned()))
        .or_else(|| {
            places
                .clone()
                .find_map(|place| attribute(place, "@nullFlavor"))
                .map(|flavor| Time::Absent(flavor.to_owned()))
        })
}

/// The specimens of a document: which each statement holds, and when each was collected.
#[derive(Default)]
pub(crate) struct Specimens {
    /// The specimens each statement holds, each by its step, by the statement's.
    held: HashMap<String, Vec<String>>,
    collected: HashMap<String, Time>,
    /// The identifiers a specimen's other mentions give it, by its step.
    identifiers: HashMap<String, Vec<(String, String)>>,
    /// The words for its type that only another mention of a specimen states, by its step.
    type_text: HashMap<String, String>,
    /// The Specimen Collection Procedures that were read, by their steps.
    pub(crate) procedures: HashSet<String>,
}

/// A `specimenRole` as one statement holds it.
struct Mention<'d> {
    holder: String,
    step: String,
    role: &'d Value,
    around: Around,
    collected: Vec<Time>,
    /// The time of the act that holds it, as written.
    act: Option<String>,
    /// Whether a Specimen Collection Procedure holds it, whose own rule reports what it says.
    of_collection: bool,
    /// The roles of a Specimen Collection Procedure that name this specimen.
    named_by: Vec<&'d Value>,
}

/// The roles of an element's `specimen` elements, each with its step from the element.
fn roles(element: &Value) -> impl Iterator<Item = (String, &Value)> {
    each(element, "specimen").flat_map(|(specimen_step, specimen)| {
        each(specimen, "specimenRole")
            .map(move |(role_step, role)| (format!("{specimen_step}{role_step}"), role))
    })
}

/// What a specimen's type is told by: the codes it states, else the words that name it.
fn type_of(role: &Value, anchors: &Anchors) -> Vec<String> {
    let entities = items(member(role, "specimenPlayingEntity"));
    let stated: Vec<&Value> = entities
        .iter()
        .flat_map(|entity| items(member(entity, "code")))
        .collect();
    let mut fields: Vec<String> = stated
        .iter()
        .flat_map(|code| codings(code))
        .filter(|coding| is_stated_code(coding))
        .filter_map(|coding| {
            let code = attribute(coding, "@code")?;
            let system = system_key(attribute(coding, "@codeSystem")?);
            Some(format!("code={system}|{}", code.trim()))
        })
        .collect();
    if fields.is_empty() {
        let names = entities
            .iter()
            .flat_map(|entity| items(member(entity, "name")));
        fields = stated
            .into_iter()
            .chain(names)
            .flat_map(|element| words_of(element, Some(anchors)))
            .filter(|words| is_name(words))
            .map(|words| format!("words={}", on_one_line(words)))
            .collect();
    }
    fields.sort();
    fields.dedup();
    fields
}

/// What an organizer's Specimen Collection Procedures say of the specimens: a time for every
/// mention the organizer and its results make of one, else a specimen of the organizer's own. With
/// no id, a type two procedures give different times takes neither, and each is reported.
fn collections<'d>(
    document: &Value,
    organizer: &Statement<'d>,
    anchors: &Anchors,
    mentions: &mut Vec<Mention<'d>>,
    specimens: &mut Specimens,
    beside: &mut Vec<Beside>,
) {
    let own: Vec<usize> = (0..mentions.len())
        .filter(|&at| mentions[at].holder == organizer.step)
        .collect();
    let only = match own.as_slice() {
        [one] => Some(*one),
        _ => None,
    };
    let below = format!("{}/component/", organizer.step);
    let of_results: Vec<usize> = (0..mentions.len())
        .filter(|&at| mentions[at].holder.starts_with(&below))
        .collect();
    // The times for mentions with no id, held until every procedure has been read: each with
    // its mention and its procedure's step.
    let mut unnamed: Vec<(usize, String, Time)> = Vec::new();
    for (component_step, component) in each(organizer.element, "component") {
        for (procedure_step, procedure) in each(component, "procedure") {
            if !is_collection(procedure) {
                continue;
            }
            let step = format!("{}{component_step}{procedure_step}", organizer.step);
            // One about another person takes no specimen of the patient's.
            if is_another(procedure.get("subject"), document) {
                beside.push(Beside {
                    gap: "another-subject",
                    holding: reported_words("procedure", procedure, anchors),
                    at: step,
                });
                continue;
            }
            if !is_done(procedure) {
                beside.extend(not_taken(procedure, &step));
                beside.extend(written(time_of(procedure)).map(|time| Beside {
                    gap: "planned-specimen",
                    at: format!("{step}/effectiveTime/0"),
                    holding: Some(time),
                }));
                continue;
            }
            specimens.procedures.insert(step.clone());
            let time = time_of(procedure);
            let time_not_held = |time: &Option<Time>| {
                written(time.clone()).map(|written| Beside {
                    gap: "specimen-time-not-held",
                    at: step.clone(),
                    holding: Some(written),
                })
            };
            let mut none = true;
            for (role_step, role) in roles(procedure) {
                none = false;
                let id = identifier(role);
                let fields = type_of(role, anchors);
                let same = only.filter(|&only| {
                    id.is_none()
                        && (fields.is_empty() || fields == type_of(mentions[only].role, anchors))
                });
                // By its id, what a result holds. With none, every mention of its type, or, where
                // it states no type, of the type the organizer's only specimen has.
                let held: Vec<usize> = match (same, &id) {
                    (Some(same), _) if identifier(mentions[same].role).is_some() => vec![same],
                    (_, Some(id)) => of_results
                        .iter()
                        .copied()
                        .filter(|&at| identifier(mentions[at].role).as_ref() == Some(id))
                        .collect(),
                    (same, None) => {
                        let told = if fields.is_empty() {
                            same.map(|same| type_of(mentions[same].role, anchors))
                        } else {
                            Some(fields)
                        };
                        let matched: Vec<usize> = own
                            .iter()
                            .chain(&of_results)
                            .copied()
                            .filter(|&at| Some(type_of(mentions[at].role, anchors)) == told)
                            .collect();
                        let without: Vec<usize> = matched
                            .iter()
                            .copied()
                            .filter(|&at| identifier(mentions[at].role).is_none())
                            .collect();
                        if without.is_empty() {
                            matched
                        } else {
                            without
                        }
                    }
                };
                let one_specimen = held.windows(2).all(|pair| {
                    let [a, b] = [&mentions[pair[0]], &mentions[pair[1]]];
                    let id = identifier(a.role);
                    id == identifier(b.role) && (id.is_none() || a.act == b.act)
                });
                if held.is_empty() {
                    mentions.push(Mention {
                        holder: organizer.step.clone(),
                        step: format!("{step}{role_step}"),
                        role,
                        around: organizer.around.clone(),
                        collected: time.clone().into_iter().collect(),
                        act: written(time_of(procedure)),
                        of_collection: true,
                        named_by: Vec::new(),
                    });
                } else if one_specimen {
                    for &at in &held {
                        if identifier(mentions[at].role).is_none() {
                            unnamed.extend(time.clone().map(|time| (at, step.clone(), time)));
                        } else {
                            mentions[at].collected.extend(time.clone());
                        }
                        mentions[at].named_by.push(role);
                    }
                } else {
                    beside.extend(time_not_held(&time));
                }
            }
            if none {
                match only {
                    // As for a `specimenRole` that states nothing: the time is of every
                    // mention with no id of the organizer's type.
                    Some(only) if identifier(mentions[only].role).is_none() => {
                        let told = type_of(mentions[only].role, anchors);
                        for &at in own.iter().chain(&of_results) {
                            let role = mentions[at].role;
                            if identifier(role).is_none() && type_of(role, anchors) == told {
                                unnamed.extend(time.clone().map(|time| (at, step.clone(), time)));
                            }
                        }
                    }
                    Some(only) => mentions[only].collected.extend(time),
                    None => beside.extend(time_not_held(&time)),
                }
            }
        }
    }
    let types: Vec<Vec<String>> = unnamed
        .iter()
        .map(|(at, ..)| type_of(mentions[*at].role, anchors))
        .collect();
    let mut not_taken: Vec<(&String, &str)> = Vec::new();
    for ((at, step, time), told) in unnamed.iter().zip(&types) {
        let mut others = unnamed
            .iter()
            .zip(&types)
            .filter(|(_, other)| *other == told)
            .filter_map(|((_, _, other), _)| match other {
                Time::Written(written) => Some(written),
                Time::Absent(_) => None,
            });
        let first = others.next();
        if others.all(|other| Some(other) == first) {
            mentions[*at].collected.push(time.clone());
        } else if let Time::Written(written) = time {
            if !not_taken.contains(&(step, written.as_str())) {
                not_taken.push((step, written));
            }
        }
    }
    beside.extend(not_taken.into_iter().map(|(step, written)| Beside {
        gap: "specimen-time-not-held",
        at: step.clone(),
        holding: Some(written.to_owned()),
    }));
}

fn written(time: Option<Time>) -> Option<String> {
    match time {
        Some(Time::Written(written)) => Some(written),
        _ => None,
    }
}

/// The specimens the statements hold, as statements of their own: one for each id, whose type the
/// mentions of it agree on, and, with no id, one for each type and collected time, else time of the
/// act that holds it. One with no id that nothing names, no type and no collected time, is none and
/// is reported.
pub(crate) fn found<'d>(
    document: &Value,
    statements: &[Statement<'d>],
    anchors: &Anchors,
) -> (Vec<Statement<'d>>, Specimens, Vec<Beside>) {
    let mut specimens = Specimens::default();
    let mut beside = Vec::new();
    let mut mentions: Vec<Mention> = Vec::new();
    for statement in statements {
        let element = statement.element;
        let collected = match statement.kind.as_str() {
            "result" | "report" => None,
            "procedure" if is_done(element) => time_of(element).filter(|_| is_collection(element)),
            "procedure" => {
                beside.extend(not_taken(element, &statement.step));
                continue;
            }
            _ => continue,
        };
        mentions.extend(roles(element).map(|(step, role)| Mention {
            holder: statement.step.clone(),
            step: format!("{}{step}", statement.step),
            role,
            around: statement.around.clone(),
            collected: collected.clone().into_iter().collect(),
            act: written(time_of(element)),
            of_collection: false,
            named_by: Vec::new(),
        }));
    }
    let reports: Vec<&Statement> = statements
        .iter()
        .filter(|statement| statement.kind == "report")
        .collect();
    for organizer in &reports {
        collections(
            document,
            organizer,
            anchors,
            &mut mentions,
            &mut specimens,
            &mut beside,
        );
    }

    struct Group {
        id: Option<Id>,
        /// What tells it: its type, and, with no id, its time.
        told: Vec<String>,
        first: usize,
        mentions: Vec<usize>,
        /// Where it stands, for one with no id and no time: its organizer, else its holder.
        place: Option<String>,
    }
    // A time a collection procedure gives an id holds for every mention of the id.
    let mut times: HashMap<(String, String), Vec<Time>> = HashMap::new();
    for mention in &mentions {
        if let Some(id) = identifier(mention.role) {
            let held = times.entry((id.root, id.extension)).or_default();
            held.extend(mention.collected.iter().cloned());
        }
    }
    let mut groups: Vec<Group> = Vec::new();
    for (at, mention) in mentions.iter().enumerate() {
        let id = identifier(mention.role);
        let mut told = type_of(mention.role, anchors);
        let mut place = None;
        if id.is_none() {
            let collected = mention
                .collected
                .iter()
                .find_map(|time| written(Some(time.clone())));
            if told.is_empty() && collected.is_none() {
                beside.push(Beside {
                    gap: "specimen-names-nothing",
                    at: mention.step.clone(),
                    holding: None,
                });
                continue;
            }
            let time = match collected {
                Some(time) => Some(format!("collected={time}")),
                None => mention.act.as_ref().map(|time| format!("time={time}")),
            };
            if time.is_none() {
                let organizer = reports.iter().find(|report| {
                    mention.holder == report.step
                        || mention.holder.starts_with(&format!("{}/", report.step))
                });
                place = Some(
                    organizer
                        .map_or(&mention.holder, |report| &report.step)
                        .clone(),
                );
            }
            told.extend(time);
        }
        let same = groups.iter_mut().find(|group| {
            group.id == id
                && group.place == place
                && (group.told == told
                    || (id.is_some() && (group.told.is_empty() || told.is_empty())))
        });
        match same {
            Some(group) => {
                group.mentions.push(at);
                if group.told.is_empty() && !told.is_empty() {
                    group.told = told;
                    group.first = at;
                }
            }
            None => groups.push(Group {
                id,
                told,
                first: at,
                mentions: vec![at],
                place,
            }),
        }
    }

    let mut found = Vec::new();
    for group in groups {
        let first = &mentions[group.first];
        for &at in &group.mentions {
            let held = specimens
                .held
                .entry(mentions[at].holder.clone())
                .or_default();
            if !held.contains(&first.step) {
                held.push(first.step.clone());
            }
        }
        let mut stated: Vec<&Time> = match &group.id {
            Some(id) => times
                .get(&(id.root.clone(), id.extension.clone()))
                .into_iter()
                .flatten()
                .collect(),
            None => group
                .mentions
                .iter()
                .flat_map(|&at| &mentions[at].collected)
                .collect(),
        };
        stated.sort_by_key(|time| matches!(time, Time::Absent(_)));
        if let Some(time) = stated.first() {
            specimens
                .collected
                .insert(first.step.clone(), (*time).clone());
            let mut others: Vec<&str> = stated
                .iter()
                .filter_map(|other| match other {
                    Time::Written(written) if *other != *time => Some(written.as_str()),
                    _ => None,
                })
                .collect();
            others.sort_unstable();
            others.dedup();
            beside.extend(others.into_iter().map(|other| Beside {
                gap: "only-first",
                at: first.step.clone(),
                holding: Some(other.to_owned()),
            }));
        }
        of_the_others(
            &group.mentions,
            group.first,
            &mentions,
            anchors,
            &mut specimens,
            &mut beside,
        );
        found.push(Statement {
            kind: "specimen".to_owned(),
            step: first.step.clone(),
            element: first.role,
            note: None,
            around: Around {
                first_of_entry: false,
                ..first.around.clone()
            },
            class: Default::default(),
            // Told by nothing, it is named by its place.
            told: Some(if group.place.is_some() {
                Vec::new()
            } else {
                group.told
            }),
        });
    }
    (found, specimens, beside)
}

/// What the other mentions of one specimen add to the record, which its first mention writes:
/// their identifiers, and words for its type where the first has none. What else they state that
/// the first does not is reported.
fn of_the_others(
    group: &[usize],
    first: usize,
    mentions: &[Mention],
    anchors: &Anchors,
    specimens: &mut Specimens,
    beside: &mut Vec<Beside>,
) {
    let entities = |role| items(member(role, "specimenPlayingEntity")).iter();
    let text_of = |role| entities(role).find_map(|entity| type_words(entity, anchors).0);
    let kept = &mentions[first];
    let step = kept.step.clone();
    let mut text = text_of(kept.role);
    let mut ids: Vec<(String, String)> = Vec::new();
    for &at in group {
        let mention = &mentions[at];
        let named = mention.named_by.iter().copied();
        for role in std::iter::once(mention.role).chain(named) {
            ids.extend(identifiers(role));
        }
        if at == first {
            continue;
        }
        let other = text_of(mention.role);
        if text.is_none() {
            if let Some(other) = &other {
                specimens.type_text.insert(step.clone(), other.clone());
                text = Some(other.clone());
            }
        }
        if mention.of_collection {
            continue;
        }
        let mut report = |at: String, holding: Option<String>| {
            beside.push(Beside {
                gap: "specimen-mention",
                at,
                holding,
            });
        };
        let held = |element: &Value| {
            referenced_in(element, anchors)
                .map(on_one_line)
                .or_else(|| says(element))
        };
        for (name, value) in mention.role.as_object().into_iter().flatten() {
            if name.starts_with(['@', '#'])
                || ["id", "templateId", "specimenPlayingEntity"].contains(&name.as_str())
            {
                continue;
            }
            for (index, element) in items(Some(value)).iter().enumerate() {
                if !items(member(kept.role, name)).contains(element) {
                    report(format!("{}/{name}/{index}", mention.step), held(element));
                }
            }
        }
        for (entity_step, entity) in each(mention.role, "specimenPlayingEntity") {
            let at = format!("{}{entity_step}", mention.step);
            // A name beside a code is the first mention's own to report.
            let named: Vec<&str> = each(entity, "name")
                .filter_map(|(_, name)| said(name).next())
                .collect();
            if let Some(words) = type_words(entity, anchors).0 {
                if Some(&words) != text.as_ref() && !named.contains(&words.as_str()) {
                    report(at.clone(), Some(words));
                }
            }
            for (name, value) in entity.as_object().into_iter().flatten() {
                if name.starts_with(['@', '#']) || ["code", "templateId"].contains(&name.as_str()) {
                    continue;
                }
                for (index, element) in items(Some(value)).iter().enumerate() {
                    let stated =
                        entities(kept.role).any(|kept| items(member(kept, name)).contains(element));
                    let is_text = name == "name" && said(element).next() == text.as_deref();
                    if !stated && !is_text {
                        report(format!("{at}/{name}/{index}"), held(element));
                    }
                }
            }
        }
    }
    let first: Vec<(String, String)> = identifiers(kept.role).collect();
    ids.retain(|id| !first.contains(id));
    if !ids.is_empty() {
        specimens.identifiers.insert(step, ids);
    }
}

/// **specimen-other-identifiers.** The identifiers only another mention of the specimen gives.
struct OtherIdentifiers {
    predicate: String,
}

impl OtherIdentifiers {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(OtherIdentifiers {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for OtherIdentifiers {
    fn reads(&self) -> cascade_convert::Reads<'_> {
        cascade_convert::Reads::Nothing
    }

    fn apply<'t>(&'t self, _: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let ids = ctx
            .index
            .kept::<Statements>()
            .and_then(|statements| statements.specimens.identifiers.get(&ctx.record.step));
        for (system, value) in ids.into_iter().flatten() {
            out.write(
                &self.predicate,
                term::typed(value.as_str(), system.as_str()),
            );
        }
    }
}

/// **specimen-other-type-text.** The words for the specimen's type that only another mention of
/// it states.
struct OtherTypeText {
    predicate: String,
}

impl OtherTypeText {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(OtherTypeText {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for OtherTypeText {
    fn reads(&self) -> cascade_convert::Reads<'_> {
        cascade_convert::Reads::Nothing
    }

    fn apply<'t>(&'t self, _: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let text = ctx
            .index
            .kept::<Statements>()
            .and_then(|statements| statements.specimens.type_text.get(&ctx.record.step));
        if let Some(text) = text {
            out.write(&self.predicate, term::text(text.as_str()));
        }
    }
}

/// **specimens.** The record of each specimen the statement holds.
struct SpecimenLinks {
    predicate: String,
}

impl SpecimenLinks {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(SpecimenLinks {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for SpecimenLinks {
    reads!("specimen");

    fn apply<'t>(&'t self, _: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let Some(statements) = ctx.index.kept::<Statements>() else {
            return;
        };
        let held = statements.specimens.held.get(&ctx.record.step);
        for step in held.into_iter().flatten() {
            if let Some(record) = statements.records.get(step) {
                out.write(&self.predicate, term::iri(record.as_str()));
            }
        }
    }
}

/// **specimen-type-text.** What a specimen is, in words: its `specimenPlayingEntity/code`'s
/// `originalText`, else its `displayName`; else, where the entity states no code, its `name`
/// (CF-results: "If there is no `<code>`"). A name that is not the text is reported.
struct TypeText {
    predicate: String,
}

impl TypeText {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&["specimen-name"])?;
        Ok(Box::new(TypeText {
            predicate: row.predicate()?,
        }))
    }
}

/// The first passage the references of an element read.
fn referenced_in<'a>(element: &Value, anchors: &'a Anchors) -> Option<&'a str> {
    items(member(element, "reference"))
        .iter()
        .filter_map(|reference| attribute(reference, "@value"))
        .find_map(|written| anchors.passage(written))
}

/// The words of a coding: its `originalText`, referenced or written, else its `displayName`.
fn words(coding: &Value, anchors: &Anchors) -> Option<String> {
    let originals = items(member(coding, "originalText"));
    originals
        .iter()
        .find_map(|original| referenced_in(original, anchors).map(on_one_line))
        .or_else(|| {
            originals
                .iter()
                .find_map(|original| said(original).next().map(str::to_owned))
        })
        .filter(|words| is_name(words))
        .or_else(|| {
            attribute(coding, "@displayName")
                .filter(|words| is_name(words))
                .map(str::to_owned)
        })
}

/// The words for a specimen's type a `specimenPlayingEntity` states, and each `name` that is not
/// them, with its step.
fn type_words(entity: &Value, anchors: &Anchors) -> (Option<String>, Vec<(String, String)>) {
    let code = items(member(entity, "code")).first();
    // A translation's words are the code's where the code is a nullFlavor.
    let translations = code
        .filter(|code| attribute(code, "@nullFlavor").is_some())
        .into_iter()
        .flat_map(|code| items(member(code, "translation")));
    let mut text = code
        .into_iter()
        .chain(translations)
        .find_map(|coding| words(coding, anchors));
    let coded = code.is_some_and(|code| codings(code).into_iter().any(is_stated_code));
    let mut others = Vec::new();
    for (step, name) in each(entity, "name") {
        let Some(name) = said(name).next().filter(|name| is_name(name)) else {
            continue;
        };
        if text.is_none() && !coded {
            text = Some(name.to_owned());
        } else if text.as_deref() != Some(name) {
            others.push((step, name.to_owned()));
        }
    }
    (text, others)
}

impl Rule for TypeText {
    reads!(
        "code/originalText",
        "code/@displayName",
        "code/@nullFlavor",
        "code/translation/originalText",
        "code/translation/@displayName",
        "name"
    );

    fn apply<'t>(&'t self, entities: &Value, at: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let Some(entity) = items(Some(entities)).first() else {
            return;
        };
        let Some(anchors) = ctx.index.kept::<Anchors>() else {
            return;
        };
        let (text, others) = type_words(entity, anchors);
        for (step, name) in others {
            let at = format!("{at}/0{step}");
            out.refuse(out.gap("specimen-name"), &at, Some(term::text(name)));
        }
        if let Some(text) = text {
            out.write(&self.predicate, term::text(text));
        }
    }
}

/// **specimen-collected.** When a specimen was collected: the `effectiveTime` of the Specimen
/// Collection Procedure that names it, its value, else its low.
struct CollectedTime {
    predicate: String,
}

impl CollectedTime {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(CollectedTime {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for CollectedTime {
    fn reads(&self) -> cascade_convert::Reads<'_> {
        cascade_convert::Reads::Nothing
    }

    fn apply<'t>(&'t self, _: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let time = ctx
            .index
            .kept::<Statements>()
            .and_then(|statements| statements.specimens.collected.get(&ctx.record.step));
        match time {
            Some(Time::Written(written)) => write_time(&self.predicate, written, "", out),
            Some(Time::Absent(flavor)) => {
                match ctx
                    .codes
                    .mapped(NULL_FLAVORS, &crate::coded::code_key(flavor))
                {
                    Some(reason) => write_absent(&self.predicate, reason, out),
                    None => out.refuse(out.gap("null-flavor"), "", Some(term::text(flavor))),
                }
            }
            None => {}
        }
    }
}

/// **specimen-collection.** What a Specimen Collection Procedure of an organizer states beside
/// its specimen and its time (its method, site, quantity and who did it) is no part of a
/// specimen: each is reported at its place, holding what it says.
struct Collection {
    gap: String,
}

impl Collection {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(Collection { gap: row.gap()? }))
    }
}

/// What the observations of an `entryRelationship` say: each one's value, else its code, by its
/// name where it has one.
fn nested(element: &Value) -> Option<String> {
    let named = |held: &Value| attribute(held, "@displayName").map(str::to_owned);
    items(member(element, "observation"))
        .iter()
        .find_map(|observation| {
            ["value", "code"]
                .into_iter()
                .flat_map(|name| items(member(observation, name)))
                .find_map(|held| named(held).or_else(|| says(held)))
        })
}

/// What an element says, in one text: its quantity, else its code, its name or its text.
fn says(element: &Value) -> Option<String> {
    let quantity = attribute(element, "@value").map(|value| match attribute(element, "@unit") {
        Some(unit) => format!("{value} {unit}"),
        None => value.to_owned(),
    });
    quantity
        .or_else(|| attribute(element, "@code").map(str::to_owned))
        .or_else(|| attribute(element, "@displayName").map(str::to_owned))
        .or_else(|| attribute(element, "@nullFlavor").map(str::to_owned))
        .or_else(|| attribute(element, "@extension").map(str::to_owned))
        .or_else(|| attribute(element, "@root").map(str::to_owned))
        .or_else(|| attribute(element, "@typeCode").map(str::to_owned))
        .or_else(|| said(element).next().map(str::to_owned))
}

impl Rule for Collection {
    fn reads(&self) -> cascade_convert::Reads<'_> {
        cascade_convert::Reads::Nothing
    }

    fn apply<'t>(&'t self, organizer: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let Some(statements) = ctx.index.kept::<Statements>() else {
            return;
        };
        for (component_step, component) in each(organizer, "component") {
            for (procedure_step, procedure) in each(component, "procedure") {
                let step = format!("{component_step}{procedure_step}");
                let read = format!("{}{step}", ctx.record.step);
                if !statements.specimens.procedures.contains(&read) {
                    continue;
                }
                let mut report = |at: String, element: &Value| {
                    let held = referenced(element, ctx)
                        .map(on_one_line)
                        .or_else(|| nested(element))
                        .or_else(|| says(element))
                        .map(term::text);
                    out.refuse(&self.gap, &at, held);
                };
                // The end of a collection that took a while: the collected time is one time.
                for (time_step, time) in each(procedure, "effectiveTime") {
                    for (high_step, high) in each(time, "high") {
                        report(format!("{step}{time_step}{high_step}"), high);
                    }
                }
                for (name, held) in procedure.as_object().into_iter().flatten() {
                    if name.starts_with(['@', '#']) || READ_OF_COLLECTION.contains(&name.as_str()) {
                        continue;
                    }
                    for (at, element) in items(Some(held)).iter().enumerate() {
                        report(format!("{step}/{name}/{at}"), element);
                    }
                }
                for (at, status) in each(procedure, "statusCode") {
                    if attribute(status, "@code").is_some_and(|code| code != "completed") {
                        report(format!("{step}{at}"), status);
                    }
                }
                for (role_step, role) in roles(procedure) {
                    for (entity_step, entity) in each(role, "specimenPlayingEntity") {
                        for name in ["quantity", "desc"] {
                            for (at, element) in each(entity, name) {
                                report(format!("{step}{role_step}{entity_step}{at}"), element);
                            }
                        }
                    }
                }
            }
        }
    }
}
