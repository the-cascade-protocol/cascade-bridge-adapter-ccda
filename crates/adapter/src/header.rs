//! What the header says of the document itself: what it is, what it replaces, the care it
//! documents, when it was made and the period of care it is about.

use crate::entry::{along, said, Statements};
use crate::naming::{as_identifier, attribute, identifier_of};
use crate::narrative::{is_visible, on_one_line};
use crate::part::coded_element;
use crate::time::read_time;
use cascade_convert::rules::{items, member};
use cascade_convert::{term, Ctx, Make, Out, Params, Reads, Rule, Subject};
use regex::Regex;
use serde_json::Value;
use std::sync::LazyLock;

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "document-times" => DocumentTimes::make,
        "document-header" => DocumentHeader::make,
        _ => return None,
    })
}

const CREATED: &str = "http://purl.org/dc/terms/created";
const SERVICE_PERIOD_START: &str = cascade!("documentServicePeriodStart");
const SERVICE_PERIOD_END: &str = cascade!("documentServicePeriodEnd");

/// The places of the header's children that `document-times` reads, each a path of names from
/// the child: the document's `effectiveTime` states when it was made, and the `low` and `high`
/// of a service event's `effectiveTime` the period it is about. What else those children state
/// is not carried.
pub(crate) const READ_IN_PART: [(&str, &[&str]); 6] = [
    ("effectiveTime", &["@value"]),
    ("languageCode", &["@code"]),
    ("setId", &["@root", "@extension"]),
    ("versionNumber", &["@value"]),
    (
        "relatedDocument",
        &[
            "@typeCode",
            "parentDocument/id/@root",
            "parentDocument/id/@extension",
        ],
    ),
    (
        "documentationOf",
        &[
            "serviceEvent/effectiveTime/low/@value",
            "serviceEvent/effectiveTime/high/@value",
            "serviceEvent/code/@code",
            "serviceEvent/code/@codeSystem",
            "serviceEvent/code/@displayName",
            "serviceEvent/code/originalText",
            "serviceEvent/code/translation/@code",
            "serviceEvent/code/translation/@codeSystem",
        ],
    ),
];

/// **document-times.** What the document's header says of its own times, written on the
/// document, once, by the document's first record.
///
/// `ClinicalDocument/effectiveTime` is `dct:created`, "the document creation time" (C-CDA R2.1);
/// the `low` and the `high` of `documentationOf/serviceEvent/effectiveTime`, the time of "the
/// provision of care summarized in the document", are the document's service period start and
/// end. Each is typed by the precision it is written to. A value that is no time is reported at
/// it, holding it; a second time for what the document holds once is reported at it; a `high`
/// or a `low` with no value, or a nullFlavor, writes nothing.
///
/// A time written short of the second is padded to it, and a node of the document names the
/// property and holds the time as written.
struct DocumentTimes;

impl DocumentTimes {
    fn make(_: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(DocumentTimes))
    }
}

impl Rule for DocumentTimes {
    fn reads(&self) -> Reads<'_> {
        Reads::Nothing
    }

    fn apply<'t>(&'t self, _: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let first = ctx.index.kept::<Statements>().is_some_and(|statements| {
            statements.first.as_deref() == Some(ctx.record.step.as_str())
        });
        if !first {
            return;
        }
        let header = ctx.record.envelope;
        carry(CREATED, along(header, &["effectiveTime"]), false, out);
        // The period's start and end are of one event, the first: another's times are reported.
        for (at, (step, event)) in along(header, &["documentationOf", "serviceEvent"])
            .into_iter()
            .enumerate()
        {
            let bound = |name| {
                along(event, &["effectiveTime", name])
                    .into_iter()
                    .map(|(within, time)| (format!("{step}{within}"), time))
                    .collect()
            };
            carry(SERVICE_PERIOD_START, bound("low"), at > 0, out);
            carry(SERVICE_PERIOD_END, bound("high"), at > 0, out);
        }
    }
}

