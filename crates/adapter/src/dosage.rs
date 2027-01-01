//! The rules of a medication's one dosage: the node every member of it is written on, its dose,
//! rate and maximum, its route and site, its timing, whether it is taken as needed, and the
//! instructions beside it.
//!
//! A rule here says what it read at the place it read it, so that an element it does not take
//! stays listed as not carried.

use crate::absent::write_absent;
use crate::coded::{read, system_key, system_read, type_of, Read, SNOMED_CT};
use crate::entry::{along, each, has_template, said};
use crate::naming::attribute;
use crate::narrative::{on_one_line, referenced};
use crate::part::{coded_element, says_not_present};
use crate::time::{read_time, write_node_padded_time};
use crate::SPACE;
use cascade_convert::rules::{items, member, read_decimal};
use cascade_convert::term::{self, Term};
use cascade_convert::{Ctx, Make, Object, Out, Params, Reads, Rule, Subject};
use serde_json::Value;
use std::collections::BTreeSet;

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "medication-dose" => Dose::make,
        "medication-rate" => Rate::make,
        "medication-maximum" => Maximum::make,
        "dosage-codes" => DosageCodes::make,
        "dose-timing" => Timing::make,
        "as-needed" => AsNeeded::make,
        "instructions" => Instructions::make,
        _ => return None,
    })
}

const STRUCTURED_DOSAGE: &str = cascade!("structuredDosage");
/// The key of a medication's dosage node. A Medication Activity states one dosage, so every
/// member of it is written on one node.
pub(crate) const DOSAGE: &str = "dosage";
const INSTRUCTION: &str = "2.16.840.1.113883.10.20.22.4.20";
/// The code system of an event timing's `event`, HL7's TimingEvent.
const TIMING_EVENT: &str = "2.16.840.1.113883.5.139";
/// FHIR's EventTiming: the codes `cascade:dosageWhen` holds.
const EVENT_TIMING: [&str; 26] = [
    "MORN",
    "MORN.early",
    "MORN.late",
    "NOON",
    "AFT",
    "AFT.early",
    "AFT.late",
    "EVE",
    "EVE.early",
    "EVE.late",
    "NIGHT",
    "PHS",
    "HS",
    "WAKE",
    "C",
    "CM",
    "CD",
    "CV",
    "AC",
    "ACM",
    "ACD",
    "ACV",
    "PC",
    "PCM",
    "PCD",
    "PCV",
];
/// The events an offset may not stand beside (FHIR's tim-9).
const NO_OFFSET: [&str; 4] = ["C", "CM", "CD", "CV"];
/// FHIR's UnitsOfTime, each a UCUM code.
const TIME_UNITS: [&str; 7] = ["s", "min", "h", "d", "wk", "mo", "a"];
/// The most minutes an offset holds: FHIR's `unsignedInt`.
const MOST_MINUTES: u128 = 2_147_483_647;

const DOSE: &str = cascade!("dosageDoseQuantity");
const DOSE_LOW: &str = cascade!("dosageDoseRangeLow");
const DOSE_HIGH: &str = cascade!("dosageDoseRangeHigh");
const RATE: &str = cascade!("dosageRateQuantity");
const RATE_LOW: &str = cascade!("dosageRateRangeLow");
const RATE_HIGH: &str = cascade!("dosageRateRangeHigh");
const MAXIMUM_NUMERATOR: &str = cascade!("dosageMaxDosePerPeriodNumerator");
const MAXIMUM_DENOMINATOR: &str = cascade!("dosageMaxDosePerPeriodDenominator");
const EVENT: &str = cascade!("dosageEvent");
const PERIOD: &str = cascade!("dosageRepeatPeriod");
const PERIOD_MAX: &str = cascade!("dosageRepeatPeriodMax");
const PERIOD_UNIT: &str = cascade!("dosageRepeatPeriodUnit");
const FREQUENCY: &str = cascade!("dosageRepeatFrequency");
const WHEN: &str = cascade!("dosageWhen");
const OFFSET: &str = cascade!("dosageOffset");
const AS_NEEDED: &str = cascade!("dosageAsNeeded");
const AS_NEEDED_REASON: &str = cascade!("dosageAsNeededReasonCode");
const AS_NEEDED_REASON_OTHER: &str = cascade!("dosageAsNeededReasonCodeInOtherSystem");
const AS_NEEDED_REASON_TEXT: &str = cascade!("dosageAsNeededReasonText");
const PATIENT_INSTRUCTION: &str = cascade!("dosagePatientInstructionText");
const ADDITIONAL_CODE: &str = cascade!("dosageAdditionalInstructionCode");
const ADDITIONAL_CODE_OTHER: &str = cascade!("dosageAdditionalInstructionCodeInOtherSystem");
const XSD_DECIMAL: &str = "http://www.w3.org/2001/XMLSchema#decimal";
const XSD_INTEGER: &str = "http://www.w3.org/2001/XMLSchema#integer";
const XSD_BOOLEAN: &str = "http://www.w3.org/2001/XMLSchema#boolean";

