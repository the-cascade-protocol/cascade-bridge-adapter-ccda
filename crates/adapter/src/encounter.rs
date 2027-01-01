//! Visits: the Encounter Activity, the Planned Encounter and the header's encompassingEncounter,
//! and the visit a note or a procedure is of.

use crate::absent::write_absent;
use crate::coded::{codings, system_key, system_read};
use crate::condition::says_none_known;
use crate::entry::{along, each, has_template, said, Statement, Statements};
use crate::naming::{attribute, identifier_of, identifiers, naming, Id};
use crate::narrative::{on_one_line, Anchors};
use crate::part::{coded_element, denied, display, written, Coded};
use crate::participant::{emit, is_encounter, is_planned, read, Options, Place, TypeCode, Under};
use crate::statement::listed;
use crate::time::{is_finer, read_time, same_instant, same_time, shared_digits};
use cascade_convert::organization::named_by_identifier;
use cascade_convert::rules::{items, member};
use cascade_convert::term::{self, Term};
use cascade_convert::{Ctx, Make, Out, Params, Reads, Rule};
use serde_json::Value;
use std::collections::BTreeSet;

pub(crate) const ACTIVITY: &str = "2.16.840.1.113883.10.20.22.4.49";
pub(crate) const PLANNED: &str = "2.16.840.1.113883.10.20.22.4.40";
/// The Encounter Diagnosis act, its LOINC code, and the Problem Observation it holds.
const DIAGNOSIS: &str = "2.16.840.1.113883.10.20.22.4.80";
const DIAGNOSIS_CODE: &str = "29308-4";
const PROBLEM: &str = "2.16.840.1.113883.10.20.22.4.4";
/// HL7 v3 ActCode, whose encounter codes are a visit's class.
const ACT_CODE: &str = "2.16.840.1.113883.5.4";
/// From the document element to the header's visit.
pub(crate) const HEADER_STEP: &str = "/componentOf/0/encompassingEncounter/0";

const CLASS: &str = cascade!("encounterClassCode");
const TYPE_NAME: &str = cascade!("encounterTypeName");
const TYPE_CODE: &str = cascade!("encounterTypeCode");
const TYPE_CODE_OTHER: &str = cascade!("encounterTypeCodeInOtherSystem");
const START: &str = cascade!("encounterPeriodStart");
const END: &str = cascade!("encounterPeriodEnd");
const DISCHARGE_TEXT: &str = cascade!("encounterDischargeDispositionText");
const DISCHARGE_CODE: &str = cascade!("encounterDischargeDispositionCode");
const DISCHARGE_CODE_OTHER: &str = cascade!("encounterDischargeDispositionCodeInOtherSystem");
const PARTICIPANT: &str = cascade!("encounterParticipant");
const LOCATION: &str = cascade!("locationName");
const IDENTIFIER: &str = "http://purl.org/dc/terms/identifier";
const ATTRIBUTED: &str = "http://www.w3.org/ns/prov#wasAttributedTo";

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "visit-code" => VisitCode::make,
        "encounter-diagnoses" => Diagnoses::make,
        "header-visit" => HeaderVisit::make,
        "visit-link" => VisitLink::make,
        _ => return None,
    })
}

/// The header's `encompassingEncounter`, where the document has one that states anything.
pub(crate) fn header_of(document: &Value) -> Option<&Value> {
    let element = document.pointer(HEADER_STEP)?;
    element
        .as_object()
        .is_some_and(|held| held.keys().any(|name| name != "templateId"))
        .then_some(element)
}

/// Where a time starts and ends, as written.
fn bounds(element: &Value) -> (Option<&str>, Option<&str>) {
    let Some(time) = items(member(element, "effectiveTime")).first() else {
        return (None, None);
    };
    let bound = |name| {
        items(member(time, name))
            .first()
            .and_then(|held| attribute(held, "@value"))
    };
    (
        bound("low").or_else(|| attribute(time, "@value")),
        bound("high"),
    )
}

