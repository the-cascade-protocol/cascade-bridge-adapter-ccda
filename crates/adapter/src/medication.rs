//! The rules of a medication alone: its drug's codes, the day a prescription was written and
//! what it was given for.

use crate::absent::write_node_absent;
use crate::coded::{
    code_key, codings, is_name, is_stated_code, key_in, system_read, words_of, writes_name,
    SNOMED_CT,
};
use crate::detail::{names_condition, problem_named, stands};
use crate::entry::{
    along, each, has_template, is_another, reported_words, said, subject_of, value_of, Statement,
    Statements,
};
use crate::naming::{attribute, identifier_of, Id};
use crate::narrative::{on_one_line, Anchors};
use crate::part::{coded_element, outside_the_list, says_not_present, written};
use crate::time::{documented, has_passed, is_earlier, read_time, stop_by_width, write_earliest};
use crate::SPACE;
use cascade_convert::rules::{items, member, ndc_digits};
use cascade_convert::term;
use cascade_convert::{CodeSystems, Ctx, Make, Object, Out, Params, Reads, Rule, Subject};
use regex::Regex;
use serde_json::Value;
use std::borrow::Cow;
use std::collections::HashSet;
use std::sync::LazyLock;

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "drug-codes" => DrugCodes::make,
        "prescription-written" => PrescriptionWritten::make,
        "indication" => Indication::make,
        "nested-not-read" => NestedNotRead::make,
        "vehicle" => Vehicle::make,
        "medication-status" => MedicationStatus::make,
        _ => return None,
    })
}

const RXNORM: &str = "2.16.840.1.113883.6.88";
const NDC: &str = "2.16.840.1.113883.6.69";
/// **drug-codes.** Every code of the drug's codes, which the row's path gives, and of their
/// translations.
///
/// An RxNorm code is the row's predicate, and an NDC the row's `ndc`, as Cascade's 11 digits;
/// an NDC that is no such code is reported at the statement, holding the code. A code read in
/// another system is the row's `other`, typed by its system. A code or a code system written
/// with no code that is read is reported at the statement, holding the system, else the code.
struct DrugCodes {
    predicate: String,
    ndc: String,
    other: String,
}

impl DrugCodes {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        let mut iri = |name: &str| {
            row.optional_iri(name)
                .ok_or(format!("drug-codes: the row names no `{name}`"))
        };
        let (ndc, other) = (iri("ndc")?, iri("other")?);
        row.reports(&["ndc-not-normalised"])?;
        Ok(Box::new(DrugCodes {
            ndc,
            other,
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for DrugCodes {
    reads!(
        "@code",
        "@codeSystem",
        "translation/@code",
        "translation/@codeSystem"
    );

    fn apply<'t>(&'t self, codes: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let codings = items(Some(codes))
            .iter()
            .flat_map(|code| std::iter::once(code).chain(items(member(code, "translation"))));
        for coding in codings {
            let code = attribute(coding, "@code");
            let system = attribute(coding, "@codeSystem");
            let read = match (system, code) {
                (Some(system), Some(code)) => system_read(ctx.codes, system)
                    .map(|read| (read, code.trim_matches(SPACE)))
                    .filter(|(_, code)| !code.is_empty()),
                _ => None,
            };
            let Some(((key, uri), trimmed)) = read else {
                if let Some(stated) = system.or(code) {
                    out.refuse(out.gap("code"), "", Some(term::text(stated)));
                }
                continue;
            };
            if key == RXNORM {
                if let Some(iri) = ctx.codes.code_iri(&uri, trimmed) {
                    out.write(&self.predicate, term::iri(iri));
                }
            } else if key == NDC {
                let iri = ndc_digits(trimmed).and_then(|digits| ctx.codes.code_iri(&uri, &digits));
                match iri {
                    Some(iri) => out.write(&self.ndc, term::iri(iri)),
                    None => out.refuse(
                        out.gap("ndc-not-normalised"),
                        "",
                        Some(term::text(code.unwrap_or_default())),
                    ),
                }
            } else {
                out.write(&self.other, term::typed(trimmed, uri));
            }
        }
    }
}

/// **medication-status.** How far a medication has got, as **workflow-status** reads it, but for a
/// `statusCode` of `completed`.
///
/// That one says the entry is complete ("most acts in the EVN mood usually have a statusCode of
/// "completed"", C-CDA general guidance), and the medication only where the time the entry states
/// has passed by the day the document was made: C-CDA R2.1 Medication Activity says "Ongoing
/// medications will not have a stop date (or will have a stop date with a suitable NULL value)".
/// That is of use, so of an event. One intended is completed as it says, but where a date it
/// states is later than the document: C-CDA on FHIR CF-medications, "completed" "but containing
/// dates in the future ... may more align with a FHIR status of "active"". Where the word is not
/// the medication's, the code is reported, holding it, and no status is written: no sentence says
/// such a medication is still taken either.
struct MedicationStatus {
    status: Box<dyn Rule>,
}

impl MedicationStatus {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&["completed-without-stop"])?;
        let status = crate::statement::named("workflow-status")
            .ok_or("medication-status: no rule `workflow-status`")?(row)?;
        Ok(Box::new(MedicationStatus { status }))
    }
}

impl Rule for MedicationStatus {
    fn reads(&self) -> Reads<'_> {
        self.status.reads()
    }

