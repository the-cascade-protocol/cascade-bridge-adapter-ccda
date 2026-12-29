//! The rules of an allergy alone: what the observations it holds say of its status, criticality
//! and severity.

use crate::coded::{code_key, key_in, read, system_key, Read, SNOMED_CT};
use crate::entry::{along, each, has_template, said, status_values, Statements};
use crate::naming::attribute;
use crate::narrative::is_visible;
use crate::{codes_of, labels_of};
use cascade_convert::rules::{items, member};
use cascade_convert::term;
use cascade_convert::{Ctx, Make, Out, Params, Rule};
use serde_json::Value;

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "observed" => Observed::make,
        "allergy-status" => AllergyStatus::make,
        "negated-allergy" => NegatedAllergy::make,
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
/// The values read are those of the observations with the row's `template` under an
/// `entryRelationship` of the allergy, and, where the row names a template as `under`, those on
/// an observation of that template the allergy holds: C-CDA R2.1 puts a severity on a reaction.
/// The fact is the first value read, or, where the row lists the map's values as `ranked`, least
/// first, the one ranked last of them. A ranked fact is written only where every value read that
/// states a code is ranked, or where the one written is ranked last of all: a value it cannot
/// rank may be the worst. Each value read that states a code and is not the fact written is
/// reported at its code, holding it, as not carried; one whose code the map does not hold is
/// reported only as below. A value's code that is none of the system the map holds is reported
/// at the code, holding it, on the allergy and one observation deeper. A value's `displayName`
/// on the allergy is reported unless it is a label of its code.
struct Observed {
    predicate: String,
    gap: String,
    template: String,
    map: String,
    system: String,
    under: Option<String>,
    ranked: Option<Vec<String>>,
}

impl Observed {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        let ranked = row.optional("ranked").map(|ranked| {
            ranked
                .split_whitespace()
                .map(str::to_owned)
                .collect::<Vec<_>>()
        });
        if ranked.is_some() {
            row.reports(&["not-carried"])?;
        }
        Ok(Box::new(Observed {
            template: row.text("template")?,
            under: row.optional("under"),
            ranked,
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
        let mut read = Vec::new();
        let mut stated = |step: &str, value: &Value| {
            if let Some(code) = attribute(value, "@code") {
                read.push((format!("{step}/@code"), code.to_owned(), mapped(value)));
            }
        };
        for (step, value) in status_values(allergy, &self.template) {
            stated(&step, value);
            report_unmapped(&self.gap, &self.map, &self.system, &step, value, ctx, out);
            report_display_name(&self.map, &self.system, &step, value, ctx, out);
        }
        for (step, outer, value) in deeper_values(allergy, &self.template) {
            if self
                .under
                .as_deref()
                .is_some_and(|under| has_template(outer, under))
            {
                stated(&step, value);
            }
            report_unmapped(&self.gap, &self.map, &self.system, &step, value, ctx, out);
        }
        let fact = match &self.ranked {
            None => read.iter().find_map(|(_, _, value)| *value),
            Some(ranked) => {
                let rank = |value: Option<&str>| {
                    value.and_then(|value| ranked.iter().position(|each| each == value))
                };
                let unranked = read.iter().any(|(_, _, value)| rank(*value).is_none());
                let written = read
                    .iter()
                    .filter_map(|(_, _, value)| Some((rank(*value)?, (*value)?)))
                    .max_by_key(|(place, _)| *place)
                    .filter(|(place, _)| !unranked || place + 1 == ranked.len())
                    .map(|(_, value)| value);
                // A code the map does not hold is already reported at its code, as not mapped.
                for (at, code, value) in &read {
                    if value.is_some() && *value != written {
                        out.refuse(out.gap("not-carried"), at, Some(term::text(code.as_str())));
                    }
                }
                written
            }
        };
        if let Some(fact) = fact {
            out.write(&self.predicate, term::text(fact));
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

/// Whether an allergy names an allergen: a playing entity of it states a code, a name or a text
/// of its code, or a code of its code's translations, that a reader sees. One with no code but a
/// nullFlavor, and no name or text, names none.
fn names_allergen(allergy: &Value) -> bool {
    let entities = ["participant", "participantRole", "playingEntity"];
    along(allergy, &entities).iter().any(|(_, entity)| {
        let coded = each(entity, "code").any(|(_, code)| {
            attribute(code, "@code").is_some_and(is_visible)
                || each(code, "translation")
                    .any(|(_, translation)| attribute(translation, "@code").is_some_and(is_visible))
                || each(code, "originalText").any(|(_, text)| {
                    said(text).any(is_visible) || !items(member(text, "reference")).is_empty()
                })
        });
        coded || each(entity, "name").any(|(_, name)| said(name).any(is_visible))
    })
}

/// **negated-allergy.** What an Allergy - Intolerance Observation with a `negationInd` of
/// `true` says: the allergy was not observed.
///
/// One that names an allergen is the allergy refuted: the row's predicate is `refuted`. One
/// that names none says none is known, of the kind its value gives: the row's `none-known`
/// predicate is the code that the row's `map`, C-CDA on FHIR's CF-NoKnownAllergies, gives the
/// value's code in the row's `system`, and it is not also refuted. A value the map does not
/// hold, or none, leaves no code of its kind to say it by: the allergy says none is known by the
/// row's `generic` code of `system`, and is not refuted either. What that loses, the
/// type, is reported: each code of its value at the code, holding it, else the allergy. Any other
/// `negationInd` writes nothing.
struct NegatedAllergy {
    predicate: String,
    none_known: String,
    map: String,
    generic: String,
    system: String,
}

impl NegatedAllergy {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&["not-mapped"])?;
        Ok(Box::new(NegatedAllergy {
            none_known: row
                .optional_iri("none-known")
                .ok_or("negated-allergy: the row names no `none-known`")?,
            map: row.text("map")?,
            generic: row.text("generic")?,
            system: row.text("system")?,
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for NegatedAllergy {
    reads!(
        "@negationInd",
        "participant/participantRole/playingEntity/code/@code",
        "participant/participantRole/playingEntity/code/originalText",
        "participant/participantRole/playingEntity/code/translation/@code",
        "participant/participantRole/playingEntity/name",
        "value/@code",
        "value/@codeSystem"
    );

    fn apply<'t>(&'t self, allergy: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        if attribute(allergy, "@negationInd") != Some("true") {
            return;
        }
        if names_allergen(allergy) {
            out.write(&self.predicate, term::text("refuted"));
            return;
        }
        let none = each(allergy, "value").find_map(|(_, value)| {
            let key = key_in(value, &self.system)?;
            let code = ctx.codes.mapped(&self.map, &key)?;
            match read(ctx.codes, &self.system, code) {
                Some(Read::Carried(term, true)) => Some(term),
                _ => None,
            }
        });
        if let Some(none) = none {
            out.write(&self.none_known, none);
            return;
        }
        let mut stated = false;
        for (step, value) in each(allergy, "value") {
            if let Some(code) = attribute(value, "@code") {
                stated = true;
                out.refuse(
                    out.gap("not-mapped"),
                    &format!("{step}/@code"),
                    Some(term::text(code)),
                );
            }
        }
        if !stated {
            out.refuse(out.gap("not-mapped"), "", None);
        }
        if let Some(Read::Carried(generic, true)) = read(ctx.codes, &self.system, &self.generic) {
            out.write(&self.none_known, generic);
        }
    }
}