/// Writes a member of the dosage, and the link to the dosage node with it.
fn write<'t>(predicate: &'t str, object: impl Into<Object>, out: &mut Out<'_, 't>) {
    out.write_on(
        Subject::Version,
        STRUCTURED_DOSAGE,
        Object::Node(DOSAGE.to_owned()),
    );
    out.write_on(Subject::Node(DOSAGE.to_owned()), predicate, object);
}

/// A time of the dosage, and the source's text of one padded to the second.
pub(crate) fn write_time<'t>(
    link: &'t str,
    predicate: &'t str,
    time: Term,
    padded: Option<&str>,
    out: &mut Out<'_, 't>,
) {
    out.write_on(Subject::Version, link, Object::Node(DOSAGE.to_owned()));
    out.write_on(Subject::Node(DOSAGE.to_owned()), predicate, time);
    if let Some(written) = padded {
        write_node_padded_time(DOSAGE, predicate, written, out);
    }
}

/// A text of an element: the passage it references, on one line, else what is written in it.
fn passage(element: &Value, ctx: &Ctx) -> Option<String> {
    referenced(element, ctx)
        .map(on_one_line)
        .or_else(|| said(element).next().map(str::to_owned))
        .filter(|text| !text.is_empty())
}

/// The first text the children of a name state.
fn passage_of(element: &Value, name: &str, ctx: &Ctx) -> Option<String> {
    items(member(element, name))
        .iter()
        .find_map(|child| passage(child, ctx))
}

/// An element's `unit`, where it is not blank.
fn stated_unit(element: &Value) -> Option<&str> {
    attribute(element, "@unit").filter(|unit| !unit.trim_matches(SPACE).is_empty())
}

/// A number of the dosage: the element, the number as written, and as a canonical decimal.
struct Amount<'v> {
    element: &'v Value,
    written: &'v str,
    canonical: String,
}

impl Amount<'_> {
    /// Writes the number as a node of the dosage under `link`: its unit as a UCUM code, and
    /// `unit_text`, where the number is bare, as the unit's text. Whether the text was used.
    fn write<'t>(
        &self,
        link: &'t str,
        key: &str,
        unit_text: Option<&str>,
        out: &mut Out<'_, 't>,
    ) -> bool {
        let unit = stated_unit(self.element);
        let text = unit_text.filter(|_| matches!(unit, None | Some("1")));
        write(link, Object::Node(key.to_owned()), out);
        let quantity = cascade_convert::write::Quantity {
            written: self.written,
            canonical: &self.canonical,
            comparator: None,
            ucum: unit.map(term::text),
            unit: text.map(term::text),
        };
        cascade_convert::write::quantity(key, quantity, out);
        text.is_some()
    }
}

/// The number an element states as its `value`, where it is a decimal; else it is reported.
fn amount<'v>(element: &'v Value, at: &str, out: &mut Out) -> Option<Amount<'v>> {
    let written = attribute(element, "@value")?;
    out.carried(&format!("{at}/@value"));
    out.carried(&format!("{at}/@unit"));
    let Some(canonical) = read_decimal(written) else {
        out.refuse(out.gap("quantity"), at, Some(term::text(written)));
        return None;
    };
    Some(Amount {
        element,
        written,
        canonical,
    })
}

/// The properties and node keys of an amount that is one number or a range.
struct Amounts {
    one: (&'static str, &'static str),
    low: (&'static str, &'static str),
    high: (&'static str, &'static str),
}

/// An `IVL_PQ`: its `value` as one number, else its `low` and `high` as a range. A range is
/// inside its bounds, so where one is not inclusive or is no decimal, neither is written.
/// Whether `unit_text` was used.
fn write_amounts(
    element: &Value,
    at: &str,
    unit_text: Option<&str>,
    names: &Amounts,
    out: &mut Out,
) -> bool {
    let bounds: Vec<(String, &Value)> = ["low", "high"]
        .iter()
        .flat_map(|name| {
            each(element, name)
                .take(1)
                .map(|(step, bound)| (format!("{at}{step}"), bound))
        })
        .collect();
    if attribute(element, "@value").is_some() {
        for (bound_at, bound) in &bounds {
            if let Some(written) = attribute(bound, "@value") {
                out.carried(&format!("{bound_at}/@value"));
                out.refuse(out.gap("quantity"), bound_at, Some(term::text(written)));
            }
        }
        return amount(element, at, out)
            .is_some_and(|one| one.write(names.one.0, names.one.1, unit_text, out));
    }
    let mut refused = false;
    let mut read = Vec::new();
    for (bound_at, bound) in bounds {
        let open = attribute(bound, "@inclusive") == Some("false");
        out.carried(&format!("{bound_at}/@inclusive"));
        let Some(number) = amount(bound, &bound_at, out) else {
            refused |= attribute(bound, "@value").is_some();
            continue;
        };
        if open {
            refused = true;
            let held = Some(term::text(number.written));
            out.refuse(out.gap("quantity"), &bound_at, held);
        }
        let name = if bound_at.ends_with("/low/0") {
            names.low
        } else {
            names.high
        };
        read.push((name, number));
    }
    if refused {
        return false;
    }
    let mut used = false;
    for ((link, key), number) in read {
        used |= number.write(link, key, unit_text, out);
    }
    used
}

