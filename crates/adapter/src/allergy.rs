//! The rules of an allergy alone: what the observations it holds say of its status, criticality
//! and severity, and its reactions.

use crate::absent::write_node_absent;
use crate::coded::{code_key, codings, key_in, read, Read, SNOMED_CT};
use crate::detail::stands;
use crate::entry::{along, each, has_template, is_concern, said, status_values, Statements};
use crate::naming::attribute;
use crate::narrative::{is_visible, on_one_line, own_text, referenced, Anchors};
use crate::none_known::{
    self, denies, denies_allergy, is_general, passed_over, take_out, Of, Said, Says, Slot, Stated,
    NO_KNOWN_ALLERGY,
};
use crate::part::{
    denied, denied_by_qualifier, display, held_of, is_absent, negated, report_denied_by_qualifier,
};
use crate::statement::{sort_among, write_true, Among, CodedName, FirstTime, Timed};
use crate::time::write_node_padded_time;
use crate::{codes_of, labels_of, SPACE};
use cascade_convert::rules::{items, member};
use cascade_convert::term;
use cascade_convert::{CodeSystems, Ctx, Make, Object, Out, Params, Reads, Rule, Subject};
use serde_json::{json, Value};

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "observed" => Observed::make,
        "severity-stated" => SeverityStated::make,
        "reaction" => Reactions::make,
        "allergy-status" => AllergyStatus::make,
        "negated-allergy" => NegatedAllergy::make,
        "allergen-name" => AllergenName::make,
        "allergen-codes" => AllergenCodes::make,
        "allergen-in-value" => AllergenInValue::make,
        "allergy-types-not-mapped" => TypesNotMapped::make,
        _ => return None,
    })
}

const ALLERGY_CONCERN: &str = "2.16.840.1.113883.10.20.22.4.30";
const ALLERGY_STATUS: &str = "2.16.840.1.113883.10.20.22.4.28";
const ALLERGY_STATUSES: &str = "allergy-statuses";
const ALLERGY_CONCERN_STATUSES: &str = "allergy-concern-statuses";
const ALLERGY_CATEGORIES: &str = "allergy-intolerance-categories";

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
/// `entryRelationship` of the allergy. The fact is the first value read that the map holds.
/// A value's code that is none of the system the map holds is reported at the code, holding it,
/// on the allergy and one observation deeper. A value's `displayName` on the allergy is reported
/// unless it is a label of its code.
struct Observed {
    predicate: String,
    gap: String,
    template: String,
    map: String,
    system: String,
}

impl Observed {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(Observed {
            template: row.text("template")?,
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
        let mut fact = None;
        for (step, value) in status_values(allergy, &self.template) {
            if let Some(key) = key_in(value, &self.system) {
                fact = fact.or_else(|| ctx.codes.mapped(&self.map, &key));
            }
            report_unmapped(&self.gap, &self.map, &self.system, &step, value, ctx, out);
            report_display_name(&self.map, &self.system, &step, value, ctx, out);
        }
        for (step, _, value) in deeper_values(allergy, &self.template) {
            report_unmapped(&self.gap, &self.map, &self.system, &step, value, ctx, out);
        }
        if let Some(fact) = fact {
            out.write(&self.predicate, term::text(fact));
        }
    }
}

const SEVERITY: &str = "2.16.840.1.113883.10.20.22.4.8";
const REACTION_OBSERVATION: &str = "2.16.840.1.113883.10.20.22.4.9";
const SEVERITIES: &str = "severities";
const REACTION: &str = cascade!("reaction");
const MANIFESTATION_TEXT: &str = cascade!("reactionManifestationText");
const MANIFESTATION_CODE: &str = cascade!("reactionManifestationCode");
const MANIFESTATION_CODE_OTHER: &str = cascade!("reactionManifestationCodeInOtherSystem");
const REACTION_SEVERITY: &str = cascade!("reactionSeverity");
const REACTION_SEVERITY_CODE: &str = cascade!("reactionSeverityCode");
const REACTION_DESCRIPTION: &str = cascade!("reactionDescription");
const ONSET_DATE: &str = cascade!("onsetDate");
/// The key of a reaction's node, local to the record: the place of its observation follows it.
const ABATEMENT_DATE: &str = cascade!("abatementDate");
const ADDED_NOTE: &str = cascade!("addedNoteText");
/// The words cascade:reactionSeverity and cascade:severityStatedForAllergy hold.
pub(crate) const SEVERITY_WORDS: [&str; 3] = ["mild", "moderate", "severe"];
const COMMENT: &str = "2.16.840.1.113883.10.20.22.4.64";
const REACTION_KEY: &str = "reaction";

/// The severity a statement's Severity Observations state, written on `on` as `word` and `code`.
///
/// Only the first value read that states a code is the statement's severity; each other is
/// reported at its code as not carried. A SNOMED CT code is written as `code`, always, and as
/// the word the `severities` map reads it as, where it holds it; a code the map does not hold,
/// or one of another code system, is reported at its code, holding it, and a code of another
/// system, or one that is no number, is written nowhere, for it has no SNOMED CT IRI. A value with a blank code is not the first;
/// a Severity Observation whose entry negates it is reported at the observation, as the row's `negated` gap, and states none. Where `labels` is set, a `displayName` that is
/// not a label of its code is reported. Whether anything was written.
#[allow(clippy::too_many_arguments)]
fn state_severity<'t>(
    owner: &Value,
    at: &str,
    on: &Subject,
    (word, code): (&'t str, &'t str),
    labels: bool,
    gap: &str,
    ctx: &Ctx,
    out: &mut Out<'_, 't>,
) -> bool {
    let mut stated = false;
    let mut wrote = false;
    let severities =
        each(owner, "entryRelationship").flat_map(|(relationship_step, relationship)| {
            each(relationship, "observation")
                .filter(|(_, observation)| has_template(observation, SEVERITY))
                .map(move |(step, observation)| (format!("{relationship_step}{step}"), observation))
        });
    for (observation_step, observation) in severities {
        if attribute(observation, "@negationInd") == Some("true") {
            out.refuse(out.gap("negated"), &format!("{at}{observation_step}"), None);
            continue;
        }
        let words = member(observation, "text")
            .and_then(|texts| own_text(texts, ctx))
            .map(|words| words.trim_matches(SPACE).to_owned())
            .filter(|words| !words.is_empty());
        let mut said_by_value = false;
        for (value_step, value) in each(observation, "value") {
            let Some(written) = attribute(value, "@code") else {
                continue;
            };
            let place = format!("{at}{observation_step}{value_step}");
            if !is_visible(written) {
                report_unmapped(gap, SEVERITIES, SNOMED_CT, &place, value, ctx, out);
                continue;
            }
            if stated {
                out.refuse(
                    out.gap("only-first"),
                    &format!("{place}/@code"),
                    Some(term::text(written)),
                );
                continue;
            }
            stated = true;
            report_unmapped(gap, SEVERITIES, SNOMED_CT, &place, value, ctx, out);
            if labels {
                report_display_name(SEVERITIES, SNOMED_CT, &place, value, ctx, out);
            }
            let Some(key) = key_in(value, SNOMED_CT) else {
                continue;
            };
            if let Some(read) = ctx.codes.mapped(SEVERITIES, &key) {
                said_by_value |= words
                    .as_deref()
                    .is_some_and(|words| words.eq_ignore_ascii_case(read));
                out.write_on(on.clone(), word, term::text(read));
                wrote = true;
            }
            let digits = written.trim_matches(SPACE);
            if digits.bytes().all(|byte| byte.is_ascii_digit()) {
                if let Some(Read::Carried(iri, true)) = read(ctx.codes, SNOMED_CT, digits) {
                    out.write_on(on.clone(), code, iri);
                    wrote = true;
                }
            }
        }
        // The text of a Severity Observation is its severity only where its value has a
        // nullFlavor, and then only a word the vocabulary holds.
        let Some(words) = words else {
            continue;
        };
        let place = format!("{at}{observation_step}/text");
        out.carried(&place);
        if said_by_value {
            continue;
        }
        let unvalued = each(observation, "value").any(|(_, value)| {
            attribute(value, "@nullFlavor").is_some() && attribute(value, "@code").is_none()
        });
        let known = SEVERITY_WORDS
            .into_iter()
            .find(|known| words.eq_ignore_ascii_case(known));
        match known.filter(|_| unvalued && !stated) {
            Some(known) => {
                stated = true;
                wrote = true;
                out.write_on(on.clone(), word, term::text(known));
            }
            None => out.refuse(out.gap("severity-text"), &place, Some(term::text(words))),
        }
    }
    wrote
}

