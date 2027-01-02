//! The rules the statements of a section share: the patient a statement is about, its codes, its
//! name, its times and its section's category.

use crate::absent::write_absent;
use crate::coded::{code_key, is_name, key_in, read, system_key, system_read, Read, SNOMED_CT};
use crate::dosage::{self, DOSAGE};
use crate::entry::{along, descendants, each, is_concern, said, Statements};
use crate::naming::attribute;
use crate::narrative::{on_one_line, referenced};
use crate::part::negated;
use crate::time::{end_by_width, read_time, write_earliest};
use crate::{codes_of, NULL_FLAVORS, SPACE};
use cascade_convert::rules::{items, member, read_decimal};
use cascade_convert::term::{self, Term};
use cascade_convert::{CodeSystems, Ctx, Make, Object, Out, Params, Rule, Subject};
use serde_json::Value;

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "patient" => Patient::make,
        "how-named" => HowNamed::make,
        "negated-around" => NegatedAround::make,
        "beside-records" => BesideRecords::make,
        "references-reading-nothing" => ReferencesReadingNothing::make,
        "codes" => Codes::make,
        "coded-name" => CodedName::make,
        "codes-among" => CodesAmong::make,
        "first-mapped" => FirstMapped::make,
        "codes-not-mapped" => CodesNotMapped::make,
        "first-passage" => FirstPassage::make,
        "first-time" => FirstTime::make,
        "workflow-status" => WorkflowStatus::make,
        "planned" => TrueInMood::planned,
        "do-not-perform" => TrueInMood::do_not_perform,
        "stated-absent" => TrueInMood::stated_absent,
        "planned-end" => PlannedTimes::end,
        "time-not-to-be-done" => PlannedTimes::not_to_be_done,
        "recorded-date" => RecordedDate::make,
        "first-said" => FirstSaid::make,
        "members" => Members::make,
        "first-code-in" => FirstCodeIn::make,
        "codes-in" => FirstCodeIn::make_every,
        "first-quantity" => FirstQuantity::make,
        "section-category" => SectionCategory::make,
        _ => return None,
    })
}

/// **patient.** The record of the patient the document is about, where it is about one and no
/// more: with two, which one a statement is about is not stated.
struct Patient {
    predicate: String,
}

impl Patient {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(Patient {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for Patient {
    fn apply<'t>(&'t self, _: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let patient = ctx
            .index
            .kept::<Statements>()
            .and_then(|statements| statements.patient.as_deref());
        if let Some(patient) = patient {
            out.write(&self.predicate, term::iri(patient));
        }
    }
}

/// **negated-around.** A `negationInd` of `true` on the act that holds a statement, or on a
/// relationship between the two, is reported there. No sentence of CDA or C-CDA says what it
/// denies of the statement, which is read as if it had none.
struct NegatedAround {
    gap: String,
}

impl NegatedAround {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(NegatedAround { gap: row.gap()? }))
    }
}

impl Rule for NegatedAround {
    fn reads(&self) -> cascade_convert::Reads<'_> {
        cascade_convert::Reads::Nothing
    }

    fn apply<'t>(&'t self, _: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let step = &ctx.record.step;
        let act = ctx
            .index
            .kept::<Statements>()
            .and_then(|statements| statements.around.get(step))
            .and_then(|around| around.act.as_deref());
        let Some(below) = act.and_then(|act| step.strip_prefix(act)) else {
            return;
        };
        let ends = below.match_indices('/').map(|(at, _)| at);
        for end in ends {
            let place = &step[..step.len() - below.len() + end];
            let negated = ctx
                .record
                .envelope
                .pointer(place)
                .is_some_and(|around| attribute(around, "@negationInd") == Some("true"));
            if negated {
                out.refuse_beside(
                    &self.gap,
                    &format!("{place}/@negationInd"),
                    Some(term::text("true")),
                );
            }
        }
    }
}

/// **how-named.** What a record's name does not say of it, reported at the record.
///
/// A record whose id is another's of the document with other content is named by the document:
/// the source broke its own id. It is reported, holding the id. Else a record of a document
/// that does not state the custodian's scope and the scope of one patient is named by the
/// document, and is reported, holding its kind.
///
/// A record that is no patient, in a document about no patient or about several, is about a
/// patient the document does not state: it is reported, holding how many patients there are.
struct HowNamed;

impl HowNamed {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&["id-repeated", "scope", "patient"])?;
        Ok(Box::new(HowNamed))
    }
}

impl Rule for HowNamed {
    fn apply<'t>(&'t self, _: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let Some(statements) = ctx.index.kept::<Statements>() else {
            return;
        };
        let Some(named) = statements.named.get(&ctx.record.step) else {
            return;
        };
        if let Some(id) = &named.repeated {
            out.refuse(out.gap("id-repeated"), "", Some(term::text(id.as_str())));
        } else if !statements.in_scope {
            out.refuse(out.gap("scope"), "", Some(term::text(named.kind.as_str())));
        }
        if named.kind != "Patient" && statements.patients != 1 {
            out.refuse(
                out.gap("patient"),
                "",
                Some(term::typed(
                    statements.patients.to_string(),
                    "http://www.w3.org/2001/XMLSchema#integer",
                )),
            );
        }
    }
}

/// **beside-records.** What a document says that no record carries, of its header and of its
/// sections' text, as `section::read` finds it: reported once, by the document's first record,
/// each at its own place from the document element.
struct BesideRecords;

impl BesideRecords {
    fn make(_: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(BesideRecords))
    }
}

impl Rule for BesideRecords {
    fn apply<'t>(&'t self, _: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let Some(statements) = ctx.index.kept::<Statements>() else {
            return;
        };
        if statements.first.as_deref() != Some(ctx.record.step.as_str()) {
            return;
        }
        for beside in &statements.beside {
            out.refuse_beside(
                out.gap(beside.gap),
                &beside.at,
                beside.holding.as_deref().map(term::text),
            );
        }
    }
}

/// **references-reading-nothing.** A reference anywhere in a statement's entry through which
/// nothing is read, one that names no element of the narrative or an element holding no
/// visible character, is reported at the entry, holding the reference as written. An entry
/// reports each once, from the first of its statements that is a record.
struct ReferencesReadingNothing {
    gap: String,
}

impl ReferencesReadingNothing {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(ReferencesReadingNothing { gap: row.gap()? }))
    }
}

