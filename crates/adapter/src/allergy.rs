//! The rules of an allergy alone: what the observations it holds say of its status, criticality
//! and severity, and its reactions.

use crate::absent::write_node_absent;
use crate::coded::{
    code_key, codings, is_name, is_stated_code, key_in, read, system_key, words_of, Read, SNOMED_CT,
};
use crate::detail::stands;
use crate::entry::{along, each, has_template, is_concern, said, status_values, Statements};
use crate::naming::attribute;
use crate::narrative::{is_visible, on_one_line, own_text, referenced, Anchors};
use crate::part::{denied, denied_by_qualifier, display, held_of, is_absent, negated, written};
use crate::statement::{sort_among, write_true, Among, FirstTime, Timed};
use crate::time::write_node_padded_time;
use crate::{codes_of, labels_of, SPACE};
use cascade_convert::rules::{items, member};
use cascade_convert::term;
use cascade_convert::{CodeSystems, Ctx, Make, Object, Out, Params, Reads, Rule, Subject};
use serde_json::Value;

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
        if says_none_known(allergy, ctx) {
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
        if says_none_known(ctx.record.resource, ctx) {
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

/// The kind a none-known phrase names: the SNOMED CT code of none known of it, and the
/// allergy category of it.
type NamedKind = (&'static str, &'static str);

const DRUG_KIND: NamedKind = ("409137002", "medication");

/// What an allergen is called where the words say that none is known and nothing else: "no
/// known" followed by allergies in general, or by a kind that has a code of its own.
const NONE_KNOWN_KINDS: [(&str, Option<NamedKind>); 5] = [
    ("", None),
    ("drug ", Some(DRUG_KIND)),
    ("medication ", Some(DRUG_KIND)),
    ("food ", Some(("429625007", "food"))),
    ("environmental ", Some(("428607008", "environment"))),
];

/// Words in lower case, one space between each, with no full stop after them.
fn plain(words: &str) -> String {
    let lower = words.to_lowercase();
    let spaced = lower.split_whitespace().collect::<Vec<_>>().join(" ");
    spaced.trim_end_matches('.').to_owned()
}

/// SNOMED CT's names end in the kind of concept they are, as "No known allergy (situation)" does.
fn untagged(words: &str) -> String {
    let plain = plain(words);
    match plain.rsplit_once(" (") {
        Some((name, tag)) if tag.ends_with(')') => name.to_owned(),
        _ => plain,
    }
}

/// Whether words say that none is known and nothing else, as a code of none known does. "No known
/// allergies except penicillin" does not.
fn says_only_none_known(words: &str) -> bool {
    let name = untagged(words);
    general_none_known(&name).is_some()
        || [
            "no known latex allergy",
            "no known hevea brasiliensis latex allergy",
        ]
        .contains(&name.as_str())
}

/// Whether words name a type of allergy and no allergen.
fn says_only_type(words: &str) -> bool {
    [
        "allergy",
        "allergies",
        "allergy to substance",
        "substance allergy",
        "allergy to drug",
        "drug allergy",
        "drug allergies",
        "medication allergy",
        "medication allergies",
        "allergy to food",
        "food allergy",
        "food allergies",
    ]
    .contains(&untagged(words).as_str())
}

/// Whether words say "no known ..." of anything.
fn says_no_known(words: &str) -> bool {
    plain(words).starts_with("no known ")
}

/// The kind words name where they are a general none-known phrase: none for allergies in
/// general. Any other words are no such phrase.
fn general_none_known(words: &str) -> Option<Option<NamedKind>> {
    let plain = plain(words);
    let rest = plain.strip_prefix("no known ")?;
    NONE_KNOWN_KINDS.iter().find_map(|(kind, named)| {
        rest.strip_prefix(kind)
            .is_some_and(|noun| noun == "allergy" || noun == "allergies")
            .then_some(*named)
    })
}

/// The `code` elements of an allergy's playing entities, and the words that name or deny its
/// allergen: each `name` of an entity, and the words of its codes.
fn allergen_stated<'a>(
    allergy: &'a Value,
    anchors: Option<&'a Anchors>,
) -> (Vec<&'a Value>, Vec<&'a str>) {
    let entities = ["participant", "participantRole", "playingEntity"];
    let (mut codes, mut words) = (Vec::new(), Vec::new());
    for (_, entity) in along(allergy, &entities) {
        for name in items(member(entity, "name")) {
            words.extend(said(name));
        }
        for code in items(member(entity, "code")) {
            words.extend(words_of(code, anchors));
            codes.extend(codings(code));
        }
    }
    words.retain(|words| is_name(words));
    (codes, words)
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

/// The words the rule `allergen-name` takes as an allergen's name: an entity's `name`, and the
/// `originalText` and `displayName` of its codes, or of a translation of a code with a
/// `nullFlavor`.
fn written_names<'a>(allergy: &'a Value, anchors: Option<&'a Anchors>) -> Vec<&'a str> {
    let entities = ["participant", "participantRole", "playingEntity"];
    let mut words = Vec::new();
    for (_, entity) in along(allergy, &entities) {
        for name in items(member(entity, "name")) {
            words.extend(said(name));
        }
        for code in items(member(entity, "code")) {
            let flavored = attribute(code, "@nullFlavor").is_some();
            let translations = items(member(code, "translation"));
            for coding in std::iter::once(code).chain(translations.iter().filter(|_| flavored)) {
                words.extend(attribute(coding, "@displayName"));
                for text in items(member(coding, "originalText")) {
                    words.extend(said(text));
                    words.extend(
                        items(member(text, "reference"))
                            .iter()
                            .filter_map(|reference| attribute(reference, "@value"))
                            .filter_map(|held| anchors?.passage(held)),
                    );
                }
            }
        }
    }
    words.retain(|words| is_name(words));
    words
}

/// Whether an allergy names an allergen the record writes: by words that are no "no known ..."
/// phrase, or by a code of a system it is carried in; else by a code in another system, but not
/// beside such a phrase, which a code no reader can check never outranks.
fn names_allergen(allergy: &Value, anchors: Option<&Anchors>, systems: &CodeSystems) -> bool {
    let listed: Vec<String> = ALLERGEN_SYSTEMS.map(str::to_owned).to_vec();
    let (codes, words) = allergen_stated(allergy, anchors);
    let among: Vec<Among> = codes
        .into_iter()
        .filter_map(|code| sort_among(code, &listed, true, systems))
        .collect();
    written_names(allergy, anchors)
        .iter()
        .any(|words| !says_no_known(words))
        || among.iter().any(|one| matches!(one, Among::Listed(_)))
        || (!words.iter().any(|words| says_no_known(words))
            && among.iter().any(|one| matches!(one, Among::Other(_))))
}

/// What of a denied allergy makes it no record.
pub(crate) enum Unrecorded<'a> {
    /// Words that deny one thing by name ("no known penicillin allergy"): "none known" of its
    /// type would say more than the source.
    NarrowDenial(&'a str),
    /// It names an allergen only by what the record does not write, or names none and is not one of
    /// the forms that say none is known, or denies a code that says none is known. Holds that code,
    /// else the value's.
    Unwritten(Option<&'a str>),
}

/// Why a denied allergy is no record, where it is none. What a denied allergy says is, in order: that
/// the allergen its participant names is absent; else what its words say is not known; else what
/// `none_known_by_type` reads; else that the allergy its value names is absent. Any other is no record.
pub(crate) fn unrecorded<'a>(
    allergy: &'a Value,
    anchors: &'a Anchors,
    systems: &CodeSystems,
) -> Option<Unrecorded<'a>> {
    if !denied(allergy) {
        return None;
    }
    // "Not" and "no known allergy": no standard says what the two say together.
    let concept = allergen_codings(allergy)
        .into_iter()
        .find(|coding| none_known_code(coding).is_some());
    if let Some(concept) = concept {
        return Some(Unrecorded::Unwritten(attribute(concept, "@code")));
    }
    if names_allergen(allergy, Some(anchors), systems) {
        return None;
    }
    let (codes, words) = allergen_stated(allergy, Some(anchors));
    if words.iter().any(|words| says_no_known(words)) {
        return words
            .into_iter()
            .find(|words| says_no_known(words) && general_none_known(words).is_none())
            .map(Unrecorded::NarrowDenial);
    }
    let unwritten = !words.is_empty() || codes.into_iter().any(is_stated_code);
    if value_allergen(allergy, Some(anchors), systems).is_some()
        || !unwritten && none_known_by_type(allergy, Some(anchors), systems).is_some()
    {
        return None;
    }
    let held = items(member(allergy, "value"))
        .iter()
        .flat_map(codings)
        .find_map(|coding| attribute(coding, "@code"));
    Some(Unrecorded::Unwritten(held))
}

const NO_KNOWN_ALLERGIES: &str = "no-known-allergies";
const NO_KNOWN_ALLERGY: &str = "716186003";

/// The code of none known that a negated allergy naming no allergen says by its `value`. HL7's C-CDA
/// example of no known allergies is one of value 419199007 Allergy to substance: "The negationInd =
/// true negates the observation/value". C-CDA on FHIR's map CF-NoKnownAllergies holds that type, of
/// a drug and of a food; of the others: "Best practices from CDA are not to have this as the negated
/// value". A qualifier that says Known absent is not read so: SNOMED CT's own concepts of no known
/// allergy have another context, 1381510001 No known.
///
/// Nor is one whose own `originalText`, in CDA "the text or phrase used as the basis for the coding",
/// says another thing, or that a translation codes as an allergen: it is not what the type alone says.
fn none_known_by_type<'a>(
    allergy: &Value,
    anchors: Option<&Anchors>,
    systems: &'a CodeSystems,
) -> Option<&'a str> {
    let [value] = items(member(allergy, "value")) else {
        return None;
    };
    let basis = items(member(value, "originalText"));
    let only_type = basis
        .iter()
        .flat_map(|text| words_of(text, anchors))
        .filter(|words| is_name(words))
        .all(|words| says_only_type(words) || says_only_none_known(words));
    let specific = codings(value).into_iter().skip(1).any(names_one);
    systems
        .mapped(NO_KNOWN_ALLERGIES, &key_in(value, SNOMED_CT)?)
        .filter(|_| negated(allergy) && only_type && !specific)
}

