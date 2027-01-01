//! What a statement says beside what it is: its comments, where a finding is, the age it began,
//! what supports it, why it was done or not, what followed it and which dose it was.

use crate::absent::write_node_absent;
use crate::allergy::{manifest, node_time};
use crate::coded::{code_key, key_in, writes_name, SNOMED_CT};
use crate::entry::said;
use crate::entry::{
    along, each, fields_of, has_template, id_of, is_visits, Around, Keying, Statement, Statements,
};
use crate::naming::{self, attribute, identifier, identifier_of, Id};
use crate::narrative::{own_text, Anchors};
use crate::part::CodedPart;
use crate::result::AGE_UNITS;
use crate::statement::FirstTime;
use crate::{NULL_FLAVORS, SPACE};
use cascade_convert::rules::{items, member, read_decimal};
use cascade_convert::term;
use cascade_convert::{CodeSystems, Ctx, Make, Object, Out, Params, Reads, Rule, Subject};
use serde_json::Value;
use std::collections::{BTreeSet, HashMap};

const EVIDENCE_DETAIL: &str = cascade!("evidenceDetail");
const REASON_CONDITION: &str = cascade!("reasonCondition");
const DOSE_NUMBER: &str = cascade!("doseNumber");
const REACTION_DATE: &str = cascade!("vaccinationReactionDate");
const XSD_INTEGER: &str = "http://www.w3.org/2001/XMLSchema#integer";

pub(crate) const PROBLEM: &str = "2.16.840.1.113883.10.20.22.4.4";
/// The kind of record a listed problem is, as its table calls it.
pub(crate) const CONDITION: &str = "Condition";
const AGE: &str = "2.16.840.1.113883.10.20.22.4.31";
const ADMINISTERED_ACT: &str = "2.16.840.1.113883.10.20.22.4.118";
const ACT_REASON: &str = "2.16.840.1.113883.5.8";
/// The codes of HL7's No Immunization Reason value set, 2.16.840.1.113883.1.11.19717: the
/// children of ActReason's `_ActNoImmunizationReason` (HL7 UTG, v3-ActReason, read 2026-12-29).
const NO_IMMUNIZATION_REASONS: [&str; 8] = [
    "IMMUNE", "MEDPREC", "OSTOCK", "PATOBJ", "PHILISOP", "RELIG", "VACEFF", "VACSAF",
];

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "comment" => Comment::make,
        "finding-site" => FindingSite::make,
        "onset-age" => OnsetAge::make,
        "evidence" => Evidence::make,
        "refusal-reason" => RefusalReason::make,
        "procedure-reason" => ProcedureReason::make,
        "vaccination-reaction" => VaccinationReaction::make,
        "dose-number" => DoseNumber::make,
        "priority-preference" => PriorityPreference::make,
        _ => return None,
    })
}

/// Whether a nested act says what is or was: not negated, and its `statusCode`, where it states
/// one, completed or active.
pub(crate) fn stands(act: &Value) -> bool {
    attribute(act, "@negationInd") != Some("true")
        && items(member(act, "statusCode"))
            .iter()
            .filter_map(|status| attribute(status, "@code"))
            .all(|code| matches!(code, "completed" | "active"))
}

/// The observations a statement's `entryRelationship`s of one `typeCode` hold, each with its step
/// from the statement.
fn supporting(statement: &Value) -> impl Iterator<Item = (String, &Value)> {
    each(statement, "entryRelationship")
        .filter(|(_, relationship)| attribute(relationship, "@typeCode") == Some("SPRT"))
        .flat_map(|(step, relationship)| {
            each(relationship, "observation")
                .map(move |(within, observation)| (format!("{step}{within}"), observation))
        })
}

/// What a supporting observation may state and be no more than a pointer to a record: its id
/// and a code.
const POINTER: [&str; 4] = ["templateId", "id", "code", "statusCode"];

fn is_pointer(observation: &Value) -> bool {
    identifier(observation).is_some()
        && observation.as_object().is_some_and(|members| {
            members
                .keys()
                .all(|name| name.starts_with('@') || POINTER.contains(&name.as_str()))
        })
}

fn is_event(observation: &Value) -> bool {
    attribute(observation, "@moodCode") == Some("EVN")
}