/// A reaction's manifestation, on its node: the text of each `value`, read as `coded-name`
/// reads a name, and its codes and its translations', as `systems` lists them. Whether anything
/// was written.
pub(crate) fn manifest<'t>(
    reaction: &Value,
    pointer: &str,
    on: &Subject,
    systems: &[String],
    ctx: &Ctx,
    out: &mut Out<'_, 't>,
) -> bool {
    let mut wrote = false;
    for (step, value) in each(reaction, "value") {
        let place = format!("{pointer}{step}");
        if let Some(text) = manifestation_text(value, ctx) {
            out.write_on(on.clone(), MANIFESTATION_TEXT, term::text(text));
            wrote = true;
        }
        let translations = each(value, "translation")
            .map(|(within, translation)| (format!("{place}{within}"), translation));
        for (at, coding) in std::iter::once((place.clone(), value)).chain(translations) {
            match sort_among(coding, systems, true, ctx.codes) {
                Some(Among::Listed(code)) => {
                    out.write_on(on.clone(), MANIFESTATION_CODE, code);
                    wrote = true;
                }
                Some(Among::Other(code)) => {
                    out.write_on(on.clone(), MANIFESTATION_CODE_OTHER, code);
                    wrote = true;
                }
                Some(Among::Not(gap, system)) => {
                    out.refuse(out.gap(gap), &at, Some(term::text(system)));
                }
                None => {}
            }
        }
    }
    wrote
}

/// Writes on a node a time read of it, or why it has none. Whether anything was written.
pub(crate) fn node_time<'t>(
    node: &str,
    predicate: &'t str,
    timed: Timed,
    out: &mut Out<'_, 't>,
) -> bool {
    match timed {
        Timed {
            time: Some((time, padded)),
            ..
        } => {
            out.write_on(Subject::Node(node.to_owned()), predicate, time);
            if let Some(written) = padded {
                write_node_padded_time(node, predicate, &written, out);
            }
            true
        }
        Timed {
            reason: Some(reason),
            ..
        } => {
            write_node_absent(node, predicate, &reason, out);
            true
        }
        _ => false,
    }
}

/// **severity-stated.** The severity an allergy states itself: a Severity Observation directly
/// under it, written as the row's `word` and `code` as the source said it, and never copied to a
/// reaction. `state_severity` says how. An allergy that says none is known states none: each of
/// its Severity Observations is reported at the observation, as the row's `none-known` gap.
struct SeverityStated {
    word: String,
    code: String,
    gap: String,
}

impl SeverityStated {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&[
            "only-first",
            "display-name",
            "none-known",
            "negated",
            "severity-text",
        ])?;
        Ok(Box::new(SeverityStated {
            word: row
                .optional_iri("word")
                .ok_or("severity-stated: the row names no `word`")?,
            code: row
                .optional_iri("code")
                .ok_or("severity-stated: the row names no `code`")?,
            gap: row.gap()?,
        }))
    }
}

impl Rule for SeverityStated {
    reads!(
        "entryRelationship/observation/@negationInd",
        "entryRelationship/observation/value/@code",
        "entryRelationship/observation/value/@codeSystem",
        "entryRelationship/observation/value/@displayName"
    );

    fn apply<'t>(&'t self, allergy: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        if says_none_known(ctx) {
            for (relationship_step, relationship) in each(allergy, "entryRelationship") {
                for (step, observation) in each(relationship, "observation") {
                    if has_template(observation, SEVERITY) {
                        let at = format!("{relationship_step}{step}");
                        out.refuse(out.gap("none-known"), &at, None);
                    }
                }
            }
            return;
        }
        let on = Subject::Version;
        let terms = (self.word.as_str(), self.code.as_str());
        state_severity(allergy, "", &on, terms, true, &self.gap, ctx, out);
    }
}

/// The text of a reaction's manifestation: the passage of the narrative the first `originalText`
/// of the value that reads one references, on one line; else the first text written in an
/// `originalText`; else the `displayName`, where it holds a character a reader sees.
fn manifestation_text(value: &Value, ctx: &Ctx) -> Option<String> {
    let originals = || items(member(value, "originalText"));
    originals()
        .iter()
        .find_map(|original| referenced(original, ctx))
        .map(on_one_line)
        .or_else(|| {
            originals()
                .iter()
                .find_map(|original| said(original).next().map(str::to_owned))
        })
        .or_else(|| {
            attribute(value, "@displayName")
                .filter(|display| is_visible(display))
                .map(str::to_owned)
        })
}

