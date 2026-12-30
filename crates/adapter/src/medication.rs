//! The rules of a medication alone: its drug's codes, the day a prescription was written and
//! what it was given for.

use crate::absent::write_node_absent;
use crate::coded::system_read;
use crate::detail::problem_named;
use crate::entry::{along, each, said};
use crate::naming::attribute;
use crate::narrative::on_one_line;
use crate::part::{coded_element, outside_the_list, written};
use crate::time::write_earliest;
use crate::SPACE;
use cascade_convert::rules::{items, member, ndc_digits};
use cascade_convert::term;
use cascade_convert::{Ctx, Make, Object, Out, Params, Reads, Rule, Subject};
use serde_json::Value;

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "drug-codes" => DrugCodes::make,
        "prescription-written" => PrescriptionWritten::make,
        "indication" => Indication::make,
        "vehicle" => Vehicle::make,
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

/// **indication.** What a medication was given for, as an Indication says it: each `value`'s
/// words, as `coded-part` reads them, and codes; and, where its `id` is that of a condition of
/// the document, that condition, the row's `condition`. An id of no such condition is reported,
/// holding it, as is a `value` under a nullFlavor that says nothing. An Indication its entry
/// negates, or that is no event, gives no reason, for a negative never joins a positive: it is
/// reported, holding the first code, else the display, of its value.
struct Indication {
    predicate: String,
    other: String,
    text: String,
    condition: String,
    gap: String,
}

impl Indication {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&["reference", "reason"])?;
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
        "value/@code",
        "value/@codeSystem",
        "value/@displayName",
        "value/@nullFlavor",
        "value/originalText",
        "value/translation/@code",
        "value/translation/@codeSystem"
    );

    fn apply<'t>(&'t self, indication: &Value, at: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let ids: Vec<(String, &str)> = each(indication, "id")
            .filter_map(|(step, id)| {
                let held = attribute(id, "@extension").or_else(|| attribute(id, "@root"))?;
                Some((step, held))
            })
            .collect();
        for (step, _) in &ids {
            out.carried(&format!("{at}{step}/@root"));
            out.carried(&format!("{at}{step}/@extension"));
        }
        let negated = attribute(indication, "@negationInd") == Some("true");
        let happened = attribute(indication, "@moodCode").is_none_or(|mood| mood == "EVN");
        if negated || !happened {
            let held = items(member(indication, "value"))
                .iter()
                .find_map(|value| {
                    attribute(value, "@code").or_else(|| attribute(value, "@displayName"))
                })
                .or_else(|| ids.first().map(|(_, id)| *id));
            let gap = if negated {
                self.gap.as_str()
            } else {
                out.gap("reason")
            };
            out.refuse(gap, at, held.map(term::text));
            return;
        }
        match problem_named(indication, ctx).0 {
            Some(problem) => out.write(&self.condition, term::iri(problem)),
            None => {
                for (_, id) in &ids {
                    out.refuse(out.gap("reference"), at, Some(term::text(*id)));
                }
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
