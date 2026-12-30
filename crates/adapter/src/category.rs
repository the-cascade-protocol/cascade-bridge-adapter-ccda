//! A statement's `sdtc:category`: whether it says laboratory, and the categories a record states.

use crate::coded::{codings, is_stated_code, key_in, says_why_absent, system_read};
use crate::entry::{each, said};
use crate::naming::attribute;
use crate::narrative::{on_one_line, referenced};
use cascade_convert::rules::{items, member};
use cascade_convert::term;
use cascade_convert::{Ctx, Make, Out, Params, Rule};
use serde_json::Value;

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "categories" => Categories::make,
        "laboratory-category" => LaboratoryCategory::make,
        "template-category" => TemplateCategory::make,
        _ => return None,
    })
}

/// FHIR's observation-category, under the OID HL7 Terminology gives it and FHIR R4's own, and HL7's
/// table 0074 of diagnostic service sections, under both of its OIDs.
const OBSERVATION_CATEGORY: [&str; 2] = [
    "2.16.840.1.113883.4.642.1.1125",
    "2.16.840.1.113883.4.642.4.1125",
];
const SERVICE_SECTIONS: [&str; 2] = ["2.16.840.1.113883.18.29", "2.16.840.1.113883.12.74"];

/// The codes of observation-category that are not laboratory.
const OTHER_CATEGORIES: [&str; 8] = [
    "social-history",
    "vital-signs",
    "imaging",
    "procedure",
    "survey",
    "exam",
    "therapy",
    "activity",
];

/// The sections of v2 table 0074 that are no laboratory's (HL7 Terminology, CodeSystem v2-0074,
/// read 2026-12-29): imaging, physiology, therapy, nursing, pharmacy and a physician's own.
const OTHER_SECTIONS: [&str; 24] = [
    "au", "cus", "cth", "ct", "ec", "en", "img", "icu", "nms", "nmr", "nrs", "ous", "ot", "phr",
    "pt", "phy", "pf", "rad", "rx", "rus", "rc", "rt", "vus", "xrc",
];

/// Every coding of an element's `sdtc:category` elements and their translations.
fn categories_of(element: &Value) -> impl Iterator<Item = &Value> {
    items(member(element, "sdtc:category"))
        .iter()
        .flat_map(codings)
}

/// Whether a coding's code, in one of some code systems, is one of those listed.
fn is_one_of(coding: &Value, systems: &[&str], codes: &[&str]) -> bool {
    systems
        .iter()
        .any(|system| key_in(coding, system).is_some_and(|key| codes.contains(&key.as_str())))
}

/// Whether a coding says laboratory: FHIR's observation category, which C-CDA binds a Result
/// Observation's category to, or table 0074, which it binds a Result Organizer's to.
fn is_laboratory(coding: &Value) -> bool {
    is_one_of(coding, &OBSERVATION_CATEGORY, &["laboratory"])
        || is_one_of(coding, &SERVICE_SECTIONS, &["lab"])
}

/// Whether a coding says a kind that is not laboratory. A section a laboratory has, a local code
/// and a code with no code system say none.
fn says_another_kind(coding: &Value) -> bool {
    is_one_of(coding, &OBSERVATION_CATEGORY, &OTHER_CATEGORIES)
        || is_one_of(coding, &SERVICE_SECTIONS, &OTHER_SECTIONS)
}

/// What kind of result a Result Observation is.
#[derive(Default)]
pub(crate) struct Class {
    pub(crate) laboratory: bool,
    /// The organizer's code that says laboratory, where the observation's own category says
    /// another kind and wins.
    pub(crate) overridden: Option<String>,
}

/// The class of a result: a laboratory's where its own `sdtc:category` says so, or where its
/// Result Organizer's does and its own says no other kind.
pub(crate) fn class_of(element: &Value, organizer: Option<&Value>) -> Class {
    let own: Vec<&Value> = categories_of(element)
        .filter(|coding| is_stated_code(coding))
        .collect();
    let organizers = organizer
        .into_iter()
        .flat_map(categories_of)
        .find(|one| is_laboratory(one));
    let laboratory = own.iter().any(|coding| is_laboratory(coding))
        || (organizers.is_some() && !own.iter().any(|coding| says_another_kind(coding)));
    Class {
        laboratory,
        overridden: organizers
            .filter(|_| !laboratory)
            .and_then(|coding| attribute(coding, "@code"))
            .map(str::to_owned),
    }
}