/// **medication-dose.** A Medication Activity's `doseQuantity`, the dose: a number, else a range;
/// and its `administrationUnitCode`, the medication's form. A bare number, one with no `unit` or
/// the unit `1`, is counted in the unit the form names, whose words, its `originalText` or else
/// its `displayName`, are the unit's text. The words are the row's predicate too, so that the form
/// is never a code alone. The form's codes are the row's `code` where they are IRIs and `other`
/// where not.
/// A number that is no decimal, and a bound that is not inclusive, are reported.
struct Dose {
    text: String,
    code: String,
    other: String,
}

impl Dose {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&["quantity"])?;
        Ok(Box::new(Dose {
            code: row
                .optional_iri("code")
                .ok_or("medication-dose: the row names no `code`")?,
            other: row
                .optional_iri("other")
                .ok_or("medication-dose: the row names no `other`")?,
            text: row.predicate()?,
        }))
    }
}

impl Rule for Dose {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[])
    }

    fn apply<'t>(&'t self, medication: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let form = each(medication, "administrationUnitCode").next();
        let text = form.as_ref().and_then(|(_, form)| {
            let original = passage_of(form, "originalText", ctx);
            // A qualified form is its originalText alone, as `coded_element` reads it.
            let display =
                attribute(form, "@displayName").filter(|_| form.get("qualifier").is_none());
            original
                .filter(|_| !says_not_present(form))
                .or_else(|| display.map(str::to_owned))
        });
        let names = Amounts {
            one: (DOSE, "dose"),
            low: (DOSE_LOW, "dose-low"),
            high: (DOSE_HIGH, "dose-high"),
        };
        if let Some((step, dose)) = each(medication, "doseQuantity").next() {
            write_amounts(dose, &step, text.as_deref(), &names, out);
        }
        let Some((step, form)) = form else {
            return;
        };
        let said = coded_element(form, ctx);
        for part in [
            "@code",
            "@codeSystem",
            "@displayName",
            "@nullFlavor",
            "originalText",
        ] {
            out.carried(&format!("{step}/{part}"));
        }
        for (translation, _) in each(form, "translation") {
            out.carried(&format!("{step}{translation}/@code"));
            out.carried(&format!("{step}{translation}/@codeSystem"));
        }
        for (gap, within, held) in &said.unread {
            let held = Some(term::text(held.as_str()));
            out.refuse(out.gap(gap), &format!("{step}{within}"), held);
        }
        if said.is_empty() && said.unread.is_empty() {
            out.refuse(out.gap("code"), &step, None);
        }
        for (code, is_iri) in said.codes {
            out.write(if is_iri { &self.code } else { &self.other }, code);
        }
        if let Some(words) = said.words {
            out.write(&self.text, term::text(words));
        }
        if let Some(reason) = said.absent {
            write_absent(&self.code, &reason, out);
        }
    }
}

/// **medication-rate.** A Medication Activity's `rateQuantity`: a number, else a range, as
/// `medication-dose` reads the dose.
struct Rate;

impl Rate {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&["quantity"])?;
        Ok(Box::new(Rate))
    }
}

impl Rule for Rate {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[])
    }

    fn apply<'t>(&'t self, rate: &Value, at: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let names = Amounts {
            one: (RATE, "rate"),
            low: (RATE_LOW, "rate-low"),
            high: (RATE_HIGH, "rate-high"),
        };
        write_amounts(rate, at, None, &names, out);
    }
}

/// **medication-maximum.** A Medication Activity's `maxDoseQuantity`, the most in a period: its
/// `numerator` and `denominator`, both or neither.
struct Maximum;

impl Maximum {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&["quantity"])?;
        Ok(Box::new(Maximum))
    }
}

impl Rule for Maximum {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[])
    }

    fn apply<'t>(&'t self, maximum: &Value, at: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let part = |name: &'static str, out: &mut Out| {
            let (step, element) = each(maximum, name).next()?;
            let at = format!("{at}{step}");
            Some((amount(element, &at, out), at, attribute(element, "@value")))
        };
        let numerator = part("numerator", out);
        let denominator = part("denominator", out);
        match (numerator, denominator) {
            (Some((Some(numerator), ..)), Some((Some(denominator), ..))) => {
                numerator.write(MAXIMUM_NUMERATOR, "max-numerator", None, out);
                denominator.write(MAXIMUM_DENOMINATOR, "max-denominator", None, out);
            }
            (numerator, denominator) => {
                // A part that is a number beside one that is not: the number is not carried.
                for (read, at, written) in [numerator, denominator].into_iter().flatten() {
                    if let (Some(_), Some(written)) = (read, written) {
                        out.refuse(out.gap("quantity"), &at, Some(term::text(written)));
                    }
                }
            }
        }
    }
}

