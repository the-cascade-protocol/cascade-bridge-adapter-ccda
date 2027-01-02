//! A coded element of an observation that says how or where it was made: its words and its codes.

use crate::coded::{
    code_key, codings, is_name, is_stated_code, key_in, read, system_key, system_read, words_of,
    Read, OBSERVATION_INTERPRETATION, SNOMED_CT,
};
use crate::detail::PROBLEM;
use crate::entry::{each, has_template, said};
use crate::naming::attribute;
use crate::narrative::{is_visible, on_one_line, referenced};
use crate::statement::{listed, Codes};
use crate::{NULL_FLAVORS, SPACE};
use cascade_convert::rules::{items, member};
use cascade_convert::term::{self, Term};
use cascade_convert::{Ctx, Make, Out, Params, Rule};
use serde_json::Value;
use std::borrow::Cow;
use std::collections::HashMap;
use std::sync::LazyLock;

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "coded-part" => CodedPart::make,
        "flag-words" => FlagWords::make,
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

/// The `originalText` of a coding, referenced or written.
fn original_text(coding: &Value, ctx: &Ctx) -> Option<String> {
    let originals = items(member(coding, "originalText"));
    originals
        .iter()
        .find_map(|original| referenced(original, ctx).map(on_one_line))
        .or_else(|| {
            originals
                .iter()
                .find_map(|original| said(original).next().map(str::to_owned))
        })
}