/// The statements a problem's supporting observations are: each event (mood EVN) that names
/// what was observed, a record of its own, which the problem's evidence names. None is made of
/// one whose id another statement of the document states, nor of one that holds an id and a code
/// and no more: the evidence names the record the id is of (`linked`).
pub(crate) fn observed<'d>(
    statements: &[Statement<'d>],
    anchors: &Anchors,
    systems: &CodeSystems,
) -> Vec<Statement<'d>> {
    let stated: Vec<Id> = statements
        .iter()
        .filter_map(|statement| identifier(statement.element))
        .collect();
    statements
        .iter()
        .filter(|statement| statement.kind == "problem")
        .flat_map(|problem| {
            supporting(problem.element)
                .filter(|(_, observation)| {
                    is_event(observation)
                        && !is_pointer(observation)
                        && !identifier(observation).is_some_and(|id| stated.contains(&id))
                        && each(observation, "code")
                            .any(|(_, code)| writes_name(code, anchors, systems))
                })
                .map(|(step, observation)| Statement {
                    kind: "supporting-observation".to_owned(),
                    step: format!("{}{step}", problem.step),
                    element: observation,
                    note: None,
                    around: Around {
                        act: None,
                        first_of_entry: false,
                        ..problem.around.clone()
                    },
                    class: Default::default(),
                    told: None,
                })
        })
        .filter(|found| !statements.iter().any(|one| one.step == found.step))
        .collect()
}

/// What the evidence of a supporting observation that is no record names.
pub(crate) struct Linked {
    record: String,
    /// The observation's id.
    id: String,
    /// Whether the observation states what the statement it is the record of does not.
    says_more: bool,
}

/// What `linked` looks among.
pub(crate) struct Among<'a, 'd> {
    pub(crate) document: &'d Value,
    pub(crate) statements: &'a [Statement<'d>],
    /// The statements that are about another person.
    pub(crate) theirs: &'a [Statement<'d>],
    /// The record of each statement, by its step.
    pub(crate) records: &'a HashMap<String, String>,
    /// The custodian's scope and the patient's.
    pub(crate) custodian: Option<&'a Id>,
    pub(crate) patient: Option<&'a Id>,
    /// The key lines of every kind, and of a supporting observation.
    pub(crate) lines: [&'a [String]; 2],
    pub(crate) with: Keying<'a>,
}

/// For each supporting observation that is no record and has an id, by its step: the one record
/// the statements of the document with that id are; where no statement has it, and the
/// observation is a pointer, the record the id names in the document's scope.
pub(crate) fn linked(among: &Among) -> HashMap<String, Linked> {
    let mut linked = HashMap::new();
    let of_another: Vec<Id> = among
        .theirs
        .iter()
        .filter_map(|statement| identifier(statement.element))
        .collect();
    let problems = among
        .statements
        .iter()
        .filter(|statement| statement.kind == "problem");
    for problem in problems {
        for (step, observation) in supporting(problem.element) {
            let step = format!("{}{step}", problem.step);
            let Some(id) = identifier(observation) else {
                continue;
            };
            // One about another person, or whose id is such a statement's, names no record.
            if of_another.contains(&id) || crate::entry::subject_of(among.document, &step).is_some()
            {
                continue;
            }
            if among.records.contains_key(&step) {
                continue;
            }
            let mut with_id: Vec<(&Statement, &str)> = among
                .statements
                .iter()
                .filter(|one| id_of(one, among.document).as_ref() == Some(&id))
                .filter_map(|one| Some((one, among.records.get(&one.step)?.as_str())))
                .collect();
            // The problem list's record, where a visit's diagnosis has the id too.
            if with_id.iter().any(|(one, _)| !is_visits(one)) {
                with_id.retain(|(one, _)| !is_visits(one));
            }
            let names: BTreeSet<&str> = with_id
                .iter()
                .filter(|(one, _)| one.step != problem.step)
                .map(|(_, record)| *record)
                .collect();
            let mut names = names.into_iter();
            let found =
                match (names.next(), names.next()) {
                    (Some(record), None) => {
                        let said = fields_of(observation, among.lines, among.with);
                        let says_more = !with_id.iter().filter(|(_, other)| *other == record).any(
                            |(one, _)| {
                                said.is_subset(&fields_of(one.element, among.lines, among.with))
                            },
                        );
                        Some(Linked {
                            record: record.to_owned(),
                            id: id.written(),
                            says_more,
                        })
                    }
                    (None, _) if with_id.is_empty() && is_pointer(observation) => {
                        among.custodian.zip(among.patient).map(|_| Linked {
                            record: naming::named(&naming::Naming {
                                document: "",
                                selector: "",
                                custodian: among.custodian,
                                patient: among.patient,
                                id: Some(&id),
                                repeated: false,
                                told: None,
                            })
                            .name,
                            id: id.written(),
                            says_more: false,
                        })
                    }
                    _ => None,
                };
            linked.extend(found.map(|found| (step, found)));
        }
    }
    linked
}