/// **reaction.** What one Reaction Observation of an allergy says, as a node of the allergy's
/// version, linked by `cascade:reaction`: the manifestation, as its text and its codes; the
/// observation's own `text`, as its description; its `effectiveTime`, as its onset; and the
/// severity of the Severity Observation under it, as `state_severity` writes it. The node is
/// told from the others of the record by the place of its observation, and the converter names
/// it by what it holds, so reactions that say the same in every value are one node. A reaction that
/// holds none of these makes no node, and neither does one of an allergy that says none is known: it
/// is reported at the observation, as the row's `none-known` gap.
///
/// The manifestation's text is read as `coded-name` reads a name, from the value alone. Its codes,
/// and its translations', are written as the row's `systems` lists them, as `codes-among` writes
/// an allergen's, and a code in a system that has no IRI form is written typed by its system.
struct Reactions {
    systems: Vec<String>,
    gap: String,
    onset: FirstTime,
    end: FirstTime,
}

impl Reactions {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&[
            "code",
            "code-system",
            "only-first",
            "time-not-read",
            "null-flavor",
            "none-known",
            "display-name",
            "negated",
            "nothing-carried",
            "comment",
            "severity-text",
            "qualifier",
        ])?;
        Ok(Box::new(Reactions {
            systems: row
                .text("systems")?
                .split_whitespace()
                .map(str::to_owned)
                .collect(),
            onset: FirstTime::new(
                ONSET_DATE.to_owned(),
                vec!["value".to_owned(), "low".to_owned()],
                Vec::new(),
                None,
            )?,
            end: FirstTime::new(
                ABATEMENT_DATE.to_owned(),
                vec!["high".to_owned()],
                Vec::new(),
                None,
            )?
            .unknown_only(),
            gap: row.gap()?,
        }))
    }
}

impl Rule for Reactions {
    reads!(
        "value/@code",
        "value/@codeSystem",
        "value/@displayName",
        "value/@nullFlavor",
        "@negationInd",
        "value/originalText",
        "value/translation/@code",
        "value/translation/@codeSystem",
        "text",
        "effectiveTime/@value",
        "effectiveTime/@nullFlavor",
        "effectiveTime/low/@value",
        "effectiveTime/low/@nullFlavor",
        "effectiveTime/high/@value",
        "effectiveTime/high/@nullFlavor",
        "entryRelationship/observation/@negationInd",
        "entryRelationship/observation/value/@code",
        "entryRelationship/observation/value/@codeSystem",
        "entryRelationship/observation/value/@displayName"
    );

