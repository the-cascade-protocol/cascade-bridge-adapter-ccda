//! The rules of a medication alone: its drug's codes, the day a prescription was written and
//! what it was given for.

use crate::coded::system_read;
use crate::entry::{along, each};
use crate::naming::attribute;
use crate::statement::Codes;
use crate::time::write_earliest;
use crate::SPACE;
use cascade_convert::rules::{items, member, ndc_digits};
use cascade_convert::term;
use cascade_convert::{Ctx, Make, Out, Params, Rule};
use serde_json::Value;

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "drug-codes" => DrugCodes::make,
        "prescription-written" => PrescriptionWritten::make,
        "indication" => Indication::make,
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

/// **indication.** What a medication was given for: the codes of an Indication's `value` and its
/// translations, as `codes` reads them. An Indication its entry negates gives no reason, for a
/// negative never joins a positive: it is reported, holding the first code, else the display, of
/// its value. One with no `value`, only the id of a problem recorded elsewhere, gives no reason
/// either, and is reported, holding the id.
struct Indication {
    codes: Box<dyn Rule>,
    gap: String,
}

impl Indication {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&["reference"])?;
        Ok(Box::new(Indication {
            gap: row.gap()?,
            codes: Codes::make(row)?,
        }))
    }
}

impl Rule for Indication {
    reads!(
        "@negationInd",
        "value/@code",
        "value/@codeSystem",
        "value/@nullFlavor",
        "value/translation/@code",
        "value/translation/@codeSystem"
    );

    fn apply<'t>(&'t self, indication: &Value, at: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let Some(values) = member(indication, "value") else {
            for (step, id) in each(indication, "id") {
                let Some(held) = attribute(id, "@extension").or_else(|| attribute(id, "@root"))
                else {
                    continue;
                };
                out.carried(&format!("{at}{step}/@root"));
                out.carried(&format!("{at}{step}/@extension"));
                out.refuse(out.gap("reference"), at, Some(term::text(held)));
            }
            return;
        };
        if attribute(indication, "@negationInd") == Some("true") {
            let held = items(Some(values)).iter().find_map(|value| {
                attribute(value, "@code").or_else(|| attribute(value, "@displayName"))
            });
            out.refuse(&self.gap, at, held.map(term::text));
            return;
        }
        self.codes.apply(values, &format!("{at}/value"), ctx, out);
    }
}