/// Writes the codes of a coded element and its translations: a SNOMED CT code is `snomed`, an
/// IRI, and a code of another system `other`, typed by its system. A code or a system that is
/// not read is reported. Whether any was written.
fn write_codes<'t>(
    element: &Value,
    at: &str,
    (snomed, other): (&'t str, &'t str),
    ctx: &Ctx,
    out: &mut Out<'_, 't>,
) -> bool {
    let translations = each(element, "translation")
        .map(|(step, translation)| (format!("{at}{step}"), translation));
    let mut wrote = false;
    for (at, coding) in std::iter::once((at.to_owned(), element)).chain(translations) {
        let code = attribute(coding, "@code");
        let system = attribute(coding, "@codeSystem");
        out.carried(&format!("{at}/@code"));
        out.carried(&format!("{at}/@codeSystem"));
        let coded = match (system, code) {
            (Some(system), Some(code)) => read(ctx.codes, system, code)
                .zip(system_read(ctx.codes, system))
                .map(|(read, system)| (read, system, code.trim_matches(SPACE))),
            _ => None,
        };
        match coded {
            Some((Read::Carried(term, is_iri), (key, uri), code)) => {
                let is_snomed = key == SNOMED_CT;
                if is_snomed && !code.bytes().all(|byte| byte.is_ascii_digit()) {
                    out.refuse(out.gap("code"), &at, Some(term::text(code)));
                    continue;
                }
                wrote = true;
                if is_snomed && is_iri {
                    write(snomed, term, out);
                } else {
                    write(other, term::typed(code, uri), out);
                }
            }
            _ => {
                if let Some(stated) = system.or(code) {
                    out.refuse(out.gap("code"), &at, Some(term::text(stated)));
                }
            }
        }
    }
    wrote
}

/// The codes a coded element and its translations state, each with its system's key: what tells
/// whether two elements state one concept.
fn codings(element: &Value) -> BTreeSet<(String, String)> {
    std::iter::once(element)
        .chain(each(element, "translation").map(|(_, translation)| translation))
        .filter_map(|coding| {
            let code = attribute(coding, "@code")?.trim_matches(SPACE);
            let system = system_key(attribute(coding, "@codeSystem").unwrap_or(""));
            (!code.is_empty()).then(|| (system, code.to_owned()))
        })
        .collect()
}

/// The first code an element or a translation of it states, for a report.
fn first_code(element: &Value) -> Option<String> {
    std::iter::once(element)
        .chain(each(element, "translation").map(|(_, translation)| translation))
        .find_map(|coding| attribute(coding, "@code"))
        .map(str::to_owned)
}

/// Says the codes of a coded element and its translations were read.
fn carry_codes(element: &Value, at: &str, out: &mut Out) {
    let translations = each(element, "translation").map(|(step, _)| format!("{at}{step}"));
    for at in std::iter::once(at.to_owned()).chain(translations) {
        out.carried(&format!("{at}/@code"));
        out.carried(&format!("{at}/@codeSystem"));
    }
}

/// **dosage-codes.** A coded member of the dosage, at each element the row's `of` names: its
/// codes and its translations', a SNOMED CT code as the row's predicate and a code of another
/// system as the row's `other`, as `write_codes` reads them. A row that names a `text` writes
/// the element's `originalText` as it. A dosage has one such concept: an element stated again
/// is written once, and of two or more different ones none is written and each is reported.
struct DosageCodes {
    of: String,
    predicate: String,
    other: String,
    text: Option<String>,
}

impl DosageCodes {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&["code", "several"])?;
        Ok(Box::new(DosageCodes {
            of: row.text("of")?,
            other: row
                .optional_iri("other")
                .ok_or("dosage-codes: the row names no `other`")?,
            text: row.optional_iri("text"),
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for DosageCodes {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[])
    }

    fn apply<'t>(&'t self, medication: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let names = (self.predicate.as_str(), self.other.as_str());
        let mut stated = Vec::new();
        for (step, element) in along(medication, &[self.of.as_str()]) {
            let text = self
                .text
                .as_ref()
                .and_then(|_| passage_of(element, "originalText", ctx));
            let concept = (codings(element), text);
            if concept.0.is_empty() && concept.1.is_none() {
                write_codes(element, &step, names, ctx, out);
            } else {
                stated.push((step, element, concept));
            }
        }
        let several = stated.iter().any(|(.., concept)| *concept != stated[0].2);
        for (number, (step, element, (_, text))) in stated.iter().enumerate() {
            if text.is_some() {
                out.carried(&format!("{step}/originalText"));
            }
            if several {
                carry_codes(element, step, out);
                let held = text.clone().or_else(|| first_code(element));
                out.refuse(out.gap("several"), step, held.map(term::text));
            } else if number == 0 {
                write_codes(element, step, names, ctx, out);
                if let (Some(predicate), Some(text)) = (&self.text, text) {
                    write(predicate, term::text(text.as_str()), out);
                }
            } else {
                carry_codes(element, step, out);
            }
        }
    }
}

