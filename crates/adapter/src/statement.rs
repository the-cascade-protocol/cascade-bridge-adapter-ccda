//! The rules the statements of a section share: the patient a statement is about, its codes, its
//! name, its times and its section's category.

use crate::entry::{along, said, Statements};
use crate::naming::attribute;
use crate::narrative::referenced;
use crate::patient::{system_key, write_absent, write_time, SPACE};
use crate::{codes_of, GAPS, NULL_FLAVORS, NULL_FLAVOR_CODES};
use cascade_convert::rules::{items, member};
use cascade_convert::term::{self, Term};
use cascade_convert::{CodeSystems, Ctx, Make, Out, Params, Rule};
use regex::Regex;
use serde_json::Value;
use std::sync::LazyLock;

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "patient" => Patient::make,
        "how-named" => HowNamed::make,
        "beside-records" => BesideRecords::make,
        "constant" => Constant::make,
        "references-reading-nothing" => ReferencesReadingNothing::make,
        "codes" => Codes::make,
        "coded-name" => CodedName::make,
        "first-time" => FirstTime::make,
        "refuted" => Refuted::make,
        "workflow-status" => WorkflowStatus::make,
        "first-attribute" => FirstAttribute::make,
        "first-said" => FirstSaid::make,
        "members" => Members::make,
        "first-code-in" => FirstCodeIn::make,
        "codes-in" => FirstCodeIn::make_every,
        "first-amount" => FirstAmount::make,
        "section-category" => SectionCategory::make,
        _ => return None,
    })
}

/// The code systems whose codes say why a value is absent: HL7's NullFlavor, and FHIR's
/// data-absent-reason.
const SAYING_WHY_ABSENT: [&str; 2] = ["2.16.840.1.113883.5.1008", "2.16.840.1.113883.4.642.4.1048"];

static OID: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[0-2](\.(0|[1-9][0-9]*))+$").expect("a regular expression"));
static STARTS_WITH_A_YEAR: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[0-9]{4}").expect("a regular expression"));

/// A code as the key a concept map holds it by: trimmed of the white space around it, in lower
/// case.
pub(crate) fn code_key(written: &str) -> String {
    written.trim_matches(SPACE).to_lowercase()
}

/// What a code written with a code system is read as.
pub(crate) enum Read {
    /// A code, as its IRI where its system has a stem for one, else typed by its system, and
    /// whether it is an IRI.
    Carried(Term, bool),
    /// A reason a value is absent that a list holds, as its IRI.
    AbsentReason(String),
    /// A code of a system that says why a value is absent, which no list holds, trimmed.
    NotListed(String),
}

/// A code system as written, where it is read: its key, and its URI.
pub(crate) fn system_read(codes: &CodeSystems, system: &str) -> Option<(String, String)> {
    let key = system_key(system);
    let unlisted = format!("urn:oid:{key}");
    let uri = codes.read(&unlisted)?.to_owned();
    (uri != unlisted || OID.is_match(&key)).then_some((key, uri))
}