    fn apply<'t>(&'t self, medication: &Value, at: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let document = ctx.record.envelope;
        let of_entry = if attribute(medication, "@moodCode") == Some("EVN") {
            attribute(medication, "@negationInd") != Some("true") && !is_over(medication, document)
        } else {
            is_to_come(medication, document)
        };
        let completed = each(medication, "statusCode").find_map(|(step, status)| {
            attribute(status, "@code")
                .filter(|code| code_key(code) == "completed")
                .map(|code| (step, code))
        });
        match completed {
            Some((step, code)) if of_entry => {
                out.refuse(
                    out.gap("completed-without-stop"),
                    &format!("{step}/@code"),
                    Some(term::text(code)),
                );
            }
            _ => self.status.apply(medication, at, ctx, out),
        }
    }
}

/// Whether the time a medication states had passed when its document was made. C-CDA R2.1: its
/// `effectiveTime` is "either the medication duration (i.e., the time the medication was started
/// and stopped) or the single-administration timestamp". So every duration it states has a `high`,
/// or with none a `low` and a `width`, that has passed; or it states none, and single moments
/// alone, each passed: a moment beside a frequency is no single administration.
fn is_over(medication: &Value, document: &Value) -> bool {
    let Some(made) = documented(document) else {
        return false;
    };
    let passed = |time: &Value| attribute(time, "@value").is_some_and(|at| has_passed(at, made));
    let times = items(member(medication, "effectiveTime"));
    let mut durations = times
        .iter()
        .filter(|time| !bounds(time, "low").is_empty() || !bounds(time, "high").is_empty())
        .peekable();
    if durations.peek().is_some() {
        durations.all(|time| {
            let highs = bounds(time, "high");
            if highs.is_empty() {
                stop_by_width(time).is_some_and(|stop| has_passed(&stop, made))
            } else {
                highs.iter().all(passed)
            }
        })
    } else {
        !times.is_empty() && times.iter().all(passed)
    }
}

/// The bounds of a name that a time states.
fn bounds<'v>(time: &'v Value, name: &str) -> &'v [Value] {
    items(member(time, name))
}

/// Whether a date a medication states, one moment, a start or a stop, is later than the day its
/// document was made.
fn is_to_come(medication: &Value, document: &Value) -> bool {
    let Some(made) = documented(document) else {
        return false;
    };
    let later = |at: &str| read_time(at).is_some() && is_earlier(made, at);
    items(member(medication, "effectiveTime"))
        .iter()
        .any(|time| {
            std::iter::once(time)
                .chain(bounds(time, "low"))
                .chain(bounds(time, "high"))
                .filter_map(|bound| attribute(bound, "@value"))
                .any(later)
                || (bounds(time, "high").is_empty()
                    && stop_by_width(time).is_some_and(|stop| later(&stop)))
        })
}

