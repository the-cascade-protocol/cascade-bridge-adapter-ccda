//! The narrative of a document's sections, and what a statement reads of it by reference.

use crate::entry::descendants;
use crate::naming::attribute;
use crate::table::{holds_rows, lines_with_rows, Columns};
use crate::SPACE;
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
pub(crate) const BREAKS: [&str; 13] = [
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
    /// The same passage with each row of a table on a line, where an element is or holds one.
    rows: HashMap<String, String>,
}

impl Anchors {
    pub(crate) fn of(document: &Value) -> Anchors {
        let mut anchors = Anchors::default();
        for (name, element) in descendants("", document) {
            if let Some(id) = attribute(element, "@ID") {
                if name == "tr" {
                    let row = Columns::default().row(element);
                    anchors.rows.insert(id.to_owned(), row);
                } else if holds_rows(element) {
                    anchors.rows.insert(id.to_owned(), lines_with_rows(element));
                }
                anchors
                    .passages
                    .entry(id.to_owned())
                    .and_modify(|passage| *passage = None)
                    .or_insert_with(|| Some(lines(element)));
            }
        }
        anchors
    }

    /// Whether one element of the document and no other holds an ID.
    pub(crate) fn is_alone(&self, id: &str) -> bool {
        matches!(self.passages.get(id), Some(Some(_)))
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

/// An element's text as lines, each row of a table in it one line.
pub(crate) fn lines_by_row(element: &Value) -> String {
    if holds_rows(element) {
        lines_with_rows(element)
    } else {
        lines(element)
    }
}

/// The passage `referenced` reads, each row of a table in it one line.
pub(crate) fn referenced_by_row<'a>(element: &Value, ctx: &'a Ctx) -> Option<&'a str> {
    let anchors = ctx.index.kept::<Anchors>()?;
    items(member(element, "reference"))
        .iter()
        .filter_map(|reference| attribute(reference, "@value"))
        .find_map(|written| {
            let passage = anchors.passage(written)?;
            let anchor = written.trim_matches(SPACE).strip_prefix('#')?;
            Some(anchors.rows.get(anchor).map_or(passage, String::as_str))
        })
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
/// reference, is not base64 and holds a visible character, as lines. The row's path gives the
/// texts together.
struct Narrative {
    predicate: String,
}

impl Narrative {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(Narrative {
            predicate: row.predicate()?,
        }))
    }
}

/// A statement's own text, as `narrative` reads it: the passage of the narrative the first of
/// `texts` that reads one references, as lines; else the text written in the first that has no
/// reference, is not base64 and holds a visible character, as lines.
pub(crate) fn own_text(texts: &Value, ctx: &Ctx) -> Option<String> {
    own_text_in(texts, ctx.index.kept::<Anchors>())
}

/// The same, of a document whose passages are `anchors`.
pub(crate) fn own_text_in(texts: &Value, anchors: Option<&Anchors>) -> Option<String> {
    let texts = items(Some(texts));
    let by_reference = texts
        .iter()
        .flat_map(|text| items(member(text, "reference")))
        .filter_map(|reference| attribute(reference, "@value"))
        .find_map(|written| anchors?.passage(written));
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
    by_reference.map(str::to_owned).or_else(written)
}

impl Rule for Narrative {
    fn apply<'t>(&'t self, texts: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        if let Some(passage) = own_text(texts, ctx) {
            out.write(&self.predicate, term::text(passage));
        }
    }
}