/// Whether a coding names an allergy or an allergen: its system is one an allergen is carried in, and
/// its code is no type and does not say that none is known.
fn names_one(coding: &Value) -> bool {
    is_stated_code(coding)
        && attribute(coding, "@codeSystem")
            .is_some_and(|system| ALLERGEN_SYSTEMS.contains(&system_key(system).as_str()))
        && !key_in(coding, SNOMED_CT)
            .is_some_and(|key| TYPES.contains(&key.as_str()) || NONE_KNOWN.contains(&key.as_str()))
}

/// C-CDA's Allergy and Intolerance Type value set (2.16.840.1.113883.3.88.12.3221.6.2): an allergy, an
/// intolerance or a propensity, to a substance, a drug, a food or nothing named. Any other code of a
/// value names an allergy.
const TYPES: [&str; 9] = [
    "419199007",
    "416098002",
    "414285001",
    "418038007",
    "419511003",
    "418471000",
    "420134006",
    "59037007",
    "235719002",
];

/// The `value` of an allergy that names it, as 91936005 Allergy to penicillin does, where no
/// participant names an allergen in a code the record writes or in words: its one value, by its own
/// code, in a system an allergen is carried in.
fn value_allergen<'a>(
    allergy: &'a Value,
    anchors: Option<&Anchors>,
    systems: &CodeSystems,
) -> Option<&'a Value> {
    let [value] = items(member(allergy, "value")) else {
        return None;
    };
    let listed = ALLERGEN_SYSTEMS.map(str::to_owned);
    let written = matches!(
        sort_among(value, &listed, true, systems),
        Some(Among::Listed(_))
    );
    (written
        && names_one(value)
        && allergen_stated(allergy, anchors).1.is_empty()
        && !names_allergen(allergy, anchors, systems))
    .then_some(value)
}

