//! The rules of a medication alone: whether it was prescribed or is on a list of what the
//! person takes, its drug's name and codes, its sig, and the day a prescription was written.

use crate::absent::write_absent;
use crate::coded::{code_key, system_read};
use crate::entry::{along, has_template, said, MATERIAL_CODE};
use crate::naming::attribute;
use crate::narrative::{on_one_line, referenced};
use crate::time::write_time;
use crate::{NULL_FLAVORS, SPACE};
use cascade_convert::rules::{items, member, ndc_digits};
use cascade_convert::term;
use cascade_convert::{Ctx, Make, Out, Params, Rule};
use serde_json::Value;

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "prescribed-or-reported" => PrescribedOrReported::make,
        "drug-name" => DrugName::make,
        "drug-codes" => DrugCodes::make,
        "sig" => Sig::make,
        "prescription-written" => PrescriptionWritten::make,
        _ => return None,
    })
}

const RXNORM: &str = "2.16.840.1.113883.6.88";
const NDC: &str = "2.16.840.1.113883.6.69";
/// The template of a Medication Free Text Sig.
const FREE_TEXT_SIG: &str = "2.16.840.1.113883.10.20.22.4.147";
const MATERIAL: [&str; 3] = [MATERIAL_CODE[0], MATERIAL_CODE[1], MATERIAL_CODE[2]];

/// **prescribed-or-reported.** What the statement's mood says of the medication: one intended,
/// `INT`, was prescribed, and one that happened, `EVN`, is on a list of what the person takes.
struct PrescribedOrReported {
    predicate: String,
}

impl PrescribedOrReported {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(PrescribedOrReported {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for PrescribedOrReported {
    fn apply<'t>(&'t self, mood: &Value, _: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let said = match mood.as_str() {
            Some("INT") => "prescribed",
            Some("EVN") => "reportedUse",
            _ => return,
        };
        out.write(&self.predicate, term::text(said));
    }
}

/// **drug-name.** What the drug is called, read in this order: the passage of the narrative
/// its code's `originalText` references, on one line; the text written in that `originalText`;
/// the material's `name`; the code's `displayName`; a translation's `displayName`.
struct DrugName {
    predicate: String,
}

impl DrugName {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(DrugName {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for DrugName {
    reads!(
        "consumable/manufacturedProduct/manufacturedMaterial/code/originalText",
        "consumable/manufacturedProduct/manufacturedMaterial/name",
        "consumable/manufacturedProduct/manufacturedMaterial/code/@displayName",
        "consumable/manufacturedProduct/manufacturedMaterial/code/translation/@displayName"
    );

    fn apply<'t>(&'t self, medication: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let codes = along(medication, &MATERIAL_CODE);
        let originals = || {
            codes
                .iter()
                .flat_map(|(_, code)| items(member(code, "originalText")))
        };
        let text = |element: &Value| said(element).next().map(str::to_owned);
        let display = |coded: &Value| attribute(coded, "@displayName").map(str::to_owned);
        let name = originals()
            .find_map(|original| referenced(original, ctx))
            .map(on_one_line)
            .or_else(|| originals().find_map(text))
            .or_else(|| {
                along(medication, &MATERIAL)
                    .iter()
                    .flat_map(|(_, material)| items(member(material, "name")))
                    .find_map(text)
            })
            .or_else(|| codes.iter().find_map(|(_, code)| display(code)))
            .or_else(|| {
                codes
                    .iter()
                    .flat_map(|(_, code)| items(member(code, "translation")))
                    .find_map(display)
            });
        if let Some(name) = name {
            out.write(&self.predicate, term::text(name));
        }
    }
}

/// **drug-codes.** Every code of the drug's code and its translations.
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
        "consumable/manufacturedProduct/manufacturedMaterial/code/@code",
        "consumable/manufacturedProduct/manufacturedMaterial/code/@codeSystem",
        "consumable/manufacturedProduct/manufacturedMaterial/code/translation/@code",
        "consumable/manufacturedProduct/manufacturedMaterial/code/translation/@codeSystem"
    );

    fn apply<'t>(&'t self, medication: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let codes = along(medication, &MATERIAL_CODE);
        let codings = codes
            .iter()
            .flat_map(|(_, code)| std::iter::once(*code).chain(items(member(code, "translation"))));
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

/// The `text` elements a medication's sig is read from: those of each Medication Free Text Sig
/// under an `entryRelationship`.
pub(crate) fn sig_texts(medication: &Value) -> Vec<&Value> {
    let sigs = along(
        medication,
        &["entryRelationship", "substanceAdministration"],
    );
    sigs.into_iter()
        .filter(|(_, sig)| has_template(sig, FREE_TEXT_SIG))
        .flat_map(|(_, sig)| items(member(sig, "text")))
        .collect()
}

/// **sig.** How the medication is to be taken, in the source's words: the text of the first
/// Medication Free Text Sig under an `entryRelationship` that has one, read as the passage of
/// the narrative it references, on one line, else as the text written in it.
struct Sig {
    predicate: String,
}

impl Sig {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(Sig {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for Sig {
    reads!("entryRelationship/substanceAdministration/text");

    fn apply<'t>(&'t self, medication: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let texts = sig_texts(medication);
        let text = texts
            .iter()
            .find_map(|text| referenced(text, ctx))
            .map(on_one_line)
            .or_else(|| {
                texts
                    .iter()
                    .find_map(|text| said(text).next().map(str::to_owned))
            });
        if let Some(text) = text {
            out.write(&self.predicate, term::text(text));
        }
    }
}

/// **prescription-written.** The day a prescription was written: the first time an author of
/// a statement in mood `INT` states, reported at the value where it is no time, and a
/// `nullFlavor` there is why it is absent. The time an
/// author of a listed medication states is when the entry was recorded, not when anything was
/// prescribed: it is reported at the time's value, holding it.
struct PrescriptionWritten {
    predicate: String,
    gap: String,
}

impl PrescriptionWritten {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(PrescriptionWritten {
            gap: row.gap()?,
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for PrescriptionWritten {
    reads!("author/time/@value", "author/time/@nullFlavor", "@moodCode");

    fn apply<'t>(&'t self, medication: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let times = along(medication, &["author", "time"]);
        let stated = || {
            times
                .iter()
                .filter_map(|(step, time)| Some((step, attribute(time, "@value")?)))
        };
        match attribute(medication, "@moodCode") {
            Some("INT") => {
                if let Some((step, written)) = stated().next() {
                    write_time(&self.predicate, written, &format!("{step}/@value"), out);
                    return;
                }
                let reason = times
                    .iter()
                    .filter_map(|(_, time)| attribute(time, "@nullFlavor"))
                    .find_map(|flavor| ctx.codes.mapped(NULL_FLAVORS, &code_key(flavor)));
                if let Some(reason) = reason {
                    write_absent(&self.predicate, reason, out);
                }
            }
            Some("EVN") => {
                for (step, written) in stated() {
                    out.refuse(
                        &self.gap,
                        &format!("{step}/@value"),
                        Some(term::text(written)),
                    );
                }
            }
            _ => {}
        }
    }
}
