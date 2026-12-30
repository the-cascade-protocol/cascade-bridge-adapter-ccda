//! Specimens. Each is a record of its own, however many statements hold it: which there are, what
//! a Specimen Collection Procedure says of them, and the rules that write them and their links.

use crate::absent::write_absent;
use crate::coded::{codings, is_name, is_stated_code, key_in, system_key, words_of, SNOMED_CT};
use crate::entry::{each, said, Around, Statement, Statements};
use crate::naming::{attribute, identifier, Id};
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

/// A procedure that was done: in no mood but the event's, and not negated.
fn is_done(procedure: &Value) -> bool {
    attribute(procedure, "@moodCode").is_none_or(|mood| mood == "EVN")
        && attribute(procedure, "@negationInd") != Some("true")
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

/// Specimens one statement's Specimen Collection Procedures add to its own, or give a time.
fn collections<'d>(
    organizer: &Statement<'d>,
    anchors: &Anchors,
    mentions: &mut Vec<Mention<'d>>,
    specimens: &mut Specimens,
    beside: &mut Vec<Beside>,
) {
    let own = mentions.len() - roles(organizer.element).count();
    let only = (mentions.len() - own == 1).then_some(own);
    for (component_step, component) in each(organizer.element, "component") {
        for (procedure_step, procedure) in each(component, "procedure") {
            if !is_collection(procedure) || !is_done(procedure) {
                continue;
            }
            let step = format!("{}{component_step}{procedure_step}", organizer.step);
            specimens.procedures.insert(step.clone());
            let time = time_of(procedure);
            let mut none = true;
            for (role_step, role) in roles(procedure) {
                none = false;
                let id = identifier(role);
                let fields = type_of(role, anchors);
                let same = only.filter(|&only| {
                    id.is_none()
                        && (fields.is_empty() || fields == type_of(mentions[only].role, anchors))
                });
                match same {
                    Some(only) => mentions[only].collected.extend(time.clone()),
                    None => mentions.push(Mention {
                        holder: organizer.step.clone(),
                        step: format!("{step}{role_step}"),
                        role,
                        around: organizer.around.clone(),
                        collected: time.clone().into_iter().collect(),
                        act: written(time_of(procedure)),
                    }),
                }
            }
            if none {
                match (only, &time) {
                    (Some(only), _) => mentions[only].collected.extend(time),
                    (None, Some(Time::Written(written))) => beside.push(Beside {
                        gap: "specimen-time-not-held",
                        at: step,
                        holding: Some(written.clone()),
                    }),
                    (None, _) => {}
                }
            }
        }
    }
}

fn written(time: Option<Time>) -> Option<String> {
    match time {
        Some(Time::Written(written)) => Some(written),
        _ => None,
    }
}

/// The specimens the statements hold, as statements of their own: one for each id, whose type the
/// mentions of it agree on, and, with no id, one for each type and time. One with no id that
/// nothing names, no type and no collected time, is none and is reported.
pub(crate) fn found<'d>(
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
                beside.extend(roles(element).map(|(step, _)| Beside {
                    gap: "planned-specimen",
                    at: format!("{}{step}", statement.step),
                    holding: None,
                }));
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
        }));
        if statement.kind == "report" {
            collections(
                statement,
                anchors,
                &mut mentions,
                &mut specimens,
                &mut beside,
            );
        }
    }

    struct Group {
        id: Option<Id>,
        /// What tells it: its type, and, with no id, its time.
        told: Vec<String>,
        first: usize,
        mentions: Vec<usize>,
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
        if id.is_none() {
            let collected = written(mention.collected.first().cloned());
            if told.is_empty() && collected.is_none() {
                beside.push(Beside {
                    gap: "specimen-names-nothing",
                    at: mention.step.clone(),
                    holding: None,
                });
                continue;
            }
            told.extend(match collected {
                Some(time) => Some(format!("collected={time}")),
                None => mention.act.as_ref().map(|time| format!("time={time}")),
            });
        }
        let same = groups.iter_mut().find(|group| {
            group.id == id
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
            told: Some(group.told),
        });
    }
    (found, specimens, beside)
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

/// The words of a coding: its `originalText`, referenced or written, else its `displayName`.
fn words(coding: &Value, ctx: &Ctx) -> Option<String> {
    let originals = items(member(coding, "originalText"));
    originals
        .iter()
        .find_map(|original| referenced(original, ctx).map(on_one_line))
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
        let code = items(member(entity, "code")).first();
        // A translation's words are the code's where the code is a nullFlavor.
        let translations = code
            .filter(|code| attribute(code, "@nullFlavor").is_some())
            .into_iter()
            .flat_map(|code| items(member(code, "translation")));
        let words = code
            .into_iter()
            .chain(translations)
            .find_map(|coding| words(coding, ctx));
        let coded = code.is_some_and(|code| codings(code).into_iter().any(is_stated_code));
        let mut text = words;
        for (step, name) in each(entity, "name") {
            let Some(name) = said(name).next().filter(|name| is_name(name)) else {
                continue;
            };
            if text.is_none() && !coded {
                text = Some(name.to_owned());
            } else if text.as_deref() != Some(name) {
                let at = format!("{at}/0{step}");
                out.refuse(out.gap("specimen-name"), &at, Some(term::text(name)));
            }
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