/// **comment.** A Comment Activity's text, a note on the statement it is under: the passage its
/// `text` references, else the text written there. One that is negated or not done is reported.
struct Comment {
    predicate: String,
}

impl Comment {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&["comment"])?;
        Ok(Box::new(Comment {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for Comment {
    reads!("text", "statusCode/@code", "@negationInd");

    fn apply<'t>(&'t self, act: &Value, at: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let Some(words) = member(act, "text").and_then(|texts| own_text(texts, ctx)) else {
            return;
        };
        if stands(act) {
            out.write(&self.predicate, term::text(words));
        } else {
            out.refuse(out.gap("comment"), at, Some(term::text(words)));
        }
    }
}

/// The IRI predicates a `coded-part` of a row writes, from the row's `code` and `other`.
fn coded(row: &mut Params, predicate: String) -> Result<CodedPart, String> {
    let code = row.optional_iri("code").ok_or("the row names no `code`")?;
    let other = row
        .optional_iri("other")
        .ok_or("the row names no `other`")?;
    Ok(CodedPart::new(predicate, code, other))
}

/// **finding-site.** A problem's `value` narrowed by a `qualifier` that names a finding site
/// (SNOMED CT 363698007): the site's words and codes, read as `coded-part` reads them, one text
/// for each site. Any other qualifier says something narrower than the value's code, and is
/// reported.
struct FindingSite {
    part: CodedPart,
    gap: String,
}

const FINDING_SITE: &str = "363698007";

impl FindingSite {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&["qualified-code", "beside-null-flavor", "qualifier"])?;
        let predicate = row.predicate()?;
        Ok(Box::new(FindingSite {
            part: coded(row, predicate)?,
            gap: "qualifier".to_owned(),
        }))
    }
}

impl Rule for FindingSite {
    reads!(
        "qualifier/name/@code",
        "qualifier/name/@codeSystem",
        "qualifier/value/originalText",
        "qualifier/value/@displayName",
        "qualifier/value/@code",
        "qualifier/value/@codeSystem",
        "qualifier/value/@nullFlavor",
        "qualifier/value/translation/@code",
        "qualifier/value/translation/@codeSystem"
    );

    fn apply<'t>(&'t self, value: &Value, at: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        for value_held in items(Some(value)) {
            for (step, qualifier) in each(value_held, "qualifier") {
                // HL7's CCD writes the name with no codeSystem.
                let site =
                    each(qualifier, "name").any(|(_, name)| match attribute(name, "@codeSystem") {
                        Some(_) => key_in(name, SNOMED_CT).as_deref() == Some(FINDING_SITE),
                        None => attribute(name, "@code") == Some(FINDING_SITE),
                    });
                if site {
                    for (within, site) in each(qualifier, "value") {
                        let at = format!("{at}{step}{within}");
                        if CodedPart::states_nothing(site, ctx) {
                            out.refuse(out.gap(&self.gap), &at, unstated(site));
                        } else {
                            self.part.apply(site, &at, ctx, out);
                        }
                    }
                    continue;
                }
                let held = ["value", "name"].into_iter().find_map(|name| {
                    each(qualifier, name).find_map(|(_, held)| {
                        attribute(held, "@displayName").or_else(|| attribute(held, "@code"))
                    })
                });
                if let Some(held) = held {
                    out.refuse(out.gap(&self.gap), at, Some(term::text(held)));
                }
            }
        }
    }
}

