//! A relative of a Family History Organizer, and the conditions they had. Nothing here is written
//! of the person themself.

use crate::absent::{write_absent, write_node_absent};
use crate::coded::{codings, key_in, system_key, SNOMED_CT};
use crate::condition::{stating, NO_KNOWN_PROBLEMS};
use crate::detail::{stands, write_ages};
use crate::entry::{along, each, has_template, reported_words, said, value_of, whose};
use crate::naming::attribute;
use crate::narrative::{on_one_line, own_text, Anchors};
use crate::part::{coded_element, Coded};
use crate::section::Beside;
use crate::SPACE;
use cascade_convert::rules::{items, member};
use cascade_convert::term;
use cascade_convert::{Ctx, Make, Object, Out, Params, Reads, Rule, Subject};
use serde_json::Value;

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "family-status" => FamilyStatus::make,
        "relationship" => Relationship::make,
        "relative-name" => RelativeName::make,
        "relative-deceased" => RelativeDeceased::make,
        "family-narrative" => FamilyNarrative::make,
        "family-condition" => FamilyCondition::make,
        _ => return None,
    })
}

const XSD: &str = "http://www.w3.org/2001/XMLSchema#";
/// The templates of a Family History Death Observation and of a comment.
const DEATH: &str = "2.16.840.1.113883.10.20.22.4.47";
/// The template of an Age Observation.
const AGE: &str = "2.16.840.1.113883.10.20.22.4.31";
const COMMENT: &str = "2.16.840.1.113883.10.20.22.4.64";
/// The templates of a Family History Organizer and a Family History Observation.
const ORGANIZER: &str = "2.16.840.1.113883.10.20.22.4.45";
const OBSERVATION: &str = "2.16.840.1.113883.10.20.22.4.46";
/// SNOMED CT Dead, the value a Family History Death Observation states.
const DEAD: &str = "419099009";

const CONDITION_TEXT: &str = cascade!("familyConditionText");
const CONDITION_CODE: &str = cascade!("familyConditionCode");
const CONDITION_CODE_OTHER: &str = cascade!("familyConditionCodeInOtherSystem");
const CONTRIBUTED: &str = cascade!("contributedToDeath");
const AGE_AT_ONSET: &str = cascade!("ageAtOnset");
const ADDED_NOTE: &str = cascade!("addedNoteText");

fn boolean(truth: &str) -> cascade_convert::term::Term {
    term::typed(truth, format!("{XSD}boolean"))
}

/// Reports what of a coded element at `place` is not read.
fn report(said: &Coded, place: &str, out: &mut Out<'_, '_>) {
    for (gap, within, held) in &said.unread {
        out.refuse(
            out.gap(gap),
            &format!("{place}{within}"),
            Some(term::text(held.as_str())),
        );
    }
}

/// What a coded element that says nothing to write is reported holding.
fn held(element: &Value) -> Option<&str> {
    attribute(element, "@code")
        .or_else(|| attribute(element, "@displayName"))
        .or_else(|| attribute(element, "@nullFlavor"))
}

/// Whether a Family History Organizer names the relative it is of: a relationship, a name, or a reason the
/// relationship is absent.
pub(crate) fn has_relative(organizer: &Value) -> bool {
    along(organizer, &["subject", "relatedSubject"])
        .into_iter()
        .any(|(_, related)| {
            let stated = items(member(related, "code")).iter().any(|code| {
                ["@code", "@displayName", "@nullFlavor"]
                    .iter()
                    .any(|name| attribute(code, name).is_some())
                    || ["originalText", "translation"]
                        .iter()
                        .any(|name| member(code, name).is_some())
            });
            stated || names_someone(related)
        })
}

/// Whether a `relatedSubject` names the person.
pub(crate) fn names_someone(related: &Value) -> bool {
    along(related, &["subject", "name"])
        .into_iter()
        .any(|(_, name)| !written_name(name).is_empty())
}

