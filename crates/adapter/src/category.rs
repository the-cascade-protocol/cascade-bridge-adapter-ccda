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
        "template-category" => TemplateCategory::make,
        _ => return None,
    })
}

/// The codes that say laboratory, each a code system's OID and a code's key: FHIR's observation
/// category, which C-CDA binds a Result Observation's category to, and HL7's table 0074 of
/// diagnostic service sections, which it binds a Result Organizer's to, under both its OIDs.
const LABORATORY: [(&str, &str); 3] = [
    ("2.16.840.1.113883.4.642.1.1125", "laboratory"),
    ("2.16.840.1.113883.18.29", "lab"),
    ("2.16.840.1.113883.12.74", "lab"),
];

/// Every coding of an element's `sdtc:category` elements and their translations.
fn categories_of(element: &Value) -> impl Iterator<Item = &Value> {
    items(member(element, "sdtc:category"))
        .iter()
        .flat_map(codings)
}

fn is_laboratory(coding: &Value) -> bool {
    LABORATORY.iter().any(|(system, code)| {
        key_in(coding, system).is_some_and(|key| key.eq_ignore_ascii_case(code))
    })
}

/// What kind of result a Result Observation is.
#[derive(Default)]
pub(crate) struct Class {
    pub(crate) laboratory: bool,
    /// The organizer's code that says laboratory, where the observation's own category says
    /// something else and wins.
    pub(crate) overridden: Option<String>,
}

/// The class of a result: by the codes of its own `sdtc:category`, else, where it states none,
/// by those of its Result Organizer.
pub(crate) fn class_of(element: &Value, organizer: Option<&Value>) -> Class {
    let own: Vec<&Value> = categories_of(element)
        .filter(|coding| is_stated_code(coding))
        .collect();
    let organizers =
        organizer.and_then(|organizer| categories_of(organizer).find(|one| is_laboratory(one)));
    if own.is_empty() {
        return Class {
            laboratory: organizers.is_some(),
            overridden: None,
        };
    }
    let laboratory = own.iter().any(|coding| is_laboratory(coding));
    Class {
        laboratory,
        overridden: organizers
            .filter(|_| !laboratory)
            .and_then(|coding| attribute(coding, "@code"))
            .map(str::to_owned),
    }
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
/// system's URI. Where the row's `class` is `laboratory`, the record's class says laboratory and
/// states no category beside it: a code that says more is reported. A category with no code that
/// can be written is reported, holding its words.
struct Categories {
    predicate: String,
    laboratory: bool,
}

impl Categories {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&["category"])?;
        Ok(Box::new(Categories {
            laboratory: row.optional("class").as_deref() == Some("laboratory"),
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
            let code = attribute(coding, "@code").filter(|code| !code.trim().is_empty());
            let system = attribute(coding, "@codeSystem");
            let read = system.and_then(|system| system_read(ctx.codes, system));
            match (code, read) {
                (Some(code), Some((key, uri))) if !says_why_absent(Some(&key)) => {
                    if !self.laboratory {
                        out.write(&self.predicate, term::typed(code.trim(), uri));
                    } else if !is_laboratory(coding) {
                        out.refuse(out.gap("category"), "", Some(term::text(code)));
                    }
                }
                _ => {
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
    use super::LABORATORY;

    #[test]
    fn every_code_system_that_says_laboratory_is_one_the_table_lists() {
        let table = include_str!("../../../vocab/ccda-code-systems.ttl");
        for (system, _) in LABORATORY {
            assert!(
                table.contains(&format!("skos:notation \"{system}\"")),
                "{system}"
            );
        }
    }
}
