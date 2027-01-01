//! The rules of a problem alone: its clinical status, and what its negation says.

use crate::coded::{
    code_key, is_name, key_in, read, says_why_absent, system_key, words_of, Read, LOINC, SNOMED_CT,
};
use crate::entry::{along, each, said, status_values, Statements, PROBLEM_STATUS};
use crate::labels_of;
use crate::naming::attribute;
use crate::narrative::{is_visible, Anchors};
use crate::part::{denied, negated};
use crate::statement::write_true;
use crate::time::{documented, is_earlier, read_time, write_earliest};
use cascade_convert::rules::{items, member};
use cascade_convert::term;
use cascade_convert::{Ctx, Make, Out, Params, Rule};
use serde_json::Value;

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
/// other `nullFlavor` does not say there was an end.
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
        None => stated("@nullFlavor", &|flavor| code_key(flavor) == "unk"),
    }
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

/// The SNOMED CT code that itself says it, 160245001 No current problems or disability, of a problem
/// that is not negated. C-CDA's guidance: "Specific codes are still allowed; however, use of these codes
/// is not recommended."
const NONE_KNOWN: [&str; 1] = ["160245001"];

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

/// The key of a coding's code where it is one that says a problem has none known, in SNOMED CT: of a
/// negated problem one of the first two above, else the last.
fn no_known_problems(problem: &Value, coding: &Value) -> Option<String> {
    let codes: &[&str] = if negated(problem) {
        &NO_KNOWN_PROBLEMS
    } else {
        &NONE_KNOWN
    };
    key_in(coding, SNOMED_CT).filter(|key| codes.contains(&key.as_str()))
}

/// Whether a problem says the person has none known: a coding that states a value of it is one of
/// those above, and where it is not negated, every value is such a one and its words say no other thing.
pub(crate) fn says_none_known(problem: &Value, anchors: Option<&Anchors>) -> bool {
    let values = items(member(problem, "value"));
    let says = |value: &Value| {
        stating(value)
            .into_iter()
            .any(|coding| no_known_problems(problem, coding).is_some())
    };
    if negated(problem) {
        values.iter().any(says)
    } else {
        !denied(problem)
            && !values.is_empty()
            && values.iter().all(says)
            && disagreeing(problem, anchors).is_empty()
    }
}

/// The words beside a code of a problem, not denied, that itself says none is known which say another
/// thing. CDA does not say which of the two holds: the problem is kept as one, with its words.
fn disagreeing<'a>(problem: &'a Value, anchors: Option<&'a Anchors>) -> Vec<&'a str> {
    let values = items(member(problem, "value"));
    let states = values
        .iter()
        .flat_map(stating)
        .any(|coding| no_known_problems(problem, coding).is_some());
    if denied(problem) || !states {
        return Vec::new();
    }
    let none = |words: &str| {
        let lower = words.to_lowercase();
        let name = lower.split_whitespace().collect::<Vec<_>>().join(" ");
        let name = name.trim_end_matches('.').trim_end_matches(" (situation)");
        [
            "no current problems or disability",
            "no current problems",
            "no known problems",
            "no known conditions",
            "no active problems",
        ]
        .contains(&name)
    };
    values
        .iter()
        .flat_map(|value| words_of(value, anchors))
        .filter(|words| is_name(words) && !none(words))
        .collect()
}

/// Whether a problem is denied and its value is the code that itself says none is known: no standard
/// says what the two say together.
pub(crate) fn denies_none_known(problem: &Value) -> bool {
    denied(problem)
        && items(member(problem, "value"))
            .iter()
            .flat_map(stating)
            .any(|coding| {
                key_in(coding, SNOMED_CT).is_some_and(|key| NONE_KNOWN.contains(&key.as_str()))
            })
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
        if !says_none_known(ctx.record.resource, ctx.index.kept::<Anchors>()) {
            return self.codes.apply(values, at, ctx, out);
        }
        for value in items(Some(values)) {
            let stated = stating(value);
            let translations = items(member(value, "translation"));
            for coding in std::iter::once(value).chain(translations) {
                let own = no_known_problems(ctx.record.resource, coding)
                    .filter(|_| stated.iter().any(|one| std::ptr::eq(*one, coding)));
                let none = own
                    .zip(attribute(coding, "@codeSystem"))
                    .and_then(|(key, system)| match read(ctx.codes, system, &key) {
                        Some(Read::Carried(term, true)) => Some(term),
                        _ => None,
                    });
                match none {
                    Some(none) => out.write(&self.none_known, none),
                    None => report(coding, out),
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
struct ProblemName {
    name: Box<dyn Rule>,
}

impl ProblemName {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&["name", "disagrees"])?;
        let name = crate::statement::named("coded-name")
            .ok_or("problem-name: no rule `coded-name`")?(row)?;
        Ok(Box::new(ProblemName { name }))
    }
}

impl Rule for ProblemName {
    fn reads(&self) -> cascade_convert::Reads<'_> {
        self.name.reads()
    }

    fn apply<'t>(&'t self, holders: &Value, at: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let problem = ctx.record.resource;
        for words in disagreeing(problem, ctx.index.kept::<Anchors>()) {
            out.refuse(out.gap("disagrees"), "", Some(term::text(words)));
        }
        if !says_none_known(problem, ctx.index.kept::<Anchors>()) {
            return self.name.apply(holders, at, ctx, out);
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
        if denied(problem) && !says_none_known(problem, ctx.index.kept::<Anchors>()) {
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
