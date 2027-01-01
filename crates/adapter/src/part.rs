//! A coded element of an observation that says how or where it was made: its words and its codes.

use crate::coded::{code_key, codings, is_name, key_in, read, system_read, Read, SNOMED_CT};
use crate::entry::{along, each, said};
use crate::naming::attribute;
use crate::narrative::{on_one_line, referenced};
use crate::statement::{listed, Codes};
use crate::{NULL_FLAVORS, SPACE};
use cascade_convert::rules::{items, member};
use cascade_convert::term::{self, Term};
use cascade_convert::{Ctx, Make, Out, Params, Rule};
use serde_json::Value;
use std::borrow::Cow;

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
/// and the element is reported. A `nullFlavor` takes no words away. Words under one with no code
/// are what the record holds, and no reason is why a code is absent; where the nullFlavor is not
/// `OTH` or `UNC`, which say a value is outside the code list, it is reported.
pub(crate) struct CodedPart {
    predicate: String,
    codes: Codes,
    /// Whether the record holds a text for each element, not one.
    every: bool,
}

/// Whether a coded element's nullFlavor is HL7's `OTH` or its child `UNC`, which say the value
/// is outside the code list; any other says there is none.
pub(crate) fn outside_the_list(flavor: &str) -> bool {
    ["oth", "unc"].contains(&flavor.to_ascii_lowercase().as_str())
}

/// Whether a coded element, or a translation of it, states a code.
fn coded(element: &Value) -> bool {
    std::iter::once(element)
        .chain(items(member(element, "translation")))
        .any(|coding| attribute(coding, "@code").is_some())
}

impl CodedPart {
    pub(crate) fn new(predicate: String, code: String, other: String) -> CodedPart {
        CodedPart {
            predicate,
            codes: Codes::new(code, other),
            every: false,
        }
    }

    /// Whether an element under a nullFlavor states nothing to write where no property is
    /// absent for a reason: no code, and no words of its own or of a translation.
    pub(crate) fn states_nothing(element: &Value, ctx: &Ctx) -> bool {
        attribute(element, "@nullFlavor").is_some()
            && !coded(element)
            && !std::iter::once(element)
                .chain(items(member(element, "translation")))
                .any(|one| written(one, ctx).is_some() || display(one).is_some())
    }

    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        let code = row
            .optional_iri("code")
            .ok_or("coded-part: the row names no `code`")?;
        let other = row
            .optional_iri("other")
            .ok_or("coded-part: the row names no `other`")?;
        row.reports(&["qualified-code", "beside-null-flavor"])?;
        Ok(Box::new(CodedPart {
            every: row.optional("every").is_some(),
            codes: Codes::new(code, other),
            predicate: row.predicate()?,
        }))
    }
}