/// The codes an element's `name` children state, each as its system's key and its code.
fn codes_at(element: &Value, name: &str) -> BTreeSet<(String, String)> {
    items(member(element, name))
        .iter()
        .flat_map(codings)
        .filter_map(|coding| {
            let system = system_key(attribute(coding, "@codeSystem")?);
            Some((system, attribute(coding, "@code")?.to_owned()))
        })
        .collect()
}

/// Whether two sets of codes can be of one thing: in each system both state a code in, one code
/// is both's.
fn agree(one: &BTreeSet<(String, String)>, other: &BTreeSet<(String, String)>) -> bool {
    one.iter()
        .filter(|(system, _)| other.iter().any(|(theirs, _)| theirs == system))
        .all(|(system, _)| {
            one.iter()
                .any(|held| held.0 == *system && other.contains(held))
        })
}

/// Whether the header's visit is an Encounter Activity's: they state an id in common, an OID
/// root with no extension aside, and nothing both state differs: a bound of the period, as an
/// instant or as far as both write it, a code of one system, a discharge disposition. A planned
/// activity is never the header's visit.
pub(crate) fn is_of(header: &Value, activity: &Value) -> bool {
    let planned = is_planned(activity);
    let assigning = |id: &Id| id.extension.is_empty() && crate::coded::OID.is_match(&id.root);
    let ids = |element| {
        items(member(element, "id"))
            .iter()
            .filter_map(identifier_of)
            .filter(|id| !assigning(id))
            .collect::<Vec<_>>()
    };
    let shared = ids(activity);
    if planned || !ids(header).iter().any(|id| shared.contains(id)) {
        return false;
    }
    let ((start, end), (other_start, other_end)) = (bounds(header), bounds(activity));
    let differs = |one: Option<&str>, other: Option<&str>| {
        one.zip(other)
            .is_some_and(|(one, other)| !same_time(one, other))
    };
    !differs(start, other_start)
        && !differs(end, other_end)
        && agree(&codes_at(header, "code"), &codes_at(activity, "code"))
        && agree(
            &codes_at(header, "dischargeDispositionCode"),
            &codes_at(activity, "sdtc:dischargeDispositionCode"),
        )
}

/// How near an activity's times are to the header's: how many bounds name the same instants,
/// then how much of the header's times it states.
pub(crate) fn closeness(header: &Value, activity: &Value) -> (usize, usize) {
    let ((start, end), (other_start, other_end)) = (bounds(header), bounds(activity));
    let both = [start.zip(other_start), end.zip(other_end)];
    let same = both
        .iter()
        .flatten()
        .filter(|(one, other)| same_instant(one, other))
        .count();
    let stated = both
        .iter()
        .flatten()
        .map(|(one, other)| shared_digits(one, other))
        .sum();
    (same, stated)
}

// ---------------------------------------------------------------- code

/// What a visit's `code` says: its class, its types, and what they are called.
struct Kinds {
    classes: Vec<String>,
    name: Option<String>,
    said: Coded,
}

fn kinds(code: &Value, ctx: &Ctx) -> Kinds {
    let of_act = |coding: &&Value| {
        attribute(coding, "@codeSystem").map(system_key).as_deref() == Some(ACT_CODE)
    };
    let mut said = coded_element(code, ctx);
    let mut classes: Vec<String> = Vec::new();
    for coding in codings(code).into_iter().filter(of_act) {
        let Some(class) = attribute(coding, "@code")
            .map(str::trim)
            .filter(|c| !c.is_empty())
        else {
            continue;
        };
        if let Some((_, uri)) = system_read(ctx.codes, ACT_CODE) {
            let typed = term::typed(class, uri);
            said.codes.retain(|(held, _)| *held != typed);
        }
        if !classes.iter().any(|held| held == class) {
            classes.push(class.to_owned());
        }
    }
    let name = written(code, ctx).or_else(|| {
        codings(code)
            .into_iter()
            .filter(|coding| !of_act(coding))
            .find_map(display)
    });
    Kinds {
        classes,
        name,
        said,
    }
}

