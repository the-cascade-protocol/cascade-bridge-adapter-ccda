//! The rules of an allergy: its allergen, its type and category, the observations it holds of
//! its status, criticality and severity, and its reactions.

use crate::coded::{code_key, read, system_key, Read, SNOMED_CT};
use crate::entry::{each, has_template, said, status_values, Statements};
use crate::naming::attribute;
use crate::narrative::{on_one_line, referenced};
use crate::{codes_of, labels_of};
use cascade_convert::rules::{items, member};
use cascade_convert::term;
use cascade_convert::{CodeSystems, Ctx, Make, Out, Params, Rule};
use serde_json::Value;

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "allergen-name" => AllergenName::make,
        "allergen-codes" => AllergenCodes::make,
        "allergy-kind" => AllergyKind::make,
        "allergy-kind-not-mapped" => AllergyKindNotMapped::make,
        "observed" => Observed::make,
        "allergy-status" => AllergyStatus::make,
        "reaction-text" => ReactionText::make,
        "reaction-codes" => ReactionCodes::make,
        _ => return None,
    })
}

const ACT_CODE: &str = "2.16.840.1.113883.5.6";
const ALLERGY_CONCERN: &str = "2.16.840.1.113883.10.20.22.4.30";
pub(crate) const ALLERGY_STATUS: &str = "2.16.840.1.113883.10.20.22.4.28";
const REACTION: &str = "2.16.840.1.113883.10.20.22.4.9";
/// The code systems an allergen or a reaction's manifestation is carried in: RxNorm, SNOMED CT,
/// LOINC, ICD-10-CM, ICD-9-CM, CPT, CVX and UNII.
const ALLERGEN_SYSTEMS: [&str; 8] = [
    "2.16.840.1.113883.6.88",
    "2.16.840.1.113883.6.96",
    "2.16.840.1.113883.6.1",
    "2.16.840.1.113883.6.90",
    "2.16.840.1.113883.6.103",
    "2.16.840.1.113883.6.12",
    "2.16.840.1.113883.12.292",
    "2.16.840.1.113883.4.9",
];
const ALLERGY_TYPES: &str = "allergy-intolerance-types";
const ALLERGY_CATEGORIES: &str = "allergy-intolerance-categories";
const ALLERGY_STATUSES: &str = "allergy-statuses";
const ALLERGY_CONCERN_STATUSES: &str = "allergy-concern-statuses";

/// The playing entities of an allergy's participants: what it is an allergy to.
fn allergens(allergy: &Value) -> impl Iterator<Item = &Value> {
    items(member(allergy, "participant"))
        .iter()
        .flat_map(|participant| items(member(participant, "participantRole")))
        .flat_map(|role| items(member(role, "playingEntity")))
}

/// The values of an allergy's reactions: each `value` of each Reaction Observation under an
/// `entryRelationship` of the allergy.
fn manifestations(allergy: &Value) -> impl Iterator<Item = &Value> {
    status_values(allergy, REACTION).map(|(_, value)| value)
}

/// A coded element's code where it is written in `system` and the map holds it: the code's key.
fn key_in(coded: &Value, system: &str) -> Option<String> {
    let in_system =
        attribute(coded, "@codeSystem").is_some_and(|written| system_key(written) == system);
    attribute(coded, "@code")
        .filter(|_| in_system)
        .map(code_key)
}

/// A code as an allergen or a manifestation carries it: read, and in one of the code systems
/// either is carried in. An NDC names a packaged product, not a substance, and is not carried.
fn as_allergen(codes: &CodeSystems, coding: &Value) -> Option<term::Term> {
    let system = attribute(coding, "@codeSystem")?;
    if !ALLERGEN_SYSTEMS.contains(&system_key(system).as_str()) {
        return None;
    }
    match read(codes, system, attribute(coding, "@code")?)? {
        Read::Carried(term, _) => Some(term),
        _ => None,
    }
}

