//! The rules the statements of a section share: the patient a statement is about, its codes, its
//! name, its times and its section's category.

use crate::entry::{said, Statements};
use crate::naming::attribute;
use crate::narrative::referenced;
use crate::patient::{system_key, write_absent, write_time, SPACE};
use crate::{GAPS, NULL_FLAVORS, NULL_FLAVOR_CODES};
use cascade_convert::rules::{items, member};
use cascade_convert::term::{self, Term};
use cascade_convert::{CodeSystems, Ctx, Make, Out, Params, Rule};
use regex::Regex;
use serde_json::Value;
use std::sync::LazyLock;

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "patient" => Patient::make,
        "codes" => Codes::make,
        "coded-name" => CodedName::make,
        "first-time" => FirstTime::make,
        "refuted" => Refuted::make,
        "section-category" => SectionCategory::make,
        _ => return None,
    })
}

/// The code systems whose codes say why a value is absent: HL7's NullFlavor, and FHIR's
/// data-absent-reason.
const SAYING_WHY_ABSENT: [&str; 2] = ["2.16.840.1.113883.5.1008", "2.16.840.1.113883.4.642.4.1048"];

static OID: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[0-2](\.(0|[1-9][0-9]*))+$").expect("a regular expression"));
static STARTS_WITH_A_YEAR: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[0-9]{4}").expect("a regular expression"));

/// A code as the key a concept map holds it by: trimmed of the white space around it, in lower
/// case.
pub(crate) fn code_key(written: &str) -> String {
    written.trim_matches(SPACE).to_lowercase()
}

/// What a code written with a code system is read as.
pub(crate) enum Read {
    /// A code, as its IRI where its system has a stem for one, else typed by its system, and
    /// whether it is an IRI.
    Carried(Term, bool),
    /// A reason a value is absent that a list holds, as its IRI.
    AbsentReason(String),
    /// A code of a system that says why a value is absent, which no list holds, trimmed.
    NotListed(String),
}

/// Reads a code and the code system it is written with.
///
/// A code is read where, trimmed of white space, it is not empty and its system, trimmed, less
/// a `urn:oid:` before it and in lower case, is one the adapter lists or an OID: in the listed
/// system's URI, else in `urn:oid:` and the OID. A code of HL7's NullFlavor or FHIR's
/// data-absent-reason says why a value is absent, and is no code of what the value would be.
pub(crate) fn read(codes: &CodeSystems, system: &str, code: &str) -> Option<Read> {
    let key = system_key(system);
    let code = code.trim_matches(SPACE);
    let unlisted = format!("urn:oid:{key}");
    let system = codes.read(&unlisted)?;
    if code.is_empty() || (system == unlisted && !OID.is_match(&key)) {
        return None;
    }
    let iri = codes.code_iri(&system, code);
    if SAYING_WHY_ABSENT.contains(&key.as_str()) {
        let stated = iri?;
        let listed = codes.is_listed(NULL_FLAVOR_CODES, &stated) || codes.is_absent_reason(&stated);
        return Some(if listed {
            Read::AbsentReason(stated)
        } else {
            Read::NotListed(code.to_owned())
        });
    }
    Some(match iri {
        Some(iri) => Read::Carried(term::iri(iri), true),
        None => Read::Carried(term::typed(code, system), false),
    })
}

/// **patient.** The record of the patient the document is about, where it is about one and no
/// more: with two, which one a statement is about is not stated.
struct Patient {
    predicate: String,
}

