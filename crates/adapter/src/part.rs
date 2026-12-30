//! A coded element of an observation that says how or where it was made: its words and its codes.

use crate::coded::is_name;
use crate::entry::said;
use crate::naming::attribute;
use crate::narrative::{on_one_line, referenced};
use crate::statement::Codes;
use cascade_convert::rules::{items, member};
use cascade_convert::term;
use cascade_convert::{Ctx, Make, Out, Params, Rule};
use serde_json::Value;

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "coded-part" => CodedPart::make,
        _ => return None,
    })
}

/// **coded-part.** The words of the coded elements the row's path gives, as the row's predicate,
/// and their codes, as `codes` writes them: the row's `code` an IRI, its `other` a code typed by
/// its system.
///
/// An element's words are its `originalText`, referenced or written, else its `displayName`; an
/// element with a `nullFlavor` and neither takes a translation's. The record holds one text: a
/// later element's words that differ are reported. An element with a `qualifier` says something
/// narrower than its code and its `displayName`: neither is carried, the `originalText` alone is,
/// and the element is reported.
struct CodedPart {
    predicate: String,
    codes: Codes,
}

impl CodedPart {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        let code = row
            .optional_iri("code")
            .ok_or("coded-part: the row names no `code`")?;
        let other = row
            .optional_iri("other")
            .ok_or("coded-part: the row names no `other`")?;
        row.reports(&["qualified-code"])?;
        Ok(Box::new(CodedPart {
            codes: Codes::new(code, other),
            predicate: row.predicate()?,
        }))
    }
}

/// The `originalText` of a coding that names something.
fn written(coding: &Value, ctx: &Ctx) -> Option<String> {
    let originals = items(member(coding, "originalText"));
    originals
        .iter()
        .find_map(|original| referenced(original, ctx).map(on_one_line))
        .or_else(|| {
            originals
                .iter()
                .find_map(|original| said(original).next().map(str::to_owned))
        })
        .filter(|words| is_name(words))
}

fn display(coding: &Value) -> Option<String> {
    attribute(coding, "@displayName")
        .filter(|words| is_name(words))
        .map(str::to_owned)
}

impl Rule for CodedPart {
    reads!(
        "originalText",
        "@displayName",
        "@code",
        "@codeSystem",
        "@nullFlavor",
        "translation/@code",
        "translation/@codeSystem"
    );

    fn apply<'t>(&'t self, list: &Value, at: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let mut text: Option<String> = None;
        // The elements whose codes say what was done, or where: none narrowed by a qualifier.
        let mut whole = Vec::new();
        for element in items(Some(list)) {
            let qualified = member(element, "qualifier").is_some();
            let words = if qualified {
                let held = display(element)
                    .or_else(|| attribute(element, "@code").map(str::to_owned))
                    .unwrap_or_else(|| "qualifier".to_owned());
                out.refuse(out.gap("qualified-code"), "", Some(term::text(held)));
                written(element, ctx)
            } else {
                whole.push(element.clone());
                written(element, ctx)
                    .or_else(|| display(element))
                    .or_else(|| {
                        attribute(element, "@nullFlavor")?;
                        items(member(element, "translation"))
                            .iter()
                            .find_map(|one| written(one, ctx).or_else(|| display(one)))
                    })
            };
            match (&text, words) {
                (None, words) => text = words,
                (Some(first), Some(words)) if *first != words => {
                    out.refuse(out.gap("only-first"), "", Some(term::text(words)));
                }
                _ => {}
            }
        }
        if let Some(text) = text {
            out.write(&self.predicate, term::text(text));
        }
        self.codes.apply(&Value::Array(whole), at, ctx, out);
    }
}