/// Writes each coding as an allergen carries one, and reports the others at the statement,
/// holding the code system: a code of blanks as a code not carried, any other as a code system
/// not mapped.
fn write_as_allergens<'t, 'v>(
    predicate: &'t str,
    codings: impl Iterator<Item = &'v Value>,
    ctx: &Ctx,
    out: &mut Out<'_, 't>,
) {
    for coding in codings {
        let (Some(system), Some(code)) =
            (attribute(coding, "@codeSystem"), attribute(coding, "@code"))
        else {
            continue;
        };
        match as_allergen(ctx.codes, coding) {
            Some(term) => out.write(predicate, term),
            None => {
                let gap = if code_key(code).is_empty() {
                    out.gap("code")
                } else {
                    out.gap("code-system")
                };
                out.refuse(gap, "", Some(term::text(system)));
            }
        }
    }
}

/// **allergen-name.** What the allergy is to, read in this order: the passage of the narrative
/// an allergen's code's `originalText` references, on one line; the text written in that
/// `originalText`; the playing entity's `name`; the code's `displayName`. Of several allergens,
/// the first that has the name read first.
struct AllergenName {
    predicate: String,
}

impl AllergenName {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(AllergenName {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for AllergenName {
    reads!(
        "participant/participantRole/playingEntity/code/originalText",
        "participant/participantRole/playingEntity/name",
        "participant/participantRole/playingEntity/code/@displayName"
    );

    fn apply<'t>(&'t self, allergy: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let codes = || allergens(allergy).flat_map(|entity| items(member(entity, "code")));
        let originals = || codes().flat_map(|code| items(member(code, "originalText")));
        let text = |element: &Value| said(element).next().map(str::to_owned);
        let name = originals()
            .find_map(|original| referenced(original, ctx))
            .map(on_one_line)
            .or_else(|| originals().find_map(text))
            .or_else(|| {
                allergens(allergy)
                    .flat_map(|entity| items(member(entity, "name")))
                    .find_map(text)
            })
            .or_else(|| {
                codes().find_map(|code| attribute(code, "@displayName").map(str::to_owned))
            });
        if let Some(name) = name {
            out.write(&self.predicate, term::text(name));
        }
    }
}

/// **allergen-codes.** Each code of an allergen and of its translations, in a code system an
/// allergen is carried in. A code in another is reported at the statement, holding its code
/// system, and so is a code of blanks.
struct AllergenCodes {
    predicate: String,
}

impl AllergenCodes {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(AllergenCodes {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for AllergenCodes {
    reads!(
        "participant/participantRole/playingEntity/code/@code",
        "participant/participantRole/playingEntity/code/@codeSystem",
        "participant/participantRole/playingEntity/code/translation/@code",
        "participant/participantRole/playingEntity/code/translation/@codeSystem"
    );

    fn apply<'t>(&'t self, allergy: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let codings = allergens(allergy)
            .flat_map(|entity| items(member(entity, "code")))
            .flat_map(|code| std::iter::once(code).chain(items(member(code, "translation"))));
        write_as_allergens(&self.predicate, codings, ctx, out);
    }
}

/// **allergy-kind.** What the allergy's value, a SNOMED CT code, says of it through the row's
/// `map`: its type, or its category. Of several values, the first the map holds.
struct AllergyKind {
    predicate: String,
    map: String,
}

impl AllergyKind {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(AllergyKind {
            map: row.text("map")?,
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for AllergyKind {
    reads!("value/@code", "value/@codeSystem");

    fn apply<'t>(&'t self, allergy: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let kind = items(member(allergy, "value"))
            .iter()
            .filter_map(|value| key_in(value, SNOMED_CT))
            .find_map(|key| ctx.codes.mapped(&self.map, &key));
        if let Some(kind) = kind {
            out.write(&self.predicate, term::text(kind));
        }
    }
}

/// **allergy-kind-not-mapped.** A code of the allergy's value that is no SNOMED CT code the
/// maps of allergy types and categories hold is reported at the code, holding it.
struct AllergyKindNotMapped {
    gap: String,
}

impl AllergyKindNotMapped {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(AllergyKindNotMapped { gap: row.gap()? }))
    }
}

impl Rule for AllergyKindNotMapped {
    fn reads(&self) -> cascade_convert::Reads<'_> {
        cascade_convert::Reads::Nothing
    }

    fn apply<'t>(&'t self, allergy: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        for (at, value) in items(member(allergy, "value")).iter().enumerate() {
            let Some(code) = attribute(value, "@code") else {
                continue;
            };
            let held = key_in(value, SNOMED_CT).is_some_and(|key| {
                [ALLERGY_TYPES, ALLERGY_CATEGORIES]
                    .iter()
                    .any(|map| ctx.codes.is_listed(&codes_of(map), &key))
            });
            if !held {
                out.refuse(
                    &self.gap,
                    &format!("/value/{at}/@code"),
                    Some(term::text(code)),
                );
            }
        }
    }
}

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
    template: &'static str,
) -> impl Iterator<Item = (String, &'d Value, &'d Value)> {
    each(statement, "entryRelationship").flat_map(move |(relationship_step, relationship)| {
        each(relationship, "observation").flat_map(move |(observation_step, outer)| {
            let step = format!("{relationship_step}{observation_step}");
            status_values(outer, template)
                .map(move |(inner_step, value)| (format!("{step}{inner_step}"), outer, value))
        })
    })
}

/// The template of each observation an allergy holds that states one coded fact of it, by the
/// name a row gives it.
fn template_of(what: &str) -> Result<&'static str, String> {
    Ok(match what {
        "status" => ALLERGY_STATUS,
        "criticality" => "2.16.840.1.113883.10.20.22.4.145",
        "severity" => "2.16.840.1.113883.10.20.22.4.8",
        _ => return Err(format!("observed: no observation is called {what}")),
    })
}

