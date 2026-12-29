//! The rules of a laboratory result alone: its value, of one of five kinds, and its reference
//! range.

use crate::absent::write_absent;
use crate::coded::{code_key, is_coded, read, system_key, type_of, Read, LOINC, SNOMED_CT};
use crate::entry::{along, said};
use crate::naming::attribute;
use crate::narrative::{on_one_line, referenced};
use crate::NULL_FLAVORS;
use cascade_convert::rules::{items, member, read_decimal};
use cascade_convert::term;
use cascade_convert::{Ctx, Make, Out, Params, Rule};
use cascade_convert::{Object, Subject};
use serde_json::Value;

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "result-value" => ResultValue::make,
        "reference-range" => ReferenceRange::make,
        _ => return None,
    })
}

/// The code system of an `interpretationCode`: HL7 ObservationInterpretation.
const OBSERVATION_INTERPRETATION: &str = "2.16.840.1.113883.5.83";

const KIND: &str = cascade!("resultValueKind");
const QUANTITY_KIND: &str = cascade!("QuantityResultValue");
const RATIO_KIND: &str = cascade!("RatioResultValue");
const RANGE_KIND: &str = cascade!("RangeResultValue");
const CODED_KIND: &str = cascade!("CodedResultValue");
const TEXT_KIND: &str = cascade!("TextResultValue");
const VALUE_TEXT: &str = cascade!("resultValueText");
const UNIT_TEXT: &str = cascade!("resultUnitText");
const VALUE_CODE: &str = cascade!("resultValueCode");
const RESULT_QUANTITY: &str = cascade!("resultQuantity");
const NUMERATOR: &str = cascade!("resultRatioNumerator");
const DENOMINATOR: &str = cascade!("resultRatioDenominator");
const RANGE_LOW: &str = cascade!("resultValueRangeLow");
const RANGE_HIGH: &str = cascade!("resultValueRangeHigh");
const REFERENCE_LOW: &str = cascade!("referenceRangeLow");
const REFERENCE_HIGH: &str = cascade!("referenceRangeHigh");
/// The code systems a coded value's code is carried in: SNOMED CT and LOINC.
const ANSWER_SYSTEMS: [&str; 2] = [SNOMED_CT, LOINC];
const NUMBER_TYPES: [&str; 3] = ["PQ", "INT", "REAL"];

/// A part of a value that states a number: the element, and the number as written.
type Stated<'v> = Option<(&'v Value, &'v str)>;

/// The first child of a name that states a value, with the value.
fn stated<'v>(of: &'v Value, name: &str) -> Stated<'v> {
    items(member(of, name))
        .iter()
        .find_map(|part| Some((part, attribute(part, "@value")?)))
}

/// Whether a bound is outside its interval: its `inclusive` is `false`.
fn is_open(bound: &Value) -> bool {
    attribute(bound, "@inclusive") == Some("false")
}

/// A number as a node of the version, under `link`: the number as written and as a canonical
/// decimal, its comparator where it has one, and its unit. `key` is the node's key in this
/// record alone, one for each number; the converter names the node by its link and content.
fn write_number(
    out: &mut Out,
    link: &'static str,
    role: &str,
    (element, written): (&Value, &str),
    comparator: Option<&str>,
) {
    let Some(decimal) = read_decimal(written) else {
        return;
    };
    out.write_on(Subject::Version, link, Object::Node(role.to_owned()));
    let read = cascade_convert::write::Quantity {
        written,
        canonical: &decimal,
        comparator,
        ucum: attribute(element, "@unit").map(term::text),
        unit: None,
    };
    cascade_convert::write::quantity(role, read, out);
}

/// An interval's bounds as text: both with a hyphen between, else the one after `>=` or `<=`,
/// `>` or `<` where `open` and the bound is outside; then a space and the unit of the low
/// bound, else the high, where `with_unit`.
fn bounds_text<'v>(
    low: Stated<'v>,
    high: Stated<'v>,
    open: bool,
    with_unit: bool,
) -> Option<String> {
    let unit = [low, high]
        .into_iter()
        .flatten()
        .find_map(|(bound, _)| attribute(bound, "@unit"))
        .filter(|_| with_unit);
    let bound =
        |stated: Stated<'v>| stated.map(|(bound, written)| (written, open && is_open(bound)));
    cascade_convert::write::bounds_text(bound(low), bound(high), unit)
}

