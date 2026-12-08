//! The rules of a patient, and the rules of a time and of a nullFlavor that every kind shares.

use crate::naming::{attribute, identifier};
use crate::{GAPS, GENDERS, NULL_FLAVORS};
use cascade_convert::rules::{items, member};
use cascade_convert::term::{self, Term};
use cascade_convert::{Ctx, Make, Object, Out, Params, Rule, Subject};
use regex::Regex;
use serde_json::Value;
use std::sync::LazyLock;

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "source-record-id" => SourceRecordId::make,
        "first-name-part" => FirstNamePart::make,
        "time" => Time::make,
        "administrative-gender" => AdministrativeGender::make,
        "deceased" => Deceased::make,
        _ => return None,
    })
}

const XSD: &str = "http://www.w3.org/2001/XMLSchema#";
const ADMINISTRATIVE_GENDER: &str = "2.16.840.1.113883.5.1";
pub(crate) const SPACE: [char; 4] = [' ', '\t', '\r', '\n'];

fn regex(pattern: &str) -> Regex {
    Regex::new(pattern).expect("a regular expression")
}

/// What stands after the `#` of a predicate.
pub(crate) fn local(predicate: &str) -> &str {
    predicate.rsplit('#').next().unwrap_or(predicate)
}

/// **source-record-id.** The record's id as its source states it: the statement's first `id`
/// that states a root and no nullFlavor, as its root, then a colon and its extension where it
/// has one.
struct SourceRecordId {
    predicate: String,
}

