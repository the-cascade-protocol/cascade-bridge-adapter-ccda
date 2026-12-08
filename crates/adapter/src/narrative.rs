//! The narrative of a document's sections, and what a statement reads of it by reference.

use crate::naming::attribute;
use cascade_convert::rules::{items, member};
use cascade_convert::term;
use cascade_convert::xml;
use cascade_convert::{Ctx, Make, Out, Params, Rule};
use regex::Regex;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::LazyLock;

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "narrative" => Narrative::make,
        _ => return None,
    })
}

/// The elements of a source that keep the order of what they hold.
pub(crate) const PROSE: [&str; 3] = ["text", "originalText", "sdtc:text"];
/// The elements whose start and end break the text around them into lines.
const BREAKS: [&str; 13] = [
    "br",
    "caption",
    "footnote",
    "item",
    "list",
    "paragraph",
    "table",
    "tbody",
    "td",
    "tfoot",
    "th",
    "thead",
    "tr",
];
const SPACE: [char; 4] = [' ', '\t', '\r', '\n'];

static VISIBLE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"[^\p{Z}\p{Cc}\p{Cf}]").expect("a regular expression"));
static EDGES: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^[\p{Z}\p{Cc}\p{Cf}]+|[\p{Z}\p{Cc}\p{Cf}]+$").expect("a regular expression")
});
static GAPS_INSIDE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"[\p{Z}\p{Cc}]+").expect("a regular expression"));

/// Whether a text holds a character a reader sees: one that is no space of any kind, control
/// or format character.
pub(crate) fn is_visible(text: &str) -> bool {
    VISIBLE.is_match(text)
}

/// An element's text as lines, a line broken at each element of the narrative that breaks one.
pub(crate) fn lines(element: &Value) -> String {
    xml::lines(element, &BREAKS)
}

/// A passage on one line: its edges trimmed of spaces of any kind, controls and format
/// characters, and each run of spaces or controls inside it one space.
pub(crate) fn on_one_line(passage: &str) -> String {
    GAPS_INSIDE
        .replace_all(&EDGES.replace_all(passage, ""), " ")
        .into_owned()
}

/// The passage each ID of the document names: the text, as lines, of the one element that
/// holds the ID. An ID two elements hold names none.
#[derive(Default)]
pub(crate) struct Anchors {
    passages: HashMap<String, Option<String>>,
}

impl Anchors {
    pub(crate) fn of(document: &Value) -> Anchors {
        fn walk(element: &Value, anchors: &mut Anchors) {
            let Some(inside) = element.as_object() else {
                return;
            };
            if let Some(id) = attribute(element, "@ID") {
                anchors
                    .passages
                    .entry(id.to_owned())
                    .and_modify(|passage| *passage = None)
                    .or_insert_with(|| Some(lines(element)));
            }
            for (name, value) in inside {
                if !name.starts_with(['@', '#']) {
                    for child in items(Some(value)) {
                        walk(child, anchors);
                    }
                }
            }
        }
        let mut anchors = Anchors::default();
        walk(document, &mut anchors);
        anchors
    }

    /// The passage a reference reads. A reference names an element where, trimmed of spaces, it
    /// is `#` and an ID that one element and no other holds; one that names no element, or one
    /// whose element holds no visible character, reads nothing.
    pub(crate) fn passage(&self, reference: &str) -> Option<&str> {
        let anchor = reference.trim_matches(SPACE).strip_prefix('#')?;
        let passage = self.passages.get(anchor)?.as_deref()?;
        is_visible(passage).then_some(passage)
    }
}

/// The first passage the references of an element read, each `reference` child's `value`.
pub(crate) fn referenced<'a>(element: &Value, ctx: &'a Ctx) -> Option<&'a str> {
    let anchors = ctx.index.kept::<Anchors>()?;
    items(member(element, "reference"))
        .iter()
        .filter_map(|reference| attribute(reference, "@value"))
        .find_map(|written| anchors.passage(written))
}

/// **narrative.** A statement's own text: the passage of the narrative its first `text` that
/// reads one references, as lines; else the text written in its first `text` that has no
/// reference, is not base64 and holds a visible character, as lines. Where the row names an
/// element as `of`, the text is read from the statement's elements of that name.
struct Narrative {
    predicate: String,
    of: String,
}

impl Narrative {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(Narrative {
            of: row.optional("of").unwrap_or_else(|| "text".to_owned()),
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for Narrative {
    fn apply<'t>(&'t self, statement: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let texts = items(member(statement, &self.of));
        let by_reference = texts.iter().find_map(|text| referenced(text, ctx));
        let written = || {
            texts
                .iter()
                .filter(|text| member(text, "reference").is_none())
                .filter(|text| {
                    !attribute(text, "@representation")
                        .is_some_and(|representation| representation.eq_ignore_ascii_case("B64"))
                })
                .map(lines)
                .find(|lines| is_visible(lines))
        };
        if let Some(passage) = by_reference.map(str::to_owned).or_else(written) {
            out.write(&self.predicate, term::text(passage));
        }
    }
}