/// A canonical decimal of minutes, hours, days or weeks as a whole number of minutes, or of
/// seconds that make whole ones. None where it is negative, no whole number of minutes, or in
/// another unit.
fn minutes(canonical: &str, unit: &str) -> Option<u128> {
    let (whole, fraction) = canonical.split_once('.').unwrap_or((canonical, ""));
    let number: u128 = format!("{whole}{fraction}").parse().ok()?;
    let scale = 10u128.checked_pow(u32::try_from(fraction.len()).ok()?)?;
    let (times, per) = match unit {
        "s" => (1, 60),
        "min" => (1, 1),
        "h" => (60, 1),
        "d" => (1_440, 1),
        "wk" => (10_080, 1),
        _ => return None,
    };
    let total = number.checked_mul(times)?;
    let per = scale.checked_mul(per)?;
    (total % per == 0)
        .then(|| total / per)
        .filter(|minutes| *minutes <= MOST_MINUTES)
}

/// A quantity's number and unit as written, for a report.
fn as_stated(element: &Value) -> Option<String> {
    let parts: Vec<&str> = [attribute(element, "@value"), attribute(element, "@unit")]
        .into_iter()
        .flatten()
        .collect();
    (!parts.is_empty()).then(|| parts.join(" "))
}

/// The number and unit of a `low` or a `high` of an element, and the step to it.
fn bound<'v>(element: &'v Value, name: &'static str) -> Option<(String, &'v Value)> {
    each(element, name).next()
}

/// A part of a periodic time's period: the number and its unit, read where the number is a
/// decimal that is not negative and the unit one of FHIR's UnitsOfTime.
fn period_part(element: &Value) -> Option<(String, &'static str)> {
    let number = read_decimal(attribute(element, "@value")?)?;
    let unit = attribute(element, "@unit")?;
    let unit = TIME_UNITS.iter().find(|held| **held == unit)?;
    (!number.starts_with('-')).then_some((number, *unit))
}

/// **dose-timing.** A Medication Activity's `effectiveTime` elements as the dosage's timing.
///
/// - The first one's single `value`, with no `low` and no `high`, is an event, where the
///   activity is intended.
/// - The first `PIVL_TS` is a period, in its unit, with a frequency of 1: its `period`'s value,
///   or its `low` and, as the period's upper end, its `high`; a `low` or a `high` alone is none.
/// - The first `EIVL_TS` is when: its `event`'s code, and its `offset` in minutes.
///
/// A periodic or event time whose `operator` is not `A`, one that states none included, since
/// the data type's default is `I`, is not written; neither is a periodic time whose
/// `institutionSpecified` is true. A later periodic or event time, a `width`, a period that is
/// not read, an event outside FHIR's EventTiming and an offset with no one value in whole
/// minutes are not written. Each is reported.
struct Timing;