    fn apply<'t>(&'t self, reaction: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        if says_none_known(ctx) {
            out.refuse(out.gap("none-known"), pointer, None);
            return;
        }
        if denied(reaction) {
            out.refuse(out.gap("negated"), pointer, None);
            return;
        }
        report_qualifiers(reaction, pointer, out);
        let key = format!("{REACTION_KEY}{}{pointer}", ctx.record.step);
        let on = Subject::Node(key.clone());
        let mut wrote = manifest(reaction, pointer, &on, &self.systems, ctx, out);
        if let Some(description) = member(reaction, "text").and_then(|texts| own_text(texts, ctx)) {
            out.write_on(on.clone(), REACTION_DESCRIPTION, term::text(description));
            wrote = true;
        }
        if let Some(times) = member(reaction, "effectiveTime") {
            let at = format!("{pointer}/effectiveTime");
            for (rule, predicate) in [(&self.onset, ONSET_DATE), (&self.end, ABATEMENT_DATE)] {
                let timed = rule.read(times, &at, ctx, out);
                wrote |= node_time(&key, predicate, timed, out);
            }
        }
        let severity = (REACTION_SEVERITY, REACTION_SEVERITY_CODE);
        wrote |= state_severity(reaction, pointer, &on, severity, true, &self.gap, ctx, out);
        for (step, relationship) in each(reaction, "entryRelationship") {
            for (within, act) in each(relationship, "act") {
                if !has_template(act, COMMENT) {
                    continue;
                }
                let at = format!("{pointer}{step}{within}");
                out.carried(&format!("{at}/text"));
                for (status, _) in each(act, "statusCode") {
                    out.carried(&format!("{at}{status}/@code"));
                }
                out.carried(&format!("{at}/@negationInd"));
                let Some(words) = member(act, "text").and_then(|texts| own_text(texts, ctx)) else {
                    continue;
                };
                if stands(act) {
                    out.write_on(on.clone(), ADDED_NOTE, term::text(words));
                    wrote = true;
                } else {
                    out.refuse(out.gap("comment"), &at, Some(term::text(words)));
                }
            }
        }
        if !wrote {
            for (step, value) in each(reaction, "value") {
                if attribute(value, "@nullFlavor").is_some() {
                    let place = format!("{pointer}{step}/@nullFlavor");
                    out.refuse(out.gap("nothing-carried"), &place, None);
                }
            }
        }
        if wrote {
            out.write_on(Subject::Version, REACTION, Object::Node(key));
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
        let is_concern = act.is_some_and(|act| is_concern(act, &[ALLERGY_CONCERN]));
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

/// The code systems an allergen's code is carried in as an IRI, as `tables/allergy.yaml` lists
/// them for `allergen-codes`.
const ALLERGEN_SYSTEMS: [&str; 9] = [
    "2.16.840.1.113883.6.88",
    "2.16.840.1.113883.6.96",
    "2.16.840.1.113883.6.1",
    "2.16.840.1.113883.6.90",
    "2.16.840.1.113883.6.103",
    "2.16.840.1.113883.6.12",
    "2.16.840.1.113883.12.292",
    "2.16.840.1.113883.6.59",
    "2.16.840.1.113883.4.9",
];

/// The allergy category that a code of none known is of, where the map of categories has one.
fn category_of(none_known: &str) -> Option<&'static str> {
    [
        ("409137002", "medication"),
        ("429625007", "food"),
        ("428607008", "environment"),
    ]
    .into_iter()
    .find(|(code, _)| *code == none_known)
    .map(|(_, category)| category)
}

/// The places of the playing entities of an allergy.
const ENTITIES: [&str; 3] = ["participant", "participantRole", "playingEntity"];

/// What an allergy says.
enum Reading {
    /// That none is known, by these SNOMED CT codes.
    NoneKnown(Vec<String>),
    /// An allergy, and where it says to what.
    Named(Option<Slot>),
    /// Nothing that can be told, so that it is no record.
    NoRecord(Unrecorded),
}

/// What of a denied allergy makes it no record.
pub(crate) enum Unrecorded {
    /// Words that say none is known but for one thing ("NKA except penicillin"), which may be so.
    Exception(String),
    /// It names an allergen only by a code the record cannot write, or names none and is denied by a
    /// qualifier alone or has a reaction beside a type of one kind, or denies a code that says none is
    /// known. Holds that code, else the value's.
    Unwritten(Option<String>),
}

/// Whether an allergy states a reaction that is not itself denied and says something: a code of its
/// value, or words of its value or its own text, that are not "none" or "unknown".
fn reacts(allergy: &Value, anchors: Option<&Anchors>, systems: &CodeSystems) -> bool {
    along(allergy, &["entryRelationship", "observation"])
        .into_iter()
        .filter(|(_, observation)| has_template(observation, REACTION_OBSERVATION))
        .any(|(_, observation)| {
            !denied(observation)
                && Of::Allergy
                    .said(observation, anchors, systems)
                    .iter()
                    .any(|one| !matches!(one.says, Says::Nothing | Says::NoneKnown(_)))
        })
}

/// The code of a coding that names one thing, where the record can write it.
fn carried_code(coding: &Value, systems: &CodeSystems) -> Option<Among> {
    let listed = ALLERGEN_SYSTEMS.map(str::to_owned);
    sort_among(coding, &listed, true, systems)
        .filter(|among| !Of::Allergy.is_generic(coding) && !matches!(among, Among::Not(..)))
}

/// Whether the record can write what names a thing in one place of an allergy.
fn writes(
    slot: Slot,
    allergy: &Value,
    stated: &Stated,
    anchors: Option<&Anchors>,
    systems: &CodeSystems,
) -> bool {
    let things = || stated.things().filter(|one| one.slot == slot);
    match slot {
        Slot::Description | Slot::Qualifier | Slot::Text => {
            things().any(|one| is_visible(&one.held))
        }
        Slot::Participant => {
            things().any(|one| !one.is_code)
                || things().next().is_some()
                    && allergen_codings(allergy)
                        .into_iter()
                        .any(|coding| carried_code(coding, systems).is_some())
        }
        Slot::Value(place) => items(member(allergy, "value"))
            .get(place)
            .is_some_and(|value| {
                let allergen = allergen_of(value, false, anchors, systems);
                allergen.words.is_some() || !allergen.codes.is_empty()
            }),
    }
}

/// The words a `value` names an allergen by, with their place, and the codes, each with its place:
/// those that are no type and do not say that none is known, of the value and of each translation,
/// one of a translation too. Of a denied one, words that deny it are passed over for the first others,
/// as `passed_over` has it, and are its words where there are none. A code in a system that has no IRI form for its codes is one beside such
/// words. By itself it can be a type, so it is one only where the allergy `is_denied` and nothing
/// else of the value is one: a denial that is lost leaves an older record to say it is so.
struct Allergen {
    words: Option<(String, String)>,
    /// The words that deny it and are no name of it, each with its place.
    passed: Vec<(String, String)>,
    codes: Vec<(String, Among)>,
}

/// A coded element and its translations, and theirs, each with its step from the element.
fn stepped(element: &Value) -> Vec<(String, &Value)> {
    let mut found = vec![(String::new(), element)];
    for (step, translation) in each(element, "translation") {
        let inside = stepped(translation).into_iter();
        found.extend(inside.map(|(within, coding)| (format!("{step}{within}"), coding)));
    }
    found
}

fn allergen_of(
    value: &Value,
    is_denied: bool,
    anchors: Option<&Anchors>,
    systems: &CodeSystems,
) -> Allergen {
    let listed = ALLERGEN_SYSTEMS.map(str::to_owned);
    let codings = stepped(value);
    let named: Vec<(String, String)> = codings
        .iter()
        .flat_map(|(step, coding)| {
            let things = Of::Allergy.things_in(coding, anchors).into_iter();
            things.map(move |(within, words)| (format!("{step}{within}"), words))
        })
        .collect();
    let denials = named
        .iter()
        .filter(|(_, words)| is_denied && denies(words))
        .cloned()
        .collect();
    let first_but = |passed: &[(String, String)]| named.iter().find(|one| !passed.contains(one));
    let passed = passed_over(
        denials,
        |(_, words), name| denies_allergy(words, name),
        |passed| first_but(passed).map(|(_, words)| words.clone()),
    );
    let words = first_but(&passed).or(named.first()).cloned();
    let codes = |wordless: bool| -> Vec<(String, Among)> {
        codings
            .iter()
            .filter(|(_, coding)| !Of::Allergy.is_generic(coding))
            .filter_map(|(step, coding)| {
                let among = sort_among(coding, &listed, true, systems)?;
                let named = || Of::Allergy.thing_in(coding, anchors).is_some();
                let carried = match &among {
                    Among::Listed(_) => true,
                    Among::Other(_) => wordless || named(),
                    Among::Not(..) => false,
                };
                carried.then(|| (step.clone(), among))
            })
            .collect()
    };
    let mut found = codes(false);
    if is_denied && words.is_none() && found.is_empty() {
        found = codes(true);
    }
    Allergen {
        words,
        passed,
        codes: found,
    }
}

/// What an allergy says, by every code and word of its allergen, of its value and of its own text.
///
/// Where none of them names a thing, one that says none is known says so, and so does one with a
/// `negationInd` of `true`. HL7's C-CDA example of no known allergies is one of value 419199007
/// Allergy to substance: "The negationInd = true negates the observation/value". C-CDA on FHIR's map
/// CF-NoKnownAllergies reads three types so, and says of the others, and of no value, only that
/// best practice is not to negate them: that they are read so too is the adapter's choice. A
/// qualifier that says Known absent is not
/// read so: SNOMED CT's own concepts of no known allergy have another context, 1381510001 No
/// known. Nor does a type of a drug or of a food say so beside a reaction that says what it was,
/// unless words do: an allergy of that kind is what had the reaction.
///
/// Where one of them names a thing, the allergy is to that thing, denied or not: to what a
/// participant names, in a code or a name, else in its description, else a value, else the agent of
/// a qualifier, else its own text, else, where it is denied, a value's code that has no words, in a
/// system with no IRI form for its codes. A denied one is stated absent whatever its words, for a
/// denial
/// that is lost leaves an older record to say it is so, but for one whose words except a thing from
/// none known, or that names it only by a code the record cannot write: it is no record.
fn reading(allergy: &Value, anchors: Option<&Anchors>, systems: &CodeSystems) -> (Stated, Reading) {
    let is_denied = denied(allergy);
    let stated = Stated::of(Of::Allergy, allergy, is_denied, anchors, systems);
    let values = items(member(allergy, "value"));
    let unwritten = |code: Option<&str>| {
        let held = code.map(str::to_owned).or_else(|| {
            values
                .iter()
                .flat_map(codings)
                .find_map(|coding| attribute(coding, "@code").map(str::to_owned))
        });
        Reading::NoRecord(Unrecorded::Unwritten(held))
    };
    let read = if stated.things().next().is_none() {
        let said = || stated.all.iter().filter(|one| one.slot != Slot::Text);
        let of_a_kind = said().any(|one| matches!(one.says, Says::Kind(_)))
            && !said()
                .any(|one| matches!(one.says, Says::NoneKnown(_)) && !one.is_code && !one.repeats)
            && reacts(allergy, anchors, systems);
        match stated.none_known_code() {
            Some(code) if is_denied => unwritten(Some(&code.held)),
            _ if (stated.none_known || negated(allergy)) && !of_a_kind => {
                Reading::NoneKnown(none_known_codes(allergy, &stated, systems))
            }
            _ if is_denied => unwritten(None),
            _ => Reading::Named(None),
        }
    } else {
        let slot = [Slot::Participant, Slot::Description]
            .into_iter()
            .chain((0..values.len()).map(Slot::Value))
            .chain([Slot::Qualifier, Slot::Text])
            .find(|slot| writes(*slot, allergy, &stated, anchors, systems))
            .or_else(|| wordless_code(allergy, &stated, anchors, systems).filter(|_| is_denied));
        match (is_denied, stated.exception(Of::Allergy), slot) {
            (true, Some(words), _) => Reading::NoRecord(Unrecorded::Exception(words)),
            (true, None, None) => unwritten(None),
            (_, _, slot) => Reading::Named(slot),
        }
    };
    (stated, read)
}

/// The first value that names a thing by a code with no words alone, in a system that has no IRI form
/// for its codes.
fn wordless_code(
    allergy: &Value,
    stated: &Stated,
    anchors: Option<&Anchors>,
    systems: &CodeSystems,
) -> Option<Slot> {
    let values = items(member(allergy, "value")).iter().enumerate();
    values
        .filter(|(place, _)| stated.things().any(|one| one.slot == Slot::Value(*place)))
        .find(|(_, value)| !allergen_of(value, true, anchors, systems).codes.is_empty())
        .map(|(place, _)| Slot::Value(place))
}

/// The code of none known of the one type that the codes of an allergy's values state.
fn by_type<'a>(allergy: &Value, systems: &'a CodeSystems) -> Option<&'a str> {
    let mut types = items(member(allergy, "value"))
        .iter()
        .filter(|value| attribute(value, "@code").is_some())
        .map(|value| systems.mapped(NO_KNOWN_ALLERGIES, &key_in(value, SNOMED_CT)?));
    let first = types.next()??;
    types.all(|other| other == Some(first)).then_some(first)
}