impl Rule for ReferencesReadingNothing {
    fn reads(&self) -> cascade_convert::Reads<'_> {
        cascade_convert::Reads::Nothing
    }

    fn apply<'t>(&'t self, _: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let around = ctx
            .index
            .kept::<Statements>()
            .and_then(|statements| statements.around.get(&ctx.record.step))
            .filter(|around| around.first_of_entry);
        let (Some(around), Some(anchors)) = (around, ctx.index.kept::<crate::narrative::Anchors>())
        else {
            return;
        };
        let Some(entry) = ctx.record.envelope.pointer(&around.entry) else {
            return;
        };
        let mut written: Vec<&str> = descendants("entry", entry)
            .into_iter()
            .filter(|(name, _)| *name == "reference")
            .filter_map(|(_, reference)| attribute(reference, "@value"))
            .collect();
        written.sort_unstable();
        written.dedup();
        for reference in written {
            if anchors.passage(reference).is_none() {
                out.refuse_beside(&self.gap, &around.entry, Some(term::text(reference)));
            }
        }
    }
}

/// The elements of a list a row's path gives, each with its step from the statement.
pub(crate) fn listed<'v>(list: &'v Value, pointer: &str) -> Vec<(String, &'v Value)> {
    // One element, as a row whose path walks to each gives it, stands where its pointer says.
    if list.is_object() {
        return vec![(pointer.to_owned(), list)];
    }
    items(Some(list))
        .iter()
        .enumerate()
        .map(|(at, element)| (format!("{pointer}/{at}"), element))
        .collect()
}

/// **codes.** Every code of a statement's coded elements and their translations: its `value`
/// elements, else the elements at the row's `of`.
///
/// A code read as an IRI is the row's predicate; one typed by its system is the row's `other`.
/// Where the row's `only` lists code systems by their OIDs, a code of any other system is the
/// row's `other`, typed by its system.
/// A code or a code system written with no code that is read, a code with no system, a system
/// with no code or a system that is neither listed nor an OID, is reported at the statement,
/// holding the system, else the code.
///
/// A reason the value is absent, a code of a system that says why or a `nullFlavor` of a value,
/// is why the predicate has no value where no code is carried, and beside a code is dropped. A
/// code of such a system that no list holds is reported at the code where no code is carried,
/// and a nullFlavor that is no NullFlavor code at the statement.
pub(crate) struct Codes {
    predicate: String,
    other: String,
    only: Vec<String>,
}

impl Codes {
    /// The rule that writes a code read as an IRI as `predicate` and any other as `other`.
    pub(crate) fn new(predicate: String, other: String) -> Codes {
        Codes {
            predicate,
            other,
            only: Vec::new(),
        }
    }

    pub(crate) fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(Codes {
            other: row
                .optional_iri("other")
                .ok_or("codes: the row names no `other`")?,
            only: row
                .optional("only")
                .map(|only| only.split(' ').map(str::to_owned).collect())
                .unwrap_or_default(),
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for Codes {
    reads!(
        "@code",
        "@codeSystem",
        "@nullFlavor",
        "translation/@code",
        "translation/@codeSystem"
    );

    fn apply<'t>(&'t self, list: &Value, at: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let mut carried = false;
        let mut reasons: Vec<String> = Vec::new();
        let mut not_listed: Vec<(String, String)> = Vec::new();
        for (value_step, value) in listed(list, at) {
            if let Some(flavor) = attribute(value, "@nullFlavor") {
                match ctx.codes.mapped(NULL_FLAVORS, &code_key(flavor)) {
                    Some(reason) => reasons.push(reason.to_owned()),
                    None => out.refuse(out.gap("null-flavor"), "", Some(term::text(flavor))),
                }
            }
            let translations = items(member(value, "translation"))
                .iter()
                .enumerate()
                .map(|(at, translation)| (format!("{value_step}/translation/{at}"), translation));
            for (step, coding) in std::iter::once((value_step.clone(), value)).chain(translations) {
                let code = attribute(coding, "@code");
                let system = attribute(coding, "@codeSystem");
                let read = match (system, code) {
                    (Some(system), Some(code)) => read(ctx.codes, system, code),
                    _ => None,
                };
                match read {
                    Some(Read::Carried(term, is_iri)) => {
                        carried = true;
                        let key = system.map(system_key).unwrap_or_default();
                        let typed = system
                            .and_then(|system| system_read(ctx.codes, system))
                            .zip(code);
                        if !is_iri {
                            out.write(&self.other, term);
                        } else if self.only.is_empty() || self.only.contains(&key) {
                            out.write(&self.predicate, term);
                        } else if let Some(((_, uri), code)) = typed {
                            out.write(&self.other, term::typed(code.trim_matches(SPACE), uri));
                        }
                    }
                    Some(Read::AbsentReason(reason)) => reasons.push(reason),
                    Some(Read::NotListed(code)) => not_listed.push((format!("{step}/@code"), code)),
                    None => {
                        if let Some(stated) = system.or(code) {
                            out.refuse(out.gap("code"), "", Some(term::text(stated)));
                        }
                    }
                }
            }
        }
        if carried {
            return;
        }
        for reason in reasons {
            write_absent(&self.predicate, &reason, out);
        }
        for (at, code) in not_listed {
            out.refuse(out.gap("absent-reason"), &at, Some(term::text(code)));
        }
    }
}

/// The things a row's path gives: a list's items, or the one thing.
fn each_of(given: &Value) -> Vec<&Value> {
    match given {
        Value::Array(items) => items.iter().collect(),
        one => vec![one],
    }
}

/// A path a rule makes from what its row gives it, kept as long as the adapter is: what a rule
/// reads it says by paths it lends.
fn kept(path: String) -> &'static str {
    Box::leak(path.into_boxed_str())
}

/// **coded-name.** What a coded thing is called. The row's path gives the things that hold a
/// code, the statement itself where the row names no path. The row's `code` names the coded
/// element of each, `code` where the row names none, and the row's `name` an element of each
/// that names it in words, where the source has one. The row's `last` names an element of a
/// code that states the code another way, a `translation`, where what that is called is a name
/// too. Where the row says `under-null-flavor` as its `translations`, and nothing of a code but
/// a translation holds words that name it, those of a code with a `nullFlavor` are its name.
///
/// It is read in this order: the passage of the narrative the first `originalText` of a code
/// that reads one references, on one line; the first text written in a code's `originalText`;
/// the first text written in a `name`; the first `displayName` of a code; the first
/// `displayName` of a code's `last`.
pub(crate) struct CodedName {
    predicate: String,
    code: String,
    name: Option<String>,
    last: Option<String>,
    translated: bool,
    reads: Vec<&'static str>,
}

impl CodedName {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(CodedName::of(row)?))
    }

    pub(crate) fn of(row: &mut Params) -> Result<CodedName, String> {
        let code = row.optional("code").unwrap_or_else(|| "code".to_owned());
        let name = row.optional("name");
        let last = row.optional("last");
        let translated = row.optional("translations").as_deref() == Some("under-null-flavor");
        let mut reads = vec![
            kept(format!("{code}/originalText")),
            kept(format!("{code}/@displayName")),
        ];
        reads.extend(name.clone().map(kept));
        reads.extend(
            last.iter()
                .map(|last| kept(format!("{code}/{last}/@displayName"))),
        );
        Ok(CodedName {
            code,
            name,
            last,
            translated,
            reads,
            predicate: row.predicate()?,
        })
    }

    /// The first words that name something in a translation of a code with a `nullFlavor`, its
    /// `originalText` before its `displayName`, and where they stand.
    fn translation(
        &self,
        holders: &[&Value],
        listed: bool,
        at: &str,
        ctx: &Ctx,
    ) -> Option<(String, String)> {
        for (holder_at, holder) in holders.iter().enumerate() {
            for (code_at, code) in items(member(holder, &self.code)).iter().enumerate() {
                if attribute(code, "@nullFlavor").is_none() {
                    continue;
                }
                let held = if listed {
                    format!("{at}/{holder_at}")
                } else {
                    at.to_owned()
                };
                let translations = items(member(code, "translation"));
                for (translation_at, translation) in translations.iter().enumerate() {
                    let below = format!(
                        "{held}/{}/{code_at}/translation/{translation_at}",
                        self.code
                    );
                    if let Some((member, words)) = translation_words(translation, ctx) {
                        return Some((words, format!("{below}/{member}")));
                    }
                }
            }
        }
        None
    }

    /// What the things that hold a code are called, and, where a translation calls them so, where
    /// it stands.
    pub(crate) fn name_of(
        &self,
        holders: &Value,
        at: &str,
        ctx: &Ctx,
    ) -> Option<(String, Option<String>)> {
        let listed = holders.is_array();
        let holders = each_of(holders);
        let codes = || {
            holders
                .iter()
                .flat_map(|holder| items(member(holder, &self.code)))
        };
        let originals = || codes().flat_map(|code| items(member(code, "originalText")));
        let text = |element: &Value| said(element).next().map(str::to_owned);
        let display = |coded: &Value| attribute(coded, "@displayName").map(str::to_owned);
        let named = || {
            let name = self.name.as_deref()?;
            holders
                .iter()
                .flat_map(|holder| items(member(holder, name)))
                .find_map(text)
        };
        let name = originals()
            .find_map(|original| referenced(original, ctx))
            .map(on_one_line)
            .or_else(|| originals().find_map(text))
            .or_else(named)
            .or_else(|| codes().find_map(display))
            .or_else(|| {
                let last = self.last.as_deref()?;
                codes()
                    .flat_map(|code| items(member(code, last)))
                    .find_map(display)
            });
        let name = name.map(|name| (name, None));
        match name {
            Some((name, _)) if !self.translated || is_name(&name) => Some((name, None)),
            other if self.translated => self
                .translation(&holders, listed, at, ctx)
                .map(|(words, place)| (words, Some(place)))
                .or(other),
            other => other,
        }
    }
}

