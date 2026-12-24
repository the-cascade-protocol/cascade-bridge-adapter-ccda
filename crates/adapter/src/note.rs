//! The rules of a note. A note is told three ways: a Note Activity, an entry's own act; a
//! section, whose kept text no statement references; and an unstructured document's body.

use crate::coded::{system_read, LOINC};
use crate::entry::{along, said, NoteOf, Statements};
use crate::naming::{attribute, identifiers};
use crate::narrative::{is_visible, lines, on_one_line, referenced};
use crate::time::{read_time, write_time};
use crate::SPACE;
use cascade_convert::rules::{items, member, text_from_base64};
use cascade_convert::term;
use cascade_convert::xml;
use cascade_convert::{Ctx, Make, Object, Out, Params, Rule, Subject};
use serde_json::Value;

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "note-type" => NoteType::make,
        "note-type-name" => NoteTypeName::make,
        "note-title" => NoteTitle::make,
        "note-date" => NoteDate::make,
        "note-text" => NoteText::make,
        "note-master-identifier" => MasterIdentifier::make,
        _ => return None,
    })
}

const ATTACHMENT: &str = cascade!("attachment");
const CONTENT_TYPE: &str = cascade!("attachmentContentType");
const ATTACHMENT_URL: &str = cascade!("attachmentUrl");
const XSD_ANY_URI: &str = "http://www.w3.org/2001/XMLSchema#anyURI";

/// How the note a rule is run for is told.
fn told(ctx: &Ctx) -> Option<NoteOf> {
    let statements = ctx.index.kept::<Statements>()?;
    statements.notes.get(&ctx.record.step).copied()
}

/// The codes that say what a note is: a Note Activity's code's translations where it has any,
/// else its code; a section's codes; for an unstructured document's body, its document's.
fn type_codes<'v>(note: &'v Value, ctx: &'v Ctx) -> Vec<&'v Value> {
    match told(ctx) {
        Some(NoteOf::Activity) => items(member(note, "code"))
            .iter()
            .flat_map(|code| match items(member(code, "translation")) {
                [] => std::slice::from_ref(code),
                translations => translations,
            })
            .collect(),
        Some(NoteOf::Section) => items(member(note, "code")).iter().collect(),
        Some(NoteOf::Body) => items(member(ctx.record.envelope, "code")).iter().collect(),
        None => Vec::new(),
    }
}

/// **note-type.** What kind of note it is, by each of its type's codes: one in LOINC as its
/// IRI, one in another code system as the row's `other`, typed by its system.
struct NoteType {
    predicate: String,
    other: String,
}