/// The `originalText` of a coding that names something.
pub(crate) fn written(coding: &Value, ctx: &Ctx) -> Option<String> {
    original_text(coding, ctx).filter(|words| is_name(words))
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

/// HL7's ObservationInterpretation: each code and its name.
static FLAGS: LazyLock<HashMap<&str, &str>> = LazyLock::new(|| {
    include_str!("observation-interpretations.tsv")
        .lines()
        .filter(|line| !line.starts_with('#'))
        .filter_map(|line| line.split_once('\t'))
        .collect()
});

/// The flag of HL7's a coding states, as its code and its name.
fn flag(coding: &Value) -> Option<(&'static str, &'static str)> {
    attribute(coding, "@codeSystem")
        .filter(|system| system_key(system) == OBSERVATION_INTERPRETATION)?;
    FLAGS
        .get_key_value(attribute(coding, "@code")?.trim_matches(SPACE))
        .map(|(code, name)| (*code, *name))
}

/// **flag-words.** The words a source gives for each of a result's flags, its `interpretationCode`s,
/// written as the row's predicate and never read as a code.
///
/// A flag's words are its `originalText`, referenced or written: CDA's "text or phrase used as the
/// basis for the coding"; and its `displayName`: "a name or title for the code, under which the
/// sending system shows the code value to its users"; and each translation's. All are written, so
/// that none is lost in silence, each once. Left out are words that only repeat a flag of the
/// statement: its code, or HL7's name for it, in any letter case and white space. C-CDA on FHIR says
/// that a `displayName` "represents one of the display strings defined for that code by the code
/// system"; one that is not is the source's own words. A word such as "Trace" or "Not present",
/// which names nothing elsewhere, says something of a result, and is written.
struct FlagWords {
    predicate: String,
}

impl FlagWords {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(FlagWords {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for FlagWords {
    reads!(
        "originalText",
        "@displayName",
        "translation/originalText",
        "translation/@displayName"
    );

    fn apply<'t>(&'t self, list: &Value, at: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let codings: Vec<&Value> = listed(list, at)
            .into_iter()
            .flat_map(|(_, element)| {
                std::iter::once(element).chain(items(member(element, "translation")))
            })
            .collect();
        let mut known: Vec<String> = codings
            .iter()
            .filter_map(|coding| flag(coding))
            .flat_map(|(code, name)| [code.to_owned(), name.to_owned()])
            .collect();
        for coding in codings {
            let label = attribute(coding, "@displayName").map(str::to_owned);
            for words in [original_text(coding, ctx), label].into_iter().flatten() {
                let words = on_one_line(&words);
                if !is_visible(&words) || known.iter().any(|one| one.eq_ignore_ascii_case(&words)) {
                    continue;
                }
                out.write(&self.predicate, term::text(words.clone()));
                known.push(words);
            }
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

/// The values of SNOMED CT's Finding context that say a finding is absent: Known absent, and
/// Definitely not present, a kind of it. Probably not present (410593006) is as much a kind of
/// Known possible, so it is not one (International 20260701, each code's parents).
///
/// HL7's TermInfo guide for SNOMED CT in HL7 version 3, 2.2.10: "Assertions of negative Observations
/// (e.g. absence of a specified finding) SHOULD be represented, as part of the SNOMED CT expression
/// in the Observation.value attribute, by including the appropriate explicit 408729009 | Finding
/// context |", as in `finding : 408729009 | Finding context | = 410516002 | Known absent |`.
const ABSENT: [&str; 2] = ["410516002", "410594000"];
const PROBABLY_NOT: [&str; 1] = ["410593006"];
const FINDING_CONTEXT: &str = "408729009";
/// The other two attributes of a finding's context, each with the value that SNOMED CT's own absent
/// findings have, as 161922009 No cough does: Current or specified, and Subject of record. Any
/// other value says another time, or another person.
const TEMPORAL_CONTEXT: (&str, &str) = ("408731000", "410512000");
const SUBJECT_CONTEXT: (&str, &str) = ("408732007", "410604004");
const FINDING_SITE: &str = "363698007";

/// What a `qualifier` says of the finding its element codes.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Qualifies {
    /// That it is absent.
    Absent,
    /// That it is probably not present, so may be.
    ProbablyNot,
    /// Another context of it: present, possible, or not known.
    Otherwise,
    /// Where it is.
    Site,
    /// Something else, which the finding with no qualifier is broader than.
    Narrower,
    Nothing,
}

/// Whether a `qualifier`'s name is this SNOMED CT code.
fn is_named(qualifier: &Value, code: &str) -> bool {
    each(qualifier, "name").any(|(_, name)| key_in(name, SNOMED_CT).as_deref() == Some(code))
}

/// SNOMED CT's Causative agent, by which a finding such as Allergy to substance names the substance.
const CAUSATIVE_AGENT: &str = "246075003";

/// Whether a `qualifier` names what causes the finding.
pub(crate) fn is_agent(qualifier: &Value) -> bool {
    is_named(qualifier, CAUSATIVE_AGENT)
}

/// Whether a `qualifier` names a finding site. HL7's CCD writes the name with no codeSystem.
pub(crate) fn is_site(qualifier: &Value) -> bool {
    is_named(qualifier, FINDING_SITE)
        || each(qualifier, "name").any(|(_, name)| {
            attribute(name, "@codeSystem").is_none()
                && attribute(name, "@code") == Some(FINDING_SITE)
        })
}

fn qualifies(qualifier: &Value) -> Qualifies {
    let values = items(member(qualifier, "value"));
    if values.is_empty() && member(qualifier, "name").is_none() {
        return Qualifies::Nothing;
    }
    // Every SNOMED CT code of every value is one of these, and none is itself qualified or inverted.
    let holds = |codes: &[&str]| {
        attribute(qualifier, "@inverted") != Some("true")
            && !values.is_empty()
            && values.iter().all(|value| {
                let keys: Vec<String> = codings(value)
                    .into_iter()
                    .filter_map(|coding| key_in(coding, SNOMED_CT))
                    .collect();
                member(value, "qualifier").is_none()
                    && !keys.is_empty()
                    && keys.iter().all(|key| codes.contains(&key.as_str()))
            })
    };
    let is = |(name, value): (&str, &str)| is_named(qualifier, name) && holds(&[value]);
    if is_named(qualifier, FINDING_CONTEXT) {
        if holds(&ABSENT) {
            Qualifies::Absent
        } else if holds(&PROBABLY_NOT) {
            Qualifies::ProbablyNot
        } else {
            Qualifies::Otherwise
        }
    } else if is_site(qualifier) {
        Qualifies::Site
    } else if is(TEMPORAL_CONTEXT) || is(SUBJECT_CONTEXT) {
        Qualifies::Nothing
    } else {
        Qualifies::Narrower
    }
}

fn all_qualify(element: &Value) -> impl Iterator<Item = Qualifies> + '_ {
    items(member(element, "qualifier")).iter().map(qualifies)
}

/// Whether a qualifier of a coded element says what it codes is absent, and none says otherwise.
pub(crate) fn says_absent(element: &Value) -> bool {
    all_qualify(element).any(|one| one == Qualifies::Absent)
        && all_qualify(element).all(|one| one != Qualifies::Otherwise)
}

/// Whether a qualifier of a coded element says what it codes is absent, or probably is, and none says
/// otherwise. A reason, a form or a relative's condition has no place for the doubt, so one of these
/// is not written, and is reported.
pub(crate) fn says_not_present(element: &Value) -> bool {
    all_qualify(element).any(|one| matches!(one, Qualifies::Absent | Qualifies::ProbablyNot))
        && all_qualify(element).all(|one| one != Qualifies::Otherwise)
}

/// Whether one `qualifier` says what its element codes is absent.
pub(crate) fn is_absent(qualifier: &Value) -> bool {
    qualifies(qualifier) == Qualifies::Absent
}

/// What a report of a `qualifier` holds: the display, else the code, of its value, else of its name.
pub(crate) fn held_of(qualifier: &Value) -> Option<&str> {
    ["value", "name"].into_iter().find_map(|name| {
        each(qualifier, name).find_map(|(_, held)| {
            attribute(held, "@displayName").or_else(|| attribute(held, "@code"))
        })
    })
}

/// Whether a coded element names something, in a code or in words.
fn names(element: &Value) -> bool {
    codings(element).into_iter().any(is_stated_code)
        || member(element, "originalText").is_some()
        || words_of(element, None).into_iter().any(is_name)
}

/// Whether a statement's `negationInd` is `true`.
pub(crate) fn negated(statement: &Value) -> bool {
    attribute(statement, "@negationInd") == Some("true")
}

/// Whether the qualifiers of a statement's `value` say that what it names is not so. The templates
/// give an observation one value; of several, every one that names something is absent. Where a
/// qualifier says otherwise, or narrows what is absent to less than the record would say, it does
/// not: a problem's site alone is carried. A participant's code is not read: CDA says of a negated
/// observation that "the participations are not negated", and nothing says what a qualifier of one denies.
pub(crate) fn denied_by_qualifier(statement: &Value) -> bool {
    let values = items(member(statement, "value"));
    let sited = has_template(statement, PROBLEM);
    values.iter().any(says_absent)
        && values.iter().all(|one| says_absent(one) || !names(one))
        && values.iter().flat_map(all_qualify).all(|one| match one {
            Qualifies::Absent | Qualifies::Nothing => true,
            Qualifies::Site => sited,
            Qualifies::ProbablyNot | Qualifies::Otherwise | Qualifies::Narrower => false,
        })
}

/// A statement that a qualifier of its value alone denies is reported at the value, holding what the
/// qualifier says: C-CDA R2.1 says of a problem's value that its qualifiers "cannot negate it", and HL7's
/// guide to SNOMED CT in version 3 that an absent finding is written by one.
pub(crate) fn report_denied_by_qualifier(statement: &Value, out: &mut Out) {
    if negated(statement) || !denied_by_qualifier(statement) {
        return;
    }
    let absent = each(statement, "value").find_map(|(step, value)| {
        each(value, "qualifier")
            .find(|(_, qualifier)| is_absent(qualifier))
            .map(|(_, qualifier)| (step, qualifier))
    });
    if let Some((step, qualifier)) = absent {
        let held = held_of(qualifier).map(term::text);
        out.refuse(out.gap("by-qualifier"), &step, held);
    }
}

/// Whether a statement says that what it names is not so: its `negationInd` is `true`, or its
/// qualifiers say it is absent.
pub(crate) fn denied(statement: &Value) -> bool {
    negated(statement) || denied_by_qualifier(statement)
}

/// A statement as its key reads it: one a qualifier denies is keyed as a negated one is, so that
/// with no id it is never named as the one that says it is so.
pub(crate) fn keyed_as_denied(statement: &Value) -> Cow<'_, Value> {
    if negated(statement) || !denied_by_qualifier(statement) {
        return Cow::Borrowed(statement);
    }
    let mut keyed = statement.clone();
    if let Some(members) = keyed.as_object_mut() {
        members.insert("@negationInd".to_owned(), Value::from("true"));
    }
    Cow::Owned(keyed)
}

/// A coded element with a `qualifier`, which says something narrower than its code and its `displayName`: as
/// `coded-part` has it, neither is carried, the `originalText` alone is, and the element is reported. Where the
/// qualifier says it is absent, or probably is, nothing of it is, so that it never reads as present.
fn qualified(element: &Value, ctx: &Ctx) -> Coded {
    let held = display(element)
        .or_else(|| attribute(element, "@code").map(str::to_owned))
        .unwrap_or_else(|| "qualifier".to_owned());
    Coded {
        words: written(element, ctx).filter(|_| !says_not_present(element)),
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