/// Whether a statement says the person takes no medication, or has had no procedure, that is
/// known, or that none is planned, as `says_none_planned` has it: an event its entry negates whose every code is SNOMED CT's for any drug or any
/// procedure, and whose words, its own `text`'s among them, name none. C-CDA general guidance
/// gives the first as its "No Known Medications Example", and says of "no known" that "a
/// negationInd can be used on the corresponding act (substanceAdministration, Procedure, etc.)".
/// The vocabulary has no term for either, and a record would be of a drug called "drug or
/// medication".
pub(crate) fn says_none_known(statement: &Statement, anchors: &Anchors) -> bool {
    if says_none_planned(statement, anchors) {
        return true;
    }
    let element = statement.element;
    let (general, codes, names) = match statement.kind.as_str() {
        "medication" => {
            let product = ["consumable", "manufacturedProduct", "manufacturedMaterial"];
            let within = |name| along(element, &[&product[..], &[name]].concat());
            ("410942007", within("code"), within("name"))
        }
        "procedure" => ("71388002", along(element, &["code"]), Vec::new()),
        _ => return false,
    };
    let codings = codes.iter().flat_map(|(_, code)| codings(code));
    let stated: Vec<&Value> = codings.filter(|coding| is_stated_code(coding)).collect();
    let displays: Vec<&str> = stated
        .iter()
        .filter_map(|coding| attribute(coding, "@displayName"))
        .collect();
    attribute(element, "@negationInd") == Some("true")
        && attribute(element, "@moodCode") == Some("EVN")
        && !stated.is_empty()
        && stated
            .iter()
            .all(|coding| key_in(coding, SNOMED_CT).as_deref() == Some(general))
        && codes
            .iter()
            .chain(&names)
            .chain(&along(element, &["text"]))
            .flat_map(|(_, named)| words_of(named, Some(anchors)))
            .all(|words| {
                let said = words.trim().to_lowercase();
                displays.contains(&words) || said.starts_with("no known") || said == "none"
            })
}

/// HL7 v3 ActMood's moods of a plan or a request, and its appointment, as `tables/procedure.yaml` lists them.
const PLANS: [&str; 6] = ["INT", "RQO", "PRP", "ARQ", "PRMS", "APT"];

/// SNOMED CT's Procedure, any at all.
const ANY_PROCEDURE: &str = "71388002";

/// The descriptions of 71388002 in SNOMED CT's International Edition 20260701.
const ANY_PROCEDURE_WORDS: [&str; 3] = ["procedure", "procedure, nos", "procedure (procedure)"];

/// Words that say nothing is planned: of procedures, vaccines, tests or treatments in general, and of
/// no one of them ("No planned colonoscopy" names one). "No surgery" can ask that none be done, so it
/// is not among them. The wordings are this adapter's own choice.
static NONE_PLANNED: LazyLock<Regex> = LazyLock::new(|| {
    let thing = "(?:procedures?|surger(?:y|ies)|operations?|immuni[sz]ations?|vaccinations?|vaccines?|tests?|treatments?)";
    let things = format!("{thing}(?:(?:,| or| and|/) ?{thing})*");
    let planned = "(?:planned|scheduled|upcoming|future|known)";
    Regex::new(&format!(
        "^(?:(?:no (?:{planned} )+{things}|no {things} (?:are )?{planned}|none(?: {planned})?|nothing {planned}|{planned} {things}: none)(?: at this time| at present| currently)?)$"
    ))
    .expect("a regular expression")
});