/// **onset-age.** The age at which a problem began: the value of its Age Observation, a quantity,
/// its unit a UCUM code where it is one of age. The first age stated is carried and a differing
/// one reported; an Age Observation that is negated or not done is reported.
struct OnsetAge {
    predicate: String,
    gap: String,
}

impl OnsetAge {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&["only-first"])?;
        Ok(Box::new(OnsetAge {
            gap: row.gap()?,
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for OnsetAge {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[])
    }

    fn apply<'t>(&'t self, problem: &Value, _: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let age = (
            "age-at-onset".to_owned(),
            Subject::Version,
            self.predicate.as_str(),
        );
        write_ages(problem, "", age, &self.gap, out);
    }
}

/// Writes the age the first Age Observation under a statement states, as a quantity node `node`
/// that `on` links by `predicate`, the statement standing at `at`. One that does not stand,
/// states no number, or states another age than the first is reported.
pub(crate) fn write_ages<'t>(
    statement: &Value,
    at: &str,
    (node, on, predicate): (String, Subject, &'t str),
    gap: &str,
    out: &mut Out<'_, 't>,
) {
    let mut first: Option<(&str, Option<&str>)> = None;
    for (step, observation) in along(statement, &["entryRelationship", "observation"]) {
        if !has_template(observation, AGE) {
            continue;
        }
        let step = format!("{at}{step}");
        for (within, value) in each(observation, "value") {
            let place = format!("{step}{within}");
            let written = attribute(value, "@value");
            let unit =
                attribute(value, "@unit").filter(|unit| !unit.trim_matches(SPACE).is_empty());
            for member in ["@value", "@unit", "@nullFlavor"] {
                out.carried(&format!("{place}/{member}"));
            }
            if !stands(observation) {
                if let Some(written) = written {
                    out.refuse(gap, &step, Some(term::text(written)));
                }
                continue;
            }
            let Some(written) = written else {
                // No age is absent for a reason: the nullFlavor is reported.
                if let Some(flavor) = attribute(value, "@nullFlavor") {
                    out.refuse(gap, &step, Some(term::text(flavor)));
                }
                continue;
            };
            if let Some(age) = first {
                if age != (written, unit) {
                    out.refuse(out.gap("only-first"), &step, Some(term::text(written)));
                }
                continue;
            }
            let Some(decimal) = read_decimal(written) else {
                out.refuse(gap, &step, Some(term::text(written)));
                continue;
            };
            first = Some((written, unit));
            out.write_on(on.clone(), predicate, Object::Node(node.clone()));
            let ucum = unit.filter(|unit| AGE_UNITS.contains(unit));
            let read = cascade_convert::write::Quantity {
                written,
                canonical: &decimal,
                comparator: None,
                ucum: ucum.map(term::text),
                unit: unit.map(term::text),
            };
            cascade_convert::write::quantity(&node, read, out);
        }
    }
}

/// **evidence.** What supports a problem: an evidence for each supporting observation
/// (`typeCode` SPRT), naming the record the observation is, or that its id is of. One that is
/// negated or not done, or no event, or that names nothing and is no record, supports nothing
/// and is reported. One that states more than the record its id is of is reported too.
struct Evidence {
    predicate: String,
    gap: String,
}

impl Evidence {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&["mention"])?;
        Ok(Box::new(Evidence {
            gap: row.gap()?,
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for Evidence {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[])
    }

    fn apply<'t>(&'t self, problem: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let statements = ctx.index.kept::<Statements>();
        for (step, observation) in supporting(problem) {
            let from = format!("{}{step}", ctx.record.step);
            let linked = statements.and_then(|kept| kept.linked.get(&from));
            if let Some(mood) = attribute(observation, "@moodCode").filter(|mood| *mood != "EVN") {
                out.refuse(&self.gap, &step, Some(term::text(mood)));
                continue;
            }
            let record = statements
                .and_then(|kept| kept.records.get(&from))
                .or(linked.map(|linked| &linked.record))
                .filter(|_| is_event(observation) && stands(observation));
            let Some(record) = record else {
                out.refuse(&self.gap, &step, None);
                continue;
            };
            if let Some(linked) = linked.filter(|linked| linked.says_more) {
                out.refuse(out.gap("mention"), &step, Some(term::text(&linked.id)));
            }
            let node = format!("evidence{}{step}", ctx.record.step);
            out.write_on(
                Subject::Version,
                &self.predicate,
                Object::Node(node.clone()),
            );
            out.write_on(
                Subject::Node(node),
                EVIDENCE_DETAIL,
                term::iri(record.as_str()),
            );
        }
    }
}

