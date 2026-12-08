//! The rules of a laboratory result alone: its value, of one of five kinds, and its reference
//! range.

use crate::entry::{along, said};
use crate::naming::attribute;
use crate::narrative::{on_one_line, referenced};
use crate::patient::{system_key, write_absent};
use crate::statement::{code_key, read, Read};
use crate::{GAPS, NULL_FLAVORS};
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
const DECIMAL_VALUE: &str = cascade!("decimalValue");
const WRITTEN_VALUE: &str = cascade!("writtenValue");
const COMPARATOR: &str = cascade!("quantityComparator");
const UCUM_UNIT: &str = cascade!("ucumUnit");
const XSD_DECIMAL: &str = "http://www.w3.org/2001/XMLSchema#decimal";
/// The code systems a coded value's code is carried in: SNOMED CT and LOINC.
const ANSWER_SYSTEMS: [&str; 2] = ["2.16.840.1.113883.6.96", "2.16.840.1.113883.6.1"];
const CODED_TYPES: [&str; 4] = ["CD", "CE", "CV", "CO"];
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

/// A number as a node of the version named by its role: the number as written and as a
/// canonical decimal, its comparator where it has one, and its unit.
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
    let node = || Subject::Node(role.to_owned());
    out.write_on(Subject::Version, link, Object::Node(role.to_owned()));
    out.write_on(node(), DECIMAL_VALUE, term::typed(decimal, XSD_DECIMAL));
    out.write_on(node(), WRITTEN_VALUE, term::text(written));
    if let Some(comparator) = comparator {
        out.write_on(node(), COMPARATOR, term::text(comparator));
    }
    if let Some(unit) = attribute(element, "@unit") {
        out.write_on(node(), UCUM_UNIT, term::text(unit));
    }
}

/// An interval's bounds as text: both with a hyphen between, else the one after `>=` or `<=`,
/// `>` or `<` where `open` and the bound is outside; then a space and the unit of the low
/// bound, else the high, where `with_unit`.
fn bounds_text(low: Stated, high: Stated, open: bool, with_unit: bool) -> Option<String> {
    let sign = |inside: &'static str, outside: &'static str, bound: &Value| {
        if open && is_open(bound) {
            outside
        } else {
            inside
        }
    };
    let bounds = match (low, high) {
        (Some((_, low)), Some((_, high))) => format!("{low}-{high}"),
        (Some((bound, low)), None) => format!("{}{low}", sign(">=", ">", bound)),
        (None, Some((bound, high))) => format!("{}{high}", sign("<=", "<", bound)),
        (None, None) => return None,
    };
    let unit = [low, high]
        .into_iter()
        .flatten()
        .find_map(|(bound, _)| attribute(bound, "@unit"))
        .filter(|_| with_unit);
    Some(match unit {
        Some(unit) => format!("{bounds} {unit}"),
        None => bounds,
    })
}

/// **result-value.** A result's first value, of one of five kinds by its `xsi:type`: a `PQ`,
/// `INT` or `REAL`, or an `IVL_PQ` with one bound, is a quantity; an `RTO` a ratio; an `IVL_PQ`
/// with two bounds a range; a `CD`, `CE`, `CV` or `CO` is coded; an `ST` is text. A value of
/// another type is reported at the result, holding the type. Each later value is reported at
/// the result, not carried.
///
/// Each number is a node of the version named by its role, written twice: as the source wrote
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
    fn make(_: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(ResultValue))
    }
}

