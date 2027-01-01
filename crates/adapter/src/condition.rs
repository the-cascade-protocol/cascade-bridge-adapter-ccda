//! The rules of a problem alone: its clinical status, and what its negation says.

use crate::coded::{
    code_key, key_in, read, says_why_absent, system_key, writes_name, Read, LOINC, SNOMED_CT,
};
use crate::entry::{along, each, said, status_values, Statements, PROBLEM_STATUS};
use crate::labels_of;
use crate::naming::attribute;
use crate::narrative::{is_visible, Anchors};
use crate::none_known::{
    self, denies_what, passed_over, take_out, Of, Said, Says, Slot, Stated, NO_CURRENT_PROBLEMS,
};
use crate::part::{denied, negated};
use crate::statement::{write_true, CodedName};
use crate::time::{documented, is_earlier, read_time, stop_by_width, write_earliest};
use cascade_convert::rules::{items, member};
use cascade_convert::term;
use cascade_convert::{CodeSystems, Ctx, Make, Out, Params, Rule};
use serde_json::{json, Value};

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "problem-status" => ProblemStatus::make,
        "problem-codes" => ProblemCodes::make,
        "problem-stated-absent" => ProblemStatedAbsent::make,
        "asserted-date" => AssertedDate::make,
        "problem-name" => ProblemName::make,
        _ => return None,
    })
}

/// The map from a problem status, a SNOMED CT code, to a clinical status.
pub(crate) const PROBLEM_STATUSES: &str = "problem-statuses";
/// The map from a concern act's status to a clinical status.
pub(crate) const CONCERN_STATUSES: &str = "concern-statuses";

/// **problem-status.** A problem's clinical status.
///
/// It is the first value of its Problem Status Observations that is a SNOMED CT code the
/// adapter's map of problem statuses holds, as the map reads it. A status value's code that is
/// no such code is reported at the code, holding it. A status value's `displayName` is reported
/// at the name, holding it, unless its code is one the map holds and the name is one of the
/// code's labels.
///
/// Where no status observation states a code and the problem has ended, as `end_come` reads its
/// `effectiveTime`, and a concern act holds it, the status is `inactive`, whatever the act's
/// `statusCode`, which is reported at the act's status, holding it. C-CDA R2.1 Problem Concern Act: "The statusCode of
/// the Problem Concern Act is the definitive indication of the status of the concern, whereas the
/// effectiveTime of the nested Problem Observation is the definitive indication of whether or not
/// the underlying condition is resolved". C-CDA on FHIR CF-problems, of a high: "suggest setting
/// .clinicalStatus to inactive".
///
/// A visit's diagnosis has no concern act, and an end of it that has come gives no status: it is
/// reported at the end, holding it. C-CDA R2.1 Encounter Diagnosis holds problems "at the close
/// of a visit or that need to be followed after the visit", so the end may be the visit's, and a
/// problem still followed would read as over. That is a choice: the Problem Observation's own
/// page says a high "does indicate that the problem has been resolved". The end stays the
/// problem's abatement date, as the source states it.
///
/// Where it has not ended, the status is the concern act's `statusCode`, as the adapter's map of
/// concern statuses reads it, and one the map does not hold is reported at the act's status,
/// holding it: a concern that is over does not say the problem is. Where a status observation
/// states a code and none is read, the act's status is not read in its place: it is reported at
/// the act's status, holding it.
struct ProblemStatus {
    predicate: String,
}