/// **observed.** One coded fact of an allergy that an observation it holds states: the row's
/// `what`, its criticality or its severity, read through the row's `map` from a value written
/// in the row's `system`.
///
/// It is the first such value of the observations with the fact's template under an
/// `entryRelationship` of the allergy; a severity is else the first on one of its reactions,
/// where C-CDA R2.1 puts it. A value's code that is none of the system the map holds is
/// reported at the code, holding it, on the allergy and one observation deeper. A value's
/// `displayName` on the allergy is reported unless it is a label of its code.
struct Observed {
    predicate: String,
    gap: String,
    template: &'static str,
    map: String,
    system: String,
    on_reactions: bool,
}

impl Observed {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        let what = row.text("what")?;
        Ok(Box::new(Observed {
            template: template_of(&what)?,
            on_reactions: what == "severity",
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
        for (step, value) in status_values(allergy, self.template) {
            read = read.or_else(|| mapped(value));
            report_unmapped(&self.gap, &self.map, &self.system, &step, value, ctx, out);
            report_display_name(&self.map, &self.system, &step, value, ctx, out);
        }
        for (step, outer, value) in deeper_values(allergy, self.template) {
            if self.on_reactions && has_template(outer, REACTION) {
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

/// **reaction-text.** What each reaction's value is called: its `displayName`.
struct ReactionText {
    predicate: String,
}

impl ReactionText {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(ReactionText {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for ReactionText {
    reads!("entryRelationship/observation/value/@displayName");

    fn apply<'t>(&'t self, allergy: &Value, _: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        for value in manifestations(allergy) {
            if let Some(name) = attribute(value, "@displayName") {
                out.write(&self.predicate, term::text(name));
            }
        }
    }
}

/// **reaction-codes.** Each reaction's value, a code, in a code system a manifestation is
/// carried in: an allergen's. A code in another is reported as an allergen's is.
struct ReactionCodes {
    predicate: String,
}

impl ReactionCodes {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(ReactionCodes {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for ReactionCodes {
    reads!(
        "entryRelationship/observation/value/@code",
        "entryRelationship/observation/value/@codeSystem"
    );

    fn apply<'t>(&'t self, allergy: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        write_as_allergens(&self.predicate, manifestations(allergy), ctx, out);
    }
}