/// The codes an allergy that says none is known says it by: of each kind its words name; else each
/// that it states, one of allergies in general only where no other is stated; else that of its
/// type; else, where nothing says that none is known, that of each kind its types name; else 716186003
/// No known allergy.
fn none_known_codes(allergy: &Value, stated: &Stated, systems: &CodeSystems) -> Vec<String> {
    let codes = |is_code: bool, general: bool| -> Vec<String> {
        let mut codes: Vec<String> = stated
            .all
            .iter()
            .filter(|one| one.is_code == is_code)
            .filter_map(|one| match one.says {
                Says::NoneKnown(code) if is_general(code) == general => Some(code.split(' ')),
                _ => None,
            })
            .flatten()
            .map(str::to_owned)
            .collect();
        codes.sort();
        codes.dedup();
        codes
    };
    let by_type = || by_type(allergy, systems).map(|code| vec![code.to_owned()]);
    let by_kind = || Some(stated.kinds()).filter(|kinds| !stated.none_known && !kinds.is_empty());
    [codes(false, false), codes(true, false), codes(true, true)]
        .into_iter()
        .find(|codes| !codes.is_empty())
        .or_else(by_type)
        .or_else(by_kind)
        .unwrap_or_else(|| vec![NO_KNOWN_ALLERGY.to_owned()])
}

/// Why a denied allergy is no record, where it is none.
pub(crate) fn unrecorded(
    allergy: &Value,
    anchors: &Anchors,
    systems: &CodeSystems,
) -> Option<Unrecorded> {
    match reading(allergy, Some(anchors), systems).1 {
        Reading::NoRecord(why) => Some(why),
        _ => None,
    }
}

const NO_KNOWN_ALLERGIES: &str = "no-known-allergies";

/// The codes an allergen's code states, each and each translation, and theirs.
fn allergen_codings(allergy: &Value) -> Vec<&Value> {
    along(allergy, &[&ENTITIES[..], &["code"]].concat())
        .into_iter()
        .flat_map(|(_, code)| codings(code))
        .collect()
}

/// What the allergy a rule is run for says.
fn read_in(ctx: &Ctx) -> (Stated, Reading) {
    let anchors = ctx.index.kept::<Anchors>();
    reading(ctx.record.resource, anchors, ctx.codes)
}

/// Whether the allergy a rule is run for says none is known.
fn says_none_known(ctx: &Ctx) -> bool {
    matches!(read_in(ctx).1, Reading::NoneKnown(_))
}

/// Whether what names no thing is left out of what an allergy is called and coded as: where it
/// says that none is known, or is denied, beside a thing it names, or names it elsewhere than by a
/// participant.
fn is_strict(slot: Option<Slot>, stated: &Stated, allergy: &Value) -> bool {
    match slot {
        None => false,
        Some(Slot::Participant) => stated.none_known || denied(allergy),
        Some(_) => true,
    }
}

/// The words by which a denied allergy names its thing in `slot` and that deny it themselves.
fn denials<'a>(slot: Slot, stated: &'a Stated, allergy: &Value) -> Vec<&'a Said> {
    let is_denied = denied(allergy);
    stated
        .things()
        .filter(|one| is_denied && one.slot == slot && !one.is_code && denies(&one.held))
        .collect()
}