/// The end of a problem that had come when its document was made, its step from the problem and
/// what it says. C-CDA R2.1 Problem Observation: "If the problem is known to be resolved, then
/// an effectiveTime/high would be present", with
/// `UNK` where "the date of resolution is not known". Its Problem Concern Act's problem that is
/// over has a high "present and in the past", so one later than the document is no end yet. Any
/// other `nullFlavor` does not say there was an end. One with no high ends by its low and its width, where the latest
/// day those give is not later than the document.
fn end_come<'v>(problem: &'v Value, document: &Value) -> Option<(String, &'v str)> {
    let highs = along(problem, &["effectiveTime", "high"]);
    let stated = |name: &str, is_end: &dyn Fn(&str) -> bool| {
        highs.iter().find_map(|(step, high)| {
            attribute(high, name)
                .filter(|held| is_end(held))
                .map(|held| (format!("{step}/{name}"), held))
        })
    };
    match stated("@value", &|written| read_time(written).is_some()) {
        Some((step, end)) => {
            let to_come = documented(document).is_some_and(|made| is_earlier(made, end));
            (!to_come).then_some((step, end))
        }
        None => stated("@nullFlavor", &|flavor| code_key(flavor) == "unk")
            .or_else(|| width_come(problem, document)),
    }
}

/// The width by which a problem that states no high had ended, its step from the problem and what it says.
fn width_come<'v>(problem: &'v Value, document: &Value) -> Option<(String, &'v str)> {
    let made = documented(document);
    each(problem, "effectiveTime")
        .filter(|(_, time)| {
            stop_by_width(time).is_some_and(|end| !made.is_some_and(|made| is_earlier(made, &end)))
        })
        .find_map(|(step, time)| {
            let (within, width) = each(time, "width").next()?;
            Some((
                format!("{step}{within}/@value"),
                attribute(width, "@value")?,
            ))
        })
}