/// **result-value.** A result's first value, of one of five kinds by its `xsi:type`: a `PQ`,
/// `INT` or `REAL`, or an `IVL_PQ` with one bound, is a quantity; an `RTO` a ratio; an `IVL_PQ`
/// with two bounds a range; a `CD`, `CE`, `CV` or `CO` is coded; an `ST` is text. A value of
/// another type is reported at the result, holding the type. Each later value is reported at
/// the result, not carried.
///
/// Each number is a node of the version, written twice: as the source wrote
/// it and as a canonical decimal, with its unit, a UCUM code. The one bound of an interval has
/// a comparator: `>=` a low, `<=` a high, `>` and `<` where the bound is not inclusive.
///
/// A value holding a number that is no decimal, or beyond twenty digits either side of the
/// point, or a bound of two that is not inclusive, is text instead: its numbers as the source
/// wrote them, the unit of a quantity as the unit's text, and no node for any of its numbers.
/// Each such number and each such bound is reported at the result, holding it.
///
/// A coded value's codes and its translations' in SNOMED CT and LOINC are carried as IRIs, and
/// one in another system is reported at the result, holding the code. Its text is the passage
/// its `originalText` references, on one line, else the text written there, else its
/// `displayName`; one with none of these and no code carried is reported, holding its type.
///
/// A value with a `nullFlavor` has no kind, and the flavor is why; one that is no NullFlavor
/// code is reported at the flavor.
struct ResultValue;

impl ResultValue {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&["value", "value-code", "number", "bound"])?;
        Ok(Box::new(ResultValue))
    }
}

impl Rule for ResultValue {
    reads!("value", "value/0/originalText");

    fn apply<'t>(&'t self, result: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let values = items(member(result, "value"));
        for _ in values.iter().skip(1) {
            out.refuse(out.gap("only-first"), "", Some(term::text("value")));
        }
        let Some(value) = values.first() else {
            return;
        };
        if let Some(flavor) = attribute(value, "@nullFlavor") {
            match ctx.codes.mapped(NULL_FLAVORS, &code_key(flavor)) {
                Some(reason) => write_absent(KIND, reason, out),
                None => out.refuse(
                    out.gap("null-flavor"),
                    "/value/0/@nullFlavor",
                    Some(term::text(flavor)),
                ),
            }
            return;
        }
        let parts = Parts::of(value);
        let refused = parts.report_refused(out);
        if let Some(kind) = parts.kind_iri(refused) {
            out.write(KIND, term::iri(kind));
        }
        if attribute(value, "@xsi:type").is_some() && !parts.is_taken() {
            out.refuse(out.gap("value"), "", Some(term::text(parts.kind)));
        }
        if refused {
            parts.write_as_text(out);
        } else if parts.kind == "ST" {
            if let Some(text) = said(value).next() {
                out.write(VALUE_TEXT, term::text(text));
            }
        } else if is_coded(parts.kind) {
            write_coded(value, parts.kind, ctx, out);
        } else {
            parts.write_numbers(out);
        }
    }
}

/// A value's data type, and the numbers it states.
struct Parts<'v> {
    value: &'v Value,
    /// Its data type, less a prefix.
    kind: &'v str,
    own: Stated<'v>,
    numerator: Stated<'v>,
    denominator: Stated<'v>,
    low: Stated<'v>,
    high: Stated<'v>,
}

impl<'v> Parts<'v> {
    fn of(value: &'v Value) -> Self {
        Parts {
            value,
            kind: type_of(value),
            own: attribute(value, "@value").map(|written| (value, written)),
            numerator: stated(value, "numerator"),
            denominator: stated(value, "denominator"),
            low: stated(value, "low"),
            high: stated(value, "high"),
        }
    }

    fn is_number(&self) -> bool {
        NUMBER_TYPES.contains(&self.kind)
    }