/// The relationship codes a `relatedSubject` states, each with its system.
fn relationships(related: &Value) -> Vec<(String, &str)> {
    items(member(related, "code"))
        .iter()
        .flat_map(codings)
        .filter_map(|coding| {
            let system = attribute(coding, "@codeSystem").map(system_key);
            Some((system.unwrap_or_default(), attribute(coding, "@code")?))
        })
        .collect()
}

/// Whether a Family History Observation's own `subject` names another person than its organizer's relative: the
/// patient, or one that does not restate the relative, by its relationship codes and no other person. One that
/// says nothing changes nothing.
fn of_another(observation: &Value, organizer: &Value, document: &Value) -> bool {
    match whose(observation.get("subject"), document) {
        None => return false,
        Some(true) => return true,
        Some(false) => {}
    }
    let theirs = along(organizer, &["subject", "relatedSubject"]);
    along(observation, &["subject", "relatedSubject"])
        .into_iter()
        .any(|(_, own)| {
            !theirs.iter().any(|(_, their)| {
                let codes = relationships(own);
                let their_codes = relationships(their);
                !codes.is_empty()
                    && codes.iter().all(|code| their_codes.contains(code))
                    && own
                        .get("subject")
                        .is_none_or(|person| their.get("subject") == Some(person))
            })
        })
}

/// The Family History Observations of a section's entries that are no relative's: each reported,
/// holding its value's code. So is each observation of another template that a Family History
/// Organizer holds, which no rule reads, holding its value.
pub(crate) fn unrelated(section: &Value, at: &str, anchors: &Anchors) -> Vec<Beside> {
    let mut found = Vec::new();
    for (step, entry) in each(section, "entry") {
        let step = format!("{at}{step}");
        let mut alone: Vec<(String, &Value)> = each(entry, "observation")
            .map(|(within, observation)| (format!("{step}{within}"), observation))
            .collect();
        for (within, organizer) in each(entry, "organizer") {
            if !has_template(organizer, ORGANIZER) {
                continue;
            }
            let step = format!("{step}{within}");
            let related = has_relative(organizer);
            for (within, observation) in along(organizer, &["component", "observation"]) {
                let step = format!("{step}{within}");
                if !has_template(observation, OBSERVATION) {
                    found.push(Beside {
                        gap: "nested-not-read",
                        at: step,
                        holding: value_of(observation, anchors),
                    });
                } else if !related {
                    alone.push((step, observation));
                }
            }
        }
        for (step, observation) in alone {
            if has_template(observation, OBSERVATION) {
                let value = items(member(observation, "value")).iter().find_map(held);
                found.push(Beside {
                    gap: "family-observation",
                    at: step,
                    holding: value.map(str::to_owned),
                });
            }
        }
    }
    found
}

/// **family-status.** The status of a family history, from the organizer's `statusCode/@code`:
/// `completed`, and `nullified`, which is entered in error. Any other is reported.
struct FamilyStatus {
    predicate: String,
    gap: String,
}

impl FamilyStatus {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(FamilyStatus {
            gap: row.gap()?,
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for FamilyStatus {
    fn apply<'t>(&'t self, code: &Value, at: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let Some(written) = code.as_str() else {
            return;
        };
        match written {
            "completed" => out.write(&self.predicate, term::text("completed")),
            "nullified" => out.write(&self.predicate, term::text("entered-in-error")),
            _ => out.refuse(&self.gap, at, Some(term::text(written))),
        }
    }
}

/// **relationship.** What the relative is to the person: each code of the `code` of a
/// `relatedSubject` and of its translations, typed by its system, and its words.
struct Relationship {
    predicate: String,
    text: String,
}

impl Relationship {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(Relationship {
            text: row
                .optional_iri("text")
                .ok_or("relationship: the row names no `text`")?,
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for Relationship {
    reads!(
        "originalText",
        "@displayName",
        "@code",
        "@codeSystem",
        "@nullFlavor",
        "translation/@code",
        "translation/@codeSystem"
    );

    fn apply<'t>(&'t self, code: &Value, at: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let said = coded_element(code, ctx);
        report(&said, at, out);
        if said.is_empty() {
            out.refuse(out.gap("code"), at, held(code).map(term::text));
        }
        for typed in said.typed {
            out.write(&self.predicate, typed);
        }
        if let Some(words) = said.words {
            out.write(&self.text, term::text(words));
        }
        if let Some(reason) = said.absent {
            write_absent(&self.predicate, &reason, out);
        }
    }
}

/// **relative-name.** The relative's name as one string: the parts of the first `name`, or its
/// text. A further name, and one that states neither, is reported.
struct RelativeName {
    predicate: String,
    gap: String,
}

pub(crate) const NAME_PARTS: [&str; 4] = ["prefix", "given", "family", "suffix"];

impl RelativeName {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(RelativeName {
            gap: row.gap()?,
            predicate: row.predicate()?,
        }))
    }
}

/// A name as one string: its parts, or its text.
pub(crate) fn written_name(name: &Value) -> String {
    let mut words: Vec<&str> = NAME_PARTS
        .iter()
        .flat_map(|part| items(member(name, part)))
        .flat_map(said)
        .collect();
    if words.is_empty() {
        words = said(name).collect();
    }
    on_one_line(&words.join(" "))
}

impl Rule for RelativeName {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[])
    }