impl NoteType {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(NoteType {
            other: row
                .optional_iri("other")
                .ok_or("note-type: the row names no `other`")?,
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for NoteType {
    reads!(
        "code/@code",
        "code/@codeSystem",
        "code/translation/@code",
        "code/translation/@codeSystem"
    );

    fn apply<'t>(&'t self, note: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        for coding in type_codes(note, ctx) {
            let (Some(system), Some(code)) =
                (attribute(coding, "@codeSystem"), attribute(coding, "@code"))
            else {
                continue;
            };
            let code = code.trim_matches(SPACE);
            let Some((key, uri)) = system_read(ctx.codes, system).filter(|_| !code.is_empty())
            else {
                continue;
            };
            match ctx.codes.code_iri(&uri, code).filter(|_| key == LOINC) {
                Some(iri) => out.write(&self.predicate, term::iri(iri)),
                None => out.write(&self.other, term::typed(code, uri)),
            }
        }
    }
}

/// **note-type-name.** What the note's type is called: the first `displayName` of a Note
/// Activity's code's translations, else of its code; of a section's code; of the document's
/// code for an unstructured document's body.
struct NoteTypeName {
    predicate: String,
}

impl NoteTypeName {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(NoteTypeName {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for NoteTypeName {
    reads!("code/@displayName", "code/translation/@displayName");

    fn apply<'t>(&'t self, note: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        fn name(coded: &Value) -> Option<&str> {
            attribute(coded, "@displayName").filter(|name| !name.is_empty())
        }
        let codes = match told(ctx) {
            Some(NoteOf::Body) => items(member(ctx.record.envelope, "code")),
            _ => items(member(note, "code")),
        };
        let of_translations = || {
            codes
                .iter()
                .flat_map(|code| items(member(code, "translation")))
                .find_map(name)
                .filter(|_| matches!(told(ctx), Some(NoteOf::Activity)))
        };
        if let Some(name) = of_translations().or_else(|| codes.iter().find_map(name)) {
            out.write(&self.predicate, term::text(name));
        }
    }
}

/// **note-title.** A section's title, on one line.
struct NoteTitle {
    predicate: String,
}

impl NoteTitle {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(NoteTitle {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for NoteTitle {
    reads!("title");

    fn apply<'t>(&'t self, note: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        if !matches!(told(ctx), Some(NoteOf::Section)) {
            return;
        }
        let title = items(member(note, "title"))
            .iter()
            .map(|title| on_one_line(&said(title).collect::<Vec<_>>().join(" ")))
            .find(|title| !title.is_empty());
        if let Some(title) = title {
            out.write(&self.predicate, term::text(title));
        }
    }
}

/// **note-date.** When the note was written: the first time an author of a Note Activity
/// states that is a time, and each an author states that is none is reported at the value,
/// holding it; for a section and for an unstructured document's body, the document's
/// `effectiveTime`.
struct NoteDate {
    predicate: String,
}

impl NoteDate {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(NoteDate {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for NoteDate {
    reads!("author/time/@value");

    fn apply<'t>(&'t self, note: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let of_activity = matches!(told(ctx), Some(NoteOf::Activity));
        let times = match told(ctx) {
            Some(NoteOf::Activity) => along(note, &["author", "time"]),
            Some(_) => along(ctx.record.envelope, &["effectiveTime"]),
            None => Vec::new(),
        };
        let mut read = false;
        for (step, time) in &times {
            let Some(written) = attribute(time, "@value") else {
                continue;
            };
            let is_time = read_time(written).is_some();
            // What of the document's own time is no time is reported for the document, once.
            if (is_time && !read) || (!is_time && of_activity) {
                write_time(&self.predicate, written, &format!("{step}/@value"), out);
            }
            read = read || is_time;
        }
    }
}

/// Whether a media type is plain text, whatever its parameters.
fn is_plain(media_type: &str) -> bool {
    let named = media_type.split(';').next().unwrap_or_default();
    named
        .trim_matches([' ', '\t'])
        .eq_ignore_ascii_case("text/plain")
}

/// **note-text.** The note's words.
///
/// A section's are its kept text, each row of a table on one line. A Note Activity's and an
/// unstructured document's body's are read from its first `text`: the passage of the narrative
/// it references, as lines; else the text written in it, as lines, where it is not base64; else
/// what its base64 holds, where it states no media type or plain text. HTML or RTF decoded would
/// be markup, not the note's words, and is left out, as a PDF is.
///
/// A text in base64 is also the note's attachment, with its media type, plain text where it
/// states none; so is a file a body's text only references, with the file's address. Data not
/// read as the note's words, base64 that is not plain text or does not decode and a file only
/// referenced, is reported at the note, holding its media type.
struct NoteText {
    predicate: String,
    gap: String,
}

impl NoteText {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(NoteText {
            gap: row.gap()?,
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for NoteText {
    reads!("text");

    fn apply<'t>(&'t self, note: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let told = told(ctx);
        if matches!(told, Some(NoteOf::Section)) {
            let kept = ctx
                .index
                .kept::<Statements>()
                .and_then(|statements| statements.kept.get(&ctx.record.step));
            if let Some(kept) = kept {
                out.write(&self.predicate, term::text(kept.text.as_str()));
            }
            return;
        }
        let Some(text) = items(member(note, "text")).first() else {
            return;
        };
        let media_type = attribute(text, "@mediaType");
        let is_base64 = attribute(text, "@representation")
            .is_some_and(|representation| representation.eq_ignore_ascii_case("B64"));
        let file = items(member(text, "reference"))
            .iter()
            .find_map(|reference| attribute(reference, "@value"))
            .filter(|_| matches!(told, Some(NoteOf::Body)));
        let decoded = || {
            text_from_base64(&xml::runs(text).concat())
                .filter(|_| is_base64 && media_type.is_none_or(is_plain))
        };
        let words = referenced(text, ctx)
            .map(str::to_owned)
            .or_else(|| Some(lines(text)).filter(|lines| !is_base64 && is_visible(lines)))
            .or_else(decoded);
        let is_read = words.is_some();
        if let Some(words) = words {
            out.write(&self.predicate, term::text(words));
        }
        if !is_base64 && file.is_none() {
            return;
        }
        let content_type = media_type.or(file.is_none().then_some("text/plain"));
        let node = || Subject::Node("attachment-1".to_owned());
        out.write_on(
            Subject::Version,
            ATTACHMENT,
            Object::Node("attachment-1".to_owned()),
        );
        if let Some(content_type) = content_type {
            out.write_on(node(), CONTENT_TYPE, term::text(content_type));
        }
        if let Some(file) = file {
            out.write_on(node(), ATTACHMENT_URL, term::typed(file, XSD_ANY_URI));
        }
        if !is_read {
            out.refuse(&self.gap, "", content_type.map(term::text));
        }
    }
}

/// **note-master-identifier.** An unstructured document's note carries each id of its document
/// as an identifier, as a result carries its own.
struct MasterIdentifier {
    predicate: String,
}

impl MasterIdentifier {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(MasterIdentifier {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for MasterIdentifier {
    fn apply<'t>(&'t self, _: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        if !matches!(told(ctx), Some(NoteOf::Body)) {
            return;
        }
        for (system, value) in identifiers(ctx.record.envelope) {
            out.write(&self.predicate, term::typed(value, system));
        }
    }
}