fn report_unread(said: &Coded, place: &Place, out: &mut Out) {
    for (gap, within, held) in &said.unread {
        place.refuse(gap, within, Some(held), out);
    }
}

/// Writes a class as a code of ActCode. A visit holds one: each further is reported.
fn write_classes(classes: &[String], place: &Place, held: bool, ctx: &Ctx, out: &mut Out) {
    let Some((_, uri)) = system_read(ctx.codes, ACT_CODE) else {
        return;
    };
    for (at, class) in classes.iter().enumerate() {
        if at == 0 && !held {
            out.write(CLASS, term::typed(class.as_str(), uri.as_str()));
        } else {
            place.refuse("only-first", "", Some(class), out);
        }
    }
}

fn write_type(code: Term, is_iri: bool, out: &mut Out) {
    out.write(if is_iri { TYPE_CODE } else { TYPE_CODE_OTHER }, code);
}

/// The members of a `code` the rules of a visit's code read.
const CODE_PARTS: [&str; 10] = [
    "originalText",
    "@displayName",
    "@code",
    "@codeSystem",
    "@codeSystemName",
    "@codeSystemVersion",
    "@nullFlavor",
    "translation/@code",
    "translation/@codeSystem",
    "translation/@displayName",
];

/// **visit-code.** A visit's `code`: a code of HL7 v3 ActCode, in it or a translation, is
/// `encounterClassCode`, typed by ActCode; each other code is an `encounterTypeCode`, or, in a
/// system with no IRI, its other-system form. The type's name is the `originalText`, else the
/// display of a code that is no class. A nullFlavor with no code is why the type is absent.
struct VisitCode;

impl VisitCode {
    fn make(_: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(VisitCode))
    }
}

impl Rule for VisitCode {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[])
    }

    fn apply<'t>(&'t self, list: &Value, at: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        for (index, (step, code)) in listed(list, at).into_iter().enumerate() {
            let place = Place::Resource(step);
            if index > 0 {
                place.refuse("only-first", "", attribute(code, "@code"), out);
                continue;
            }
            for part in CODE_PARTS {
                place.carried(&format!("/{part}"), out);
            }
            let kinds = kinds(code, ctx);
            report_unread(&kinds.said, &place, out);
            write_classes(&kinds.classes, &place, false, ctx, out);
            for (code, is_iri) in kinds.said.codes {
                write_type(code, is_iri, out);
            }
            if let Some(name) = &kinds.name {
                out.write(TYPE_NAME, term::text(name.as_str()));
            }
            if let Some(reason) = &kinds.said.absent {
                write_absent(TYPE_CODE, reason, out);
            }
        }
    }
}

// ---------------------------------------------------------------- diagnoses

/// **encounter-diagnoses.** Each Problem Observation of an Encounter Diagnosis act is a
/// condition the visit links, `encounterDiagnosis`. One that is negated, or in a mood that is no
/// event, is not linked: it is reported.
struct Diagnoses {
    predicate: String,
    gap: String,
}