impl Rule for ResultValue {
    fn apply<'t>(&'t self, result: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let gap = |name: &str| format!("{GAPS}{name}");
        let values = items(member(result, "value"));
        for _ in values.iter().skip(1) {
            out.refuse(&gap("onlyFirstCarried"), "", Some(term::text("value")));
        }
        let Some(value) = values.first() else {
            return;
        };
        if let Some(flavor) = attribute(value, "@nullFlavor") {
            match ctx.codes.mapped(NULL_FLAVORS, &code_key(flavor)) {
                Some(reason) => write_absent(KIND, reason, out),
                None => out.refuse(
                    &gap("nullFlavorNotListed"),
                    "/value/0/@nullFlavor",
                    Some(term::text(flavor)),
                ),
            }
            return;
        }
        let written_type = attribute(value, "@xsi:type");
        let kind = written_type.map_or("", |written| written.rsplit(':').next().unwrap_or(written));
        let is_number = NUMBER_TYPES.contains(&kind);
        let is_ratio = kind.starts_with("RTO");
        let is_interval = kind == "IVL_PQ";
        let is_coded = CODED_TYPES.contains(&kind);
        let own: Stated = attribute(value, "@value").map(|written| (value, written));
        let numerator = stated(value, "numerator");
        let denominator = stated(value, "denominator");
        let low = stated(value, "low");
        let high = stated(value, "high");
        let bounds = [low, high].into_iter().flatten().count();

        let mut refused = false;
        for (_, written) in [own, numerator, denominator, low, high]
            .into_iter()
            .flatten()
        {
            if read_decimal(written).is_none() {
                refused = true;
                out.refuse(&gap("resultNumberRefused"), "", Some(term::text(written)));
            }
        }
        for (bound, written) in [low, high].into_iter().flatten() {
            if bounds == 2 && is_open(bound) {
                refused = true;
                out.refuse(
                    &gap("resultBoundNotInclusive"),
                    "",
                    Some(term::text(written)),
                );
            }
        }

        let kind_iri = if refused {
            Some(TEXT_KIND)
        } else if is_number || (is_interval && bounds == 1) {
            Some(QUANTITY_KIND)
        } else if is_ratio {
            Some(RATIO_KIND)
        } else if is_interval && bounds == 2 {
            Some(RANGE_KIND)
        } else if is_coded {
            Some(CODED_KIND)
        } else if kind == "ST" {
            Some(TEXT_KIND)
        } else {
            None
        };
        if let Some(kind_iri) = kind_iri {
            out.write(KIND, term::iri(kind_iri));
        }
        let taken = is_number || is_ratio || is_interval || is_coded || kind == "ST";
        if written_type.is_some() && !taken {
            out.refuse(&gap("resultValueNotCarried"), "", Some(term::text(kind)));
        }

        if refused {
            let text = if is_number {
                own.map(|(_, written)| written.to_owned())
            } else if is_ratio {
                let part = |part: Stated| part.map_or("", |(_, written)| written).to_owned();
                Some(format!("{}:{}", part(numerator), part(denominator)))
            } else {
                bounds_text(low, high, true, bounds == 2)
            };
            if let Some(text) = text {
                out.write(VALUE_TEXT, term::text(text));
            }
            let unit = if is_number {
                attribute(value, "@unit")
            } else if is_interval && bounds == 1 {
                [low, high]
                    .into_iter()
                    .flatten()
                    .find_map(|(bound, _)| attribute(bound, "@unit"))
            } else {
                None
            };
            if let Some(unit) = unit {
                out.write(UNIT_TEXT, term::text(unit));
            }
            return;
        }

        if kind == "ST" {
            if let Some(text) = said(value).next() {
                out.write(VALUE_TEXT, term::text(text));
            }
        }
        if is_coded {
            let originals = items(member(value, "originalText"));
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
                    out.refuse(
                        &gap("resultValueCodeNotCarried"),
                        "",
                        Some(term::text(code)),
                    );
                } else if let Some(Read::Carried(term, true)) = read(ctx.codes, system, code) {
                    carried = true;
                    out.write(VALUE_CODE, term);
                }
            }
            if !named && !carried {
                out.refuse(&gap("resultValueNotCarried"), "", Some(term::text(kind)));
            }
        }

        if is_number {
            if let Some(own) = own {
                write_number(out, RESULT_QUANTITY, "value", own, None);
            }
        } else if is_ratio {
            if let Some(numerator) = numerator {
                write_number(out, NUMERATOR, "numerator", numerator, None);
            }
            if let Some(denominator) = denominator {
                write_number(out, DENOMINATOR, "denominator", denominator, None);
            }
        } else if is_interval && bounds == 2 {
            if let (Some(low), Some(high)) = (low, high) {
                write_number(out, RANGE_LOW, "range-low", low, None);
                write_number(out, RANGE_HIGH, "range-high", high, None);
            }
        } else if is_interval {
            if let Some(low) = low {
                let comparator = if is_open(low.0) { ">" } else { ">=" };
                write_number(out, RESULT_QUANTITY, "value", low, Some(comparator));
            }
            if let Some(high) = high {
                let comparator = if is_open(high.0) { "<" } else { "<=" };
                write_number(out, RESULT_QUANTITY, "value", high, Some(comparator));
            }
        }
    }
}