/// Whether a vaccination or a procedure says that none is planned: one in a mood of a plan that its
/// entry negates, of SNOMED CT's code for any procedure, or of no code and words that say so. HL7's
/// example "No Planned Tests" writes it so: "a nullFlavor of OTH is used to represent the negation of
/// any planned procedure". Any other code or word, of what is given or done, how, where or with what,
/// names a thing, and the entry then asks that it not be given or done.
fn says_none_planned(statement: &Statement, anchors: &Anchors) -> bool {
    let element = statement.element;
    let product = ["consumable", "manufacturedProduct"];
    let material = [&product[..], &["manufacturedMaterial"]].concat();
    let under = |path: &[&'static str], name| along(element, &[path, &[name]].concat());
    let named = match statement.kind.as_str() {
        "procedure" => [
            under(&[], "code"),
            under(&[], "methodCode"),
            under(&[], "targetSiteCode"),
            under(&[], "approachSiteCode"),
            under(&[], "value"),
            under(&["participant", "participantRole", "playingDevice"], "code"),
        ]
        .concat(),
        "immunization" => [
            under(&material, "code"),
            under(&material, "name"),
            under(&material, "lotNumberText"),
            under(
                &[&product[..], &["manufacturerOrganization"]].concat(),
                "name",
            ),
        ]
        .concat(),
        _ => return false,
    };
    let planned = attribute(element, "@moodCode").is_some_and(|mood| PLANS.contains(&mood));
    if !planned || attribute(element, "@negationInd") != Some("true") {
        return false;
    }
    let stated: Vec<&Value> = named
        .iter()
        .flat_map(|(_, held)| codings(held))
        .filter(|coding| is_stated_code(coding))
        .collect();
    let any = |coding: &&Value| key_in(coding, SNOMED_CT).as_deref() == Some(ANY_PROCEDURE);
    let texts = along(element, &["text"]);
    let lines: Vec<String> = named
        .iter()
        .chain(&texts)
        .flat_map(|(_, held)| words_of(held, Some(anchors)))
        .flat_map(str::lines)
        .filter(|line| is_name(line) && line.chars().any(char::is_alphanumeric))
        .map(|line| on_one_line(line).to_lowercase())
        .map(|line| line.trim_end_matches(['.', '!', '*', ' ']).to_owned())
        .collect();
    let says_none = |line: &String| NONE_PLANNED.is_match(line);
    stated.iter().all(any)
        && lines
            .iter()
            .all(|line| says_none(line) || ANY_PROCEDURE_WORDS.contains(&line.as_str()))
        && (!stated.is_empty() || lines.iter().any(says_none))
}

/// **prescription-written.** The day a prescription was written: the earliest time that an
/// author of a statement in mood `INT` states, compared as `write_earliest` compares them, each
/// that is no time reported at the value, and a `nullFlavor` where none is one is why it is
/// absent. The time an author of a listed medication states is when the source recorded it,
/// which `recorded-date` writes.
struct PrescriptionWritten {
    predicate: String,
}

impl PrescriptionWritten {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(PrescriptionWritten {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for PrescriptionWritten {
    fn reads(&self) -> cascade_convert::Reads<'_> {
        cascade_convert::Reads::Members(&[])
    }

    fn apply<'t>(&'t self, medication: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        if attribute(medication, "@moodCode") != Some("INT") {
            return;
        }
        let times = along(medication, &["author", "time"]);
        out.carried("/@moodCode");
        for (step, _) in &times {
            out.carried(&format!("{step}/@value"));
            out.carried(&format!("{step}/@nullFlavor"));
        }
        write_earliest(&self.predicate, &times, false, ctx, out);
    }
}

const INDICATION: &str = "2.16.840.1.113883.10.20.22.4.19";
const SUPPLY_ORDER: &str = "2.16.840.1.113883.10.20.22.4.17";

/// Whether an Indication gives a reason: not negated, an event, and completed or active where it states a status.
fn gives_reason(indication: &Value) -> bool {
    attribute(indication, "@moodCode").is_none_or(|mood| mood == "EVN") && stands(indication)
}

/// A medication as its key reads it: of its Indications only what the record writes, so those that give a
/// reason, their ids that name a condition of the document, and their values that say something.
pub(crate) fn as_keyed<'d>(
    medication: &'d Value,
    conditions: &HashSet<Id>,
    document: &Value,
    anchors: &Anchors,
    systems: &CodeSystems,
) -> Cow<'d, Value> {
    let indicated = along(medication, &["entryRelationship", "observation"])
        .iter()
        .any(|(_, observation)| has_template(observation, INDICATION));
    if !indicated {
        return Cow::Borrowed(medication);
    }
    let written = |value: &Value| {
        let mut value = value.clone();
        // A qualified value is its originalText alone, and nothing where the qualifier says it is absent.
        if member(&value, "qualifier").is_some() {
            if says_not_present(&value) {
                return None;
            }
            if let Some(members) = value.as_object_mut() {
                members.retain(|name, _| name == "originalText");
            }
        }
        writes_name(&value, anchors, systems).then_some(value)
    };
    let mut medication = medication.clone();
    let relationships = medication
        .get_mut("entryRelationship")
        .and_then(Value::as_array_mut);
    for relationship in relationships.into_iter().flatten() {
        let Some(observations) = relationship
            .get_mut("observation")
            .and_then(Value::as_array_mut)
        else {
            continue;
        };
        observations.retain(|one| {
            !has_template(one, INDICATION)
                || gives_reason(one) && !is_another(one.get("subject"), document)
        });
        for observation in observations.iter_mut() {
            if !has_template(observation, INDICATION) {
                continue;
            }
            if let Some(ids) = observation.get_mut("id").and_then(Value::as_array_mut) {
                ids.retain(|id| identifier_of(id).is_some_and(|id| conditions.contains(&id)));
            }
            if let Some(values) = observation.get_mut("value").and_then(Value::as_array_mut) {
                *values = values.iter().filter_map(written).collect();
            }
        }
    }
    Cow::Owned(medication)
}