/// The words of a translation that name something, and the member that holds them.
pub(crate) fn translation_words(translation: &Value, ctx: &Ctx) -> Option<(&'static str, String)> {
    let originals = items(member(translation, "originalText"));
    originals
        .iter()
        .find_map(|original| referenced(original, ctx).map(on_one_line))
        .or_else(|| {
            originals
                .iter()
                .find_map(|original| said(original).next().map(str::to_owned))
        })
        .filter(|words| is_name(words))
        .map(|words| ("originalText", words))
        .or_else(|| {
            attribute(translation, "@displayName")
                .filter(|words| is_name(words))
                .map(|words| ("@displayName", words.to_owned()))
        })
}

impl Rule for CodedName {
    fn reads(&self) -> cascade_convert::Reads<'_> {
        cascade_convert::Reads::Members(&self.reads)
    }

    fn apply<'t>(&'t self, holders: &Value, at: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        if let Some((name, place)) = self.name_of(holders, at, ctx) {
            if let Some(place) = place {
                out.carried(&place);
            }
            out.write(&self.predicate, term::text(name));
        }
    }
}

/// **codes-among.** Each code of the coded elements the row's path gives, and of their
/// translations, that is read and is written in one of the code systems the row's `systems`
/// lists by their OIDs. A code in another system is reported at the statement, holding its
/// code system, and so is a code of blanks, as a code not carried.
///
/// Where the row names an `other`, a code read in a system that has no IRI form for its codes is
/// not reported: it is that predicate's, typed by its system.
struct CodesAmong {
    predicate: String,
    other: Option<String>,
    systems: Vec<String>,
}

impl CodesAmong {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&["code", "code-system"])?;
        Ok(Box::new(CodesAmong {
            systems: row
                .text("systems")?
                .split_whitespace()
                .map(str::to_owned)
                .collect(),
            other: row.optional_iri("other"),
            predicate: row.predicate()?,
        }))
    }
}

/// Where one coding of a coded element stands among the code systems a row lists.
pub(crate) enum Among {
    /// A code of a listed system, as its IRI.
    Listed(Term),
    /// A code in a system that has no IRI form for its codes, typed by the system.
    Other(Term),
    /// A code that is not carried: the name of the gap it is reported under, and what it holds,
    /// the code system.
    Not(&'static str, String),
}

/// What one coding is, among the code systems `systems` lists by their OIDs: none where it
/// states no code system or no code. A code in a system outside the list is `Other` where the
/// caller `takes_other` and the system has no IRI form for its codes.
pub(crate) fn sort_among(
    coding: &Value,
    systems: &[String],
    takes_other: bool,
    codes: &CodeSystems,
) -> Option<Among> {
    let (system, code) = (
        attribute(coding, "@codeSystem")?,
        attribute(coding, "@code")?,
    );
    let among = systems.contains(&system_key(system));
    let no_number = system_key(system) == SNOMED_CT
        && !code
            .trim_matches(SPACE)
            .bytes()
            .all(|byte| byte.is_ascii_digit());
    Some(match read(codes, system, code) {
        _ if no_number => Among::Not("code", system.to_owned()),
        Some(Read::Carried(term, _)) if among => Among::Listed(term),
        Some(Read::Carried(term, false)) if takes_other => Among::Other(term),
        _ if code_key(code).is_empty() => Among::Not("code", system.to_owned()),
        _ => Among::Not("code-system", system.to_owned()),
    })
}

impl Rule for CodesAmong {
    reads!(
        "@code",
        "@codeSystem",
        "translation/@code",
        "translation/@codeSystem"
    );