/// The SNOMED CT codes whose concept is itself that none is known: no known allergy
/// (716186003) or allergies (160244002), no known drug, food or environmental allergy (409137002,
/// 429625007, 428607008) and no known Hevea brasiliensis latex allergy (1003774007).
const NONE_KNOWN: [&str; 6] = [
    "716186003",
    "160244002",
    "409137002",
    "429625007",
    "428607008",
    "1003774007",
];

/// The key of a coding's code where it is one of those that say none is known.
fn none_known_code(coding: &Value) -> Option<String> {
    key_in(coding, SNOMED_CT).filter(|key| NONE_KNOWN.contains(&key.as_str()))
}

/// The codes an allergen's code states, each and each translation.
fn allergen_codings(allergy: &Value) -> Vec<&Value> {
    let entities = ["participant", "participantRole", "playingEntity", "code"];
    along(allergy, &entities)
        .into_iter()
        .flat_map(|(_, code)| std::iter::once(code).chain(items(member(code, "translation"))))
        .collect()
}

/// The codes that say none is known that an allergy, not denied, states for its allergen, else for its
/// value; and the words or codes beside them that say another thing.
fn none_known_stated<'a>(
    allergy: &'a Value,
    anchors: Option<&'a Anchors>,
) -> (Vec<String>, Vec<&'a str>) {
    let entities = along(
        allergy,
        &["participant", "participantRole", "playingEntity"],
    );
    let (mut codes, mut words) = (Vec::new(), Vec::new());
    for (_, entity) in &entities {
        codes.extend(items(member(entity, "code")));
        for name in items(member(entity, "name")) {
            words.extend(said(name));
        }
    }
    let states = |codes: &[&Value]| codes.iter().any(|code| none_known_code(code).is_some());
    if !states(&codes) {
        codes.extend(items(member(allergy, "value")));
    }
    if denied(allergy) || !states(&codes) {
        return (Vec::new(), Vec::new());
    }
    words.extend(codes.iter().flat_map(|code| words_of(code, anchors)));
    words.retain(|words| is_name(words) && !says_only_none_known(words));
    words.extend(
        codes
            .iter()
            .flat_map(|code| codings(code))
            .filter(|coding| is_stated_code(coding) && none_known_code(coding).is_none())
            .filter_map(|coding| attribute(coding, "@code")),
    );
    let mut none: Vec<String> = codes.into_iter().filter_map(none_known_code).collect();
    none.sort();
    none.dedup();
    (none, words)
}