/// Writes the first of some times of the header that is a time on the document, as `predicate`.
/// `already` says the document's time has been written from another event: each is reported instead.
fn carry<'t>(
    predicate: &'t str,
    times: Vec<(String, &Value)>,
    already: bool,
    out: &mut Out<'_, 't>,
) {
    let mut carried = already;
    for (step, time) in times {
        let Some(written) = attribute(time, "@value") else {
            continue;
        };
        let held = Some(term::text(written));
        match read_time(written) {
            None => out.refuse_beside(out.gap("time-not-read"), &format!("{step}/@value"), held),
            Some(_) if carried => out.refuse_beside(out.gap("only-first"), &step, held),
            Some((read, padded)) => {
                out.write_on(Subject::Document, predicate, read);
                if padded {
                    cascade_convert::write::document_padded_time(predicate, written, out);
                }
                carried = true;
            }
        }
    }
}

static LANGUAGE_TAG: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^[A-Za-z]{1,8}(-[A-Za-z0-9]{1,8})*$").expect("a regular expression")
});

const TITLE: &str = "http://purl.org/dc/terms/title";
const LANGUAGE: &str = "http://purl.org/dc/terms/language";
const IDENTIFIER: &str = "http://purl.org/dc/terms/identifier";
const VERSION: &str = "http://purl.org/pav/version";
const SET_IDENTIFIER: &str = cascade!("documentSetIdentifier");
const REPLACES: &str = cascade!("replacesDocumentIdentifier");
const APPENDS_TO: &str = cascade!("appendsToDocumentIdentifier");
const ACT_TEXT: &str = cascade!("documentedActText");
const ACT_CODE: &str = cascade!("documentedActCode");
const ACT_CODE_OTHER: &str = cascade!("documentedActCodeInOtherSystem");
const TYPE_CODE: &str = cascade!("noteOrDocumentTypeCode");
const TYPE_CODE_OTHER: &str = cascade!("noteOrDocumentTypeCodeInOtherSystem");

/// **document-header.** What the header says of the document, written on the document, once, by
/// the document's first record.
///
/// `title` is `dct:title`, `languageCode/@code` `dct:language`, `id` a `dct:identifier`,
/// `setId` `cascade:documentSetIdentifier`, `versionNumber/@value` `pav:version` as written, and
/// `code` the document's type, as a note's is. A `relatedDocument` says which other document
/// this one replaces (`RPLC`) or appends to (`APND`), by that document's identifiers: no
/// record of it is named. Each `documentationOf/serviceEvent/code` is an act documented, its
/// words and codes. What gives nothing to write is reported, holding what it states.
struct DocumentHeader;

impl DocumentHeader {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&["id", "type", "value", "related"])?;
        Ok(Box::new(DocumentHeader))
    }
}