impl SourceRecordId {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(SourceRecordId {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for SourceRecordId {
    fn apply<'t>(&'t self, statement: &Value, _: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        if let Some(id) = identifier(statement) {
            out.write(&self.predicate, term::text(id.written()));
        }
    }
}

/// **first-name-part.** The text of the first part of the row's `part`, `given` or `family`, of
/// the first name that has one. A second name, and a second part of one name, is not carried.
struct FirstNamePart {
    predicate: String,
    part: String,
}

impl FirstNamePart {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(FirstNamePart {
            part: row.text("part")?,
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for FirstNamePart {
    fn apply<'t>(&'t self, person: &Value, _: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let first = items(member(person, "name"))
            .iter()
            .flat_map(|name| items(member(name, &self.part)))
            .find_map(|part| attribute(part, "#text"));
        if let Some(text) = first {
            out.write(&self.predicate, term::text(text));
        }
    }
}

static TO_THE_HOUR: LazyLock<Regex> = LazyLock::new(|| {
    regex(
        r"^([0-9]{4})([0-9]{2})([0-9]{2})([0-9]{2})(?:([0-9]{2})([0-9]{2}(?:\.[0-9]+)?)?)?([+-][0-9]{4})?$",
    )
});
static TO_THE_DAY: LazyLock<Regex> =
    LazyLock::new(|| regex(r"^([0-9]{4})(?:([0-9]{2})([0-9]{2})?)?([+-][0-9]{4})?$"));
static PADDED: LazyLock<Regex> = LazyLock::new(|| regex(r"^[0-9]{10}([0-9]{2})?([+-][0-9]{4})?$"));

/// An HL7 time as the XSD value it stands for, and whether it was padded.
///
/// To the hour or finer it is an `xsd:dateTime`, its minutes and seconds `00` where it states
/// none, which is padding; to the day an `xsd:date`, to the month an `xsd:gYearMonth`, to the
/// year an `xsd:gYear`. An offset is kept, written with a colon, and an offset of zero as `Z`.
/// Anything else is no time.
pub(crate) fn read_time(written: &str) -> Option<(Term, bool)> {
    let zone = |offset: Option<regex::Match>| {
        offset.map_or(String::new(), |offset| {
            let offset = offset.as_str();
            if offset.ends_with("0000") {
                return "Z".to_owned();
            }
            format!("{}:{}", &offset[..3], &offset[3..])
        })
    };
    if let Some(parts) = TO_THE_HOUR.captures(written) {
        let part = |at: usize| parts.get(at).map_or("00", |part| part.as_str());
        let read = format!(
            "{}-{}-{}T{}:{}:{}{}",
            &parts[1],
            &parts[2],
            &parts[3],
            &parts[4],
            part(5),
            part(6),
            zone(parts.get(7))
        );
        return Some((
            term::typed(read, format!("{XSD}dateTime")),
            PADDED.is_match(written),
        ));
    }
    let parts = TO_THE_DAY.captures(written)?;
    let zone = zone(parts.get(4));
    let (read, datatype) = match (parts.get(2), parts.get(3)) {
        (Some(month), Some(day)) => (
            format!("{}-{}-{}{zone}", &parts[1], month.as_str(), day.as_str()),
            "date",
        ),
        (Some(month), None) => (
            format!("{}-{}{zone}", &parts[1], month.as_str()),
            "gYearMonth",
        ),
        _ => (format!("{}{zone}", &parts[1]), "gYear"),
    };
    Some((term::typed(read, format!("{XSD}{datatype}")), false))
}

/// What an element's `nullFlavor` says of the property it would have stated.
///
/// A nullFlavor that is a code of HL7's NullFlavor, on an element that does not state its value,
/// is the reason the property's value is absent. One that is no such code is reported at the
/// record, holding it as written, whether or not the element states a value.
fn null_flavor<'t>(
    element: &Value,
    states_value: bool,
    predicate: &'t str,
    ctx: &Ctx,
    out: &mut Out<'_, 't>,
) {
    let Some(flavor) = attribute(element, "@nullFlavor") else {
        return;
    };
    let key = flavor.trim_matches(SPACE).to_lowercase();
    match ctx.codes.mapped(NULL_FLAVORS, &key) {
        Some(_) if states_value => {}
        Some(reason) => write_absent(predicate, reason, out),
        None => out.refuse(
            &format!("{GAPS}nullFlavorNotListed"),
            "",
            Some(term::text(flavor)),
        ),
    }
}

/// Why a property has no value: a node of the version that names the property and holds the
/// reason's code.
pub(crate) fn write_absent<'t>(predicate: &'t str, reason: &str, out: &mut Out<'_, 't>) {
    let node = format!("absent-{}", local(predicate));
    out.write_on(
        Subject::Version,
        cascade!("valueAbsentForReason"),
        Object::Node(node.clone()),
    );
    out.write_on(
        Subject::Node(node.clone()),
        cascade!("absentValueProperty"),
        term::iri(predicate),
    );
    out.write_on(
        Subject::Node(node),
        cascade!("absentReasonCode"),
        term::iri(reason),
    );
}

/// A time as the XSD value it stands for. One padded to the second is also kept as written, on
/// a node of the version that names the property. What is no time writes nothing.
pub(crate) fn write_time<'t>(predicate: &'t str, written: &str, out: &mut Out<'_, 't>) {
    let Some((read, padded)) = read_time(written) else {
        return;
    };
    out.write(predicate, read);
    if padded {
        let node = format!("padded-{}", local(predicate));
        out.write_on(
            Subject::Version,
            cascade!("paddedDateTime"),
            Object::Node(node.clone()),
        );
        out.write_on(
            Subject::Node(node.clone()),
            cascade!("paddedDateTimeProperty"),
            term::iri(predicate),
        );
        out.write_on(
            Subject::Node(node),
            cascade!("timeAsWritten"),
            term::text(written),
        );
    }
}

/// **time.** An element's `value`, an HL7 time, as the XSD value it stands for. One padded to
/// the second is also kept as written, on a node of the version that names the property. An
/// element with a `nullFlavor` and no `value` states why the time is absent.
struct Time {
    predicate: String,
}

impl Time {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(Time {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for Time {
    fn apply<'t>(&'t self, element: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let written = attribute(element, "@value");
        if let Some(written) = written {
            write_time(&self.predicate, written, out);
        }
        null_flavor(element, written.is_some(), &self.predicate, ctx, out);
    }
}

/// **administrative-gender.** A code of HL7's AdministrativeGender as the FHIR administrative
/// gender the adapter's concept map gives it. A code the map does not hold, or of another code
/// system or none, is reported at the code, holding it. An element with a `nullFlavor` and no
/// code states why the gender is absent.
struct AdministrativeGender {
    predicate: String,
}

impl AdministrativeGender {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(AdministrativeGender {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for AdministrativeGender {
    fn apply<'t>(&'t self, element: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let code = attribute(element, "@code");
        if let Some(code) = code {
            let system = attribute(element, "@codeSystem").map(system_key);
            let mapped = (system.as_deref() == Some(ADMINISTRATIVE_GENDER))
                .then(|| {
                    ctx.codes
                        .mapped(GENDERS, &code.trim_matches(SPACE).to_lowercase())
                })
                .flatten();
            match mapped {
                Some(gender) => out.write(&self.predicate, term::text(gender)),
                None => out.refuse(
                    &format!("{GAPS}administrativeGenderNotMapped"),
                    &format!("{pointer}/@code"),
                    Some(term::text(code)),
                ),
            }
        }
        null_flavor(element, code.is_some(), &self.predicate, ctx, out);
    }
}

/// A code system as written, as the key it is compared by: without the white space around it
/// and a `urn:oid:` before it, in lower case.
pub(crate) fn system_key(written: &str) -> String {
    let trimmed = written.trim_matches(SPACE);
    let bare = match trimmed.get(..8) {
        Some(prefix) if prefix.eq_ignore_ascii_case("urn:oid:") => &trimmed[8..],
        _ => trimmed,
    };
    bare.to_lowercase()
}

/// **deceased.** Whether the patient has died: true where a `sdtc:deceasedTime` states a value,
/// whatever the indicator says, or `sdtc:deceasedInd` is `true`; false where the indicator is
/// `false` and no time of death is stated. An indicator with only a nullFlavor states neither.
struct Deceased {
    predicate: String,
}

impl Deceased {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(Deceased {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for Deceased {
    fn apply<'t>(&'t self, patient: &Value, _: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let boolean = |truth: &str| term::typed(truth, format!("{XSD}boolean"));
        let died = items(member(patient, "sdtc:deceasedTime"))
            .iter()
            .any(|time| member(time, "@value").is_some());
        if died {
            out.write(&self.predicate, boolean("true"));
        }
        for indicator in items(member(patient, "sdtc:deceasedInd")) {
            match attribute(indicator, "@value").map(|value| value.trim_matches(SPACE)) {
                Some("true") => out.write(&self.predicate, boolean("true")),
                Some("false") if !died => out.write(&self.predicate, boolean("false")),
                _ => {}
            }
        }
    }
}

/// What tells two patients of one document apart where they state one id: their names, birth
/// time and gender, as written.
pub(crate) fn key(patient_role: &Value) -> Vec<Option<&Value>> {
    items(member(patient_role, "patient"))
        .iter()
        .flat_map(|patient| {
            ["name", "birthTime", "administrativeGenderCode"].map(|name| member(patient, name))
        })
        .collect()
}