impl Patient {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(Patient {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for Patient {
    fn apply<'t>(&'t self, _: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let patient = ctx
            .index
            .kept::<Statements>()
            .and_then(|statements| statements.patient.as_deref());
        if let Some(patient) = patient {
            out.write(&self.predicate, term::iri(patient));
        }
    }
}

/// **codes.** Every code of a statement's `value` elements and their translations.
///
/// A code read as an IRI is the row's predicate; one typed by its system is the row's `other`.
/// A code or a code system written with no code that is read, a code with no system, a system
/// with no code or a system that is neither listed nor an OID, is reported at the statement,
/// holding the system, else the code.
///
/// A reason the value is absent, a code of a system that says why or a `nullFlavor` of a value,
/// is why the predicate has no value where no code is carried, and beside a code is dropped. A
/// code of such a system that no list holds is reported at the code where no code is carried,
/// and a nullFlavor that is no NullFlavor code at the statement.
struct Codes {
    predicate: String,
    other: String,
}

impl Codes {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(Codes {
            other: row
                .optional_iri("other")
                .ok_or("codes: the row names no `other`")?,
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for Codes {
    fn apply<'t>(&'t self, statement: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let mut carried = false;
        let mut reasons: Vec<String> = Vec::new();
        let mut not_listed: Vec<(String, String)> = Vec::new();
        for (value_at, value) in items(member(statement, "value")).iter().enumerate() {
            let value_step = format!("/value/{value_at}");
            if let Some(flavor) = attribute(value, "@nullFlavor") {
                match ctx.codes.mapped(NULL_FLAVORS, &code_key(flavor)) {
                    Some(reason) => reasons.push(reason.to_owned()),
                    None => out.refuse(
                        &format!("{GAPS}nullFlavorNotListed"),
                        "",
                        Some(term::text(flavor)),
                    ),
                }
            }
            let translations = items(member(value, "translation"))
                .iter()
                .enumerate()
                .map(|(at, translation)| (format!("{value_step}/translation/{at}"), translation));
            for (step, coding) in std::iter::once((value_step.clone(), value)).chain(translations) {
                let code = attribute(coding, "@code");
                let system = attribute(coding, "@codeSystem");
                let read = match (system, code) {
                    (Some(system), Some(code)) => read(ctx.codes, system, code),
                    _ => None,
                };
                match read {
                    Some(Read::Carried(term, is_iri)) => {
                        carried = true;
                        let predicate = if is_iri { &self.predicate } else { &self.other };
                        out.write(predicate, term);
                    }
                    Some(Read::AbsentReason(reason)) => reasons.push(reason),
                    Some(Read::NotListed(code)) => not_listed.push((format!("{step}/@code"), code)),
                    None => {
                        if let Some(stated) = system.or(code) {
                            out.refuse(
                                &format!("{GAPS}codeNotCarried"),
                                "",
                                Some(term::text(stated)),
                            );
                        }
                    }
                }
            }
        }
        if carried {
            return;
        }
        for reason in reasons {
            write_absent(&self.predicate, &reason, out);
        }
        for (at, code) in not_listed {
            out.refuse(
                &format!("{GAPS}absentReasonNotCarried"),
                &at,
                Some(term::text(code)),
            );
        }
    }
}

/// **coded-name.** What a statement's coded value is called, read in this order: the passage
/// of the narrative the first value's `originalText` that reads one references, on one line;
/// the first text written in a value's `originalText`; the first value's `displayName`.
struct CodedName {
    predicate: String,
}

impl CodedName {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(CodedName {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for CodedName {
    fn apply<'t>(&'t self, statement: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let values = items(member(statement, "value"));
        let originals = || {
            values
                .iter()
                .flat_map(|value| items(member(value, "originalText")))
        };
        let name = originals()
            .find_map(|original| referenced(original, ctx))
            .map(crate::narrative::on_one_line)
            .or_else(|| originals().find_map(|original| said(original).next().map(str::to_owned)))
            .or_else(|| {
                values
                    .iter()
                    .find_map(|value| attribute(value, "@displayName").map(str::to_owned))
            });
        if let Some(name) = name {
            out.write(&self.predicate, term::text(name));
        }
    }
}

/// **first-time.** One time of a statement's `effectiveTime` elements, read from the places the
/// row's `of` lists, in their order: `value`, the time's own; `low`; `high`. The first place
/// where a time states a value that starts with a year gives the time, read as `time` reads
/// one. Where none does, a `nullFlavor` at one of those places that is a NullFlavor code is why
/// the time is absent. A nullFlavor there that is no such code is reported at the statement.
struct FirstTime {
    predicate: String,
    of: Vec<String>,
}

impl FirstTime {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(FirstTime {
            of: row.text("of")?.split(' ').map(str::to_owned).collect(),
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for FirstTime {
    fn apply<'t>(&'t self, statement: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let times = items(member(statement, "effectiveTime"));
        let at = |place: &str| -> Vec<&Value> {
            if place == "value" {
                times.iter().collect()
            } else {
                times
                    .iter()
                    .flat_map(|time| items(member(time, place)))
                    .collect()
            }
        };
        let written = self.of.iter().find_map(|place| {
            at(place)
                .into_iter()
                .filter_map(|element| attribute(element, "@value"))
                .find(|value| STARTS_WITH_A_YEAR.is_match(value))
        });
        if let Some(written) = written {
            write_time(&self.predicate, written, out);
        }
        let mut reason = None;
        for place in &self.of {
            for flavor in at(place)
                .into_iter()
                .filter_map(|element| attribute(element, "@nullFlavor"))
            {
                match ctx.codes.mapped(NULL_FLAVORS, &code_key(flavor)) {
                    Some(listed) => reason = reason.or(Some(listed)),
                    None => out.refuse(
                        &format!("{GAPS}nullFlavorNotListed"),
                        "",
                        Some(term::text(flavor)),
                    ),
                }
            }
        }
        if let (None, Some(reason)) = (written, reason) {
            write_absent(&self.predicate, reason, out);
        }
    }
}

/// **refuted.** A statement whose `negationInd` is `true` is refuted: its source states that
/// what it describes is absent.
struct Refuted {
    predicate: String,
}

impl Refuted {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(Refuted {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for Refuted {
    fn apply<'t>(&'t self, negation: &Value, _: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        if negation.as_str() == Some("true") {
            out.write(&self.predicate, term::text("refuted"));
        }
    }
}

/// **section-category.** What the statement's section is, by each code the section states: the
/// category the row's `map` gives the code.
struct SectionCategory {
    predicate: String,
    map: String,
}

impl SectionCategory {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(SectionCategory {
            map: row.text("map")?,
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for SectionCategory {
    fn apply<'t>(&'t self, _: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let section = ctx
            .index
            .kept::<Statements>()
            .and_then(|statements| statements.around.get(&ctx.record.step))
            .and_then(|around| ctx.record.envelope.pointer(&around.section));
        for code in items(section.and_then(|section| member(section, "code"))) {
            let category = attribute(code, "@code")
                .and_then(|code| ctx.codes.mapped(&self.map, &code_key(code)));
            if let Some(category) = category {
                out.write(&self.predicate, term::text(category));
            }
        }
    }
}