    fn apply<'t>(&'t self, coded: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let codings = items(Some(coded))
            .iter()
            .flat_map(|coded| std::iter::once(coded).chain(items(member(coded, "translation"))));
        for coding in codings {
            match sort_among(coding, &self.systems, self.other.is_some(), ctx.codes) {
                Some(Among::Listed(term)) => out.write(&self.predicate, term),
                Some(Among::Other(term)) => {
                    if let Some(other) = &self.other {
                        out.write(other, term);
                    }
                }
                Some(Among::Not(gap, system)) => {
                    out.refuse(out.gap(gap), "", Some(term::text(system)));
                }
                None => {}
            }
        }
    }
}

/// **first-mapped.** What the row's `map` reads a code as: the first it holds of the codes that
/// the coded elements at the row's path state in the row's `system`, a code system's OID.
struct FirstMapped {
    predicate: String,
    map: String,
    system: String,
}

impl FirstMapped {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(FirstMapped {
            map: row.text("map")?,
            system: row.text("system")?,
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for FirstMapped {
    reads!("@code", "@codeSystem");

    fn apply<'t>(&'t self, coded: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let read = items(Some(coded))
            .iter()
            .filter_map(|coded| key_in(coded, &self.system))
            .find_map(|key| ctx.codes.mapped(&self.map, &key));
        if let Some(read) = read {
            out.write(&self.predicate, term::text(read));
        }
    }
}

/// **codes-not-mapped.** A code of the coded elements at the row's path that is no code in the
/// row's `system` that one of the row's `maps` holds is reported at the code, holding it.
struct CodesNotMapped {
    gap: String,
    maps: Vec<String>,
    system: String,
}

impl CodesNotMapped {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(CodesNotMapped {
            maps: row
                .text("maps")?
                .split_whitespace()
                .map(str::to_owned)
                .collect(),
            system: row.text("system")?,
            gap: row.gap()?,
        }))
    }
}

impl Rule for CodesNotMapped {
    fn reads(&self) -> cascade_convert::Reads<'_> {
        cascade_convert::Reads::Nothing
    }

    fn apply<'t>(&'t self, coded: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        for (at, value) in items(Some(coded)).iter().enumerate() {
            let Some(code) = attribute(value, "@code") else {
                continue;
            };
            let held = key_in(value, &self.system).is_some_and(|key| {
                self.maps
                    .iter()
                    .any(|map| ctx.codes.is_listed(&codes_of(map), &key))
            });
            if !held {
                out.refuse(
                    &self.gap,
                    &format!("{pointer}/{at}/@code"),
                    Some(term::text(code)),
                );
            }
        }
    }
}

/// **first-passage.** Of the texts the row's path gives: the passage of the narrative the
/// first that reads one references, on one line; else the first text written in one.
///
/// A row that names a `node` writes the passage as the row's predicate of a node, linked from
/// the version by that predicate, instead of on the version: a node nested in the version is
/// told from the record's others by a key local to the record, and the converter names it by
/// its content.
struct FirstPassage {
    predicate: String,
    node: Option<String>,
}

impl FirstPassage {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(FirstPassage {
            node: row.optional_iri("node"),
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for FirstPassage {
    fn apply<'t>(&'t self, texts: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let texts = items(Some(texts));
        let text = texts
            .iter()
            .find_map(|text| referenced(text, ctx))
            .map(on_one_line)
            .or_else(|| {
                texts
                    .iter()
                    .find_map(|text| said(text).next().map(str::to_owned))
            });
        let Some(text) = text else { return };
        match &self.node {
            None => out.write(&self.predicate, term::text(text)),
            Some(link) => {
                // The one dosage a medication states, which the other rules of it write on too.
                let key = DOSAGE.to_owned();
                out.write_on(Subject::Version, link, Object::Node(key.clone()));
                out.write_on(Subject::Node(key), &self.predicate, term::text(text));
            }
        }
    }
}

/// **first-time.** One time of a statement's `effectiveTime` elements, read from the places the
/// row's `of` lists, in their order: `value`, the time's own; `low`; `high`. The first value
/// stated at those places that is a time gives the time, read as `time` reads one, and each
/// value stated there that is no time is reported at the value, holding it. Where no place
/// gives a time, a `nullFlavor` at one of those places that is a NullFlavor code is why the
/// time is absent. A nullFlavor there, or at a place the row's `also` lists, that is no such
/// code is reported at the statement.
///
/// Where the row says `moment`, the time is one moment of an event: each further time its places
/// give is reported at the value, under the `only-first` gap, and a `low` or a `high` that any
/// `effectiveTime` states makes the time known, so no `nullFlavor` is why it is absent.
///
/// Where the row lists `moods`, it writes only for a statement in one of them; where it lists
/// `not-moods`, for none in one of those. Where it names a
/// link as `node`, the time is a member of the medication's one dosage node, which the link
/// points at, and a nullFlavor gives no reason: the vocabulary names no dosage property as
/// absent, so the nullFlavor is left for the list of what is not carried.
///
/// Where the row says `unknown-only`, the one reason a time is absent is `UNK`: any other
/// nullFlavor at one of its places is reported, under the `end-null-flavor` gap. An end that
/// does not apply, or is not told, does not say there was one.
///
/// Where the row says `or-width`, and no place gives a time, an `effectiveTime` that states a low, a width and no high
/// gives the day it ends, as `end_by_width` derives it.
///
/// Where the row says `unless-negated`, a statement whose `negationInd` is `true` has no such time.
///
/// Where the row names an `or-status` beside its `moods` or `not-moods`, a statement with that status is read as one in
/// those moods.
///
/// Where the row names a place as `differing-from`, a value there that is the written value of
/// that place, in the same `effectiveTime`, is no time of this row: a high that repeats the low,
/// read as a time (`201402140900` and `20140214090000` are one moment), is no end. A second
/// `effectiveTime` is no other's low.
pub(crate) struct FirstTime {
    predicate: String,
    of: Vec<String>,
    also: Vec<String>,
    differing_from: Option<String>,
    moods: Option<String>,
    not_moods: Option<String>,
    or_status: Option<String>,
    unless_negated: bool,
    node: Option<String>,
    moment: bool,
    /// What the rule reads of a time: the value and the nullFlavor at each place of `of`, and
    /// the nullFlavor at each of `also`.
    reads: Vec<&'static str>,
    unknown_only: bool,
    or_width: bool,
}

impl FirstTime {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        let of: Vec<String> = row.text("of")?.split(' ').map(str::to_owned).collect();
        let also: Vec<String> = row
            .optional("also")
            .map(|also| also.split(' ').map(str::to_owned).collect())
            .unwrap_or_default();
        let differing_from = row.optional("differing-from");
        let moods = row.optional("moods");
        let not_moods = row.optional("not-moods");
        let or_status = row.optional("or-status");
        let unless_negated = row.optional("unless-negated").is_some();
        let node = row.optional_iri("node");
        let moment = row.optional("moment").is_some();
        let unknown_only = row.optional("unknown-only").is_some();
        let or_width = row.optional("or-width").is_some();
        let mut rule = FirstTime::new(row.predicate()?, of, also, differing_from)?;
        // A row for some moods says what it read where it applies, not for every statement.
        if moods.is_some() || not_moods.is_some() {
            rule.reads = Vec::new();
        }
        rule.moods = moods;
        rule.not_moods = not_moods;
        rule.or_status = or_status;
        rule.unless_negated = unless_negated;
        rule.node = node;
        rule.moment = moment;
        rule.unknown_only = unknown_only;
        rule.or_width = or_width;
        Ok(Box::new(rule))
    }

    /// The rule that reads the places `of` and `also` list, as a row's `with` gives them.
    pub(crate) fn new(
        predicate: String,
        of: Vec<String>,
        also: Vec<String>,
        differing_from: Option<String>,
    ) -> Result<FirstTime, String> {
        let mut reads = Vec::new();
        if let Some(place) = &differing_from {
            reads.push(match place.as_str() {
                "value" => "@value",
                "low" => "low/@value",
                "high" => "high/@value",
                other => return Err(format!("first-time reads value, low or high, not {other}")),
            });
        }
        for place in &of {
            reads.extend(match place.as_str() {
                "value" => ["@value", "@nullFlavor"],
                "low" => ["low/@value", "low/@nullFlavor"],
                "high" => ["high/@value", "high/@nullFlavor"],
                other => return Err(format!("first-time reads value, low or high, not {other}")),
            });
        }
        for place in &also {
            reads.push(match place.as_str() {
                "value" => "@nullFlavor",
                "low" => "low/@nullFlavor",
                "high" => "high/@nullFlavor",
                other => return Err(format!("first-time reads value, low or high, not {other}")),
            });
        }
        Ok(FirstTime {
            of,
            also,
            differing_from,
            moods: None,
            not_moods: None,
            or_status: None,
            unless_negated: false,
            node: None,
            moment: false,
            unknown_only: false,
            or_width: false,
            reads,
            predicate,
        })
    }

    /// The same rule, `UNK` the one reason its time is absent.
    pub(crate) fn unknown_only(mut self) -> FirstTime {
        self.unknown_only = true;
        self
    }
}

/// What `first-time` read of a statement's times.
pub(crate) struct Timed {
    /// The time read, and, where it was padded to the second, the text it was written as.
    pub(crate) time: Option<(Term, Option<String>)>,
    /// Why there is no time, where a nullFlavor says: the reason's IRI.
    pub(crate) reason: Option<String>,
}

impl Rule for FirstTime {
    fn reads(&self) -> cascade_convert::Reads<'_> {
        cascade_convert::Reads::Members(&self.reads)
    }