/// **refusal-reason.** Why something was not done: a Refusal Reason's `code` where it is of the
/// No Immunization Reason value set, else its `value`, as `coded-part` reads it. One that is
/// negated or not done gives no reason and is reported, as is a `value` beside such a code.
struct RefusalReason {
    part: CodedPart,
}

impl RefusalReason {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&["qualified-code", "beside-null-flavor", "reason"])?;
        let predicate = row.predicate()?;
        Ok(Box::new(RefusalReason {
            part: coded(row, predicate)?,
        }))
    }
}

/// What a report of a code that gives no reason holds: the code, else its words, else its
/// nullFlavor.
fn code_or_words(code: &Value) -> Option<term::Term> {
    attribute(code, "@code")
        .map(str::to_owned)
        .or_else(|| {
            items(member(code, "originalText"))
                .iter()
                .find_map(|original| said(original).next().map(str::to_owned))
        })
        .or_else(|| attribute(code, "@displayName").map(str::to_owned))
        .or_else(|| attribute(code, "@nullFlavor").map(str::to_owned))
        .map(term::text)
}

/// What a report of an element under a nullFlavor holds: its words, else the nullFlavor.
fn unstated(element: &Value) -> Option<term::Term> {
    attribute(element, "@displayName")
        .or_else(|| attribute(element, "@nullFlavor"))
        .map(term::text)
}

/// The code of an element, else its words: what a report of it holds.
fn held(element: &Value) -> Option<term::Term> {
    attribute(element, "@code")
        .or_else(|| attribute(element, "@displayName"))
        .map(term::text)
}

impl Rule for RefusalReason {
    reads!(
        "code/@code",
        "code/@codeSystem",
        "code/@displayName",
        "code/@nullFlavor",
        "code/originalText",
        "code/translation/@code",
        "code/translation/@codeSystem",
        "value/@code",
        "value/@codeSystem",
        "value/@displayName",
        "value/@nullFlavor",
        "value/originalText",
        "value/translation/@code",
        "value/translation/@codeSystem",
        "statusCode/@code",
        "@negationInd"
    );

    fn apply<'t>(&'t self, refusal: &Value, at: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let listed = each(refusal, "code").find(|(_, code)| {
            key_in(code, ACT_REASON).is_some()
                && attribute(code, "@code")
                    .is_some_and(|code| NO_IMMUNIZATION_REASONS.contains(&code))
        });
        let value = each(refusal, "value").next();
        let beside = listed.as_ref().and(value.as_ref());
        let Some((step, reason)) = listed.as_ref().or(value.as_ref()) else {
            for (step, code) in each(refusal, "code") {
                if let Some(held) = code_or_words(code) {
                    out.refuse(out.gap("reason"), &format!("{at}{step}"), Some(held));
                }
            }
            return;
        };
        if !stands(refusal) {
            out.refuse(out.gap("reason"), at, held(reason));
            return;
        }
        if let Some((step, value)) = beside {
            if let Some(held) = held(value) {
                out.refuse(out.gap("reason"), &format!("{at}{step}"), Some(held));
            }
        }
        let at = format!("{at}{step}");
        if CodedPart::states_nothing(reason, ctx) {
            out.refuse(out.gap("reason"), &at, unstated(reason));
        } else {
            self.part.apply(reason, &at, ctx, out);
        }
    }
}

/// **procedure-reason.** Why a procedure was done or a vaccine given: an Indication's `value` as
/// `coded-part` reads it, and, where its id is one of a Problem Observation of the document that
/// is a condition's record, that record. One that is negated or not done gives no reason and is
/// reported. So is its id where no condition has it and it states no value, or where it is of a
/// Problem Observation whose record is no condition.
struct ProcedureReason {
    part: CodedPart,
}

impl ProcedureReason {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&[
            "qualified-code",
            "beside-null-flavor",
            "reason",
            "reference",
        ])?;
        let predicate = row.predicate()?;
        Ok(Box::new(ProcedureReason {
            part: coded(row, predicate)?,
        }))
    }
}