impl Timing {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&[
            "operator",
            "institution-specified",
            "timing",
            "time-not-read",
        ])?;
        Ok(Box::new(Timing))
    }

    /// Whether a periodic or event time's operator is `A`; else it is reported.
    fn intersects(time: &Value, at: &str, out: &mut Out) -> bool {
        out.carried(&format!("{at}/@operator"));
        let operator = attribute(time, "@operator");
        if operator != Some("A") {
            let held = operator.unwrap_or("I");
            out.refuse(out.gap("operator"), at, Some(term::text(held)));
        }
        operator == Some("A")
    }

    fn write_periodic(time: &Value, at: &str, out: &mut Out) {
        let Some((step, period)) = each(time, "period").next() else {
            return;
        };
        let at_period = format!("{at}{step}");
        let low = bound(period, "low");
        let high = bound(period, "high");
        let stated = as_stated(period).or_else(|| {
            let parts: Vec<String> = [&low, &high]
                .into_iter()
                .flatten()
                .filter_map(|(_, part)| as_stated(part))
                .collect();
            (!parts.is_empty()).then(|| parts.join("-"))
        });
        out.carried(&format!("{at}/@institutionSpecified"));
        if !Timing::intersects(time, at, out) {
            out.carried(&at_period);
            return;
        }
        if attribute(time, "@institutionSpecified") == Some("true") {
            out.carried(&at_period);
            let held = stated.unwrap_or_else(|| "true".to_owned());
            out.refuse(out.gap("institution-specified"), at, Some(term::text(held)));
            return;
        }
        let Some(stated) = stated else {
            return;
        };
        out.carried(&format!("{at_period}/@value"));
        out.carried(&format!("{at_period}/@unit"));
        for (step, _) in [&low, &high].into_iter().flatten() {
            out.carried(&format!("{at_period}{step}/@value"));
            out.carried(&format!("{at_period}{step}/@unit"));
        }
        let read = match (attribute(period, "@value"), &low, &high) {
            (Some(_), None, None) => period_part(period).map(|one| (one, None)),
            (None, Some((_, low)), Some((_, high))) => period_part(low)
                .zip(period_part(high))
                .filter(|(low, high)| low.1 == high.1)
                .map(|(low, high)| (low, Some(high.0))),
            _ => None,
        };
        let Some(((number, unit), max)) = read else {
            out.refuse(out.gap("timing"), &at_period, Some(term::text(stated)));
            return;
        };
        write(PERIOD, term::typed(number, XSD_DECIMAL), out);
        if let Some(max) = max {
            write(PERIOD_MAX, term::typed(max, XSD_DECIMAL), out);
        }
        write(PERIOD_UNIT, term::text(unit), out);
        write(FREQUENCY, term::typed("1", XSD_INTEGER), out);
    }

    fn write_event(time: &Value, at: &str, out: &mut Out) {
        if !Timing::intersects(time, at, out) {
            out.carried(&format!("{at}/event"));
            out.carried(&format!("{at}/offset"));
            return;
        }
        let mut when = None;
        if let Some((step, event)) = each(time, "event").next() {
            let at_event = format!("{at}{step}");
            out.carried(&format!("{at_event}/@code"));
            out.carried(&format!("{at_event}/@codeSystem"));
            if let Some(code) = attribute(event, "@code") {
                let known_system =
                    attribute(event, "@codeSystem").is_none_or(|system| system == TIMING_EVENT);
                if known_system && EVENT_TIMING.contains(&code) {
                    when = Some(code);
                    write(WHEN, term::text(code), out);
                } else {
                    out.refuse(out.gap("timing"), &at_event, Some(term::text(code)));
                }
            }
        }
        let Some((step, offset)) = each(time, "offset").next() else {
            return;
        };
        let at_offset = format!("{at}{step}");
        let low = bound(offset, "low");
        let high = bound(offset, "high");
        out.carried(&format!("{at_offset}/@value"));
        out.carried(&format!("{at_offset}/@unit"));
        for (step, _) in [&low, &high].into_iter().flatten() {
            out.carried(&format!("{at_offset}{step}/@value"));
            out.carried(&format!("{at_offset}{step}/@unit"));
        }
        let width = bound(offset, "width");
        if let Some((step, _)) = &width {
            out.carried(&format!("{at_offset}{step}/@value"));
            out.carried(&format!("{at_offset}{step}/@unit"));
        }
        let number = |element: &Value| {
            Some((
                read_decimal(attribute(element, "@value")?)?,
                attribute(element, "@unit")?.to_owned(),
            ))
        };
        let one = match (attribute(offset, "@value"), &low, &high) {
            _ if width.is_some() => None,
            (Some(_), None, None) => number(offset),
            (None, Some((_, low)), Some((_, high))) => {
                number(low).filter(|low| Some(low) == number(high).as_ref())
            }
            _ => None,
        };
        let read = one.and_then(|(number, unit)| minutes(&number, &unit));
        match read.filter(|_| when.is_some_and(|when| !NO_OFFSET.contains(&when))) {
            Some(minutes) => write(OFFSET, term::typed(minutes.to_string(), XSD_INTEGER), out),
            None => {
                let held = as_stated(offset)
                    .or_else(|| low.as_ref().and_then(|(_, low)| as_stated(low)))
                    .or_else(|| high.as_ref().and_then(|(_, high)| as_stated(high)))
                    .or_else(|| width.as_ref().and_then(|(_, width)| as_stated(width)));
                if let Some(held) = held {
                    out.refuse(out.gap("timing"), &at_offset, Some(term::text(held)));
                }
            }
        }
    }
}

impl Rule for Timing {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[])
    }

    fn apply<'t>(&'t self, medication: &Value, _: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        // A moment of an intended activity is one the plan names; one of an event's is use,
        // which the row of `medicationUseTime` writes.
        let intended = attribute(medication, "@moodCode") == Some("INT");
        let (mut periodic, mut event) = (false, false);
        for (number, (at, time)) in each(medication, "effectiveTime").enumerate() {
            for (step, width) in each(time, "width") {
                let at_width = format!("{at}{step}");
                out.carried(&format!("{at_width}/@value"));
                out.carried(&format!("{at_width}/@unit"));
                if let Some(held) = as_stated(width) {
                    out.refuse(out.gap("timing"), &at_width, Some(term::text(held)));
                }
            }
            match type_of(time) {
                "PIVL_TS" if periodic => {
                    out.carried(&format!("{at}/period"));
                    out.refuse(out.gap("timing"), &at, Some(term::text("PIVL_TS")));
                }
                "PIVL_TS" => {
                    periodic = true;
                    Timing::write_periodic(time, &at, out);
                }
                "EIVL_TS" if event => {
                    out.carried(&format!("{at}/event"));
                    out.carried(&format!("{at}/offset"));
                    out.refuse(out.gap("timing"), &at, Some(term::text("EIVL_TS")));
                }
                "EIVL_TS" => {
                    event = true;
                    Timing::write_event(time, &at, out);
                }
                _ => {
                    let single = intended
                        && number == 0
                        && items(member(time, "low")).is_empty()
                        && items(member(time, "high")).is_empty();
                    let Some(written) = attribute(time, "@value").filter(|_| single) else {
                        continue;
                    };
                    out.carried(&format!("{at}/@value"));
                    match read_time(written) {
                        Some((value, padded)) => {
                            let padded = padded.then_some(written);
                            write_time(STRUCTURED_DOSAGE, EVENT, value, padded, out);
                        }
                        None => {
                            let at = format!("{at}/@value");
                            out.refuse(out.gap("time-not-read"), &at, Some(term::text(written)));
                        }
                    }
                }
            }
        }
    }
}