impl Diagnoses {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(Diagnoses {
            gap: row.gap()?,
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for Diagnoses {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[])
    }

    fn apply<'t>(&'t self, list: &Value, at: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let statements = ctx.index.kept::<Statements>();
        for (step, relationship) in listed(list, at) {
            for (act_step, act) in each(relationship, "act") {
                let is_diagnosis = has_template(act, DIAGNOSIS)
                    || items(member(act, "code"))
                        .iter()
                        .any(|code| attribute(code, "@code") == Some(DIAGNOSIS_CODE));
                if !is_diagnosis {
                    continue;
                }
                let act_step = format!("{step}{act_step}");
                for part in [
                    "templateId",
                    "code",
                    "statusCode",
                    "@classCode",
                    "@moodCode",
                ] {
                    out.carried(&format!("{act_step}/{part}"));
                }
                out.carried(&format!("{step}/@typeCode"));
                for (within, observation) in along(act, &["entryRelationship", "observation"]) {
                    let place = format!("{act_step}{within}");
                    let linked = !denied(observation)
                        && !says_none_known(observation, ctx.index.kept::<Anchors>(), ctx.codes)
                        && attribute(observation, "@moodCode").is_none_or(|mood| mood == "EVN")
                        && has_template(observation, PROBLEM);
                    let record = statements.and_then(|statements| {
                        statements
                            .records
                            .get(&format!("{}{place}", ctx.record.step))
                    });
                    match record.filter(|_| linked) {
                        Some(record) => out.write(&self.predicate, term::iri(record.as_str())),
                        None => {
                            let held =
                                items(member(observation, "value"))
                                    .iter()
                                    .find_map(|value| {
                                        attribute(value, "@code")
                                            .or_else(|| attribute(value, "@displayName"))
                                    });
                            out.refuse(&self.gap, &place, held.map(term::text));
                        }
                    }
                    out.carried(&place);
                }
            }
        }
    }
}

// ---------------------------------------------------------------- the header's visit

/// **header-visit.** What the header's `encompassingEncounter` says of the visit it is: an
/// Encounter Activity's, where `is_of` says so, else its own record's.
///
/// Its discharge disposition, unless the activity states one; its location's name; its service
/// provider, which the visit `prov:wasAttributedTo`; and its `responsibleParty`, of
/// participation type `RESP`, and each `encounterParticipant`, as participants. Of an activity's
/// visit, also the period, the class, the types and the identifiers that only the header
/// states. The rows of the table read a header that is its own record as they read an activity.
struct HeaderVisit;

impl HeaderVisit {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&["provider", "location", "only-first"])?;
        row.reports(&crate::participant::GAPS)?;
        Ok(Box::new(HeaderVisit))
    }
}

/// What the header states that the activity does not: its period, class, types and identifiers.
fn header_alone(header: &Value, activity: &Value, ctx: &Ctx, out: &mut Out) {
    let place = Place::Beside(HEADER_STEP.to_owned());
    let (start, end) = bounds(header);
    let (own_start, own_end) = bounds(activity);
    for (predicate, written, held) in [(START, start, own_start), (END, end, own_end)] {
        let Some(written) = written else {
            continue;
        };
        if let Some(held) = held {
            // The activity's is written; one the header writes further says more.
            if is_finer(written, held) {
                place.refuse("only-first", "/effectiveTime/0", Some(written), out);
            }
            continue;
        }
        match read_time(written) {
            Some((read, padded)) => {
                out.write(predicate, read);
                if padded {
                    cascade_convert::write::padded_time(predicate, written, out);
                }
            }
            None => place.refuse("time-not-read", "/effectiveTime/0", Some(written), out),
        }
    }
    let own_ids: Vec<_> = identifiers(activity).collect();
    for (system, value) in identifiers(header) {
        if !own_ids.contains(&(system.clone(), value.clone())) {
            out.write(IDENTIFIER, term::typed(value, system));
        }
    }
    let Some(code) = items(member(header, "code")).first() else {
        return;
    };
    let stated = items(member(activity, "code")).first();
    let of_activity = stated.map(|code| kinds(code, ctx));
    let kinds = kinds(code, ctx);
    let place = place.join("/code/0");
    report_unread(&kinds.said, &place, out);
    let classed = of_activity.as_ref().and_then(|own| own.classes.first());
    let classes: Vec<String> = kinds
        .classes
        .into_iter()
        .filter(|class| classed != Some(class))
        .collect();
    write_classes(&classes, &place, classed.is_some(), ctx, out);
    let own = of_activity.as_ref().map(|own| &own.said.codes);
    for (code, is_iri) in kinds.said.codes {
        if !own.is_some_and(|own| own.iter().any(|(held, _)| *held == code)) {
            write_type(code, is_iri, out);
        }
    }
    let named = of_activity.as_ref().and_then(|own| own.name.as_ref());
    if let Some(name) = kinds.name.filter(|_| named.is_none()) {
        out.write(TYPE_NAME, term::text(name));
    }
}

