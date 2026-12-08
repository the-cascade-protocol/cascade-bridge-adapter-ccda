//! The rule of a problem alone: its clinical status.

use crate::coded::{code_key, system_key, SNOMED_CT};
use crate::entry::{status_values, Statements, PROBLEM_STATUS};
use crate::labels_of;
use crate::naming::attribute;
use cascade_convert::rules::{items, member};
use cascade_convert::term;
use cascade_convert::{Ctx, Make, Out, Params, Rule};
use serde_json::Value;

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "problem-status" => ProblemStatus::make,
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
/// Where no status observation states a code, the status is the concern act's `statusCode`, as
/// the adapter's map of concern statuses reads it, and one the map does not hold is reported at
/// the act's status, holding it. Where a status observation states a code and none is read, the
/// act's status is not read in its place: it is reported at the act's status, holding it.
struct ProblemStatus {
    predicate: String,
}

impl ProblemStatus {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&["status", "concern-beside-status", "concern-status"])?;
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