impl ProblemStatus {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&[
            "status",
            "concern-beside-status",
            "concern-beside-end",
            "visit-end",
            "concern-status",
        ])?;
        Ok(Box::new(ProblemStatus {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for ProblemStatus {
    reads!(
        "entryRelationship/observation/value/@code",
        "entryRelationship/observation/value/@codeSystem",
        "entryRelationship/observation/value/@displayName"
    );

    fn apply<'t>(&'t self, problem: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let mut stated = false;
        let mut read = None;
        for (step, value) in status_values(problem, PROBLEM_STATUS) {
            let code = attribute(value, "@code");
            let in_snomed = attribute(value, "@codeSystem")
                .is_some_and(|system| system_key(system) == SNOMED_CT);
            let key = code.filter(|_| in_snomed).map(code_key);
            let mapped = key
                .as_deref()
                .and_then(|key| ctx.codes.mapped(PROBLEM_STATUSES, key));
            if let Some(code) = code {
                stated = true;
                match mapped {
                    Some(status) => read = read.or(Some(status)),
                    None => out.refuse(
                        out.gap("status"),
                        &format!("{step}/@code"),
                        Some(term::text(code)),
                    ),
                }
            }
            if let Some(display) = attribute(value, "@displayName") {
                let label = cascade_convert::rules::label(display);
                let is_label = mapped.is_some()
                    && key.as_deref().is_some_and(|key| {
                        ctx.codes
                            .is_listed(&labels_of(PROBLEM_STATUSES), &format!("{key}\n{label}"))
                    });
                if !is_label {
                    out.refuse(
                        out.gap("display-name"),
                        &format!("{step}/@displayName"),
                        Some(term::text(display)),
                    );
                }
            }
        }

        let act_step = ctx
            .index
            .kept::<Statements>()
            .and_then(|statements| statements.around.get(&ctx.record.step))
            .and_then(|around| around.act.as_deref());
        let act = act_step.and_then(|step| ctx.record.envelope.pointer(step));
        let end = end_come(problem, ctx.record.envelope).filter(|_| !stated);
        let ended = end.is_some() && act.is_some();
        if ended {
            read = Some("inactive");
        } else if let Some((at, held)) = end {
            out.refuse(out.gap("visit-end"), &at, Some(term::text(held)));
        }
        let statuses = items(act.and_then(|act| member(act, "statusCode")));
        for (at, status) in statuses.iter().enumerate() {
            let Some(code) = attribute(status, "@code") else {
                continue;
            };
            let at = format!("{}/statusCode/{at}/@code", act_step.unwrap_or_default());
            let mapped = ctx.codes.mapped(CONCERN_STATUSES, &code_key(code));
            if stated {
                if read.is_none() {
                    out.refuse_beside(
                        out.gap("concern-beside-status"),
                        &at,
                        Some(term::text(code)),
                    );
                }
                continue;
            }
            if ended {
                out.refuse_beside(out.gap("concern-beside-end"), &at, Some(term::text(code)));
                continue;
            }
            match mapped {
                Some(status) => read = read.or(Some(status)),
                None => out.refuse_beside(out.gap("concern-status"), &at, Some(term::text(code))),
            }
        }
        if let Some(status) = read {
            out.write(&self.predicate, term::text(status));
        }
    }
}

/// The SNOMED CT codes that a negated problem's value states to say the person has no known
/// problems: 64572001 Disease, as C-CDA R2.1 says it, and 55607006 Problem, which sources send.
pub(crate) const NO_KNOWN_PROBLEMS: [&str; 2] = ["64572001", "55607006"];

/// The codings a problem's value states its concept by: itself, where its own code names
/// something; else its translations.
pub(crate) fn stating(value: &Value) -> Vec<&Value> {
    let own = attribute(value, "@code").is_some_and(is_visible)
        && !says_why_absent(attribute(value, "@codeSystem"));
    if own {
        vec![value]
    } else {
        items(member(value, "translation")).iter().collect()
    }
}

/// What a problem says.
enum Reading {
    /// That none is known, by these SNOMED CT codes.
    NoneKnown(Vec<&'static str>),
    /// A problem, and where it says which.
    Named(Option<Slot>),
    /// It is denied, and what is absent cannot be told, so that it is no record.
    NoRecord,
}

/// What a problem says, by every code and word of its value and of its own text, as `allergy.rs`
/// reads an allergy.
///
/// Where none of them names a thing, one with a `negationInd` of `true` and one of
/// `NO_KNOWN_PROBLEMS` says none is known by that code, and any other that says so, by 160245001 No
/// current problems or disability, which C-CDA's guidance names: "Specific codes are still
/// allowed; however, use of these codes is not recommended". Denied, that code is no record: no
/// standard says what the two say together. Nor is a denied one that says nothing, or whose words
/// except a thing from none known; any other is stated absent, whatever its words.
fn reading(problem: &Value, anchors: Option<&Anchors>, systems: &CodeSystems) -> (Stated, Reading) {
    let is_denied = denied(problem);
    let stated = Stated::of(Of::Problem, problem, is_denied, anchors, systems);
    let read = if stated.things().next().is_none() {
        let generic: Vec<&str> = NO_KNOWN_PROBLEMS
            .into_iter()
            .filter(|code| {
                stated.all.iter().any(|one| {
                    one.is_code && code_key(&one.held) == *code && one.says == Says::Type
                })
            })
            .collect();
        if is_denied && stated.none_known_code().is_some() {
            Reading::NoRecord
        } else if negated(problem) && !generic.is_empty() {
            Reading::NoneKnown(generic)
        } else if stated.none_known {
            Reading::NoneKnown(vec![NO_CURRENT_PROBLEMS])
        } else if is_denied && stated.all.iter().all(|one| one.says == Says::Nothing) {
            Reading::NoRecord
        } else {
            Reading::Named(None)
        }
    } else {
        let strict = is_denied || stated.none_known;
        let none = Anchors::default();
        let value = items(member(problem, "value")).iter().position(|value| {
            let named = Of::Problem.naming(value, strict, true, anchors);
            writes_name(&named, anchors.unwrap_or(&none), systems)
        });
        let slot = value
            .map(Slot::Value)
            .or_else(|| stated.text_names().then_some(Slot::Text));
        if is_denied && (slot.is_none() || stated.exception(Of::Problem).is_some()) {
            Reading::NoRecord
        } else {
            Reading::Named(slot)
        }
    };
    (stated, read)
}

/// Whether a problem says the person has none known.
pub(crate) fn says_none_known(
    problem: &Value,
    anchors: Option<&Anchors>,
    systems: &CodeSystems,
) -> bool {
    matches!(reading(problem, anchors, systems).1, Reading::NoneKnown(_))
}

/// Whether a problem is denied and what is absent cannot be told.
pub(crate) fn is_no_record(problem: &Value, anchors: &Anchors, systems: &CodeSystems) -> bool {
    matches!(
        reading(problem, Some(anchors), systems).1,
        Reading::NoRecord
    )
}

/// What the problem a rule is run for says.
fn read_in(ctx: &Ctx) -> (Stated, Reading) {
    let anchors = ctx.index.kept::<Anchors>();
    reading(ctx.record.resource, anchors, ctx.codes)
}

/// Whether what names no thing is left out of what a problem is called and coded as: where it is
/// denied, or says that none is known, beside a thing it names.
fn is_strict(slot: Option<Slot>, stated: &Stated, problem: &Value) -> bool {
    slot.is_some() && (stated.none_known || denied(problem))
}

/// The words of a denied problem's value that are wholly a denial of what other words of the same
/// value call it, those of its translations among them.
fn denials<'a>(stated: &'a Stated, problem: &Value) -> Vec<&'a Said> {
    if !denied(problem) {
        return Vec::new();
    }
    // The text of a value of type `ST` is the value's own, and no name stands beside it.
    let words: Vec<&Said> = stated
        .things()
        .filter(|one| matches!(one.slot, Slot::Value(_)) && !one.is_code)
        .filter(|one| one.at.contains("/originalText") || one.at.ends_with("/@displayName"))
        .collect();
    let is_denial = |one: &&Said| {
        let other = |name: &&Said| name.slot == one.slot && name.at != one.at;
        let mut others = words.iter().copied().filter(|name| other(name));
        others.any(|name| denies_what(&one.held, &name.held))
    };
    words.iter().copied().filter(|one| is_denial(one)).collect()
}

/// **problem-codes.** The codes of a problem's values, as the rule `codes` reads them, but for
/// a problem that says none is known.
///
/// That one has no condition: the code of its value that says so is written as the row's
/// `none-known`, a code IRI, and nothing is written as a condition code. Every other code of
/// its values, and each translation, is reported at the problem, holding its system, else its
/// code.
struct ProblemCodes {
    none_known: String,
    codes: Box<dyn Rule>,
}

impl ProblemCodes {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        let none_known = row
            .optional_iri("none-known")
            .ok_or("problem-codes: the row names no `none-known`")?;
        let codes = crate::statement::named("codes").ok_or("problem-codes: no rule `codes`")?(row)?;
        Ok(Box::new(ProblemCodes { none_known, codes }))
    }
}