    fn apply<'t>(&'t self, times: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        if self.unless_negated && negated(ctx.record.resource) {
            return;
        }
        if self.moods.is_some() || self.not_moods.is_some() {
            let among = |listed: &Option<String>| {
                listed
                    .as_deref()
                    .map(|one| planned_by(one, self.or_status.as_deref(), ctx.record.resource))
            };
            if among(&self.moods) == Some(false) || among(&self.not_moods) == Some(true) {
                return;
            }
            out.carried("/@moodCode");
            self.carry(times, pointer, out);
        }
        let timed = self.read(times, pointer, ctx, out);
        match timed {
            Timed {
                time: Some((time, padded)),
                ..
            } if self.node.is_some() => {
                let link = self.node.as_deref().unwrap_or_default();
                dosage::write_time(link, &self.predicate, time, padded.as_deref(), out);
            }
            Timed {
                time: Some((time, padded)),
                ..
            } => {
                out.write(&self.predicate, time);
                if let Some(written) = padded {
                    cascade_convert::write::padded_time(&self.predicate, &written, out);
                }
            }
            Timed {
                reason: Some(reason),
                ..
            } if self.node.is_none() => write_absent(&self.predicate, &reason, out),
            _ => {}
        }
    }
}

impl FirstTime {
    /// Says it read each value at the row's places and, where it gives a reason, each nullFlavor.
    fn carry(&self, times: &Value, pointer: &str, out: &mut Out<'_, '_>) {
        let reasons = self.node.is_none();
        for (step, time) in listed(times, pointer) {
            for place in self.of.iter().chain(&self.also) {
                let elements = match place.as_str() {
                    "value" => vec![(String::new(), time)],
                    place => along(time, &[place]),
                };
                for (within, _) in elements {
                    if self.of.contains(place) {
                        out.carried(&format!("{step}{within}/@value"));
                    }
                    if reasons {
                        out.carried(&format!("{step}{within}/@nullFlavor"));
                    }
                }
            }
        }
    }