/// Each of some words that are no name of the allergen is reported where it stands, holding it.
fn report_not_named(words: &[&Said], out: &mut Out) {
    for one in words {
        let held = Some(term::text(&one.held));
        out.refuse(out.gap("not-named"), &one.at, held);
    }
}

/// An allergy without some words of its playing entities, its allergen's codes read as ones with a
/// `nullFlavor` are, so that the words of a translation can name it.
fn without(allergy: &Value, words: &[&Said]) -> Value {
    let mut kept = allergy.clone();
    let places: Vec<&str> = words.iter().map(|one| one.at.as_str()).collect();
    take_out(&mut kept, &places);
    for (step, _) in along(allergy, &[&ENTITIES[..], &["code"]].concat()) {
        if let Some(code) = kept.pointer_mut(&step).and_then(Value::as_object_mut) {
            code.insert("@nullFlavor".to_owned(), json!("OTH"));
        }
    }
    kept
}

/// A SNOMED CT code as its IRI.
fn snomed(code: &str, system: &str, ctx: &Ctx) -> Option<term::Term> {
    match read(ctx.codes, system, code) {
        Some(Read::Carried(term, true)) => Some(term),
        _ => None,
    }
}

/// The coded elements of a statement whose qualifiers are reported, each with its step: its
/// `value`s, and an allergen's `code`.
fn coded_of(statement: &Value) -> impl Iterator<Item = (String, &Value)> {
    let codes = ["participant", "participantRole", "playingEntity", "code"];
    each(statement, "value").chain(along(statement, &codes))
}

/// Each qualifier of a statement's coded elements is reported at the element, but one that says it is
/// absent where the statement is read as denied by it.
fn report_qualifiers(statement: &Value, at: &str, out: &mut Out) {
    let carried = !negated(statement) && denied_by_qualifier(statement);
    for (step, element) in coded_of(statement) {
        for (within, qualifier) in each(element, "qualifier") {
            if carried && step.starts_with("/value") && is_absent(qualifier) {
                out.carried(&format!("{at}{step}{within}"));
            } else if let Some(held) = held_of(qualifier) {
                let place = format!("{at}{step}");
                out.refuse(out.gap("qualifier"), &place, Some(term::text(held)));
            }
        }
    }
}

/// **negated-allergy.** Whether an Allergy - Intolerance Observation says that an allergy is absent,
/// or that none is known, as `reading` reads it.
///
/// A denied one, with a `negationInd` of `true` or a qualifier saying its value is absent, that
/// names an allergen is that allergy stated absent: the row's predicate is `true`. Any other
/// qualifier is reported, and a denial by a qualifier alone is too, under `by-qualifier`: C-CDA
/// says that a qualifier cannot negate.
///
/// One that says none is known says it by the row's `none-known` predicate, each code as
/// `none_known_codes` has it, and is not also stated absent. Each code of its value that is of
/// another kind than its words, by the map `allergy-intolerance-categories`, and each code of none
/// known that is not written, is reported at the code under `other-kind`; where neither a code of none
/// known, nor words of one kind, nor the map of types gives the code, the value's are reported under
/// `not-mapped`, or the allergy where it says neither a type nor that none is known; and words of its
/// value that say nothing, under `detail`.
///
/// Where one names a thing, and a code or words beside it say that none is known, or a denied type
/// is what its words name the thing of, each thing and each of those is reported under
/// `disagrees`.
struct NegatedAllergy {
    predicate: String,
    none_known: String,
    system: String,
}

impl NegatedAllergy {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&[
            "not-mapped",
            "other-kind",
            "qualifier",
            "by-qualifier",
            "disagrees",
            "detail",
        ])?;
        Ok(Box::new(NegatedAllergy {
            none_known: row
                .optional_iri("none-known")
                .ok_or("negated-allergy: the row names no `none-known`")?,
            system: row.text("system")?,
            predicate: row.predicate()?,
        }))
    }

    fn write_none_known<'t>(
        &'t self,
        allergy: &Value,
        stated: &Stated,
        codes: &[String],
        ctx: &Ctx,
        out: &mut Out<'_, 't>,
    ) {
        for code in codes {
            if let Some(none) = snomed(code, &self.system, ctx) {
                out.write(&self.none_known, none);
            }
        }
        let said = |is_code: bool| {
            stated.all.iter().filter_map(move |one| match one.says {
                Says::NoneKnown(code) if one.is_code == is_code => Some((one, code)),
                _ => None,
            })
        };
        for (one, code) in said(true) {
            if !codes.iter().any(|written| written == code) {
                let held = Some(term::text(&one.held));
                out.refuse(out.gap("other-kind"), &one.at, held);
            }
        }
        let by_words = said(false).any(|(_, code)| !is_general(code));
        let by_code = said(true).next().is_some();
        let by_type = by_type(allergy, ctx.codes).is_some();
        let has_code = |value: &Value| attribute(value, "@code").is_some();
        let typed = by_type || !stated.kinds().is_empty();
        if !stated.none_known && !typed && !items(member(allergy, "value")).iter().any(has_code) {
            out.refuse(out.gap("not-mapped"), "", None);
        }
        for (step, value) in each(allergy, "value") {
            let Some(code) = attribute(value, "@code") else {
                continue;
            };
            let category = key_in(value, &self.system)
                .and_then(|key| ctx.codes.mapped(ALLERGY_CATEGORIES, &key));
            let gap = if by_words {
                category
                    .filter(|category| {
                        codes
                            .iter()
                            .all(|written| category_of(written) != Some(*category))
                    })
                    .map(|_| "other-kind")
            } else {
                (!by_code && !by_type).then_some("not-mapped")
            };
            if let Some(gap) = gap {
                let held = Some(term::text(code));
                out.refuse(out.gap(gap), &format!("{step}/@code"), held);
            }
        }
        for one in &stated.all {
            let in_value = matches!(one.slot, Slot::Value(_));
            if in_value && one.says == Says::Nothing && is_visible(&one.held) {
                let held = Some(term::text(&one.held));
                out.refuse(out.gap("detail"), &one.at, held);
            }
        }
    }
}

impl Rule for NegatedAllergy {
    reads!(
        "@negationInd",
        "participant/participantRole/playingEntity/code/@code",
        "participant/participantRole/playingEntity/code/@codeSystem",
        "participant/participantRole/playingEntity/code/@displayName",
        "participant/participantRole/playingEntity/code/originalText",
        "participant/participantRole/playingEntity/code/translation/@code",
        "participant/participantRole/playingEntity/name",
        "value/@code",
        "value/@codeSystem"
    );