impl Rule for ProblemCodes {
    fn reads(&self) -> cascade_convert::Reads<'_> {
        self.codes.reads()
    }

    fn apply<'t>(&'t self, values: &Value, at: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let (stated, read_as) = read_in(ctx);
        let written = match read_as {
            Reading::NoneKnown(codes) => codes,
            Reading::NoRecord => return,
            Reading::Named(slot) => {
                let strict = is_strict(slot, &stated, ctx.record.resource);
                let anchors = ctx.index.kept::<Anchors>();
                let named = items(Some(values))
                    .iter()
                    .map(|value| Of::Problem.naming(value, strict, false, anchors))
                    .collect();
                return self.codes.apply(&Value::Array(named), at, ctx, out);
            }
        };
        for code in &written {
            if let Some(Read::Carried(none, true)) = read(ctx.codes, SNOMED_CT, code) {
                out.write(&self.none_known, none);
            }
        }
        for value in items(Some(values)) {
            let translations = items(member(value, "translation"));
            for coding in std::iter::once(value).chain(translations) {
                let is_written =
                    key_in(coding, SNOMED_CT).is_some_and(|key| written.contains(&key.as_str()));
                if !is_written {
                    report(coding, out);
                }
            }
        }
    }
}

/// A coded element is reported at the problem, holding its system, else its code.
fn report(coded: &Value, out: &mut Out) {
    let stated = attribute(coded, "@codeSystem").or(attribute(coded, "@code"));
    if let Some(stated) = stated {
        out.refuse(out.gap("code"), "", Some(term::text(stated)));
    }
}