    /// The time the statement's `times` give, or why it has none, refusing each value that is no
    /// time and each nullFlavor that is no NullFlavor code.
    pub(crate) fn read(
        &self,
        times: &Value,
        pointer: &str,
        ctx: &Ctx,
        out: &mut Out<'_, '_>,
    ) -> Timed {
        let at = |place: &str| -> Vec<(usize, String, &Value)> {
            let times = listed(times, pointer).into_iter().enumerate();
            if place == "value" {
                return times.map(|(of, (step, time))| (of, step, time)).collect();
            }
            times
                .flat_map(|(of, (step, time))| {
                    along(time, &[place])
                        .into_iter()
                        .map(move |(within, held)| (of, format!("{step}{within}"), held))
                })
                .collect()
        };
        // What each `effectiveTime` states at the `differing-from` place, read as a time where it
        // is one, else as written: a second `effectiveTime` is no other's low.
        let repeated: Vec<(usize, Option<Term>, &str)> = self
            .differing_from
            .iter()
            .flat_map(|place| at(place))
            .filter_map(|(of, _, element)| {
                let written = attribute(element, "@value")?;
                Some((of, read_time(written).map(|(read, _)| read), written))
            })
            .collect();
        let mut time = None;
        for place in &self.of {
            for (of, step, element) in at(place) {
                let Some(written) = attribute(element, "@value").filter(|written| {
                    let own = read_time(written).map(|(read, _)| read);
                    !repeated.iter().any(|(from, term, text)| {
                        *from == of
                            && match (&own, term) {
                                (Some(own), Some(term)) => own == term,
                                _ => text == written,
                            }
                    })
                }) else {
                    continue;
                };
                match read_time(written) {
                    Some((read, padded)) => {
                        let other = time.as_ref().is_some_and(|(first, _)| *first != read);
                        if self.moment && other {
                            out.refuse(
                                out.gap("only-first"),
                                &format!("{step}/@value"),
                                Some(term::text(written)),
                            );
                        }
                        time = time.or(Some((read, padded.then(|| written.to_owned()))));
                    }
                    None => out.refuse(
                        out.gap("time-not-read"),
                        &format!("{step}/@value"),
                        Some(term::text(written)),
                    ),
                }
            }
        }
        if self.or_width && time.is_none() {
            let ends = listed(times, pointer)
                .into_iter()
                .find_map(|(step, time)| Some((step, end_by_width(time)?)));
            if let Some((step, end)) = ends {
                time = read_time(&end).map(|(read, _)| (read, None));
                out.carried(&format!("{step}/width/0/@value"));
                out.carried(&format!("{step}/width/0/@unit"));
            }
        }
        let mut reason = None;
        for (place, is_read) in self
            .of
            .iter()
            .map(|place| (place, true))
            .chain(self.also.iter().map(|place| (place, false)))
        {
            for (step, flavor) in at(place)
                .into_iter()
                .filter_map(|(_, step, element)| Some((step, attribute(element, "@nullFlavor")?)))
            {
                match ctx.codes.mapped(NULL_FLAVORS, &code_key(flavor)) {
                    Some(_) if self.unknown_only && code_key(flavor) != code_key("UNK") => out
                        .refuse(
                            out.gap("end-null-flavor"),
                            &format!("{step}/@nullFlavor"),
                            Some(term::text(flavor)),
                        ),
                    Some(listed) if is_read => reason = reason.or(Some(listed)),
                    Some(_) => {}
                    None => out.refuse(out.gap("null-flavor"), "", Some(term::text(flavor))),
                }
            }
        }
        let bounded = self.moment
            && ["low", "high"].into_iter().any(|place| {
                at(place)
                    .iter()
                    .any(|(_, _, end)| attribute(end, "@value").is_some())
            });
        Timed {
            reason: reason
                .filter(|_| time.is_none() && !bounded)
                .map(str::to_owned),
            time,
        }
    }
}

/// **workflow-status.** How far what a statement describes has got.
///
/// A statement in a mood the row lists as `planned-in` is a plan, and says no status: where a
/// plan stands is no status of an act done. What its `statusCode` says is reported there, holding
/// it. Its `negationInd` is `do-not-perform`'s to read.
///
/// Where the row names a status as `negated`, a statement whose `negationInd` is `true` has
/// that status, whatever its own says, in the moods the row lists as `negated-in`, in any
/// where it lists none. Else the status is the first `statusCode` the row's `map` reads, and a
/// status the map does not hold is reported at the status's code, holding it.
struct WorkflowStatus {
    predicate: String,
    gap: String,
    map: String,
    negated: Option<String>,
    negated_in: Option<String>,
    planned_in: Option<String>,
    /// What the rule reads of a statement: its status, and its negation and its mood where the
    /// row names them.
    reads: Vec<&'static str>,
}

/// Whether a mood is one of those a row lists, apart by spaces.
fn in_moods(listed: &str, mood: Option<&str>) -> bool {
    mood.is_some_and(|mood| listed.split_whitespace().any(|one| one == mood))
}

/// Whether a statement is in one of the moods a row lists, or has the `or-status` the row names: a
/// status by which an act in the mood of an event is planned.
fn planned_by(moods: &str, or_status: Option<&str>, statement: &Value) -> bool {
    in_moods(moods, attribute(statement, "@moodCode"))
        || or_status.is_some_and(|status| has_status(statement, status))
}

/// Whether a statement's `statusCode` is this code.
pub(crate) fn has_status(statement: &Value, status: &str) -> bool {
    along(statement, &["statusCode"])
        .into_iter()
        .any(|(_, one)| attribute(one, "@code").is_some_and(|code| code_key(code) == status))
}

impl WorkflowStatus {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        let negated = row.optional("negated");
        let negated_in = row.optional("negated-in");
        let planned_in = row.optional("planned-in");
        if planned_in.is_some() {
            row.reports(&["planned"])?;
        }
        let mut reads = vec!["statusCode/@code"];
        if negated.is_some() {
            reads.push("@negationInd");
        }
        if negated_in.is_some() || planned_in.is_some() {
            reads.push("@moodCode");
        }
        Ok(Box::new(WorkflowStatus {
            reads,
            negated,
            negated_in,
            planned_in,
            map: row.text("map")?,
            gap: row.gap()?,
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for WorkflowStatus {
    fn reads(&self) -> cascade_convert::Reads<'_> {
        cascade_convert::Reads::Members(&self.reads)
    }

    fn apply<'t>(&'t self, statement: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let mood = attribute(statement, "@moodCode");
        if self
            .planned_in
            .as_deref()
            .is_some_and(|planned| in_moods(planned, mood))
        {
            for (step, status) in along(statement, &["statusCode"]) {
                if let Some(code) = attribute(status, "@code") {
                    let held = Some(term::text(code));
                    out.refuse(out.gap("planned"), &format!("{step}/@code"), held);
                }
            }
            return;
        }
        let negated_here = self
            .negated_in
            .as_deref()
            .is_none_or(|listed| in_moods(listed, mood));
        if let Some(status) = self
            .negated
            .as_deref()
            .filter(|_| negated_here && negated(statement))
        {
            out.write(&self.predicate, term::text(status));
            return;
        }
        let mut read = None;
        for (step, status) in along(statement, &["statusCode"]) {
            let Some(code) = attribute(status, "@code") else {
                continue;
            };
            let key = code_key(code);
            read = read.or_else(|| ctx.codes.mapped(&self.map, &key));
            if !ctx.codes.is_listed(&codes_of(&self.map), &key) {
                out.refuse(&self.gap, &format!("{step}/@code"), Some(term::text(code)));
            }
        }
        if let Some(status) = read {
            out.write(&self.predicate, term::text(status));
        }
    }
}

const XSD_BOOLEAN: &str = "http://www.w3.org/2001/XMLSchema#boolean";

/// **planned.** `true` as an `xsd:boolean` where the statement is in a mood the row lists as
/// `moods` and its `negationInd` is not `true`: the source records the act as planned, not as
/// given or done.
///
/// **do-not-perform.** The same where the statement's `negationInd` is `true`: the source
/// asks that the act not be done. CDA says that a negation leaves the mood as it is, so what is
/// negated is the act intended. Any other `negationInd`, `false` among them, writes nothing.
///
/// **stated-absent.** The same, in any mood, where the statement's `negationInd` is `true`: the
/// source says what the statement names is absent.
///
/// Where the row names an `or-status` beside its moods, a statement with that status is read as one in them.
struct TrueInMood {
    predicate: String,
    moods: Option<String>,
    or_status: Option<String>,
    negated: bool,
}

impl TrueInMood {
    fn made(row: &mut Params, negated: bool) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(TrueInMood {
            moods: Some(row.text("moods")?),
            or_status: row.optional("or-status"),
            predicate: row.predicate()?,
            negated,
        }))
    }