    fn apply<'t>(&'t self, allergy: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        report_qualifiers(allergy, "", out);
        if !negated(allergy) {
            report_denied_by_qualifier(allergy, out);
        }
        let (stated, read) = read_in(ctx);
        let slot = match read {
            Reading::NoneKnown(codes) => {
                self.write_none_known(allergy, &stated, &codes, ctx, out);
                return;
            }
            Reading::Named(slot) => slot,
            Reading::NoRecord(_) => return,
        };
        if denied(allergy) {
            write_true(&self.predicate, out);
        }
        let type_denied = denied(allergy)
            && !matches!(slot, None | Some(Slot::Participant))
            && stated
                .all
                .iter()
                .any(|one| one.is_code && matches!(one.says, Says::Type | Says::Kind(_)));
        if !stated.none_known && !type_denied {
            return;
        }
        for one in &stated.all {
            let at = match one.says {
                // Its own text is carried as its narrative, so is told of only where it names the thing.
                Says::Thing if one.slot != Slot::Text || slot == Some(Slot::Text) => "",
                Says::NoneKnown(_) if one.slot != Slot::Text => one.at.as_str(),
                _ => continue,
            };
            let held = Some(term::text(&one.held));
            out.refuse(out.gap("disagrees"), at, held);
        }
    }
}

/// **allergen-in-value.** The allergen of an allergy that names it in no code or name of a
/// participant: by the participant's `desc`, in words, else by its `value`, as 91936005 Allergy to
/// penicillin does, in a code or in words, else by the causative agent a qualifier names, in words,
/// else, where it is denied or also says that none is known, by its own text. The words are the row's predicate, and the
/// codes the row's `code`, or its `other` in a system that has no IRI form for its codes.
///
/// A causative agent is named by the words of the qualifier's value. Where that has none, or only
/// words that say nothing or that none is known, it is no name: its code is written, and the
/// qualifier is reported under the row's `not-named` gap. Words of the `value` of a denied allergy that deny
/// it themselves are reported under it too, and are its name only where nothing else of the value is
/// its name or its code. A denied allergy with neither keeps the words it has: it has to say of what.
struct AllergenInValue {
    predicate: String,
    code: String,
    other: String,
}

impl AllergenInValue {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&["not-named"])?;
        Ok(Box::new(AllergenInValue {
            code: row
                .optional_iri("code")
                .ok_or("allergen-in-value: the row names no `code`")?,
            other: row
                .optional_iri("other")
                .ok_or("allergen-in-value: the row names no `other`")?,
            predicate: row.predicate()?,
        }))
    }

    fn write_code<'t>(&'t self, code: Among, out: &mut Out<'_, 't>) {
        match code {
            Among::Listed(code) => out.write(&self.code, code),
            Among::Other(code) => out.write(&self.other, code),
            Among::Not(..) => {}
        }
    }

    /// The causative agent of the first qualifier that names one in words, else of the first.
    fn write_agent<'t>(
        &'t self,
        allergy: &Value,
        stated: &Stated,
        ctx: &Ctx,
        out: &mut Out<'_, 't>,
    ) {
        let anchors = ctx.index.kept::<Anchors>();
        let agents = || stated.things().filter(|one| one.slot == Slot::Qualifier);
        let values = |one: &Said| {
            let qualifier = allergy.pointer(&one.at);
            items(qualifier.and_then(|qualifier| member(qualifier, "value")))
        };
        let words = agents().find_map(|one| {
            let mut values = values(one).iter();
            let words = values.find_map(|value| Of::Allergy.agent_words(value, anchors))?;
            Some((one, words))
        });
        if let Some((one, words)) = words {
            out.carried(&one.at);
            out.write(&self.predicate, term::text(words));
            return;
        }
        let Some(one) = agents().next() else {
            return;
        };
        report_not_named(&[one], out);
        let codes: Vec<Among> = values(one)
            .iter()
            .flat_map(codings)
            .filter_map(|coding| carried_code(coding, ctx.codes))
            .collect();
        if codes.is_empty() && denied(allergy) {
            out.write(&self.predicate, term::text(&one.held));
        }
        for code in codes {
            self.write_code(code, out);
        }
    }
}

impl Rule for AllergenInValue {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[])
    }

    fn apply<'t>(&'t self, allergy: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let anchors = ctx.index.kept::<Anchors>();
        let (stated, read) = read_in(ctx);
        let place = match read {
            Reading::Named(Some(Slot::Value(place))) => place,
            Reading::Named(Some(Slot::Qualifier)) => {
                self.write_agent(allergy, &stated, ctx, out);
                return;
            }
            Reading::Named(Some(Slot::Description)) => {
                let named = stated.things().find(|one| one.slot == Slot::Description);
                if let Some(named) = named {
                    out.carried(&named.at);
                    out.write(&self.predicate, term::text(&named.held));
                }
                return;
            }
            Reading::Named(Some(Slot::Text)) => {
                if let Some(words) = none_known::text_of(allergy, anchors) {
                    out.write(&self.predicate, term::text(words));
                }
                return;
            }
            _ => return,
        };
        let Some(value) = items(member(allergy, "value")).get(place) else {
            return;
        };
        let at = format!("/value/{place}");
        let Allergen {
            words,
            passed,
            codes,
        } = allergen_of(value, denied(allergy), anchors, ctx.codes);
        let mut not_named = denials(Slot::Value(place), &stated, allergy);
        not_named.retain(|one| passed.iter().any(|(_, words)| *words == one.held));
        report_not_named(&not_named, out);
        if let Some((within, words)) = words {
            if codes.is_empty() || passed.iter().all(|(_, one)| *one != words) {
                out.carried(&format!("{at}{within}"));
                out.write(&self.predicate, term::text(words));
            }
        } else if let Some(words) = display(value).filter(|_| !Of::Allergy.is_generic(value)) {
            out.carried(&format!("{at}/@displayName"));
            out.write(&self.predicate, term::text(words));
        }
        for (step, code) in codes {
            out.carried(&format!("{at}{step}/@code"));
            out.carried(&format!("{at}{step}/@codeSystem"));
            self.write_code(code, out);
        }
    }
}