/// The codes of `none_known_stated` where nothing beside them says another thing. C-CDA's guidance
/// allows them: "160244002 No known allergies ... Specific codes are still allowed". CDA calls a code's
/// `originalText` "the text or phrase used as the basis for the coding" and does not say which of the
/// two holds where they disagree: then the allergy is kept as one, with its words, and the
/// disagreement is reported.
fn none_known_concepts(allergy: &Value, anchors: Option<&Anchors>) -> Vec<String> {
    let (codes, others) = none_known_stated(allergy, anchors);
    if others.is_empty() {
        codes
    } else {
        Vec::new()
    }
}

/// Whether an allergy says none is known: it states a concept that says so, or it is denied and
/// names no allergen, by a participant or its value.
fn says_none_known(allergy: &Value, ctx: &Ctx) -> bool {
    let anchors = ctx.index.kept::<Anchors>();
    if denied(allergy) {
        !names_allergen(allergy, anchors, ctx.codes)
            && value_allergen(allergy, anchors, ctx.codes).is_none()
    } else {
        !none_known_concepts(allergy, anchors).is_empty()
    }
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

/// **negated-allergy.** What a denied Allergy - Intolerance Observation says, one with a
/// `negationInd` of `true`, or a qualifier saying its value is absent: the
/// allergy was not observed. Any other qualifier is reported.
///
/// One that names an allergen, by a participant or else by its value, is that allergy stated absent:
/// the row's predicate is `true`. One that names none says none is known, the row's `none-known`
/// predicate, of each kind its words name, and each code of its value that is of another kind, by the
/// map `allergy-intolerance-categories`, is reported at the code, holding it, under the row's
/// `other-kind` gap. Where the words name no kind ("no known allergies"), or there are none, it says
/// none is known of the kind its value gives, as `none_known_by_type` reads it. Where such words stand
/// beside another value, or none, it says what they say, 716186003 No known allergy, and the value's
/// codes are reported, each at the code, holding it. One that says none is known is not also stated
/// absent: the code says it. One that says none of these is no record (`unrecorded`).
///
/// An allergy that is not denied and states a concept which says none is known says it by that code,
/// unless its words or another code say another thing: each is reported, under the row's `disagrees` gap.
/// Any other writes nothing.
struct NegatedAllergy {
    predicate: String,
    none_known: String,
    system: String,
}

impl NegatedAllergy {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&["not-mapped", "other-kind", "qualifier", "disagrees"])?;
        Ok(Box::new(NegatedAllergy {
            none_known: row
                .optional_iri("none-known")
                .ok_or("negated-allergy: the row names no `none-known`")?,
            system: row.text("system")?,
            predicate: row.predicate()?,
        }))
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
        let anchors = ctx.index.kept::<Anchors>();
        for concept in none_known_concepts(allergy, anchors) {
            if let Some(none) = snomed(&concept, &self.system, ctx) {
                out.write(&self.none_known, none);
            }
        }
        for other in none_known_stated(allergy, anchors).1 {
            out.refuse(out.gap("disagrees"), "", Some(term::text(other)));
        }
        if !denied(allergy) {
            return;
        }
        if !says_none_known(allergy, ctx) {
            write_true(&self.predicate, out);
            return;
        }
        let mut named: Vec<NamedKind> = allergen_stated(allergy, anchors)
            .1
            .into_iter()
            .filter_map(|words| general_none_known(words).flatten())
            .collect();
        named.sort();
        named.dedup();
        if !named.is_empty() {
            for (code, _) in &named {
                if let Some(none) = snomed(code, &self.system, ctx) {
                    out.write(&self.none_known, none);
                }
            }
            for (step, value) in each(allergy, "value") {
                let category = key_in(value, &self.system)
                    .and_then(|key| ctx.codes.mapped(ALLERGY_CATEGORIES, &key));
                let other = category
                    .is_some_and(|category| named.iter().all(|(_, words)| category != *words));
                if let (true, Some(code)) = (other, attribute(value, "@code")) {
                    out.refuse(
                        out.gap("other-kind"),
                        &format!("{step}/@code"),
                        Some(term::text(code)),
                    );
                }
            }
            return;
        }
        let by_type = none_known_by_type(allergy, anchors, ctx.codes);
        if by_type.is_none() {
            for (step, value) in each(allergy, "value") {
                if let Some(code) = attribute(value, "@code") {
                    out.refuse(
                        out.gap("not-mapped"),
                        &format!("{step}/@code"),
                        Some(term::text(code)),
                    );
                }
            }
        }
        if let Some(none) = snomed(by_type.unwrap_or(NO_KNOWN_ALLERGY), &self.system, ctx) {
            out.write(&self.none_known, none);
        }
    }
}