/// The record of the one condition of the document with one of an element's ids, neither
/// negated nor saying none is known, and whether a Problem Observation that is a record of
/// another kind has one of them.
pub(crate) fn problem_named<'a>(element: &Value, ctx: &'a Ctx) -> (Option<&'a str>, bool) {
    let found: Vec<&(bool, String)> = each(element, "id")
        .flat_map(|(_, id)| problems_with(id, ctx))
        .collect();
    let other = found.iter().any(|(condition, _)| !condition);
    let records: BTreeSet<&str> = found
        .into_iter()
        .filter(|(condition, _)| *condition)
        .map(|(_, record)| record.as_str())
        .collect();
    let mut records = records.into_iter();
    (records.next().filter(|_| records.next().is_none()), other)
}

/// The records of the Problem Observations that have an `id`, as `Statements::problems` holds them.
fn problems_with<'a>(id: &Value, ctx: &'a Ctx) -> &'a [(bool, String)] {
    let kept = ctx.index.kept::<Statements>();
    kept.zip(identifier_of(id))
        .and_then(|(kept, id)| kept.problems.get(&id))
        .map_or(&[], Vec::as_slice)
}

/// Whether an `id` is that of a condition of the document.
pub(crate) fn names_condition(id: &Value, ctx: &Ctx) -> bool {
    problems_with(id, ctx)
        .iter()
        .any(|(condition, _)| *condition)
}

impl Rule for ProcedureReason {
    reads!(
        "value/@code",
        "value/@codeSystem",
        "value/@displayName",
        "value/@nullFlavor",
        "value/originalText",
        "value/translation/@code",
        "value/translation/@codeSystem",
        "statusCode/@code",
        "@negationInd"
    );

    fn apply<'t>(&'t self, indication: &Value, at: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let id = each(indication, "id").find_map(|(step, id)| {
            let held = attribute(id, "@extension").or_else(|| attribute(id, "@root"))?;
            Some((step, held))
        });
        if !stands(indication) {
            let stated = each(indication, "value").find_map(|(_, value)| held(value));
            out.refuse(out.gap("reason"), at, stated);
            return;
        }
        for (step, value) in each(indication, "value") {
            let at = format!("{at}{step}");
            if CodedPart::states_nothing(value, ctx) {
                out.refuse(out.gap("reason"), &at, unstated(value));
            } else {
                self.part.apply(value, &at, ctx, out);
            }
        }
        let (problem, other) = problem_named(indication, ctx);
        if let Some(record) = problem {
            out.write(REASON_CONDITION, term::iri(record));
        }
        if let Some((step, written)) = id {
            out.carried(&format!("{at}{step}/@root"));
            out.carried(&format!("{at}{step}/@extension"));
            if problem.is_none() && (other || member(indication, "value").is_none()) {
                out.refuse(out.gap("reference"), at, Some(term::text(written)));
            }
        }
    }
}

/// **vaccination-reaction.** A Reaction Observation of a vaccination, a node of the version: its
/// manifestation, as an allergy's reaction states one, and its date, its `effectiveTime`'s value
/// or low. One that is negated or not done is reported.
struct VaccinationReaction {
    predicate: String,
    systems: Vec<String>,
    gap: String,
    date: FirstTime,
}