impl Rule for HeaderVisit {
    fn reads(&self) -> Reads<'_> {
        Reads::Nothing
    }

    fn apply<'t>(&'t self, _: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let reader = ctx
            .index
            .kept::<Statements>()
            .and_then(|statements| statements.header_visit.as_deref());
        if reader != Some(ctx.record.step.as_str()) {
            return;
        }
        let Some(header) = header_of(ctx.record.envelope) else {
            return;
        };
        let alone = ctx.record.step == HEADER_STEP;
        let place = if alone {
            Place::Resource(String::new())
        } else {
            header_alone(header, ctx.record.resource, ctx, out);
            Place::Beside(HEADER_STEP.to_owned())
        };
        let discharged = !alone
            && !items(member(ctx.record.resource, "sdtc:dischargeDispositionCode")).is_empty();
        for (at, (step, code)) in each(header, "dischargeDispositionCode").enumerate() {
            let place = place.join(&step);
            if at > 0 || discharged {
                // The same disposition as the activity's says nothing more.
                let same = codes_at(header, "dischargeDispositionCode")
                    == codes_at(ctx.record.resource, "sdtc:dischargeDispositionCode");
                if same {
                    place.carried("", out);
                } else {
                    place.refuse("only-first", "", attribute(code, "@code"), out);
                }
                continue;
            }
            for part in CODE_PARTS {
                place.carried(&format!("/{part}"), out);
            }
            let said = coded_element(code, ctx);
            report_unread(&said, &place, out);
            if let Some(words) = &said.words {
                out.write(DISCHARGE_TEXT, term::text(words.as_str()));
            }
            for (code, is_iri) in &said.codes {
                let predicate = if *is_iri {
                    DISCHARGE_CODE
                } else {
                    DISCHARGE_CODE_OTHER
                };
                out.write(predicate, code.clone());
            }
            if let Some(reason) = &said.absent {
                write_absent(DISCHARGE_CODE, reason, out);
            }
        }
        for (step, facility) in along(header, &["location", "healthCareFacility"]) {
            let place = place.join(&step);
            for (within, name) in along(facility, &["location", "name"]) {
                let words = on_one_line(&said(name).collect::<Vec<_>>().join(" "));
                if words.is_empty() {
                    continue;
                }
                place.carried(&format!("{within}/#text"), out);
                out.write(LOCATION, term::text(words));
            }
            for (within, organization) in each(facility, "serviceProviderOrganization") {
                let name = items(member(organization, "name"))
                    .iter()
                    .find_map(|name| said(name).next());
                match naming(identifiers(organization)) {
                    Some((system, value)) => {
                        out.write(ATTRIBUTED, term::iri(named_by_identifier(&system, &value)));
                        place.carried(&within, out);
                    }
                    None => place.refuse("provider", &within, name, out),
                }
            }
        }
        for (name, type_code) in [
            ("responsibleParty", TypeCode::Named("RESP")),
            ("encounterParticipant", TypeCode::Stated),
        ] {
            let options = Options {
                period: true,
                organization: false,
                type_code,
            };
            for (step, element) in each(header, name) {
                let place = place.join(&step);
                if let Some(node) = read(element, &place, options, ctx, out) {
                    emit(node, PARTICIPANT, Under::Version, &place, ctx, out);
                }
            }
        }
    }
}

// ---------------------------------------------------------------- the visit of a statement