/// A coding's code and its system's URI, where it can be written as a category.
fn writable<'v>(coding: &'v Value, ctx: &Ctx) -> Option<(&'v str, String)> {
    let code = attribute(coding, "@code")
        .map(str::trim)
        .filter(|code| !code.is_empty())?;
    let (key, uri) = system_read(ctx.codes, attribute(coding, "@codeSystem")?)?;
    (!says_why_absent(Some(&key))).then_some((code, uri))
}

/// The words a coding states, its `originalText`, else its `displayName`.
fn words(coding: &Value, ctx: &Ctx) -> Option<String> {
    let originals = items(member(coding, "originalText"));
    originals
        .iter()
        .find_map(|original| referenced(original, ctx).map(on_one_line))
        .or_else(|| {
            originals
                .iter()
                .find_map(|original| said(original).next().map(str::to_owned))
        })
        .or_else(|| attribute(coding, "@displayName").map(str::to_owned))
}

/// **categories.** Each code of the `sdtc:category` elements and their translations, typed by its
/// system's URI. A category with no code that can be written is reported, holding its words.
struct Categories {
    predicate: String,
}

impl Categories {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&["category"])?;
        Ok(Box::new(Categories {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for Categories {
    reads!(
        "@code",
        "@codeSystem",
        "@nullFlavor",
        "@displayName",
        "originalText",
        "translation/@code",
        "translation/@codeSystem",
        "translation/@nullFlavor",
        "translation/@displayName",
        "translation/originalText"
    );

    fn apply<'t>(&'t self, list: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        for coding in items(Some(list)).iter().flat_map(codings) {
            match writable(coding, ctx) {
                Some((code, uri)) => out.write(&self.predicate, term::typed(code, uri)),
                None => {
                    let code = attribute(coding, "@code").filter(|code| !code.trim().is_empty());
                    let system = attribute(coding, "@codeSystem");
                    let flavor = attribute(coding, "@nullFlavor")
                        .filter(|_| each(coding, "translation").next().is_none());
                    let held = words(coding, ctx)
                        .or_else(|| code.or(system).or(flavor).map(str::to_owned));
                    if let Some(held) = held {
                        out.refuse(out.gap("category"), "", Some(term::text(held)));
                    }
                }
            }
        }
    }
}

/// **laboratory-category.** A laboratory result states no category: its class says laboratory.
/// Each coding of its `sdtc:category` elements that says something else is reported, holding its
/// code, else its words.
struct LaboratoryCategory {
    gap: String,
}

impl LaboratoryCategory {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(LaboratoryCategory { gap: row.gap()? }))
    }
}

impl Rule for LaboratoryCategory {
    reads!(
        "@code",
        "@codeSystem",
        "@nullFlavor",
        "@displayName",
        "originalText",
        "translation/@code",
        "translation/@codeSystem",
        "translation/@nullFlavor",
        "translation/@displayName",
        "translation/originalText"
    );

    fn apply<'t>(&'t self, list: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        for coding in items(Some(list)).iter().flat_map(codings) {
            if is_laboratory(coding) {
                continue;
            }
            let code = attribute(coding, "@code").filter(|code| !code.trim().is_empty());
            let flavor = attribute(coding, "@nullFlavor")
                .filter(|_| each(coding, "translation").next().is_none());
            let held = code
                .map(str::to_owned)
                .or_else(|| words(coding, ctx))
                .or_else(|| {
                    attribute(coding, "@codeSystem")
                        .or(flavor)
                        .map(str::to_owned)
                });
            if let Some(held) = held {
                out.refuse(&self.gap, "", Some(term::text(held)));
            }
        }
    }
}

/// **template-category.** The category a statement's template fixes: the row's `category`, a code
/// of the code system whose OID is its `system`.
struct TemplateCategory {
    predicate: String,
    category: String,
    system: String,
}

impl TemplateCategory {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(TemplateCategory {
            category: row.text("category")?,
            system: row.text("system")?,
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for TemplateCategory {
    fn reads(&self) -> cascade_convert::Reads<'_> {
        cascade_convert::Reads::Nothing
    }

    fn apply<'t>(&'t self, _: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        if let Some((_, uri)) = system_read(ctx.codes, &self.system) {
            out.write(&self.predicate, term::typed(self.category.as_str(), uri));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{OBSERVATION_CATEGORY, SERVICE_SECTIONS};

    #[test]
    fn every_code_system_that_says_laboratory_is_one_the_table_lists() {
        let table = include_str!("../../../vocab/ccda-code-systems.ttl");
        for system in OBSERVATION_CATEGORY.iter().chain(&SERVICE_SECTIONS) {
            assert!(
                table.contains(&format!("skos:notation \"{system}\"")),
                "{system}"
            );
        }
    }
}