    fn apply<'t>(&'t self, subject: &Value, at: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        for (index, (step, name)) in each(subject, "name").enumerate() {
            let place = format!("{at}{step}");
            let words = written_name(name);
            if index == 0 && !words.is_empty() {
                // The words alone are read: what else the name states is listed as not carried.
                let mut parts = NAME_PARTS
                    .iter()
                    .flat_map(|part| each(name, part))
                    .filter(|(_, part)| said(part).next().is_some())
                    .peekable();
                if parts.peek().is_none() {
                    out.carried(&format!("{place}/#text"));
                }
                for (within, _) in parts {
                    out.carried(&format!("{place}{within}/#text"));
                }
                out.write(&self.predicate, term::text(words));
            } else {
                let held = Some(words)
                    .filter(|words| !words.is_empty())
                    .or_else(|| attribute(name, "@nullFlavor").map(str::to_owned));
                out.refuse(&self.gap, &place, held.map(term::text));
            }
        }
    }
}

/// **relative-deceased.** Whether the relative has died, as `sdtc:deceasedInd` says, or as a
/// `sdtc:deceasedTime` says by giving when.
struct RelativeDeceased {
    predicate: String,
    gap: String,
}

impl RelativeDeceased {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(RelativeDeceased {
            gap: row.gap()?,
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for RelativeDeceased {
    reads!("sdtc:deceasedInd/@value");

    fn apply<'t>(&'t self, subject: &Value, at: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let died = items(member(subject, "sdtc:deceasedTime"))
            .iter()
            .any(|time| member(time, "@value").is_some());
        if died {
            out.write(&self.predicate, boolean("true"));
        }
        for (step, indicator) in each(subject, "sdtc:deceasedInd") {
            match attribute(indicator, "@value").map(|value| value.trim_matches(SPACE)) {
                Some("true") => out.write(&self.predicate, boolean("true")),
                Some("false") if !died => out.write(&self.predicate, boolean("false")),
                value => {
                    let held = value.or_else(|| attribute(indicator, "@nullFlavor"));
                    out.refuse(&self.gap, &format!("{at}{step}"), held.map(term::text));
                }
            }
        }
    }
}

/// **family-narrative.** The passage each observation's `text` gives, a line each, in order.
struct FamilyNarrative {
    predicate: String,
}

impl FamilyNarrative {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(FamilyNarrative {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for FamilyNarrative {
    fn apply<'t>(&'t self, texts: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let each = match texts {
            Value::Array(items) => items.iter().collect(),
            one => vec![one],
        };
        // Each observation's text read on its own, as `own_text` reads a statement's, but for an
        // observation of another person, whose passage its report holds.
        let organizer = ctx.record.resource;
        let theirs: Vec<&Value> = along(organizer, &["component", "observation"])
            .into_iter()
            .filter(|(_, observation)| of_another(observation, organizer, ctx.record.envelope))
            .flat_map(|(_, observation)| items(member(observation, "text")))
            .collect();
        let mine: Vec<&Value> = along(organizer, &["component", "observation"])
            .into_iter()
            .filter(|(_, observation)| {
                has_template(observation, OBSERVATION)
                    && !of_another(observation, organizer, ctx.record.envelope)
            })
            .flat_map(|(_, observation)| items(member(observation, "text")))
            .collect();
        let passages: Vec<String> = each
            .into_iter()
            .filter(|text| mine.contains(text) || !theirs.contains(text))
            .filter_map(|text| own_text(&Value::Array(vec![text.clone()]), ctx))
            .collect();
        if !passages.is_empty() {
            out.write(&self.predicate, term::text(passages.join("\n")));
        }
    }
}

/// SNOMED CT No family history of (International 20260701).
const NO_FAMILY_HISTORY: &str = "160266009";

/// Whether a value says no condition is known: it states one of the codes of no known problems, as `condition.rs`
/// lists them, or No family history of.
fn says_none(value: &Value) -> bool {
    stating(value).into_iter().any(|coding| {
        key_in(coding, SNOMED_CT).is_some_and(|code| {
            code == NO_FAMILY_HISTORY || NO_KNOWN_PROBLEMS.contains(&code.as_str())
        })
    })
}

/// **family-condition.** A Family History Observation, as a condition node of the version: what
/// its `value` says, its age at onset, whether a Family History Death Observation says it was
/// part of what the relative died of, and its comments. One that is negated, is no event or does
/// not stand, or whose value says nothing or that none is known, is reported and no node is made.
/// So is one whose own `subject` names another person: it is reported with its words. Its own
/// time is reported: it is no onset.
struct FamilyCondition {
    predicate: String,
    condition: String,
    death: String,
    age: String,
    time: String,
}

impl FamilyCondition {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&[
            "condition",
            "death",
            "age",
            "time",
            "only-first",
            "comment",
            "another-subject",
            "nested-not-read",
        ])?;
        Ok(Box::new(FamilyCondition {
            condition: "condition".to_owned(),
            death: "death".to_owned(),
            age: "age".to_owned(),
            time: "time".to_owned(),
            predicate: row.predicate()?,
        }))
    }

    /// The Family History Death Observations under an observation, and the comments on it.
    fn related<'t>(
        &'t self,
        observation: &Value,
        at: &str,
        node: &str,
        ctx: &Ctx,
        out: &mut Out<'_, 't>,
    ) {
        for (step, relationship) in each(observation, "entryRelationship") {
            for (within, death) in each(relationship, "observation") {
                if !has_template(death, DEATH) {
                    let anchors = ctx.index.kept::<Anchors>();
                    if let Some(anchors) = anchors.filter(|_| !has_template(death, AGE)) {
                        let held = value_of(death, anchors).map(term::text);
                        let place = format!("{at}{step}{within}");
                        out.refuse(out.gap("nested-not-read"), &place, held);
                    }
                    continue;
                }
                let place = format!("{at}{step}{within}");
                let dead = items(member(death, "value"))
                    .iter()
                    .any(|value| key_in(value, SNOMED_CT).as_deref() == Some(DEAD));
                let caused = attribute(relationship, "@typeCode") == Some("CAUS")
                    && attribute(death, "@moodCode") == Some("EVN")
                    && stands(death);
                out.carried(&format!("{place}/@negationInd"));
                out.carried(&format!("{place}/@moodCode"));
                out.carried(&format!("{place}/statusCode/0/@code"));
                if dead && caused {
                    for (value, _) in each(death, "value") {
                        out.carried(&format!("{place}{value}/@code"));
                        out.carried(&format!("{place}{value}/@codeSystem"));
                    }
                    out.write_on(Subject::Node(node.to_owned()), CONTRIBUTED, boolean("true"));
                } else {
                    let said = items(member(death, "value")).iter().find_map(held);
                    out.refuse(out.gap(&self.death), &place, said.map(term::text));
                }
            }
            for (within, act) in each(relationship, "act") {
                if !has_template(act, COMMENT) {
                    continue;
                }
                let place = format!("{at}{step}{within}");
                let Some(words) = member(act, "text").and_then(|texts| own_text(texts, ctx)) else {
                    continue;
                };
                out.carried(&format!("{place}/text"));
                out.carried(&format!("{place}/@negationInd"));
                out.carried(&format!("{place}/statusCode/0/@code"));
                if stands(act) {
                    out.write_on(
                        Subject::Node(node.to_owned()),
                        ADDED_NOTE,
                        term::text(words),
                    );
                } else {
                    out.refuse(out.gap("comment"), &place, Some(term::text(words)));
                }
            }
        }
    }
}

impl Rule for FamilyCondition {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[])
    }

    fn apply<'t>(&'t self, observation: &Value, at: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        if of_another(observation, ctx.record.resource, ctx.record.envelope) {
            let Some(anchors) = ctx.index.kept::<Anchors>() else {
                return;
            };
            let words = reported_words("family-condition", observation, anchors);
            out.refuse(
                out.gap("another-subject"),
                at,
                words.clone().map(term::text),
            );
            for (step, text) in each(observation, "text") {
                let passage = own_text(&Value::Array(vec![text.clone()]), ctx);
                if let Some(passage) = passage.filter(|passage| Some(passage) != words.as_ref()) {
                    let place = format!("{at}{step}");
                    out.refuse(
                        out.gap("another-subject"),
                        &place,
                        Some(term::text(passage)),
                    );
                }
            }
            return;
        }
        out.carried(&format!("{at}/@negationInd"));
        out.carried(&format!("{at}/@moodCode"));
        out.carried(&format!("{at}/statusCode/0/@code"));
        let happened = attribute(observation, "@moodCode") == Some("EVN") && stands(observation);
        let mut values = each(observation, "value");
        let value = values.next();
        let said = value
            .as_ref()
            .map(|(_, value)| coded_element(value, ctx))
            .unwrap_or_default();
        let none = value.as_ref().is_some_and(|(_, value)| says_none(value));
        if !happened || none || said.is_empty() {
            let held = value.and_then(|(_, value)| held(value));
            out.refuse(out.gap(&self.condition), at, held.map(term::text));
            return;
        }
        for (step, effective) in along(observation, &["effectiveTime"]) {
            let written = attribute(effective, "@value")
                .or_else(|| {
                    ["low", "high"]
                        .iter()
                        .flat_map(|bound| items(member(effective, bound)))
                        .find_map(|bound| attribute(bound, "@value"))
                })
                .or_else(|| attribute(effective, "@nullFlavor"));
            out.refuse(
                out.gap(&self.time),
                &format!("{at}{step}"),
                written.map(term::text),
            );
        }
        for (step, other) in values {
            let held = held(other).map(term::text);
            out.refuse(out.gap("only-first"), &format!("{at}{step}"), held);
        }
        let node = format!("family-member-condition{at}");
        out.write_on(
            Subject::Version,
            &self.predicate,
            Object::Node(node.clone()),
        );
        if let Some((step, value)) = value {
            let place = format!("{at}{step}");
            report(&said, &place, out);
            for part in [
                "@code",
                "@codeSystem",
                "@displayName",
                "@nullFlavor",
                "originalText",
            ] {
                out.carried(&format!("{place}/{part}"));
            }
            for (translation, _) in each(value, "translation") {
                out.carried(&format!("{place}{translation}/@code"));
                out.carried(&format!("{place}{translation}/@codeSystem"));
                out.carried(&format!("{place}{translation}/@nullFlavor"));
            }
        }
        let on = |node: &str| Subject::Node(node.to_owned());
        if let Some(words) = said.words {
            out.write_on(on(&node), CONDITION_TEXT, term::text(words));
        }
        for (code, is_iri) in said.codes {
            let predicate = if is_iri {
                CONDITION_CODE
            } else {
                CONDITION_CODE_OTHER
            };
            out.write_on(on(&node), predicate, code);
        }
        if let Some(reason) = said.absent {
            write_node_absent(&node, CONDITION_CODE, &reason, out);
        }
        self.related(observation, at, &node, ctx, out);
        let age = (format!("age-at-onset{at}"), on(&node), AGE_AT_ONSET);
        write_ages(observation, at, age, out.gap(&self.age), out);
    }
}