impl VaccinationReaction {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&["code", "code-system", "time-not-read", "null-flavor"])?;
        Ok(Box::new(VaccinationReaction {
            systems: row
                .text("systems")?
                .split_whitespace()
                .map(str::to_owned)
                .collect(),
            gap: row.gap()?,
            date: FirstTime::new(
                REACTION_DATE.to_owned(),
                vec!["value".to_owned(), "low".to_owned()],
                Vec::new(),
                None,
            )?,
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for VaccinationReaction {
    reads!(
        "value/@code",
        "value/@codeSystem",
        "value/@displayName",
        "value/@nullFlavor",
        "value/originalText",
        "value/translation/@code",
        "value/translation/@codeSystem",
        "effectiveTime/@value",
        "effectiveTime/@nullFlavor",
        "effectiveTime/low/@value",
        "effectiveTime/low/@nullFlavor",
        "statusCode/@code",
        "@negationInd"
    );

    fn apply<'t>(&'t self, reaction: &Value, at: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        if !stands(reaction) {
            out.refuse(&self.gap, at, None);
            return;
        }
        let key = format!("vaccination-reaction{}{at}", ctx.record.step);
        let on = Subject::Node(key.clone());
        let mut wrote = manifest(reaction, at, &on, &self.systems, ctx, out);
        if let Some(times) = member(reaction, "effectiveTime") {
            let timed = self
                .date
                .read(times, &format!("{at}/effectiveTime"), ctx, out);
            wrote |= node_time(&key, REACTION_DATE, timed, out);
        }
        if wrote {
            out.write_on(Subject::Version, &self.predicate, Object::Node(key));
        }
    }
}

/// **dose-number.** Which dose of its series a vaccination was, on its one `protocolApplied`
/// node: the `repeatNumber` of one that happened (mood EVN; of one planned it counts the doses
/// allowed), and the `sequenceNumber` of a Substance Administered Act. The first stated is
/// carried and a differing one reported.
struct DoseNumber {
    predicate: String,
    gap: String,
}

impl DoseNumber {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&["null-flavor"])?;
        Ok(Box::new(DoseNumber {
            gap: row.gap()?,
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for DoseNumber {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[])
    }

    fn apply<'t>(&'t self, given: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        // Each number stated, with the step of what states it.
        let mut stated: Vec<(String, &str)> = Vec::new();
        let mut reason = None;
        if attribute(given, "@moodCode") == Some("EVN") {
            for (step, number) in each(given, "repeatNumber") {
                out.carried(&format!("{step}/@value"));
                out.carried(&format!("{step}/@nullFlavor"));
                if let Some(flavor) = attribute(number, "@nullFlavor") {
                    match ctx.codes.mapped(NULL_FLAVORS, &code_key(flavor)) {
                        Some(listed) => reason = reason.or(Some(listed)),
                        None => out.refuse(out.gap("null-flavor"), "", Some(term::text(flavor))),
                    }
                }
                stated.extend(attribute(number, "@value").map(|value| (step, value)));
            }
        }
        for (step, relationship) in each(given, "entryRelationship") {
            let Some((_, act)) =
                each(relationship, "act").find(|(_, act)| has_template(act, ADMINISTERED_ACT))
            else {
                continue;
            };
            for (within, number) in each(relationship, "sequenceNumber") {
                out.carried(&format!("{step}{within}/@value"));
                let Some(value) = attribute(number, "@value") else {
                    continue;
                };
                if stands(act) {
                    stated.push((step.clone(), value));
                } else {
                    out.refuse(&self.gap, &step, Some(term::text(value)));
                }
            }
        }
        let mut numbers = stated
            .into_iter()
            .filter(|(_, value)| !value.trim_matches(SPACE).is_empty());
        let first = numbers.next();
        if first.is_none() && reason.is_none() {
            return;
        }
        let node = "protocol-applied";
        out.write_on(
            Subject::Version,
            &self.predicate,
            Object::Node(node.to_owned()),
        );
        let Some((_, first)) = first else {
            if let Some(reason) = reason {
                write_node_absent(node, DOSE_NUMBER, reason, out);
            }
            return;
        };
        let digits = first.trim_matches(SPACE);
        let positive = digits.bytes().all(|byte| byte.is_ascii_digit())
            && digits.bytes().any(|byte| byte != b'0');
        let number = if positive {
            term::typed(digits, XSD_INTEGER)
        } else {
            term::text(first)
        };
        out.write_on(Subject::Node(node.to_owned()), DOSE_NUMBER, number);
        for (step, other) in numbers {
            if other.trim_matches(SPACE) != digits {
                out.refuse(&self.gap, &step, Some(term::text(other)));
            }
        }
    }
}

/// **priority-preference.** Reads of a Priority Preference only the template that says it is
/// one, so that what it states is listed as not carried apart from a planned act's other
/// relationships: no term holds a procedure's priority.
struct PriorityPreference;

impl PriorityPreference {
    fn make(_: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(PriorityPreference))
    }
}

impl Rule for PriorityPreference {
    reads!("templateId/@root");

    fn apply<'t>(&'t self, _: &Value, _: &str, _: &Ctx, _: &mut Out<'_, 't>) {}
}
