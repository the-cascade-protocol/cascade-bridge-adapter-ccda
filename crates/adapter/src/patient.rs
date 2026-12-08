//! The rules of a patient.

use crate::absent::null_flavor;
use crate::coded::{code_key, system_key};
use crate::naming::{attribute, identifier};
use crate::{GENDERS, SPACE};
use cascade_convert::rules::{items, member};
use cascade_convert::term;
use cascade_convert::{Ctx, Make, Out, Params, Rule};
use serde_json::Value;

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "source-record-id" => SourceRecordId::make,
        "first-name-part" => FirstNamePart::make,
        "administrative-gender" => AdministrativeGender::make,
        "deceased" => Deceased::make,
        _ => return None,
    })
}

const XSD: &str = "http://www.w3.org/2001/XMLSchema#";
const ADMINISTRATIVE_GENDER: &str = "2.16.840.1.113883.5.1";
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
    reads!("id");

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
    part: &'static str,
    reads: [&'static str; 1],
}

impl FirstNamePart {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        let (part, reads) = match row.text("part")?.as_str() {
            "given" => ("given", ["name/given"]),
            "family" => ("family", ["name/family"]),
            other => {
                return Err(format!(
                    "first-name-part reads given or family, not {other}"
                ))
            }
        };
        Ok(Box::new(FirstNamePart {
            part,
            reads,
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for FirstNamePart {
    fn reads(&self) -> cascade_convert::Reads<'_> {
        cascade_convert::Reads::Members(&self.reads)
    }

    fn apply<'t>(&'t self, person: &Value, _: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let first = items(member(person, "name"))
            .iter()
            .flat_map(|name| items(member(name, self.part)))
            .find_map(|part| attribute(part, "#text"));
        if let Some(text) = first {
            out.write(&self.predicate, term::text(text));
        }
    }
}

/// **administrative-gender.** A code of HL7's AdministrativeGender as the FHIR administrative
/// gender the adapter's concept map gives it. A code the map does not hold, or of another code
/// system or none, is reported at the code, holding it. An element with a `nullFlavor` and no
/// code states why the gender is absent.
struct AdministrativeGender {
    predicate: String,
    gap: String,
}

impl AdministrativeGender {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(AdministrativeGender {
            gap: row.gap()?,
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for AdministrativeGender {
    reads!("@code", "@codeSystem", "@nullFlavor");

    fn apply<'t>(&'t self, element: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let code = attribute(element, "@code");
        if let Some(code) = code {
            let system = attribute(element, "@codeSystem").map(system_key);
            let mapped = (system.as_deref() == Some(ADMINISTRATIVE_GENDER))
                .then(|| ctx.codes.mapped(GENDERS, &code_key(code)))
                .flatten();
            match mapped {
                Some(gender) => out.write(&self.predicate, term::text(gender)),
                None => out.refuse(
                    &self.gap,
                    &format!("{pointer}/@code"),
                    Some(term::text(code)),
                ),
            }
        }
        null_flavor(element, code.is_some(), &self.predicate, ctx, out);
    }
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
    reads!("sdtc:deceasedTime/@value", "sdtc:deceasedInd/@value");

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