    fn is_ratio(&self) -> bool {
        self.kind.starts_with("RTO")
    }

    fn is_interval(&self) -> bool {
        self.kind == "IVL_PQ"
    }

    /// Whether the value is of a type the rule reads.
    fn is_taken(&self) -> bool {
        let numeric = self.is_number() || self.is_ratio() || self.is_interval();
        numeric || is_coded(self.kind) || self.kind == "ST"
    }

    /// How many bounds an interval states.
    fn bounds(&self) -> usize {
        [self.low, self.high].into_iter().flatten().count()
    }

    /// Reports each number that is no decimal, and each bound of two that is not inclusive, at
    /// the result, holding it. Whether there was any.
    fn report_refused(&self, out: &mut Out) -> bool {
        let mut refused = false;
        let numbers = [
            self.own,
            self.numerator,
            self.denominator,
            self.low,
            self.high,
        ];
        for (_, written) in numbers.into_iter().flatten() {
            if read_decimal(written).is_none() {
                refused = true;
                out.refuse(out.gap("number"), "", Some(term::text(written)));
            }
        }
        for (bound, written) in [self.low, self.high].into_iter().flatten() {
            if self.bounds() == 2 && is_open(bound) {
                refused = true;
                out.refuse(out.gap("bound"), "", Some(term::text(written)));
            }
        }
        refused
    }

    /// The kind of the value: text where a number of it was `refused`, else by its type.
    fn kind_iri(&self, refused: bool) -> Option<&'static str> {
        if refused {
            Some(TEXT_KIND)
        } else if self.is_number() || (self.is_interval() && self.bounds() == 1) {
            Some(QUANTITY_KIND)
        } else if self.is_ratio() {
            Some(RATIO_KIND)
        } else if self.is_interval() && self.bounds() == 2 {
            Some(RANGE_KIND)
        } else if is_coded(self.kind) {
            Some(CODED_KIND)
        } else if self.kind == "ST" {
            Some(TEXT_KIND)
        } else {
            None
        }
    }

    /// A value holding a refused number, as text: its numbers as the source wrote them, and
    /// the unit of a quantity as the unit's text.
    fn write_as_text(&self, out: &mut Out) {
        let text = if self.is_number() {
            self.own.map(|(_, written)| written.to_owned())
        } else if self.is_ratio() {
            let part = |part: Stated| part.map_or("", |(_, written)| written).to_owned();
            Some(format!(
                "{}:{}",
                part(self.numerator),
                part(self.denominator)
            ))
        } else {
            bounds_text(self.low, self.high, true, self.bounds() == 2)
        };
        if let Some(text) = text {
            out.write(VALUE_TEXT, term::text(text));
        }
        let unit = if self.is_number() {
            attribute(self.value, "@unit")
        } else if self.is_interval() && self.bounds() == 1 {
            [self.low, self.high]
                .into_iter()
                .flatten()
                .find_map(|(bound, _)| attribute(bound, "@unit"))
        } else {
            None
        };
        if let Some(unit) = unit {
            out.write(UNIT_TEXT, term::text(unit));
        }
    }

    /// Each number of a quantity, a ratio or a range, as a node of the version.
    fn write_numbers(&self, out: &mut Out) {
        if self.is_number() {
            if let Some(own) = self.own {
                write_number(out, RESULT_QUANTITY, "value", own, None);
            }
        } else if self.is_ratio() {
            if let Some(numerator) = self.numerator {
                write_number(out, NUMERATOR, "numerator", numerator, None);
            }
            if let Some(denominator) = self.denominator {
                write_number(out, DENOMINATOR, "denominator", denominator, None);
            }
        } else if self.is_interval() && self.bounds() == 2 {
            if let (Some(low), Some(high)) = (self.low, self.high) {
                write_number(out, RANGE_LOW, "range-low", low, None);
                write_number(out, RANGE_HIGH, "range-high", high, None);
            }
        } else if self.is_interval() {
            if let Some(low) = self.low {
                let comparator = if is_open(low.0) { ">" } else { ">=" };
                write_number(out, RESULT_QUANTITY, "value", low, Some(comparator));
            }
            if let Some(high) = self.high {
                let comparator = if is_open(high.0) { "<" } else { "<=" };
                write_number(out, RESULT_QUANTITY, "value", high, Some(comparator));
            }
        }
    }
}

