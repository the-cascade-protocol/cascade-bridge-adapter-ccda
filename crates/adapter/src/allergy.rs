//! The rules of an allergy alone: what the observations it holds say of its status, criticality
//! and severity.

use crate::coded::{code_key, key_in, system_key, SNOMED_CT};
use crate::entry::{along, each, has_template, said, status_values, Negated, Statements};
use crate::naming::attribute;
use crate::narrative::{is_visible, on_one_line, Anchors};
use crate::section::Beside;
use crate::{codes_of, labels_of};
use cascade_convert::rules::{items, member};
use cascade_convert::term;
use cascade_convert::{Ctx, Make, Out, Params, Rule};
use serde_json::Value;

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "observed" => Observed::make,
        "allergy-status" => AllergyStatus::make,
        _ => return None,
    })
}

const ACT_CODE: &str = "2.16.840.1.113883.5.6";
const ALLERGY_CONCERN: &str = "2.16.840.1.113883.10.20.22.4.30";
const ALLERGY_STATUS: &str = "2.16.840.1.113883.10.20.22.4.28";
const ALLERGY_STATUSES: &str = "allergy-statuses";
const ALLERGY_CONCERN_STATUSES: &str = "allergy-concern-statuses";

/// A value's code that is none of `system` the map holds is reported at the code, holding it.
fn report_unmapped(
    gap: &str,
    map: &str,
    system: &str,
    step: &str,
    value: &Value,
    ctx: &Ctx,
    out: &mut Out,
) {
    let Some(code) = attribute(value, "@code") else {
        return;
    };
    let held = key_in(value, system).is_some_and(|key| ctx.codes.is_listed(&codes_of(map), &key));
    if !held {
        out.refuse(gap, &format!("{step}/@code"), Some(term::text(code)));
    }
}

/// A value's `displayName` is reported at the name, holding it, unless its code is one of
/// `system` the map holds and the name is one of the code's labels.
fn report_display_name(
    map: &str,
    system: &str,
    step: &str,
    value: &Value,
    ctx: &Ctx,
    out: &mut Out,
) {
    let Some(display) = attribute(value, "@displayName") else {
        return;
    };
    let label = code_key(display);
    let is_label = key_in(value, system).is_some_and(|key| {
        ctx.codes
            .is_listed(&labels_of(map), &format!("{key}\n{label}"))
    });
    if !is_label {
        out.refuse(
            out.gap("display-name"),
            &format!("{step}/@displayName"),
            Some(term::text(display)),
        );
    }
}

/// The values of the observations with `template` one step deeper than the statement's own:
/// under an `entryRelationship` of any observation under an `entryRelationship` of the
/// statement, each with its step from the statement.
fn deeper_values<'d>(
    statement: &'d Value,
    template: &'d str,
) -> impl Iterator<Item = (String, &'d Value, &'d Value)> {
    each(statement, "entryRelationship").flat_map(move |(relationship_step, relationship)| {
        each(relationship, "observation").flat_map(move |(observation_step, outer)| {
            let step = format!("{relationship_step}{observation_step}");
            status_values(outer, template)
                .map(move |(inner_step, value)| (format!("{step}{inner_step}"), outer, value))
        })
    })
}

/// **observed.** One coded fact of an allergy that an observation it holds states, read through
/// the row's `map` from a value written in the row's `system`.
///
/// It is the first such value of the observations with the row's `template` under an
/// `entryRelationship` of the allergy. Where the row names a template as `else-under`, it is
/// else the first on an observation of that template the allergy holds: C-CDA R2.1 puts a
/// severity on a reaction. A value's code that is none of the system the map holds is reported
/// at the code, holding it, on the allergy and one observation deeper. A value's `displayName`
/// on the allergy is reported unless it is a label of its code.
struct Observed {
    predicate: String,
    gap: String,
    template: String,
    map: String,
    system: String,
    else_under: Option<String>,
}