impl Rule for DocumentHeader {
    fn reads(&self) -> Reads<'_> {
        Reads::Nothing
    }

    fn apply<'t>(&'t self, _: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let first = ctx.index.kept::<Statements>().is_some_and(|statements| {
            statements.first.as_deref() == Some(ctx.record.step.as_str())
        });
        if !first {
            return;
        }
        let header = ctx.record.envelope;
        let each = |name| along(header, &[name]);
        for (at, (step, title)) in each("title").into_iter().enumerate() {
            let words = on_one_line(&said(title).collect::<Vec<_>>().join(" "));
            match (at, words.is_empty()) {
                (0, false) => out.write_on(Subject::Document, TITLE, term::text(words)),
                (_, blank) => {
                    let held = (!blank).then(|| term::text(words));
                    out.refuse_beside(out.gap("value"), &step, held);
                }
            }
        }
        // A language is a BCP 47 tag, as the vocabulary holds it: a language's name is none.
        let tag: fn(&str) -> bool = |written| LANGUAGE_TAG.is_match(written);
        for (name, place, predicate, holds) in [
            ("languageCode", "@code", LANGUAGE, tag),
            ("versionNumber", "@value", VERSION, |_| true),
        ] {
            for (at, (step, element)) in each(name).into_iter().enumerate() {
                let written = attribute(element, place)
                    .map(str::trim)
                    .filter(|written| !written.is_empty());
                match written {
                    Some(written) if at == 0 && holds(written) => {
                        out.write_on(Subject::Document, predicate, term::text(written));
                    }
                    _ => {
                        let held = written.or(attribute(element, "@nullFlavor"));
                        out.refuse_beside(out.gap("value"), &step, held.map(term::text));
                    }
                }
            }
        }
        // An unstructured document's body is a note named by the document's first id.
        let unstructured = !along(header, &["component", "nonXMLBody"]).is_empty();
        for (at, (step, id)) in each("id").into_iter().enumerate() {
            match identifier_term(id) {
                Some(identifier) => out.write_on(Subject::Document, IDENTIFIER, identifier),
                None if unstructured && at == 0 && identifier_of(id).is_some() => {}
                None => out.refuse_beside(out.gap("id"), &step, id_held(id).map(term::text)),
            }
        }
        for (at, (step, id)) in each("setId").into_iter().enumerate() {
            match identifier_term(id).filter(|_| at == 0) {
                Some(identifier) => out.write_on(Subject::Document, SET_IDENTIFIER, identifier),
                None => out.refuse_beside(out.gap("value"), &step, id_held(id).map(term::text)),
            }
        }
        for (step, related) in each("relatedDocument") {
            let kind = attribute(related, "@typeCode");
            let predicate = match kind {
                Some("RPLC") => Some(REPLACES),
                Some("APND") => Some(APPENDS_TO),
                _ => None,
            };
            let identifiers: Vec<_> = along(related, &["parentDocument", "id"])
                .into_iter()
                .filter_map(|(_, id)| identifier_term(id))
                .collect();
            match predicate.filter(|_| !identifiers.is_empty()) {
                Some(predicate) => {
                    for identifier in identifiers {
                        out.write_on(Subject::Document, predicate, identifier);
                    }
                }
                None => out.refuse_beside(out.gap("related"), &step, kind.map(term::text)),
            }
        }
        for (step, code) in each("code") {
            let said = coded_element(code, ctx);
            if said.codes.is_empty() {
                let held = attribute(code, "@code")
                    .or(attribute(code, "@nullFlavor"))
                    .or(attribute(code, "@displayName"))
                    .map(str::to_owned)
                    .or_else(|| {
                        items(member(code, "originalText"))
                            .iter()
                            .flat_map(|original| cascade_convert::xml::runs(original))
                            .find(|run| is_visible(run))
                            .map(on_one_line)
                    })
                    .or_else(|| {
                        items(member(code, "originalText"))
                            .iter()
                            .flat_map(|original| items(member(original, "reference")))
                            .find_map(|reference| attribute(reference, "@value"))
                            .map(str::to_owned)
                    });
                out.refuse_beside(out.gap("type"), &step, held.map(term::text));
            }
            for (code, typed) in said.codes.into_iter().zip(said.typed) {
                // A LOINC type is its IRI; one of any other system is typed by the system.
                let loinc = typed.to_string().ends_with("^^<http://loinc.org>");
                let (predicate, code) = if loinc {
                    (TYPE_CODE, code.0)
                } else {
                    (TYPE_CODE_OTHER, typed)
                };
                out.write_on(Subject::Document, predicate, code);
            }
        }
        for (step, code) in along(header, &["documentationOf", "serviceEvent", "code"]) {
            let said = coded_element(code, ctx);
            if said.words.is_none() && said.codes.is_empty() {
                let held = attribute(code, "@nullFlavor").map(term::text);
                out.refuse_beside(out.gap("value"), &step, held);
            }
            for (gap, within, held) in &said.unread {
                if !said.codes.is_empty() || said.words.is_some() {
                    out.refuse_beside(
                        out.gap(gap),
                        &format!("{step}{within}"),
                        Some(term::text(held.as_str())),
                    );
                }
            }
            if let Some(words) = said.words {
                out.write_on(Subject::Document, ACT_TEXT, term::text(words));
            }
            for (code, is_iri) in said.codes {
                let predicate = if is_iri { ACT_CODE } else { ACT_CODE_OTHER };
                out.write_on(Subject::Document, predicate, code);
            }
        }
    }
}

/// An `id` as a literal typed by its system, where it states a root that names one and no
/// nullFlavor.
fn identifier_term(id: &Value) -> Option<cascade_convert::term::Term> {
    let (system, value) = as_identifier(&identifier_of(id)?)?;
    Some(term::typed(&value, system))
}

/// What an `id` that gives no identifier states.
fn id_held(id: &Value) -> Option<String> {
    let extension = attribute(id, "@extension").filter(|extension| !extension.is_empty());
    let written = attribute(id, "@root").map(|root| match extension {
        Some(extension) => format!("{root}|{extension}"),
        None => root.to_owned(),
    });
    attribute(id, "@nullFlavor")
        .map(str::to_owned)
        .or(written)
        .or(extension.map(str::to_owned))
        .or(attribute(id, "@assigningAuthorityName").map(str::to_owned))
}