/// The `originalText` elements a coded value's text is read from.
fn originals(value: &Value) -> &[Value] {
    items(member(value, "originalText"))
}

/// A coded value: its text, and its codes and its translations' in SNOMED CT and LOINC.
fn write_coded(value: &Value, kind: &str, ctx: &Ctx, out: &mut Out) {
    let originals = originals(value);
    let text = originals
        .iter()
        .find_map(|original| referenced(original, ctx))
        .map(on_one_line)
        .or_else(|| {
            originals
                .iter()
                .find_map(|original| said(original).next().map(str::to_owned))
        })
        .or_else(|| attribute(value, "@displayName").map(str::to_owned));
    let named = !originals.is_empty() || attribute(value, "@displayName").is_some();
    if let Some(text) = text {
        out.write(VALUE_TEXT, term::text(text));
    }
    let mut carried = false;
    let codings = std::iter::once(value).chain(items(member(value, "translation")));
    for coding in codings {
        let (Some(system), Some(code)) =
            (attribute(coding, "@codeSystem"), attribute(coding, "@code"))
        else {
            continue;
        };
        if !ANSWER_SYSTEMS.contains(&system_key(system).as_str()) {
            out.refuse(out.gap("value-code"), "", Some(term::text(code)));
        } else if let Some(Read::Carried(term, true)) = read(ctx.codes, system, code) {
            carried = true;
            out.write(VALUE_CODE, term);
        }
    }
    if !named && !carried {
        out.refuse(out.gap("value"), "", Some(term::text(kind)));
    }
}

/// The `text` elements a reference range's text is read from.
fn range_texts(range: &Value) -> Vec<&Value> {
    let texts = along(range, &["observationRange", "text"]);
    texts.into_iter().map(|(_, text)| text).collect()
}

/// The low and the high of each value of a range's `observationRange` elements.
fn bounds_of(range: &Value) -> Vec<(Stated<'_>, Stated<'_>)> {
    along(range, &["observationRange", "value"])
        .into_iter()
        .map(|(_, value)| (stated(value, "low"), stated(value, "high")))
        .collect()
}

/// The text of a range: the passage its `observationRange`'s `text` references, on one line;
/// else the text written there; else its value's bounds, with their unit.
fn text_of(range: &Value, ctx: &Ctx) -> Option<String> {
    let texts = range_texts(range);
    texts
        .iter()
        .find_map(|text| referenced(text, ctx))
        .map(on_one_line)
        .or_else(|| {
            texts
                .iter()
                .find_map(|text| said(text).next().map(str::to_owned))
        })
        .or_else(|| {
            bounds_of(range)
                .into_iter()
                .find_map(|(low, high)| bounds_text(low, high, false, true))
        })
}

/// **reference-range.** One reference range of a result: its only one, else the only one of
/// them interpreted `N`, normal, as HL7's C-CDA on FHIR mapping reads them ("If C-CDA includes
/// multiple reference ranges, only map the one with interpretationCode = N"). Of several with
/// not exactly one interpreted `N` (in the ObservationInterpretation code system), none is read.
/// Each range not read is reported at the result, holding its text and each bound as written,
/// not carried.
///
/// The range read is written as text: the passage its `observationRange`'s `text` references,
/// on one line; else the text written there; else its value's bounds, both with a hyphen
/// between or the one after `>=` or `<=`, and their unit. Its bounds are also numbers, nodes of
/// the version as a value's are. A bound is inside its range, so where a bound is not
/// inclusive, or is no decimal, neither bound is a node: half a range would say it is
/// one-sided. Each such bound of any range is reported at the result, holding it.
struct ReferenceRange {
    predicate: String,
}