/// **allergen-name.** What an allergen is called, as the rule `coded-name` reads it, but for an
/// allergy that says none is known, and without what names no thing (`is_strict`).
///
/// Words of a denied allergy that deny it themselves ("No known penicillin allergy") are passed over
/// for the name left without them, where it holds the thing they deny and is no negative itself, and
/// for its code, where the allergen has no other words and one the record can write. They are its
/// name else. Each is reported under the row's `not-named` gap, but where it stays beside another name.
///
/// One that says none is known has no allergen: each name of its playing entities, a `name`, and the `displayName`
/// and the `originalText` of a code, is reported at the name, holding it, under the row's
/// `none-known` gap.
struct AllergenName {
    name: CodedName,
}

impl AllergenName {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&["none-known", "not-named"])?;
        let name = CodedName::of(row)?;
        Ok(Box::new(AllergenName { name }))
    }
}

impl Rule for AllergenName {
    fn reads(&self) -> cascade_convert::Reads<'_> {
        self.name.reads()
    }

    fn apply<'t>(&'t self, entities: &Value, at: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let allergy = ctx.record.resource;
        let (stated, read) = read_in(ctx);
        if let Reading::Named(slot) = read {
            if matches!(slot, None | Some(Slot::Participant)) {
                let anchors = ctx.index.kept::<Anchors>();
                let strict = is_strict(slot, &stated, allergy);
                let named = |words: &[&Said]| {
                    let rest = (!words.is_empty()).then(|| without(allergy, words));
                    let entities: Vec<&Value> = match &rest {
                        Some(rest) => along(rest, &ENTITIES)
                            .into_iter()
                            .map(|(_, one)| one)
                            .collect(),
                        None => items(Some(entities)).iter().collect(),
                    };
                    let named = entities
                        .into_iter()
                        .map(|entity| Of::Allergy.naming_entity(entity, strict, anchors))
                        .collect();
                    Value::Array(named)
                };
                let shown = |words: &[&Said]| Some(self.name.name_of(&named(words), at, ctx)?.0);
                let words = passed_over(
                    denials(Slot::Participant, &stated, allergy),
                    |one, name| denies_allergy(&one.held, name),
                    shown,
                );
                report_not_named(&words, out);
                let has_other = shown(&words).is_some()
                    || allergen_codings(allergy)
                        .into_iter()
                        .any(|coding| carried_code(coding, ctx.codes).is_some());
                let words = if has_other { &words[..] } else { &[] };
                self.name.apply(&named(words), at, ctx, out);
            }
            return;
        }
        for (step, entity) in along(allergy, &ENTITIES) {
            for (name_step, name) in each(entity, "name") {
                if let Some(held) = said(name).next() {
                    let at = format!("{step}{name_step}");
                    out.refuse(out.gap("none-known"), &at, Some(term::text(held)));
                }
            }
            for (code_step, code) in each(entity, "code") {
                if let Some(display) = attribute(code, "@displayName") {
                    let at = format!("{step}{code_step}/@displayName");
                    out.refuse(out.gap("none-known"), &at, Some(term::text(display)));
                }
                for (text_step, text) in each(code, "originalText") {
                    let held = referenced(text, ctx)
                        .map(on_one_line)
                        .or_else(|| said(text).next().map(str::to_owned));
                    if let Some(held) = held {
                        let at = format!("{step}{code_step}{text_step}");
                        out.refuse(out.gap("none-known"), &at, Some(term::text(held)));
                    }
                }
            }
        }
    }
}

/// **allergen-codes.** The codes of an allergen, as the rule `codes-among` reads them, but for an
/// allergy that says none is known.
///
/// That one has no allergen: each of its codes and translations but those that say none is known
/// is reported at the allergy, holding its code, else its system, under the row's `none-known`
/// gap.
struct AllergenCodes {
    codes: Box<dyn Rule>,
}

impl AllergenCodes {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&["none-known"])?;
        let codes = crate::statement::named("codes-among")
            .ok_or("allergen-codes: no rule `codes-among`")?(row)?;
        Ok(Box::new(AllergenCodes { codes }))
    }
}

impl Rule for AllergenCodes {
    fn reads(&self) -> cascade_convert::Reads<'_> {
        self.codes.reads()
    }

    fn apply<'t>(&'t self, coded: &Value, at: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let allergy = ctx.record.resource;
        let (stated, read) = read_in(ctx);
        if let Reading::Named(slot) = read {
            let anchors = ctx.index.kept::<Anchors>();
            let strict = is_strict(slot, &stated, allergy);
            let named = items(Some(coded))
                .iter()
                .map(|code| Of::Allergy.naming(code, strict, false, anchors))
                .collect();
            return self.codes.apply(&Value::Array(named), at, ctx, out);
        }
        for coding in allergen_codings(allergy) {
            if Of::Allergy.says_none_known(coding) {
                continue;
            }
            let held = attribute(coding, "@code").or_else(|| attribute(coding, "@codeSystem"));
            if let Some(held) = held {
                out.refuse(out.gap("none-known"), "", Some(term::text(held)));
            }
        }
    }
}

/// **allergy-types-not-mapped.** As the rule `codes-not-mapped` reports them, but for a value
/// that says none is known itself, which `negated-allergy` carries or reports, or names the
/// allergen, which `allergen-in-value` carries.
struct TypesNotMapped {
    codes: Box<dyn Rule>,
}

impl TypesNotMapped {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        let codes =
            crate::statement::named("codes-not-mapped")
                .ok_or("allergy-types-not-mapped: no rule `codes-not-mapped`")?(row)?;
        Ok(Box::new(TypesNotMapped { codes }))
    }
}

impl Rule for TypesNotMapped {
    fn reads(&self) -> cascade_convert::Reads<'_> {
        self.codes.reads()
    }

    fn apply<'t>(&'t self, values: &Value, at: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let anchors = ctx.index.kept::<Anchors>();
        let named = match read_in(ctx).1 {
            Reading::Named(Some(Slot::Value(place))) => Some(place),
            _ => None,
        };
        let rest = items(Some(values))
            .iter()
            .enumerate()
            .map(|(place, value)| {
                let carried = Of::Allergy.says_none_known(value)
                    || named == Some(place)
                        && allergen_of(value, denied(ctx.record.resource), anchors, ctx.codes)
                            .codes
                            .iter()
                            .any(|(step, _)| step.is_empty());
                if carried {
                    json!({})
                } else {
                    value.clone()
                }
            })
            .collect();
        self.codes.apply(&Value::Array(rest), at, ctx, out);
    }
}