/// Whether an element holds more than a null flavor.
fn says_something(element: &Value) -> bool {
    attribute(element, "@nullFlavor").is_none()
        || ["@code", "@displayName", "originalText", "translation"]
            .iter()
            .any(|name| element.get(name).is_some())
}

/// **as-needed.** A Medication Activity that states a `precondition` with a criterion that says
/// something, and neither it nor its value is `NA`, not applicable, is taken as needed, as
/// CF-medications says: "The presence of a precondition element indicates asNeededBoolean should
/// be true." A criterion's `value` is the reason: its codes and its translations', and its
/// words, the `originalText` of the value, else the criterion's `text`, else, where no code is
/// carried, the value's `displayName`. A dosage with a reason states no Boolean beside it. A
/// dosage has one reason: of two or more different ones none is written, each is reported, and
/// the dosage is as needed. A criterion's `text` that differs from its words is reported.
struct AsNeeded;

/// A criterion, its step, and the reason it states: its codes and its words.
struct Criterion<'v> {
    at: String,
    element: &'v Value,
    reason: (BTreeSet<(String, String)>, Option<String>),
}

impl Criterion<'_> {
    fn states_a_reason(&self) -> bool {
        !self.reason.0.is_empty() || self.reason.1.is_some()
    }
}

impl AsNeeded {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&["code", "only-first", "several"])?;
        Ok(Box::new(AsNeeded))
    }

    fn criterion<'v>(at: String, element: &'v Value, ctx: &Ctx) -> Criterion<'v> {
        let value = each(element, "value").next().map(|(_, value)| value);
        let codes = value.map(codings).unwrap_or_default();
        let words = value
            .and_then(|value| passage_of(value, "originalText", ctx))
            .or_else(|| passage_of(element, "text", ctx))
            .or_else(|| {
                value
                    .filter(|_| codes.is_empty())
                    .and_then(|value| attribute(value, "@displayName"))
                    .map(str::to_owned)
            });
        Criterion {
            at,
            element,
            reason: (codes, words),
        }
    }

    /// Says a criterion that is not written was read. Its `text` stays listed as not carried
    /// where it is not its words.
    fn carry(criterion: &Criterion, ctx: &Ctx, out: &mut Out) {
        let at = &criterion.at;
        if let Some((step, value)) = each(criterion.element, "value").next() {
            let at = format!("{at}{step}");
            carry_codes(value, &at, out);
            out.carried(&format!("{at}/originalText"));
            out.carried(&format!("{at}/@displayName"));
        }
        if passage_of(criterion.element, "text", ctx) == criterion.reason.1 {
            out.carried(&format!("{at}/text"));
        }
    }
}

impl Rule for AsNeeded {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[])
    }

    fn apply<'t>(&'t self, medication: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let mut stated = false;
        let mut criteria = Vec::new();
        for (at, precondition) in each(medication, "precondition") {
            if attribute(precondition, "@nullFlavor").is_some() {
                continue;
            }
            for (step, criterion) in each(precondition, "criterion") {
                // One that does not apply, or that says nothing, is no reason to take it as needed.
                let says = ["code", "value", "text"]
                    .iter()
                    .flat_map(|name| items(member(criterion, name)))
                    .any(says_something);
                let inapplicable = std::iter::once(criterion)
                    .chain(items(member(criterion, "value")))
                    .any(|element| attribute(element, "@nullFlavor") == Some("NA"));
                if inapplicable || !says {
                    continue;
                }
                stated = true;
                criteria.push(AsNeeded::criterion(format!("{at}{step}"), criterion, ctx));
            }
        }
        let first = criteria.iter().position(Criterion::states_a_reason);
        let several = first.is_some_and(|first| {
            criteria
                .iter()
                .any(|other| other.states_a_reason() && other.reason != criteria[first].reason)
        });
        let mut coded = false;
        let mut said_text = false;
        for (number, criterion) in criteria.iter().enumerate() {
            if criterion.states_a_reason() {
                if several {
                    AsNeeded::carry(criterion, ctx, out);
                    let held = criterion.reason.1.clone().or_else(|| {
                        each(criterion.element, "value")
                            .next()
                            .and_then(|(_, value)| first_code(value))
                    });
                    out.refuse(out.gap("several"), &criterion.at, held.map(term::text));
                    continue;
                }
                if Some(number) != first {
                    AsNeeded::carry(criterion, ctx, out);
                    continue;
                }
            }
            let at = &criterion.at;
            let mut words = None;
            let mut display = None;
            if let Some((step, value)) = each(criterion.element, "value").next() {
                let at = format!("{at}{step}");
                let found = write_codes(
                    value,
                    &at,
                    (AS_NEEDED_REASON, AS_NEEDED_REASON_OTHER),
                    ctx,
                    out,
                );
                coded |= found;
                words = passage_of(value, "originalText", ctx);
                out.carried(&format!("{at}/originalText"));
                out.carried(&format!("{at}/@displayName"));
                display = attribute(value, "@displayName")
                    .filter(|_| !found)
                    .map(str::to_owned);
            }
            out.carried(&format!("{at}/text"));
            let of_criterion = passage_of(criterion.element, "text", ctx);
            if let (Some(words), Some(other)) = (&words, &of_criterion) {
                if words != other {
                    out.refuse(out.gap("only-first"), at, Some(term::text(other.as_str())));
                }
            }
            if let Some(words) = words.or(of_criterion).or(display) {
                said_text = true;
                write(AS_NEEDED_REASON_TEXT, term::text(words), out);
            }
        }
        if stated && !coded && !said_text {
            write(AS_NEEDED, term::typed("true", XSD_BOOLEAN), out);
        }
    }
}