/// **visit-link.** The visit a statement is of, `cascade:encounter`, as the record its id names.
///
/// It is the one its `entryRelationship/encounter` names, by its id, whether or not the visit is
/// in the document. Where the row says `inherit` and it names none, it is the Encounter Activity
/// that holds it, else the header's visit. An `entryRelationship` negated over an encounter id of
/// nullFlavor `NA` says it has none. Where the row says `one`, a statement is of one visit.
struct VisitLink {
    predicate: String,
    inherit: bool,
    one: bool,
}

impl VisitLink {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&["visit", "only-first"])?;
        Ok(Box::new(VisitLink {
            inherit: row.optional("inherit").is_some(),
            one: row.optional("one").is_some(),
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for VisitLink {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[])
    }

    fn apply<'t>(&'t self, statement: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let Some(statements) = ctx.index.kept::<Statements>() else {
            return;
        };
        let mut linked = BTreeSet::new();
        let mut states = false;
        for (step, relationship) in each(statement, "entryRelationship") {
            for (within, encounter) in each(relationship, "encounter") {
                let place = Place::Resource(format!("{step}{within}"));
                states = true;
                let ids = items(member(encounter, "id"));
                let first = ids.iter().find_map(identifier_of);
                let held = first.as_ref().map(crate::naming::Id::written);
                let negated = attribute(relationship, "@negationInd") == Some("true")
                    || attribute(encounter, "@negationInd") == Some("true");
                if negated {
                    let none = ids
                        .iter()
                        .any(|id| attribute(id, "@nullFlavor") == Some("NA"));
                    if none {
                        place.carried("", out);
                    } else {
                        place.refuse("visit", "", held.as_deref(), out);
                    }
                    continue;
                }
                let event = attribute(encounter, "@moodCode").is_none_or(|mood| mood == "EVN");
                let name = first
                    .as_ref()
                    .filter(|_| event)
                    .and_then(|id| statements.visit_named(id, is_planned(statement)));
                match name {
                    Some(name) => {
                        if self.one && linked.len() == 1 && !linked.contains(&name) {
                            place.refuse("only-first", "", held.as_deref(), out);
                            continue;
                        }
                        for part in ["id", "templateId", "@classCode", "@moodCode"] {
                            place.carried(&format!("/{part}"), out);
                        }
                        linked.insert(name);
                    }
                    None => {
                        let held = held
                            .as_deref()
                            .or_else(|| ids.iter().find_map(|id| attribute(id, "@nullFlavor")));
                        place.refuse("visit", "", held, out);
                    }
                }
            }
        }
        if !states && self.inherit {
            let holder = holding(ctx.record.envelope, &ctx.record.step);
            let name = match holder {
                Some(step) => statements.records.get(&step),
                None => statements
                    .header_visit
                    .as_ref()
                    .and_then(|step| statements.records.get(step)),
            };
            linked.extend(name.cloned());
        }
        for name in linked {
            out.write(&self.predicate, term::iri(name));
        }
    }
}

/// The nearest Encounter Activity or Planned Encounter that holds a statement, by its step.
fn holding(document: &Value, step: &str) -> Option<String> {
    let mut at = step;
    loop {
        // A step ends `/<name>/<index>`.
        at = &at[..at.rfind('/')?];
        at = &at[..at.rfind('/')?];
        if at.is_empty() {
            return None;
        }
        if document.pointer(at).is_some_and(is_encounter) {
            return Some(at.to_owned());
        }
    }
}

/// A visit the source negates is no visit, and nothing it holds is the patient's: why a
/// statement is not written for that. One about another person is left out before this.
pub(crate) fn unrecorded(statement: &Statement, document: &Value) -> Option<&'static str> {
    let negated = |visit: &Value| attribute(visit, "@negationInd") == Some("true");
    if statement.kind == "encounter" && negated(statement.element) {
        return Some("negated-visit");
    }
    std::iter::successors(holding(document, &statement.step), |step| {
        holding(document, step)
    })
    .any(|step| document.pointer(&step).is_some_and(negated))
    .then_some("negated-visit")
}