/// **problem-name.** What a problem is called, as the rule `coded-name` reads it, but for a
/// problem that says none is known.
///
/// That one is called nothing: the display name its value takes from the code that says so
/// ("Problem", "Disease") is no name of a condition, and a reader that lists names would show
/// one. Each name of its values, a `displayName` and a text of an `originalText`, is reported
/// at the name, holding it, under the row's `name` gap.
///
/// Where a problem names a thing beside a code or words that say none is known, or, denied, beside a
/// code of `NO_KNOWN_PROBLEMS`, it is called by the thing, by its own text where its value names
/// none, and each thing and each of those is reported under the row's `disagrees` gap.
///
/// Words of a denied problem's value that only deny what it is called without them ("No
/// Diabetes (ruled out)", beside the `displayName` "Diabetes mellitus type 2 (disorder)") are passed
/// over for those, and reported under the row's `not-named` gap. C-CDA R2.1 Problem Observation: "The
/// negationInd is used to indicate the absence of the condition in observation/value", so what is
/// absent is the condition, and the denial would be read twice. Where the name
/// left does not hold every word they deny, or is a negative itself, the words stay.
struct ProblemName {
    name: CodedName,
    text: String,
}

impl ProblemName {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&["name", "disagrees", "not-named"])?;
        let text = row
            .optional_iri("text")
            .ok_or("problem-name: the row names no `text`")?;
        let name = CodedName::of(row)?;
        Ok(Box::new(ProblemName { name, text }))
    }

    fn disagreeing(&self, problem: &Value, slot: Option<Slot>, stated: &Stated, out: &mut Out) {
        let generic = |one: &Said| {
            one.is_code && one.says == Says::Type && NO_KNOWN_PROBLEMS.contains(&one.held.trim())
        };
        let type_denied = denied(problem) && slot.is_some() && stated.all.iter().any(generic);
        if !stated.none_known && !type_denied {
            return;
        }
        for one in &stated.all {
            let at = match one.says {
                // Its own text is carried as its narrative, so is told of only where it names the thing.
                Says::Thing if one.slot != Slot::Text || slot == Some(Slot::Text) => "",
                Says::NoneKnown(_) if one.slot != Slot::Text => one.at.as_str(),
                _ if type_denied && generic(one) => one.at.as_str(),
                _ => continue,
            };
            let held = Some(term::text(&one.held));
            out.refuse(out.gap("disagrees"), at, held);
        }
    }
}