/// **instructions.** The Instruction Activity of a Medication Activity: its `text`, else its
/// code's `originalText`, is the patient instruction, and its code and translations are
/// additional instructions, as CF-medications says: "act/text or act/code/originalText can map
/// to patientInstructions. If coded, can map to additionalInstruction." Of two or more, none is
/// written; one its entry negates is not written, for a negative never joins a positive. Each
/// is reported.
struct Instructions;

impl Instructions {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&["code", "only-first", "several", "negated-instruction"])?;
        Ok(Box::new(Instructions))
    }

    /// The words of an instruction: its `text`, else its code's `originalText`.
    fn words(act: &Value, ctx: &Ctx) -> Option<String> {
        passage_of(act, "text", ctx).or_else(|| {
            items(member(act, "code"))
                .iter()
                .find_map(|code| passage_of(code, "originalText", ctx))
        })
    }

    /// What a report of an instruction holds: its words, else its code.
    fn held(act: &Value, ctx: &Ctx) -> Option<Term> {
        Instructions::words(act, ctx)
            .or_else(|| {
                items(member(act, "code"))
                    .iter()
                    .find_map(|code| attribute(code, "@code"))
                    .map(str::to_owned)
            })
            .map(term::text)
    }

    /// Says an instruction was read, whether it was written or reported.
    fn carried(at: &str, out: &mut Out) {
        for part in [
            "@negationInd",
            "text",
            "code/originalText",
            "code/@code",
            "code/@codeSystem",
            "code/translation/@code",
            "code/translation/@codeSystem",
        ] {
            out.carried(&format!("{at}/{part}"));
        }
    }
}

impl Rule for Instructions {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[])
    }

    fn apply<'t>(&'t self, medication: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let mut given = Vec::new();
        for (at, act) in along(medication, &["entryRelationship", "act"]) {
            if !has_template(act, INSTRUCTION) {
                continue;
            }
            Instructions::carried(&at, out);
            if attribute(act, "@negationInd") == Some("true") {
                let held = Instructions::held(act, ctx);
                out.refuse(out.gap("negated-instruction"), &at, held);
            } else {
                given.push((at, act));
            }
        }
        let [(at, act)] = given.as_slice() else {
            for (at, act) in &given {
                out.refuse(out.gap("several"), at, Instructions::held(act, ctx));
            }
            return;
        };
        let text = passage_of(act, "text", ctx);
        if let Some(words) = Instructions::words(act, ctx) {
            write(PATIENT_INSTRUCTION, term::text(words), out);
        }
        for (step, code) in each(act, "code") {
            let at = format!("{at}{step}");
            let original = passage_of(code, "originalText", ctx);
            if text.is_some() && original.is_some() && original != text {
                out.refuse(out.gap("only-first"), &at, original.map(term::text));
            }
            write_codes(
                code,
                &at,
                (ADDITIONAL_CODE, ADDITIONAL_CODE_OTHER),
                ctx,
                out,
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::minutes;

    #[test]
    fn an_offset_is_a_whole_number_of_minutes() {
        assert_eq!(minutes("30", "min"), Some(30));
        assert_eq!(minutes("0.5", "h"), Some(30));
        assert_eq!(minutes("2", "d"), Some(2_880));
        assert_eq!(minutes("1", "wk"), Some(10_080));
        assert_eq!(minutes("120", "s"), Some(2));
        assert_eq!(minutes("0", "min"), Some(0));
    }

    #[test]
    fn a_part_of_a_minute_a_negative_one_and_a_month_are_no_offset() {
        assert_eq!(minutes("90", "s"), None);
        assert_eq!(minutes("0.5", "min"), None);
        assert_eq!(minutes("-30", "min"), None);
        assert_eq!(minutes("1", "mo"), None);
        assert_eq!(minutes("2147483648", "min"), None);
    }
}