    fn planned(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        TrueInMood::made(row, false)
    }

    fn do_not_perform(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        TrueInMood::made(row, true)
    }

    fn stated_absent(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(TrueInMood {
            predicate: row.predicate()?,
            moods: None,
            or_status: None,
            negated: true,
        }))
    }
}

impl Rule for TrueInMood {
    fn reads(&self) -> cascade_convert::Reads<'_> {
        cascade_convert::Reads::Members(match self.moods {
            None => &["@negationInd"],
            Some(_) => &["@moodCode", "@negationInd"],
        })
    }

    fn apply<'t>(&'t self, statement: &Value, _: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        if negated(statement) == self.negated
            && self
                .moods
                .as_deref()
                .is_none_or(|moods| planned_by(moods, self.or_status.as_deref(), statement))
        {
            write_true(&self.predicate, out);
        }
    }
}

/// `true`, as an `xsd:boolean`.
pub(crate) fn write_true<'t>(predicate: &'t str, out: &mut Out<'_, 't>) {
    out.write(predicate, term::typed("true", XSD_BOOLEAN));
}

/// **planned-end.** Each high that an `effectiveTime` of a statement in one of the row's
/// `moods` states is reported at its value: a plan's end is no time the pod holds.
///
/// **time-not-to-be-done.** Each value, low and high that an `effectiveTime` of one whose
/// `negationInd` is `true` states is reported so instead: it is no time the act is planned for.
///
/// Where the row names an `or-status` beside its moods, a statement with that status is read as one in them.
struct PlannedTimes {
    moods: String,
    or_status: Option<String>,
    gap: String,
    negated: bool,
}

impl PlannedTimes {
    fn made(row: &mut Params, negated: bool) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(PlannedTimes {
            moods: row.text("moods")?,
            or_status: row.optional("or-status"),
            gap: row.gap()?,
            negated,
        }))
    }

    fn end(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        PlannedTimes::made(row, false)
    }

    fn not_to_be_done(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        PlannedTimes::made(row, true)
    }
}

impl Rule for PlannedTimes {
    fn reads(&self) -> cascade_convert::Reads<'_> {
        cascade_convert::Reads::Members(&[])
    }

    fn apply<'t>(&'t self, statement: &Value, _: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        if !planned_by(&self.moods, self.or_status.as_deref(), statement)
            || negated(statement) != self.negated
        {
            return;
        }
        let places: &[&[&str]] = if self.negated {
            &[
                &["effectiveTime"],
                &["effectiveTime", "low"],
                &["effectiveTime", "high"],
            ]
        } else {
            &[&["effectiveTime", "high"]]
        };
        for (step, time) in places.iter().flat_map(|place| along(statement, place)) {
            if let Some(written) = attribute(time, "@value") {
                let at = format!("{step}/@value");
                out.carried(&at);
                out.refuse(&self.gap, &at, Some(term::text(written)));
            }
        }
    }
}

/// The templates of the concern acts of an allergy and of a problem.
pub(crate) const CONCERN_ACTS: [&str; 2] = [
    "2.16.840.1.113883.10.20.22.4.30",
    "2.16.840.1.113883.10.20.22.4.3",
];

/// **recorded-date.** When the source first recorded a statement: the earliest time that an
/// author of it states, as `earliest-time` takes one. A statement with no author of its own, in a
/// concern act, takes the earliest of the act's authors: C-CDA on FHIR's CF-allergies and
/// CF-problems, "it is recommended that those data be mapped".
///
/// Where the row says `moment`, the time is one moment of an event: each further time its places
/// give is reported at the value, under the `only-first` gap, and a `low` or a `high` that any
/// `effectiveTime` states makes the time known, so no `nullFlavor` is why it is absent.
///
/// Where the row lists `moods`, it writes only for a statement in one of them.
struct RecordedDate {
    predicate: String,
    moods: Option<String>,
}