/// Reads a code and the code system it is written with.
///
/// A code is read where, trimmed of white space, it is not empty and its system, trimmed, less
/// a `urn:oid:` before it and in lower case, is one the adapter lists or an OID: in the listed
/// system's URI, else in `urn:oid:` and the OID. A code of HL7's NullFlavor or FHIR's
/// data-absent-reason says why a value is absent, and is no code of what the value would be.
pub(crate) fn read(codes: &CodeSystems, system: &str, code: &str) -> Option<Read> {
    let (key, system) = system_read(codes, system)?;
    let code = code.trim_matches(SPACE);
    if code.is_empty() {
        return None;
    }
    let iri = codes.code_iri(&system, code);
    if SAYING_WHY_ABSENT.contains(&key.as_str()) {
        let stated = iri?;
        let listed = codes.is_listed(NULL_FLAVOR_CODES, &stated) || codes.is_absent_reason(&stated);
        return Some(if listed {
            Read::AbsentReason(stated)
        } else {
            Read::NotListed(code.to_owned())
        });
    }
    Some(match iri {
        Some(iri) => Read::Carried(term::iri(iri), true),
        None => Read::Carried(term::typed(code, system), false),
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
    fn make(_: &mut Params) -> Result<Box<dyn Rule>, String> {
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
            out.refuse(
                &format!("{GAPS}entryIdRepeated"),
                "",
                Some(term::text(id.as_str())),
            );
        } else if !statements.in_scope {
            out.refuse(
                &format!("{GAPS}namingScopeNotStated"),
                "",
                Some(term::text(named.kind.as_str())),
            );
        }
        if named.kind != "Patient" && statements.patients != 1 {
            out.refuse(
                &format!("{GAPS}patientOfStatementNotStated"),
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
                &format!("{GAPS}{}", beside.gap),
                &beside.at,
                beside.holding.as_deref().map(term::text),
            );
        }
    }
}

/// **constant.** The row's `value`, whatever the record states.
struct Constant {
    predicate: String,
    value: String,
}

impl Constant {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(Constant {
            value: row.text("value")?,
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for Constant {
    fn apply<'t>(&'t self, _: &Value, _: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        out.write(&self.predicate, term::text(self.value.as_str()));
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
    fn apply<'t>(&'t self, _: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        fn walk<'v>(name: &str, element: &'v Value, written: &mut Vec<&'v str>) {
            let Some(inside) = element.as_object() else {
                return;
            };
            if name == "reference" {
                written.extend(attribute(element, "@value"));
            }
            for (member, value) in inside {
                if !member.starts_with(['@', '#']) {
                    for child in items(Some(value)) {
                        walk(member, child, written);
                    }
                }
            }
        }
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
        let mut written = Vec::new();
        walk("entry", entry, &mut written);
        written.sort_unstable();
        written.dedup();
        for reference in written {
            if anchors.passage(reference).is_none() {
                out.refuse_beside(&self.gap, &around.entry, Some(term::text(reference)));
            }
        }
    }
}

/// The path a row's `of` names, from the statement: names of elements, a space between them.
fn path(row: &mut Params, or: &str) -> Vec<String> {
    let of = row.optional("of").unwrap_or_else(|| or.to_owned());
    of.split(' ').map(str::to_owned).collect()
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
struct Codes {
    predicate: String,
    other: String,
    of: Vec<String>,
    only: Vec<String>,
}

impl Codes {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(Codes {
            other: row
                .optional_iri("other")
                .ok_or("codes: the row names no `other`")?,
            of: path(row, "value"),
            only: row
                .optional("only")
                .map(|only| only.split(' ').map(str::to_owned).collect())
                .unwrap_or_default(),
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for Codes {
    fn apply<'t>(&'t self, statement: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let mut carried = false;
        let mut reasons: Vec<String> = Vec::new();
        let mut not_listed: Vec<(String, String)> = Vec::new();
        for (value_step, value) in along(statement, &self.of) {
            if let Some(flavor) = attribute(value, "@nullFlavor") {
                match ctx.codes.mapped(NULL_FLAVORS, &code_key(flavor)) {
                    Some(reason) => reasons.push(reason.to_owned()),
                    None => out.refuse(
                        &format!("{GAPS}nullFlavorNotListed"),
                        "",
                        Some(term::text(flavor)),
                    ),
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
                            out.refuse(
                                &format!("{GAPS}codeNotCarried"),
                                "",
                                Some(term::text(stated)),
                            );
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
            out.refuse(
                &format!("{GAPS}absentReasonNotCarried"),
                &at,
                Some(term::text(code)),
            );
        }
    }
}

/// **coded-name.** What a statement's coded value is called, read in this order: the passage
/// of the narrative the first value's `originalText` that reads one references, on one line;
/// the first text written in a value's `originalText`; the first value's `displayName`. The
/// values are its `value` elements, else the elements at the row's `of`.
struct CodedName {
    predicate: String,
    of: Vec<String>,
}

impl CodedName {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(CodedName {
            of: path(row, "value"),
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for CodedName {
    fn apply<'t>(&'t self, statement: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let values = along(statement, &self.of);
        let originals = || {
            values
                .iter()
                .flat_map(|(_, value)| items(member(value, "originalText")))
        };
        let name = originals()
            .find_map(|original| referenced(original, ctx))
            .map(crate::narrative::on_one_line)
            .or_else(|| originals().find_map(|original| said(original).next().map(str::to_owned)))
            .or_else(|| {
                values
                    .iter()
                    .find_map(|(_, value)| attribute(value, "@displayName").map(str::to_owned))
            });
        if let Some(name) = name {
            out.write(&self.predicate, term::text(name));
        }
    }
}

/// **first-time.** One time of a statement's `effectiveTime` elements, read from the places the
/// row's `of` lists, in their order: `value`, the time's own; `low`; `high`. The first place
/// where a time states a value that starts with a year gives the time, read as `time` reads
/// one. Where none does, a `nullFlavor` at one of those places that is a NullFlavor code is why
/// the time is absent. A nullFlavor there, or at a place the row's `also` lists, that is no
/// such code is reported at the statement.
struct FirstTime {
    predicate: String,
    of: Vec<String>,
    also: Vec<String>,
}

impl FirstTime {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(FirstTime {
            of: row.text("of")?.split(' ').map(str::to_owned).collect(),
            also: row
                .optional("also")
                .map(|also| also.split(' ').map(str::to_owned).collect())
                .unwrap_or_default(),
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for FirstTime {
    fn apply<'t>(&'t self, statement: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let times = items(member(statement, "effectiveTime"));
        let at = |place: &str| -> Vec<&Value> {
            if place == "value" {
                times.iter().collect()
            } else {
                times
                    .iter()
                    .flat_map(|time| items(member(time, place)))
                    .collect()
            }
        };
        let written = self.of.iter().find_map(|place| {
            at(place)
                .into_iter()
                .filter_map(|element| attribute(element, "@value"))
                .find(|value| STARTS_WITH_A_YEAR.is_match(value))
        });
        if let Some(written) = written {
            write_time(&self.predicate, written, out);
        }
        let mut reason = None;
        for (place, read) in self
            .of
            .iter()
            .map(|place| (place, true))
            .chain(self.also.iter().map(|place| (place, false)))
        {
            for flavor in at(place)
                .into_iter()
                .filter_map(|element| attribute(element, "@nullFlavor"))
            {
                match ctx.codes.mapped(NULL_FLAVORS, &code_key(flavor)) {
                    Some(listed) if read => reason = reason.or(Some(listed)),
                    Some(_) => {}
                    None => out.refuse(
                        &format!("{GAPS}nullFlavorNotListed"),
                        "",
                        Some(term::text(flavor)),
                    ),
                }
            }
        }
        if let (None, Some(reason)) = (written, reason) {
            write_absent(&self.predicate, reason, out);
        }
    }
}

/// **refuted.** A statement whose `negationInd` is `true` is refuted: its source states that
/// what it describes is absent.
struct Refuted {
    predicate: String,
}

impl Refuted {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(Refuted {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for Refuted {
    fn apply<'t>(&'t self, negation: &Value, _: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        if negation.as_str() == Some("true") {
            out.write(&self.predicate, term::text("refuted"));
        }
    }
}

/// **workflow-status.** How far what a statement describes has got. Where the row names a
/// status as `negated`, a statement whose `negationInd` is `true` has that status, whatever
/// its own says. Else it is the first `statusCode` the row's `map` reads, and a status the map
/// does not hold is reported at the status's code, holding it.
struct WorkflowStatus {
    predicate: String,
    gap: String,
    map: String,
    negated: Option<String>,
}

impl WorkflowStatus {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(WorkflowStatus {
            negated: row.optional("negated"),
            map: row.text("map")?,
            gap: row.gap()?,
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for WorkflowStatus {
    fn apply<'t>(&'t self, statement: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let negated = attribute(statement, "@negationInd") == Some("true");
        if let Some(status) = self.negated.as_deref().filter(|_| negated) {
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

/// **first-attribute.** The row's `attribute` of the first element at the row's `of` that has
/// it, as written.
struct FirstAttribute {
    predicate: String,
    of: Vec<String>,
    attribute: String,
}

impl FirstAttribute {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(FirstAttribute {
            attribute: format!("@{}", row.text("attribute")?),
            of: path(row, ""),
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for FirstAttribute {
    fn apply<'t>(&'t self, statement: &Value, _: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let first = along(statement, &self.of)
            .into_iter()
            .find_map(|(_, element)| attribute(element, &self.attribute));
        if let Some(first) = first {
            out.write(&self.predicate, term::text(first));
        }
    }
}

/// **members.** The record of each statement at the row's `of` that is a record.
struct Members {
    predicate: String,
    of: Vec<String>,
}

impl Members {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(Members {
            of: path(row, ""),
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for Members {
    fn apply<'t>(&'t self, statement: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let Some(statements) = ctx.index.kept::<Statements>() else {
            return;
        };
        for (step, _) in along(statement, &self.of) {
            let step = format!("{}{step}", ctx.record.step);
            if let Some(record) = statements.records.get(&step) {
                out.write(&self.predicate, term::iri(record.as_str()));
            }
        }
    }
}

/// **first-said.** The first text written in the elements at the row's `of`.
struct FirstSaid {
    predicate: String,
    of: Vec<String>,
}

impl FirstSaid {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(FirstSaid {
            of: path(row, ""),
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for FirstSaid {
    fn apply<'t>(&'t self, statement: &Value, _: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let first = along(statement, &self.of)
            .into_iter()
            .find_map(|(_, element)| said(element).next());
        if let Some(first) = first {
            out.write(&self.predicate, term::text(first));
        }
    }
}

/// **first-code-in.** The first code in the row's `system`, a code system's OID, of the coded
/// elements at the row's `of`, else of their translations. Every other code or code system
/// they and their translations state is reported at the statement, holding the system, else
/// the code.
///
/// **codes-in.** The same, and every code in the system is carried, not the first alone.
struct FirstCodeIn {
    predicate: String,
    gap: String,
    of: Vec<String>,
    system: String,
    every: bool,
}

impl FirstCodeIn {
    fn make_every(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(FirstCodeIn {
            every: true,
            system: row.text("system")?,
            of: path(row, ""),
            gap: row.gap()?,
            predicate: row.predicate()?,
        }))
    }

    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(FirstCodeIn {
            every: false,
            system: row.text("system")?,
            of: path(row, ""),
            gap: row.gap()?,
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for FirstCodeIn {
    fn apply<'t>(&'t self, statement: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let coded = along(statement, &self.of);
        let translations = coded
            .iter()
            .flat_map(|(_, code)| items(member(code, "translation")));
        let mut first = None;
        for coding in coded.iter().map(|(_, code)| *code).chain(translations) {
            let code = attribute(coding, "@code");
            let system = attribute(coding, "@codeSystem");
            let read = match (system, code) {
                (Some(system), Some(code)) if system_key(system) == self.system => {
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

/// **first-amount.** The first amount at the row's `of` that states a value, as text: its
/// value, then a space and its unit where it has one.
struct FirstAmount {
    predicate: String,
    of: Vec<String>,
}

impl FirstAmount {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(FirstAmount {
            of: path(row, ""),
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for FirstAmount {
    fn apply<'t>(&'t self, statement: &Value, _: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let first = along(statement, &self.of)
            .into_iter()
            .find_map(|(_, amount)| Some((attribute(amount, "@value")?, amount)));
        if let Some((value, amount)) = first {
            let text = match attribute(amount, "@unit") {
                Some(unit) => format!("{value} {unit}"),
                None => value.to_owned(),
            };
            out.write(&self.predicate, term::text(text));
        }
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