impl Rule for ProblemName {
    fn reads(&self) -> cascade_convert::Reads<'_> {
        self.name.reads()
    }

    fn apply<'t>(&'t self, holders: &Value, at: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let problem = ctx.record.resource;
        let (stated, read) = read_in(ctx);
        if let Reading::Named(slot) = read {
            self.disagreeing(problem, slot, &stated, out);
            for (step, value) in each(problem, "value") {
                if none_known::string_of(value).is_some() {
                    out.carried(&step);
                }
            }
            let anchors = ctx.index.kept::<Anchors>();
            if slot == Some(Slot::Text) {
                if let Some(words) = none_known::text_of(problem, anchors) {
                    out.write(&self.text, term::text(words));
                }
                return;
            }
            let strict = is_strict(slot, &stated, problem);
            let without = |words: &[&Said]| {
                let mut named = holders.clone();
                // A translation names a value only under a `nullFlavor`.
                for one in words {
                    if let Slot::Value(place) = one.slot {
                        if let Some(Value::Object(value)) =
                            named.pointer_mut(&format!("/value/{place}"))
                        {
                            value.insert("@nullFlavor".to_owned(), json!("OTH"));
                        }
                    }
                }
                let places: Vec<&str> = words.iter().map(|one| one.at.as_str()).collect();
                take_out(&mut named, &places);
                if let Some(Value::Array(values)) = named.get_mut("value") {
                    for value in values {
                        *value = Of::Problem.naming(value, strict, true, anchors);
                    }
                }
                named
            };
            let words = passed_over(
                denials(&stated, problem),
                |one, name| denies_what(&one.held, name),
                |words| Some(self.name.name_of(&without(words), at, ctx)?.0),
            );
            for one in &words {
                out.refuse(out.gap("not-named"), &one.at, Some(term::text(&one.held)));
            }
            return self.name.apply(&without(&words), at, ctx, out);
        }
        for (step, value) in each(problem, "value") {
            if let Some(display) = attribute(value, "@displayName") {
                out.refuse(
                    out.gap("name"),
                    &format!("{step}/@displayName"),
                    Some(term::text(display)),
                );
            }
            for (text_step, text) in each(value, "originalText") {
                let held = said(text).next().map(term::text);
                if held.is_some() || !items(member(text, "reference")).is_empty() {
                    out.refuse(out.gap("name"), &format!("{step}{text_step}"), held);
                }
            }
        }
    }
}

/// **problem-stated-absent.** `true`, the row's predicate's value, for a problem that is denied,
/// by its entry or by a qualifier of its value, and does not say none is known: the source says
/// the person does not have the condition. It is no `refuted`, which says the condition was ruled
/// out by evidence, and a negation states none. One that names no condition is no record, so is not read here.
struct ProblemStatedAbsent {
    predicate: String,
}

impl ProblemStatedAbsent {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(ProblemStatedAbsent {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for ProblemStatedAbsent {
    reads!(
        "@negationInd",
        "value/@code",
        "value/@codeSystem",
        "value/translation/@code",
        "value/translation/@codeSystem"
    );

    fn apply<'t>(&'t self, problem: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        if denied(problem) && matches!(read_in(ctx).1, Reading::Named(_)) {
            write_true(&self.predicate, out);
        }
    }
}

/// LOINC's code of the Date of Diagnosis act.
const DATE_OF_DIAGNOSIS: &str = "77975-1";

/// **asserted-date.** When a condition was first said to be the person's: the earliest
/// `effectiveTime` of the Date of Diagnosis acts the problem holds, each its `value` or else its
/// `low`, as `write_earliest` takes one (C-CDA on FHIR's CF-problems, to the extension
/// `condition-assertedDate`).
struct AssertedDate {
    predicate: String,
}

impl AssertedDate {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(AssertedDate {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for AssertedDate {
    fn reads(&self) -> cascade_convert::Reads<'_> {
        cascade_convert::Reads::Members(&[])
    }

    fn apply<'t>(&'t self, problem: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let mut times: Vec<(String, &Value)> = Vec::new();
        for (step, act) in along(problem, &["entryRelationship", "act"]) {
            let dates = items(member(act, "code"))
                .iter()
                .any(|code| key_in(code, LOINC).as_deref() == Some(DATE_OF_DIAGNOSIS));
            if !dates {
                continue;
            }
            for (within, time) in each(act, "effectiveTime") {
                let time_step = format!("{step}{within}");
                let lows = along(time, &["low"]);
                if attribute(time, "@value").is_some() || lows.is_empty() {
                    times.push((time_step, time));
                } else {
                    let held = lows
                        .into_iter()
                        .map(|(below, low)| (format!("{time_step}{below}"), low));
                    times.extend(held);
                }
            }
        }
        for (step, _) in &times {
            out.carried(&format!("{step}/@value"));
            out.carried(&format!("{step}/@nullFlavor"));
        }
        write_earliest(&self.predicate, &times, false, ctx, out);
    }
}