/// **nested-not-read.** An observation or a supply of a Medication Activity that no rule reads is reported with its
/// value: any observation but an Indication, and any supply but a Supply Order and a dispense that is a record.
struct NestedNotRead;

impl NestedNotRead {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&["nested-not-read"])?;
        Ok(Box::new(NestedNotRead))
    }
}

impl Rule for NestedNotRead {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[])
    }

    fn apply<'t>(&'t self, medication: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let (Some(anchors), Some(statements)) =
            (ctx.index.kept::<Anchors>(), ctx.index.kept::<Statements>())
        else {
            return;
        };
        let observations = along(medication, &["entryRelationship", "observation"])
            .into_iter()
            .filter(|(_, observation)| !has_template(observation, INDICATION));
        let reported = |at: &str| {
            let place = format!("{}{at}", ctx.record.step);
            statements.others.contains(&place)
        };
        let supplies = along(medication, &["entryRelationship", "supply"])
            .into_iter()
            .filter(|(at, supply)| {
                !has_template(supply, SUPPLY_ORDER)
                    && !statements
                        .records
                        .contains_key(&format!("{}{at}", ctx.record.step))
            });
        for (at, element) in observations.chain(supplies).filter(|(at, _)| !reported(at)) {
            let held = value_of(element, anchors).map(term::text);
            out.refuse(out.gap("nested-not-read"), &at, held);
        }
    }
}

/// **indication.** What a medication was given for, as an Indication says it: each `value`'s
/// words, as `coded-part` reads them, and codes; and, where its `id` is that of a condition of
/// the document, that condition, the row's `condition`. Each id of no such condition is
/// reported, holding it, as is a `value` under a nullFlavor that says nothing. An Indication its
/// entry negates, that is no event, or that is not completed or active, gives no reason, for a
/// negative never joins a positive: it is reported, holding the first code, else the display, of
/// its value.
struct Indication {
    predicate: String,
    other: String,
    text: String,
    condition: String,
    gap: String,
}