/// The `originalText` of a coding that names something.
pub(crate) fn written(coding: &Value, ctx: &Ctx) -> Option<String> {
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

pub(crate) fn display(coding: &Value) -> Option<String> {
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
        for (step, element) in listed(list, at) {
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
            // Words under a nullFlavor with no code are the value, and no reason is why a code
            // is absent.
            let flavor = attribute(element, "@nullFlavor").filter(|_| !coded(element));
            if let Some(flavor) = flavor.filter(|_| words.is_some()) {
                if !outside_the_list(flavor) {
                    out.refuse(
                        out.gap("beside-null-flavor"),
                        &format!("{step}/@nullFlavor"),
                        Some(term::text(flavor)),
                    );
                }
                whole.pop_if(|last| *last == *element);
            }
            match (&text, words) {
                (_, Some(words)) if self.every => {
                    out.write(&self.predicate, term::text(words));
                }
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
        match (list.is_array(), whole.first()) {
            (true, _) => self.codes.apply(&Value::Array(whole), at, ctx, out),
            (false, Some(one)) => self.codes.apply(one, at, ctx, out),
            (false, None) => {}
        }
    }
}

/// What a coded element says, for a rule that writes it on a node of the version or of the
/// document: its words, as `coded-part` reads them; each code of it and of its translations; why
/// it has no code, where it says neither; and what of it is not read.
#[derive(Default)]
pub(crate) struct Coded {
    pub(crate) words: Option<String>,
    /// Each code, and whether it is the IRI of a code of a listed system.
    pub(crate) codes: Vec<(Term, bool)>,
    /// Each code, typed by its system's URI.
    pub(crate) typed: Vec<Term>,
    /// The reason's IRI.
    pub(crate) absent: Option<String>,
    /// What is reported: the name of its gap, its pointer from the element, and what it holds.
    pub(crate) unread: Vec<(&'static str, String, String)>,
}

impl Coded {
    /// Whether nothing of the element says what it is, or why that is absent.
    pub(crate) fn is_empty(&self) -> bool {
        self.words.is_none() && self.codes.is_empty() && self.absent.is_none()
    }
}

/// SNOMED CT's Known absent, the two it subsumes, Definitely not present and Probably not present, and Absent
/// (International 20260701): as a qualifier's value, each says that what it narrows is not so.
const ABSENT_QUALIFIERS: [&str; 4] = ["410516002", "410594000", "410593006", "2667000"];

/// Whether a qualifier of a coded element says what it codes is absent.
pub(crate) fn says_absent(element: &Value) -> bool {
    items(member(element, "qualifier")).iter().any(is_absent)
}

/// Whether one `qualifier` says so.
pub(crate) fn is_absent(qualifier: &Value) -> bool {
    items(member(qualifier, "value"))
        .iter()
        .flat_map(codings)
        .any(|coding| {
            key_in(coding, SNOMED_CT).is_some_and(|code| ABSENT_QUALIFIERS.contains(&code.as_str()))
        })
}

/// Where a statement holds an allergen's code.
const ALLERGEN: [&str; 4] = ["participant", "participantRole", "playingEntity", "code"];

/// The coded elements of a statement that a qualifier can say are absent, each with its step:
/// its `value`s, and an allergen's `code`.
pub(crate) fn deniable(statement: &Value) -> impl Iterator<Item = (String, &Value)> {
    each(statement, "value").chain(along(statement, &ALLERGEN))
}

/// Whether a statement says that what it names is not so: its `negationInd` is `true`, or a
/// qualifier says its value, or its allergen, is absent.
pub(crate) fn denied(statement: &Value) -> bool {
    attribute(statement, "@negationInd") == Some("true")
        || deniable(statement).any(|(_, element)| says_absent(element))
}

/// A statement as its key reads it: one a qualifier denies is keyed as a negated one is, so that
/// with no id it is never named as the one that says it is so.
pub(crate) fn keyed_as_denied(statement: &Value) -> Cow<'_, Value> {
    if attribute(statement, "@negationInd") == Some("true") || !denied(statement) {
        return Cow::Borrowed(statement);
    }
    let mut negated = statement.clone();
    if let Some(members) = negated.as_object_mut() {
        members.insert("@negationInd".to_owned(), Value::from("true"));
    }
    Cow::Owned(negated)
}

/// A coded element with a `qualifier`, which says something narrower than its code and its `displayName`: as
/// `coded-part` has it, neither is carried, the `originalText` alone is, and the element is reported. Where the
/// qualifier says it is absent, nothing of it is, so that it never reads as present.
fn qualified(element: &Value, ctx: &Ctx) -> Coded {
    let held = display(element)
        .or_else(|| attribute(element, "@code").map(str::to_owned))
        .unwrap_or_else(|| "qualifier".to_owned());
    Coded {
        words: written(element, ctx).filter(|_| !says_absent(element)),
        unread: vec![("qualified-code", String::new(), held)],
        ..Coded::default()
    }
}

pub(crate) fn coded_element(element: &Value, ctx: &Ctx) -> Coded {
    if member(element, "qualifier").is_some() {
        return qualified(element, ctx);
    }
    let mut said = Coded::default();
    let flavor = attribute(element, "@nullFlavor");
    said.words = written(element, ctx)
        .or_else(|| display(element))
        .or_else(|| {
            flavor?;
            items(member(element, "translation"))
                .iter()
                .find_map(|one| written(one, ctx).or_else(|| display(one)))
        });
    let mut reason = flavor.and_then(|flavor| {
        let listed = ctx.codes.mapped(NULL_FLAVORS, &code_key(flavor));
        if listed.is_none() {
            let held = flavor.to_owned();
            said.unread
                .push(("null-flavor", "/@nullFlavor".to_owned(), held));
        }
        listed.map(str::to_owned)
    });
    let translations = items(member(element, "translation"))
        .iter()
        .enumerate()
        .map(|(at, translation)| (format!("/translation/{at}"), translation));
    for (step, coding) in std::iter::once((String::new(), element)).chain(translations) {
        let code = attribute(coding, "@code");
        let system = attribute(coding, "@codeSystem");
        match system
            .zip(code)
            .and_then(|(system, code)| read(ctx.codes, system, code))
        {
            Some(Read::Carried(term, is_iri)) => {
                said.codes.push((term, is_iri));
                let typed = system
                    .and_then(|system| system_read(ctx.codes, system))
                    .zip(code);
                if let Some(((_, uri), code)) = typed {
                    said.typed.push(term::typed(code.trim_matches(SPACE), uri));
                }
            }
            Some(Read::AbsentReason(listed)) => reason = reason.or(Some(listed)),
            Some(Read::NotListed(code)) => {
                said.unread
                    .push(("absent-reason", format!("{step}/@code"), code));
            }
            None => {
                if let Some(stated) = system.or(code) {
                    said.unread.push(("code", step, stated.to_owned()));
                }
            }
        }
    }
    if said.codes.is_empty() {
        if said.words.is_none() {
            said.absent = reason;
        } else if let Some(flavor) = flavor.filter(|flavor| !outside_the_list(flavor)) {
            let held = flavor.to_owned();
            said.unread
                .push(("beside-null-flavor", "/@nullFlavor".to_owned(), held));
        }
    }
    said
}