impl Observed {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(Observed {
            template: row.text("template")?,
            else_under: row.optional("else-under"),
            map: row.text("map")?,
            system: row.text("system")?,
            gap: row.gap()?,
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for Observed {
    reads!(
        "entryRelationship/observation/value/@code",
        "entryRelationship/observation/value/@codeSystem",
        "entryRelationship/observation/value/@displayName",
        "entryRelationship/observation/entryRelationship/observation/value/@code",
        "entryRelationship/observation/entryRelationship/observation/value/@codeSystem"
    );

    fn apply<'t>(&'t self, allergy: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let mapped = |value: &Value| {
            key_in(value, &self.system).and_then(|key| ctx.codes.mapped(&self.map, &key))
        };
        let mut read = None;
        for (step, value) in status_values(allergy, &self.template) {
            read = read.or_else(|| mapped(value));
            report_unmapped(&self.gap, &self.map, &self.system, &step, value, ctx, out);
            report_display_name(&self.map, &self.system, &step, value, ctx, out);
        }
        for (step, outer, value) in deeper_values(allergy, &self.template) {
            if self
                .else_under
                .as_deref()
                .is_some_and(|under| has_template(outer, under))
            {
                read = read.or_else(|| mapped(value));
            }
            report_unmapped(&self.gap, &self.map, &self.system, &step, value, ctx, out);
        }
        if let Some(read) = read {
            out.write(&self.predicate, term::text(read));
        }
    }
}

/// **allergy-status.** An allergy's clinical status.
///
/// It is the first value of its Allergy Status Observations that is a SNOMED CT code the
/// adapter's map of allergy statuses holds, reported as `observed` reports a value.
///
/// Where no status observation states a code, the status is the `statusCode` of the concern
/// act that holds the allergy, one with the Allergy Concern Act template or coded `CONC`, as
/// the adapter's map of concern statuses reads it, and one the map does not hold is reported
/// at the act's status, holding it. Where a status observation states a code and none is
/// read, the act's status is not read in its place and is reported there. The status of an act
/// that is no concern act is not the allergy's, and is reported there.
struct AllergyStatus {
    predicate: String,
}

impl AllergyStatus {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&[
            "status",
            "act-status",
            "concern-beside-status",
            "concern-status",
        ])?;
        Ok(Box::new(AllergyStatus {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for AllergyStatus {
    reads!(
        "entryRelationship/observation/value/@code",
        "entryRelationship/observation/value/@codeSystem",
        "entryRelationship/observation/value/@displayName"
    );

    fn apply<'t>(&'t self, allergy: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let gap = out.gap("status");
        let mut stated = false;
        let mut held = false;
        let mut read = None;
        for (step, value) in status_values(allergy, ALLERGY_STATUS) {
            stated |= attribute(value, "@code").is_some();
            if let Some(key) = key_in(value, SNOMED_CT) {
                held |= ctx.codes.is_listed(&codes_of(ALLERGY_STATUSES), &key);
                read = read.or_else(|| ctx.codes.mapped(ALLERGY_STATUSES, &key));
            }
            report_unmapped(gap, ALLERGY_STATUSES, SNOMED_CT, &step, value, ctx, out);
            report_display_name(ALLERGY_STATUSES, SNOMED_CT, &step, value, ctx, out);
        }
        for (step, _, value) in deeper_values(allergy, ALLERGY_STATUS) {
            report_unmapped(gap, ALLERGY_STATUSES, SNOMED_CT, &step, value, ctx, out);
        }

        let act_step = ctx
            .index
            .kept::<Statements>()
            .and_then(|statements| statements.around.get(&ctx.record.step))
            .and_then(|around| around.act.as_deref());
        let act = act_step.and_then(|step| ctx.record.envelope.pointer(step));
        let is_concern = act.is_some_and(|act| {
            has_template(act, ALLERGY_CONCERN)
                || items(member(act, "code")).iter().any(|code| {
                    attribute(code, "@code") == Some("CONC")
                        && attribute(code, "@codeSystem")
                            .is_some_and(|system| system_key(system) == ACT_CODE)
                })
        });
        let statuses = items(act.and_then(|act| member(act, "statusCode")));
        for (at, status) in statuses.iter().enumerate() {
            let Some(code) = attribute(status, "@code") else {
                continue;
            };
            let at = format!("{}/statusCode/{at}/@code", act_step.unwrap_or_default());
            let key = code_key(code);
            let gap = if !is_concern {
                Some(out.gap("act-status"))
            } else if stated {
                (!held).then_some(out.gap("concern-beside-status"))
            } else {
                read = read.or_else(|| ctx.codes.mapped(ALLERGY_CONCERN_STATUSES, &key));
                (!ctx
                    .codes
                    .is_listed(&codes_of(ALLERGY_CONCERN_STATUSES), &key))
                .then_some(out.gap("concern-status"))
            };
            if let Some(gap) = gap {
                out.refuse_beside(gap, &at, Some(term::text(code)));
            }
        }
        if let Some(status) = read {
            out.write(&self.predicate, term::text(status));
        }
    }
}

/// What the source says of each allergy it negates, at the place that says it, holding it.
///
/// It is each allergen the observation names: by its code, else by its name, else by its code's
/// text. An observation that names none says that no allergy of a type is known, and is
/// reported at the type's code; one that states no type either, at the observation.
pub(crate) fn not_observed<'a>(
    negated: &'a [Negated],
    anchors: &'a Anchors,
) -> impl Iterator<Item = Beside> + 'a {
    let entity = ["participant", "participantRole", "playingEntity"];
    let allergies = negated.iter().filter(|one| one.kind == "allergy");
    allergies.flat_map(move |allergy| {
        let mut held: Vec<(String, String)> = along(allergy.element, &entity)
            .into_iter()
            .filter_map(|(step, entity)| allergen(&step, entity, anchors))
            .collect();
        if held.is_empty() {
            held.extend(code_of(allergy.element, "value"));
        }
        let mut found: Vec<Beside> = held
            .into_iter()
            .map(|(step, held)| beside(allergy, &step, Some(held)))
            .collect();
        if found.is_empty() {
            found.push(beside(allergy, "", None));
        }
        found
    })
}

fn beside(allergy: &Negated, step: &str, holding: Option<String>) -> Beside {
    Beside {
        gap: "allergy-not-observed",
        at: format!("{}{step}", allergy.step),
        holding,
    }
}

/// What names an allergen, with its step: its code, else its name, else its code's text, as
/// written or as its reference reads it.
fn allergen(step: &str, entity: &Value, anchors: &Anchors) -> Option<(String, String)> {
    let name = || {
        each(entity, "name").find_map(|(step, name)| {
            let text = on_one_line(&said(name).collect::<Vec<_>>().join(" "));
            is_visible(&text).then_some((step, text))
        })
    };
    let text = || {
        along(entity, &["code", "originalText"])
            .into_iter()
            .find_map(|(step, original)| {
                let written = said(original).collect::<Vec<_>>().join(" ");
                let read = || {
                    items(member(original, "reference"))
                        .iter()
                        .filter_map(|reference| attribute(reference, "@value"))
                        .find_map(|reference| anchors.passage(reference))
                };
                let text = Some(written.as_str())
                    .filter(|written| is_visible(written))
                    .or_else(read)?;
                Some((step, on_one_line(text)))
            })
    };
    let (inner, held) = code_of(entity, "code").or_else(name).or_else(text)?;
    Some((format!("{step}{inner}"), held))
}

/// The first code the children of a name state, with its step.
fn code_of(element: &Value, name: &'static str) -> Option<(String, String)> {
    each(element, name).find_map(|(step, coded)| {
        let code = attribute(coded, "@code").filter(|code| is_visible(code))?;
        Some((format!("{step}/@code"), code.to_owned()))
    })
}