/// The low and the high of each value of a range's `observationRange` elements.
fn bounds_of(range: &Value) -> Vec<(Stated<'_>, Stated<'_>)> {
    along(range, &["observationRange", "value"])
        .into_iter()
        .map(|(_, value)| (stated(value, "low"), stated(value, "high")))
        .collect()
}

/// **reference-range.** A result's first reference range, as text: the passage its
/// `observationRange`'s `text` references, on one line; else the text written there; else its
/// value's bounds, both with a hyphen between or the one after `>=` or `<=`, and their unit.
/// Each later range is reported at the result, not carried.
///
/// The bounds of one range are also numbers, nodes of the version as a value's are: the
/// result's only range, else the only one of them interpreted `N`, normal. A bound is inside
/// its range, so where a bound is not inclusive, or is no decimal, neither bound is a node:
/// half a range would say it is one-sided. Each such bound of any range is reported at the
/// result, holding it.
struct ReferenceRange {
    predicate: String,
}

impl ReferenceRange {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(ReferenceRange {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for ReferenceRange {
    fn apply<'t>(&'t self, result: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let gap = |name: &str| format!("{GAPS}{name}");
        let ranges = items(member(result, "referenceRange"));
        for _ in ranges.iter().skip(1) {
            out.refuse(
                &gap("onlyFirstCarried"),
                "",
                Some(term::text("referenceRange")),
            );
        }
        if let Some(first) = ranges.first() {
            let texts = along(first, &["observationRange", "text"]);
            let text = texts
                .iter()
                .find_map(|(_, text)| referenced(text, ctx))
                .map(on_one_line)
                .or_else(|| {
                    texts
                        .iter()
                        .find_map(|(_, text)| said(text).next().map(str::to_owned))
                })
                .or_else(|| {
                    bounds_of(first)
                        .into_iter()
                        .find_map(|(low, high)| bounds_text(low, high, false, true))
                });
            if let Some(text) = text {
                out.write(&self.predicate, term::text(text));
            }
        }
        for range in ranges {
            for (low, high) in bounds_of(range) {
                for (bound, written) in [low, high].into_iter().flatten() {
                    if read_decimal(written).is_none() {
                        out.refuse(&gap("resultNumberRefused"), "", Some(term::text(written)));
                    }
                    if is_open(bound) {
                        out.refuse(
                            &gap("resultBoundNotInclusive"),
                            "",
                            Some(term::text(written)),
                        );
                    }
                }
            }
        }
        let normal: Vec<&Value> = ranges
            .iter()
            .filter(|range| {
                along(range, &["observationRange", "interpretationCode"])
                    .iter()
                    .any(|(_, code)| attribute(code, "@code") == Some("N"))
            })
            .collect();
        let chosen = match (ranges, normal.as_slice()) {
            ([only], _) => Some(only),
            (_, [only]) => Some(*only),
            _ => None,
        };
        for (low, high) in chosen.map(bounds_of).unwrap_or_default() {
            let refused = [low, high]
                .into_iter()
                .flatten()
                .any(|(bound, written)| is_open(bound) || read_decimal(written).is_none());
            if refused {
                continue;
            }
            if let Some(low) = low {
                write_number(out, REFERENCE_LOW, "reference-low", low, None);
            }
            if let Some(high) = high {
                write_number(out, REFERENCE_HIGH, "reference-high", high, None);
            }
        }
    }
}