/// **allergen-in-value.** The allergen of an allergy that names it in its `value` alone, as 91936005
/// Allergy to penicillin does: the value's words, its `originalText` else its `displayName`, as the
/// row's predicate, and its code as the row's `code`.
struct AllergenInValue {
    predicate: String,
    code: String,
}

impl AllergenInValue {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(AllergenInValue {
            code: row
                .optional_iri("code")
                .ok_or("allergen-in-value: the row names no `code`")?,
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for AllergenInValue {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[])
    }

    fn apply<'t>(&'t self, _: &Value, at: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let anchors = ctx.index.kept::<Anchors>();
        let Some(value) = value_allergen(ctx.record.resource, anchors, ctx.codes) else {
            return;
        };
        for member in ["@code", "@codeSystem", "@displayName", "originalText"] {
            out.carried(&format!("{at}/0/{member}"));
        }
        if let Some(words) = written(value, ctx).or_else(|| display(value)) {
            out.write(&self.predicate, term::text(words));
        }
        let listed = ALLERGEN_SYSTEMS.map(str::to_owned);
        if let Some(Among::Listed(code)) = sort_among(value, &listed, true, ctx.codes) {
            out.write(&self.code, code);
        }
    }
}

/// **allergen-name.** What an allergen is called, as the rule `coded-name` reads it, but for an
/// allergy that says none is known.
///
/// That one has no allergen: each name of its playing entities, a `name`, and the `displayName`
/// and the `originalText` of a code, is reported at the name, holding it, under the row's
/// `none-known` gap.
struct AllergenName {
    name: Box<dyn Rule>,
}

impl AllergenName {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&["none-known"])?;
        let name = crate::statement::named("coded-name")
            .ok_or("allergen-name: no rule `coded-name`")?(row)?;
        Ok(Box::new(AllergenName { name }))
    }
}

impl Rule for AllergenName {
    fn reads(&self) -> cascade_convert::Reads<'_> {
        self.name.reads()
    }

    fn apply<'t>(&'t self, entities: &Value, at: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let allergy = ctx.record.resource;
        if !says_none_known(allergy, ctx) {
            return self.name.apply(entities, at, ctx, out);
        }
        let path = ["participant", "participantRole", "playingEntity"];
        for (step, entity) in along(allergy, &path) {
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
        if !says_none_known(allergy, ctx) {
            return self.codes.apply(coded, at, ctx, out);
        }
        for coding in allergen_codings(allergy) {
            if none_known_code(coding).is_some() {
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
/// that says none is known itself, which `negated-allergy` carries, or names the allergen, which
/// `allergen-in-value` does.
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
        let allergy = ctx.record.resource;
        let anchors = ctx.index.kept::<Anchors>();
        let concept = says_none_known(allergy, ctx)
            && items(Some(values))
                .iter()
                .any(|value| none_known_code(value).is_some());
        let carried = concept || value_allergen(allergy, anchors, ctx.codes).is_some();
        if !carried {
            self.codes.apply(values, at, ctx, out);
        }
    }
}