impl ReferenceRange {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&["number", "bound", "range"])?;
        Ok(Box::new(ReferenceRange {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for ReferenceRange {
    reads!(
        "referenceRange/observationRange/text",
        "referenceRange/observationRange/value",
        "referenceRange/observationRange/interpretationCode/@code"
    );

    fn apply<'t>(&'t self, result: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let ranges = items(member(result, "referenceRange"));
        let normal: Vec<&Value> = ranges
            .iter()
            .filter(|range| {
                along(range, &["observationRange", "interpretationCode"])
                    .iter()
                    .any(|(_, code)| {
                        attribute(code, "@code") == Some("N")
                            && attribute(code, "@codeSystem").is_some_and(|system| {
                                system_key(system) == OBSERVATION_INTERPRETATION
                            })
                    })
            })
            .collect();
        let chosen = match (ranges, normal.as_slice()) {
            ([only], _) => Some(only),
            (_, [only]) => Some(*only),
            _ => None,
        };
        for range in ranges {
            if chosen.is_some_and(|chosen| std::ptr::eq(chosen, range)) {
                continue;
            }
            let mut held = Vec::new();
            held.extend(text_of(range, ctx));
            for (low, high) in bounds_of(range) {
                held.extend(
                    [low, high]
                        .into_iter()
                        .flatten()
                        .map(|(_, written)| written.to_owned()),
                );
            }
            if held.is_empty() {
                held.push("referenceRange".to_owned());
            }
            for each in held {
                out.refuse(out.gap("range"), "", Some(term::text(each)));
            }
        }
        if let Some(chosen) = chosen {
            let text = text_of(chosen, ctx);
            if let Some(text) = text {
                out.write(&self.predicate, term::text(text));
            }
        }
        for range in ranges {
            for (low, high) in bounds_of(range) {
                for (bound, written) in [low, high].into_iter().flatten() {
                    if read_decimal(written).is_none() {
                        out.refuse(out.gap("number"), "", Some(term::text(written)));
                    }
                    if is_open(bound) {
                        out.refuse(out.gap("bound"), "", Some(term::text(written)));
                    }
                }
            }
        }
        for (n, (low, high)) in chosen
            .map(bounds_of)
            .unwrap_or_default()
            .into_iter()
            .enumerate()
        {
            let refused = [low, high]
                .into_iter()
                .flatten()
                .any(|(bound, written)| is_open(bound) || read_decimal(written).is_none());
            if refused {
                continue;
            }
            if let Some(low) = low {
                write_number(out, REFERENCE_LOW, &format!("reference-low-{n}"), low, None);
            }
            if let Some(high) = high {
                write_number(
                    out,
                    REFERENCE_HIGH,
                    &format!("reference-high-{n}"),
                    high,
                    None,
                );
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{bounds_text, stated};
    use serde_json::json;

    #[test]
    fn two_bounds_are_written_with_a_hyphen_between_and_the_lows_unit_where_asked() {
        let value = json!({
            "low": [{ "@value": "1", "@unit": "mg" }],
            "high": [{ "@value": "5", "@unit": "g" }],
        });
        let (low, high) = (stated(&value, "low"), stated(&value, "high"));
        assert_eq!(
            bounds_text(low, high, true, true).as_deref(),
            Some("1-5 mg")
        );
        assert_eq!(bounds_text(low, high, true, false).as_deref(), Some("1-5"));
    }

    #[test]
    fn one_bound_is_written_after_its_sign_and_an_outside_bound_after_the_strict_one_where_open() {
        let value = json!({
            "low": [{ "@value": "1", "@inclusive": "false" }],
            "high": [{ "@value": "5", "@unit": "g" }],
        });
        let (low, high) = (stated(&value, "low"), stated(&value, "high"));
        assert_eq!(bounds_text(low, None, true, true).as_deref(), Some(">1"));
        assert_eq!(bounds_text(low, None, false, true).as_deref(), Some(">=1"));
        assert_eq!(
            bounds_text(None, high, true, true).as_deref(),
            Some("<=5 g")
        );
    }

    #[test]
    fn no_bound_is_no_text() {
        assert_eq!(bounds_text(None, None, true, true), None);
    }
}