impl RecordedDate {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(RecordedDate {
            moods: row.optional("moods"),
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for RecordedDate {
    fn reads(&self) -> cascade_convert::Reads<'_> {
        cascade_convert::Reads::Members(&[])
    }

    fn apply<'t>(&'t self, statement: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let mood = attribute(statement, "@moodCode");
        if self
            .moods
            .as_deref()
            .is_some_and(|moods| !in_moods(moods, mood))
        {
            return;
        }
        if !items(member(statement, "author")).is_empty() {
            let times = along(statement, &["author", "time"]);
            for (step, _) in &times {
                out.carried(&format!("{step}/@value"));
                out.carried(&format!("{step}/@nullFlavor"));
            }
            write_earliest(&self.predicate, &times, false, ctx, out);
            return;
        }
        let act_step = ctx
            .index
            .kept::<Statements>()
            .and_then(|statements| statements.around.get(&ctx.record.step))
            .and_then(|around| around.act.as_deref());
        let Some(act_step) = act_step else {
            return;
        };
        let Some(act) = ctx
            .record
            .envelope
            .pointer(act_step)
            .filter(|act| is_concern(act, &CONCERN_ACTS))
        else {
            return;
        };
        let times: Vec<(String, &Value)> = along(act, &["author", "time"])
            .into_iter()
            .map(|(step, time)| (format!("{act_step}{step}"), time))
            .collect();
        write_earliest(&self.predicate, &times, true, ctx, out);
    }
}

/// The clinical statements an organizer's `component` may hold, one of them.
const COMPONENT_STATEMENTS: [&str; 9] = [
    "act",
    "encounter",
    "observation",
    "observationMedia",
    "organizer",
    "procedure",
    "regionOfInterest",
    "substanceAdministration",
    "supply",
];

/// **members.** The record of the statement that each `component` of the row's path holds, where
/// it is a record. Where the row names a gap, each one that is no record is reported at its
/// place, holding its first template, else its `nullFlavor`.
struct Members {
    predicate: String,
    gap: Option<String>,
}

impl Members {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(Members {
            gap: row.gap().ok(),
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for Members {
    reads!(
        "act",
        "encounter",
        "observation",
        "observationMedia",
        "organizer",
        "procedure",
        "regionOfInterest",
        "substanceAdministration",
        "supply"
    );

    fn apply<'t>(&'t self, list: &Value, at: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let Some(statements) = ctx.index.kept::<Statements>() else {
            return;
        };
        let held = listed(list, at).into_iter().flat_map(|(step, component)| {
            COMPONENT_STATEMENTS
                .into_iter()
                .flat_map(move |name| each(component, name))
                .map(move |(within, held)| (format!("{step}{within}"), held))
        });
        for (step, held) in held {
            let place = format!("{}{step}", ctx.record.step);
            let record = statements.records.get(&place);
            match (record, &self.gap) {
                (Some(record), _) => out.write(&self.predicate, term::iri(record.as_str())),
                // A Specimen Collection Procedure says of the specimen, and is no member.
                (None, _) if statements.specimens.procedures.contains(&place) => {}
                (None, _) if statements.others.contains(&place) => {}
                (None, Some(gap)) => {
                    let holding = items(member(held, "templateId"))
                        .iter()
                        .find_map(|template| attribute(template, "@root"))
                        .or_else(|| attribute(held, "@nullFlavor"));
                    out.refuse(gap, &step, holding.map(term::text));
                }
                (None, None) => {}
            }
        }
    }
}

/// **first-said.** The first text of what the row's path gives that is more than white space:
/// the text written in an element, or an attribute's value.
struct FirstSaid {
    predicate: String,
}

impl FirstSaid {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(FirstSaid {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for FirstSaid {
    fn apply<'t>(&'t self, list: &Value, _: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let first = items(Some(list)).iter().find_map(|held| match held {
            Value::String(written) => {
                Some(written.as_str()).filter(|written| !written.trim_matches(SPACE).is_empty())
            }
            element => said(element).next(),
        });
        if let Some(first) = first {
            out.write(&self.predicate, term::text(first));
        }
    }
}

/// **first-code-in.** The first code in the row's `system`, a code system's OID, or in any of
/// several apart by spaces, of the coded elements at the row's `of`, else of their
/// translations. Every other code or code system they and their translations state is reported
/// at the statement, holding the system, else the code.
///
/// **codes-in.** The same, and every code in the system is carried, not the first alone.
struct FirstCodeIn {
    predicate: String,
    gap: String,
    systems: Vec<String>,
    every: bool,
}

/// The code systems a row names as `system`, apart by spaces, each as the key it is compared by.
fn systems_of(row: &mut Params) -> Result<Vec<String>, String> {
    Ok(row
        .text("system")?
        .split_whitespace()
        .map(system_key)
        .collect())
}

impl FirstCodeIn {
    fn make_every(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(FirstCodeIn {
            every: true,
            systems: systems_of(row)?,
            gap: row.gap()?,
            predicate: row.predicate()?,
        }))
    }

    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(FirstCodeIn {
            every: false,
            systems: systems_of(row)?,
            gap: row.gap()?,
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for FirstCodeIn {
    reads!(
        "@code",
        "@codeSystem",
        "translation/@code",
        "translation/@codeSystem"
    );

    fn apply<'t>(&'t self, list: &Value, at: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let coded = listed(list, at);
        let translations = coded
            .iter()
            .flat_map(|(_, code)| items(member(code, "translation")));
        let mut first = None;
        for coding in coded.iter().map(|(_, code)| *code).chain(translations) {
            let code = attribute(coding, "@code");
            let system = attribute(coding, "@codeSystem");
            let read = match (system, code) {
                (Some(system), Some(code)) if self.systems.contains(&system_key(system)) => {
                    read(ctx.codes, system, code)
                }
                _ => None,
            };
            match read {
                Some(Read::Carried(term, _)) if self.every => out.write(&self.predicate, term),
                Some(Read::Carried(term, _)) => first = first.or(Some(term)),
                _ => {
                    if let Some(stated) = system.or(code) {
                        out.refuse(&self.gap, "", Some(term::text(stated)));
                    }
                }
            }
        }
        if let Some(first) = first {
            out.write(&self.predicate, first);
        }
    }
}

/// **first-quantity.** The first amount at the row's `of` that states a value, as a quantity node
/// of the version under the row's predicate: its number as written and as a canonical decimal,
/// and its unit, a UCUM code and the unit's text, where it has one that is not blank. An amount
/// with no value, say one with a `nullFlavor`, states no quantity. A value that is no decimal, or
/// is beyond twenty digits either side of the point, is no quantity: it is reported at the
/// statement, holding it.
struct FirstQuantity {
    predicate: String,
    gap: String,
}

impl FirstQuantity {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(FirstQuantity {
            predicate: row.predicate()?,
            gap: row.gap()?,
        }))
    }
}

impl Rule for FirstQuantity {
    reads!("@value", "@unit");

    fn apply<'t>(&'t self, list: &Value, at: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let first = listed(list, at)
            .into_iter()
            .find_map(|(_, amount)| Some((attribute(amount, "@value")?, amount)));
        let Some((written, amount)) = first else {
            return;
        };
        let Some(decimal) = read_decimal(written) else {
            out.refuse(&self.gap, "", Some(term::text(written)));
            return;
        };
        let unit = attribute(amount, "@unit").filter(|unit| !unit.trim_matches(SPACE).is_empty());
        let node = "quantity";
        out.write_on(
            Subject::Version,
            &self.predicate,
            Object::Node(node.to_owned()),
        );
        let read = cascade_convert::write::Quantity {
            written,
            canonical: &decimal,
            comparator: None,
            ucum: unit.map(term::text),
            unit: unit.map(term::text),
        };
        cascade_convert::write::quantity(node, read, out);
    }
}

/// **section-category.** What the statement's section is, by each code the section states: the
/// category the row's `map` gives the code.
struct SectionCategory {
    predicate: String,
    map: String,
}

impl SectionCategory {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(SectionCategory {
            map: row.text("map")?,
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for SectionCategory {
    fn apply<'t>(&'t self, _: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let section = ctx
            .index
            .kept::<Statements>()
            .and_then(|statements| statements.around.get(&ctx.record.step))
            .and_then(|around| ctx.record.envelope.pointer(&around.section));
        for code in items(section.and_then(|section| member(section, "code"))) {
            let category = attribute(code, "@code")
                .and_then(|code| ctx.codes.mapped(&self.map, &code_key(code)));
            if let Some(category) = category {
                out.write(&self.predicate, term::text(category));
            }
        }
    }
}