impl Indication {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&["reference", "reason", "another-subject"])?;
        Ok(Box::new(Indication {
            gap: row.gap()?,
            other: row
                .optional_iri("other")
                .ok_or("indication: the row names no `other`")?,
            text: row
                .optional_iri("text")
                .ok_or("indication: the row names no `text`")?,
            condition: row
                .optional_iri("condition")
                .ok_or("indication: the row names no `condition`")?,
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for Indication {
    reads!(
        "@negationInd",
        "@moodCode",
        "statusCode/@code",
        "value/@code",
        "value/@codeSystem",
        "value/@displayName",
        "value/@nullFlavor",
        "value/originalText",
        "value/translation/@code",
        "value/translation/@codeSystem"
    );

    fn apply<'t>(&'t self, indication: &Value, at: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        if subject_of(ctx.record.envelope, &format!("{}{at}", ctx.record.step)).is_some() {
            let words = ctx
                .index
                .kept::<Anchors>()
                .and_then(|anchors| reported_words("indication", indication, anchors));
            out.refuse(out.gap("another-subject"), at, words.map(term::text));
            return;
        }
        // Each id, its step, and what a report of it holds.
        let ids: Vec<(String, &Value, &str)> = each(indication, "id")
            .filter_map(|(step, id)| {
                let held = ["@extension", "@root", "@nullFlavor"]
                    .iter()
                    .find_map(|name| attribute(id, name))?;
                Some((step, id, held))
            })
            .collect();
        for (step, ..) in &ids {
            out.carried(&format!("{at}{step}/@root"));
            out.carried(&format!("{at}{step}/@extension"));
            out.carried(&format!("{at}{step}/@nullFlavor"));
        }
        if !gives_reason(indication) {
            let held = items(member(indication, "value"))
                .iter()
                .find_map(|value| {
                    attribute(value, "@code").or_else(|| attribute(value, "@displayName"))
                })
                .or_else(|| ids.first().map(|(.., id)| *id));
            let gap = if attribute(indication, "@negationInd") == Some("true") {
                self.gap.as_str()
            } else {
                out.gap("reason")
            };
            out.refuse(gap, at, held.map(term::text));
            return;
        }
        let problem = problem_named(indication, ctx).0;
        if let Some(problem) = problem {
            out.write(&self.condition, term::iri(problem));
        }
        // Of ids that name two conditions, none says which: each is reported.
        for (_, id, written) in &ids {
            if problem.is_none() || !names_condition(id, ctx) {
                out.refuse(out.gap("reference"), at, Some(term::text(*written)));
            }
        }
        for (step, value) in each(indication, "value") {
            let place = format!("{at}{step}");
            let said = coded_element(value, ctx);
            if said.words.is_none() && said.codes.is_empty() {
                let held = attribute(value, "@nullFlavor")
                    .or_else(|| attribute(value, "@code"))
                    .map(term::text);
                out.refuse(out.gap("reason"), &place, held);
                continue;
            }
            for (gap, within, held) in &said.unread {
                let held = Some(term::text(held.as_str()));
                out.refuse(out.gap(gap), &format!("{place}{within}"), held);
            }
            if let Some(words) = said.words {
                out.write(&self.text, term::text(words));
            }
            for (code, is_iri) in said.codes {
                let predicate = if is_iri { &self.predicate } else { &self.other };
                out.write(predicate, code);
            }
        }
    }
}

/// A Drug Vehicle's name: its text, on one line.
fn vehicle_name(entity: &Value) -> Option<String> {
    let words: Vec<&str> = items(member(entity, "name"))
        .iter()
        .flat_map(said)
        .collect();
    Some(on_one_line(&words.join(" "))).filter(|name| !name.is_empty())
}

/// **vehicle.** A Drug Vehicle, the substance a medication is given in, as an ingredient of the
/// medication that is not active: its words, its `code`'s `originalText`, else its `name`, else
/// its `displayName`; its codes; and, where it says neither and its code is under a nullFlavor,
/// why the code is absent. One that names nothing is reported.
struct Vehicle {
    predicate: String,
    text: String,
    code: String,
    other: String,
    active: String,
    gap: String,
}

impl Vehicle {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        let mut named = |name: &str| {
            row.optional_iri(name)
                .ok_or_else(|| format!("vehicle: the row names no `{name}`"))
        };
        let (text, code, other, active) = (
            named("text")?,
            named("code")?,
            named("other")?,
            named("active")?,
        );
        Ok(Box::new(Vehicle {
            gap: row.gap()?,
            predicate: row.predicate()?,
            text,
            code,
            other,
            active,
        }))
    }
}

impl Rule for Vehicle {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[])
    }

    fn apply<'t>(&'t self, role: &Value, at: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let entity = each(role, "playingEntity").next();
        let element = entity
            .as_ref()
            .and_then(|(_, entity)| each(entity, "code").next());
        let coded = element
            .as_ref()
            .map(|(_, code)| coded_element(code, ctx))
            .unwrap_or_default();
        let name = entity.as_ref().and_then(|(_, entity)| vehicle_name(entity));
        let original = element.as_ref().and_then(|(_, code)| written(code, ctx));
        let words = original.or_else(|| name.clone()).or(coded.words);
        let absent = coded.absent.filter(|_| words.is_none());
        if words.is_none() && coded.codes.is_empty() && absent.is_none() {
            let held = element
                .as_ref()
                .and_then(|(_, code)| attribute(code, "@code").or(attribute(code, "@nullFlavor")));
            out.refuse(&self.gap, at, held.map(term::text));
            return;
        }
        let node = format!("ingredient{at}");
        out.write_on(
            Subject::Version,
            &self.predicate,
            Object::Node(node.clone()),
        );
        let on = || Subject::Node(node.clone());
        if let Some((step, entity)) = &entity {
            let place = format!("{at}{step}");
            for (within, _) in each(entity, "name") {
                out.carried(&format!("{place}{within}"));
            }
            if let Some(name) = name.filter(|name| words.as_ref() != Some(name)) {
                out.refuse(out.gap("only-first"), at, Some(term::text(name)));
            }
            if let Some((within, code)) = &element {
                let place = format!("{place}{within}");
                for part in [
                    "@code",
                    "@codeSystem",
                    "@displayName",
                    "@nullFlavor",
                    "originalText",
                ] {
                    out.carried(&format!("{place}/{part}"));
                }
                for (translation, _) in each(code, "translation") {
                    out.carried(&format!("{place}{translation}/@code"));
                    out.carried(&format!("{place}{translation}/@codeSystem"));
                }
                for (gap, deeper, held) in &coded.unread {
                    let held = Some(term::text(held.as_str()));
                    out.refuse(out.gap(gap), &format!("{place}{deeper}"), held);
                }
                let flavor = attribute(code, "@nullFlavor").filter(|_| coded.codes.is_empty());
                if let Some(flavor) = flavor.filter(|flavor| !outside_the_list(flavor)) {
                    if words.is_some()
                        && !coded
                            .unread
                            .iter()
                            .any(|(gap, ..)| *gap == "beside-null-flavor")
                    {
                        let held = Some(term::text(flavor));
                        out.refuse(
                            out.gap("beside-null-flavor"),
                            &format!("{place}/@nullFlavor"),
                            held,
                        );
                    }
                }
            }
        }
        if let Some(words) = words {
            out.write_on(on(), &self.text, term::text(words));
        }
        for (code, is_iri) in coded.codes {
            let predicate = if is_iri { &self.code } else { &self.other };
            out.write_on(on(), predicate, code);
        }
        if let Some(reason) = absent {
            write_node_absent(&node, &self.code, &reason, out);
        }
        out.write_on(
            on(),
            &self.active,
            term::typed("false", "http://www.w3.org/2001/XMLSchema#boolean"),
        );
    }
}
