//! The rules of a result and of an observation read as one: its value, of one of the
//! vocabulary's kinds, and its reference range.

use crate::absent::write_absent;
use crate::coded::{
    code_key, codings, is_coded, is_name, key_in, read, system_key, type_of, Read, LOINC, SNOMED_CT,
};
use crate::entry::{each, said};
use crate::naming::attribute;
use crate::narrative::{is_visible, on_one_line, referenced};
use crate::statement::{sort_among, translation_words, Among};
use crate::time::{read_time, write_time};
use crate::{NULL_FLAVORS, SPACE};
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
const BOOLEAN_KIND: &str = cascade!("BooleanResultValue");
const DATE_TIME_KIND: &str = cascade!("DateTimeResultValue");
const PERIOD_KIND: &str = cascade!("PeriodResultValue");
const VALUE_BOOLEAN: &str = cascade!("resultValueBoolean");
const VALUE_DATE_TIME: &str = cascade!("resultValueDateTime");
const PERIOD_START: &str = cascade!("resultValuePeriodStart");
const PERIOD_END: &str = cascade!("resultValuePeriodEnd");
const XSD_BOOLEAN: &str = "http://www.w3.org/2001/XMLSchema#boolean";
const VALUE_TEXT: &str = cascade!("resultValueText");
const UNIT_TEXT: &str = cascade!("resultUnitText");
const VALUE_CODE: &str = cascade!("resultValueCode");
const RESULT_QUANTITY: &str = cascade!("resultQuantity");
const NUMERATOR: &str = cascade!("resultRatioNumerator");
const DENOMINATOR: &str = cascade!("resultRatioDenominator");
const RANGE_LOW: &str = cascade!("resultValueRangeLow");
const RANGE_HIGH: &str = cascade!("resultValueRangeHigh");
const REFERENCE_RANGE: &str = cascade!("referenceRange");
const RANGE_TEXT: &str = cascade!("referenceRangeText");
const RANGE_TYPE_CODE: &str = cascade!("referenceRangeTypeCode");
const RANGE_TYPE_CODE_OTHER: &str = cascade!("referenceRangeTypeCodeInOtherSystem");
const RANGE_TYPE_TEXT: &str = cascade!("referenceRangeTypeText");
/// A reference range's key in its record, which its place in the result makes one for each.
const RANGE_KEY: &str = "reference-range";
const REFERENCE_LOW: &str = cascade!("referenceRangeLow");
const REFERENCE_HIGH: &str = cascade!("referenceRangeHigh");
const APPLIES_TO_CODE: &str = cascade!("referenceRangeAppliesToCode");
const APPLIES_TO_CODE_OTHER: &str = cascade!("referenceRangeAppliesToCodeInOtherSystem");
const APPLIES_TO_TEXT: &str = cascade!("referenceRangeAppliesToText");
const AGE_LOW: &str = cascade!("referenceRangeAgeLow");
const AGE_HIGH: &str = cascade!("referenceRangeAgeHigh");
/// The codes of a criterion that asks an age: LOINC's Age, Age calculated, Age - Reported and Age
/// estimated, and SNOMED CT's Age and Current chronological age.
const AGE: [(&str, &str); 6] = [
    (LOINC, "30525-0"),
    (LOINC, "29553-5"),
    (LOINC, "21612-7"),
    (LOINC, "21611-9"),
    (SNOMED_CT, "397669002"),
    (SNOMED_CT, "424144002"),
];
/// The answers yes and no, of SNOMED CT, LOINC and HL7's table 0136: each answers its criterion's
/// question and names no one.
const YES_NO: [(&str, &str); 6] = [
    (SNOMED_CT, "373066001"),
    (SNOMED_CT, "373067005"),
    (LOINC, "LA33-6"),
    (LOINC, "LA32-8"),
    ("2.16.840.1.113883.12.136", "y"),
    ("2.16.840.1.113883.12.136", "n"),
];
/// The UCUM units of time an age is stated in.
pub(crate) const AGE_UNITS: [&str; 7] = ["a", "mo", "wk", "d", "h", "min", "s"];
/// The code systems a coded value's code is carried in: SNOMED CT and LOINC.
const ANSWER_SYSTEMS: [&str; 2] = [SNOMED_CT, LOINC];
const NUMBER_TYPES: [&str; 3] = ["PQ", "INT", "REAL"];
/// The nullFlavors, in lower case, that say a value exists outside the set it was to be drawn
/// from: HL7's `OTH`, "not a member of the set of permitted data elements", and its child `UNC`,
/// not yet encoded.
const UNLISTED: [&str; 2] = ["oth", "unc"];
const UCUM: &str = "2.16.840.1.113883.6.8";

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

/// A number as a node under `parent`, under `link`: the number as written and as a canonical
/// decimal, its comparator where it has one, and its unit, where that is not blank. `role` is the
/// node's key in this record alone, one for each number; the converter names the node by its
/// link and content.
fn write_number(
    out: &mut Out,
    parent: Subject,
    link: &'static str,
    role: &str,
    (element, written): (&Value, &str),
    comparator: Option<&str>,
) {
    let Some(decimal) = read_decimal(written) else {
        return;
    };
    out.write_on(parent, link, Object::Node(role.to_owned()));
    let read = cascade_convert::write::Quantity {
        written,
        canonical: &decimal,
        comparator,
        ucum: attribute(element, "@unit")
            .filter(|unit| !unit.trim_matches(SPACE).is_empty())
            .map(term::text),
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

/// **result-value.** A result's first value, of a kind by its `xsi:type`: a `PQ`, `INT` or
/// `REAL`, or an `IVL_PQ` with one bound, is a quantity; an `RTO` a ratio; an `IVL_PQ` with two
/// bounds a range; a `CD`, `CE`, `CV` or `CO` is coded; an `ST` or an `ED` is text, an `ED`'s the
/// passage it references, else its own; a `BL` is a boolean; a `TS` a date-time; an `IVL_TS` a
/// period. A value of another type, or of none, is reported at the result, holding the type, and
/// so is one that states nothing of its kind. Each later value is reported at the result, not
/// carried.
///
/// An `ED` in base64, compressed or of a media type that is no text is reported. A `BL`, a `TS`
/// or an `IVL_TS` that its kind cannot hold whole is not carried at all: a value that is no
/// boolean or no time, and of an `IVL_TS` a `value`, a `width`, a `center` or a bound that is not
/// inclusive. A bound of a period with a `nullFlavor` is why that bound is absent.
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
/// A coded value with no words and no code carried is no value, and is reported. A qualifier of a
/// coded value is reported: no term holds it. An `IVL_PQ` with a `width` or a `center` is not
/// carried.
///
/// A value with `OTH` or `UNC` that states what it is, is that value, with no absent reason: a
/// coded one its words and codes, or a translation's; a `PQ` its translation's number and unit;
/// an `ST` or an `ED` its text. Any other value with a `nullFlavor`, and one of these that states
/// none of that, has no kind, and the flavor is why; one that is no NullFlavor code is reported
/// at the flavor. A value's words and codes are held only beside a kind, so what else such a
/// value states is reported at the result, holding it.
struct ResultValue;

impl ResultValue {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&[
            "value",
            "value-code",
            "number",
            "bound",
            "absent-detail",
            "qualifier",
        ])?;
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
            if UNLISTED.contains(&code_key(flavor).as_str()) && write_unlisted(value, ctx, out) {
                return;
            }
            match ctx.codes.mapped(NULL_FLAVORS, &code_key(flavor)) {
                Some(reason) => write_absent(KIND, reason, out),
                None => out.refuse(
                    out.gap("null-flavor"),
                    "/value/0/@nullFlavor",
                    Some(term::text(flavor)),
                ),
            }
            let mut stated = Vec::new();
            stated_in(value, ctx, &mut stated);
            for held in stated {
                out.refuse(out.gap("absent-detail"), "", Some(term::text(held)));
            }
            return;
        }
        match type_of(value) {
            "ED" | "ST" => return write_words(value, ctx, out),
            "BL" => return write_boolean(value, out),
            "TS" => return write_moment(value, out),
            "IVL_TS" => return write_period(value, ctx, out),
            "IVL_PQ" => {
                if let Some(part) = part_of(value, &["width", "center"]) {
                    return refuse_value(part, out);
                }
            }
            _ => {}
        }
        let parts = Parts::of(value);
        let refused = parts.report_refused(out);
        let kind = parts
            .kind_iri(refused)
            .filter(|_| !parts.states_no_number());
        let Some(kind) = kind else {
            if attribute(value, "@xsi:type").is_some() || states_something(value) {
                let held = Some(parts.kind).filter(|name| !name.is_empty());
                out.refuse(
                    out.gap("value"),
                    "",
                    Some(term::text(held.unwrap_or("value"))),
                );
            }
            return;
        };
        if !refused && is_coded(parts.kind) {
            return write_coded(value, parts.kind, false, ctx, out);
        }
        out.write(KIND, term::iri(kind));
        if refused {
            parts.write_as_text(out);
        } else {
            parts.write_numbers(out);
        }
    }
}

/// Writes a value whose nullFlavor is `OTH` or `UNC` from what it states. False, having written
/// and reported nothing, where it states nothing of its type that can be read.
fn write_unlisted(value: &Value, ctx: &Ctx, out: &mut Out) -> bool {
    match type_of(value) {
        "ED" | "ST" => {
            let stated = words_in(value, ctx).is_ok();
            if stated {
                write_words(value, ctx, out);
            }
            stated
        }
        "PQ" => write_translated(value, ctx, out),
        kind if is_coded(kind) => {
            let stated = coded_text(value, true, ctx).is_some()
                || answers(value).any(|coding| answer_code(coding, ctx).is_some());
            if stated {
                write_coded(value, kind, true, ctx, out);
            }
            stated
        }
        _ => false,
    }
}

/// A `PQ`'s first translation with a number that is a decimal, as a quantity: its unit is the
/// code the translation writes, a UCUM unit where its code system is UCUM, else the unit's text;
/// else its `displayName`. Every other number, and every other part the value states, is
/// reported, words whole. False, having written and reported nothing, where no translation holds
/// a decimal.
fn write_translated(value: &Value, ctx: &Ctx, out: &mut Out) -> bool {
    let numbers: Vec<(&Value, &str)> = items(member(value, "translation"))
        .iter()
        .filter_map(|translation| Some((translation, attribute(translation, "@value")?)))
        .collect();
    let Some((at, translation, written, decimal)) =
        numbers
            .iter()
            .enumerate()
            .find_map(|(at, (translation, written))| {
                Some((at, *translation, *written, read_decimal(written)?))
            })
    else {
        return false;
    };
    for (other, (_, held)) in numbers.iter().enumerate() {
        if read_decimal(held).is_none() {
            out.refuse(out.gap("number"), "", Some(term::text(*held)));
        } else if other != at {
            out.refuse(out.gap("only-first"), "", Some(term::text(*held)));
        }
    }
    if let Some(own) = attribute(value, "@value") {
        out.refuse(out.gap("only-first"), "", Some(term::text(own)));
    }
    let stated = |name| attribute(translation, name).filter(|held: &&str| is_visible(held));
    let code = stated("@code");
    let ucum = code.filter(|_| {
        attribute(translation, "@codeSystem").is_some_and(|system| system_key(system) == UCUM)
    });
    let unit = code.or_else(|| stated("@displayName"));
    out.write(KIND, term::iri(QUANTITY_KIND));
    out.write_on(
        Subject::Version,
        RESULT_QUANTITY,
        Object::Node("value".to_owned()),
    );
    let read = cascade_convert::write::Quantity {
        written,
        canonical: &decimal,
        comparator: None,
        ucum: ucum.map(term::text),
        unit: unit.filter(|_| ucum.is_none()).map(term::text),
    };
    cascade_convert::write::quantity("value", read, out);
    let unit_from = if code.is_some() {
        "@code"
    } else {
        "@displayName"
    };
    for held in unwritten(value, at, unit_from, ucum.is_some(), ctx) {
        out.refuse(out.gap("value"), "", Some(term::text(held)));
    }
    true
}

/// What a `PQ` states beside its numbers and what is written of its translation `at`: the unit
/// written, from `unit_from`, and a code system that says the unit is UCUM.
fn unwritten(value: &Value, at: usize, unit_from: &str, ucum: bool, ctx: &Ctx) -> Vec<String> {
    let mut rest = value.clone();
    let mut held = Vec::new();
    let mut translations: Vec<&mut Value> = match rest.get_mut("translation") {
        Some(Value::Array(translations)) => translations.iter_mut().collect(),
        Some(translation) => vec![translation],
        None => Vec::new(),
    };
    for (place, translation) in translations.iter_mut().enumerate() {
        let system = attribute(translation, "@codeSystem")
            .filter(|system| system_key(system) != UCUM || (place == at && !ucum));
        held.extend(system.map(str::to_owned));
        if let Some(members) = translation.as_object_mut() {
            members.remove("@value");
            if place == at {
                members.remove(unit_from);
            }
        }
    }
    held.extend(attribute(value, "@unit").map(str::to_owned));
    if let Some(members) = rest.as_object_mut() {
        members.remove("@value");
    }
    stated_in(&rest, ctx, &mut held);
    held
}

/// Everything a value and its parts state, each as one text: a number with its unit, a code, a
/// name, text written or referenced.
fn stated_in(element: &Value, ctx: &Ctx, found: &mut Vec<String>) {
    if let Some(written) = attribute(element, "@value") {
        found.push(match attribute(element, "@unit") {
            Some(unit) => format!("{written} {unit}"),
            None => written.to_owned(),
        });
    }
    for name in ["@code", "@displayName"] {
        found.extend(attribute(element, name).map(str::to_owned));
    }
    let passage = referenced(element, ctx).map(on_one_line);
    found.extend(said(element).map(on_one_line));
    for (name, held) in element.as_object().into_iter().flatten() {
        if name.starts_with(['@', '#']) || (name == "reference" && passage.is_some()) {
            continue;
        }
        for part in items(Some(held)) {
            stated_in(part, ctx, found);
        }
    }
    found.extend(passage);
}

/// Reports a value that is not carried, holding `held`.
fn refuse_value(held: &str, out: &mut Out) {
    out.refuse(out.gap("value"), "", Some(term::text(held)));
}

/// The text of an `ED` or an `ST`, the passage it references, on one line, else the text written
/// in it, and the text written in it where the passage says otherwise; or, where it has none
/// that can be read, what to report it as holding.
fn words_in<'v>(value: &'v Value, ctx: &Ctx) -> Result<(String, Option<String>), &'v str> {
    let encoded = attribute(value, "@representation")
        .filter(|representation| representation.eq_ignore_ascii_case("B64"))
        .or_else(|| attribute(value, "@compression"))
        .or_else(|| {
            attribute(value, "@mediaType")
                .filter(|media| !media.to_ascii_lowercase().starts_with("text/"))
        });
    if let Some(encoded) = encoded {
        return Err(encoded);
    }
    let own = || {
        let runs: Vec<&str> = said(value).collect();
        Some(runs.join(" ")).filter(|text| !text.is_empty())
    };
    let passage = referenced(value, ctx)
        .map(on_one_line)
        .filter(|passage| !passage.is_empty());
    let other = match (&passage, own()) {
        (Some(passage), Some(own)) if *passage != own => Some(own),
        _ => None,
    };
    let Some(text) = passage.or_else(own) else {
        let reference = items(member(value, "reference"))
            .iter()
            .find_map(|reference| attribute(reference, "@value"));
        return Err(reference.unwrap_or(type_of(value)));
    };
    Ok((text, other))
}

/// An `ED` or an `ST`: its text, or a report of why it has none.
fn write_words(value: &Value, ctx: &Ctx, out: &mut Out) {
    let (text, other) = match words_in(value, ctx) {
        Ok(words) => words,
        Err(held) => return refuse_value(held, out),
    };
    if let Some(other) = other {
        out.refuse(out.gap("only-first"), "", Some(term::text(other)));
    }
    out.write(KIND, term::iri(TEXT_KIND));
    out.write(VALUE_TEXT, term::text(text));
}

fn write_boolean(value: &Value, out: &mut Out) {
    match attribute(value, "@value") {
        Some(written @ ("true" | "false")) => {
            out.write(KIND, term::iri(BOOLEAN_KIND));
            out.write(VALUE_BOOLEAN, term::typed(written, XSD_BOOLEAN));
        }
        written => refuse_value(written.unwrap_or("BL"), out),
    }
}

/// The name of a part of an interval that no value of a kind holds.
fn part_of<'a>(value: &Value, names: &[&'a str]) -> Option<&'a str> {
    names
        .iter()
        .copied()
        .find(|name| member(value, name).is_some())
}

fn write_moment(value: &Value, out: &mut Out) {
    if let Some(part) = part_of(value, &["low", "high", "width", "center"]) {
        return refuse_value(part, out);
    }
    match attribute(value, "@value") {
        Some(written) if read_time(written).is_some() => {
            out.write(KIND, term::iri(DATE_TIME_KIND));
            write_time(VALUE_DATE_TIME, written, "", out);
        }
        written => refuse_value(written.unwrap_or("TS"), out),
    }
}

/// An `IVL_TS`: its low and its high, each a time or why there is none, or nothing of it.
fn write_period(value: &Value, ctx: &Ctx, out: &mut Out) {
    if let Some(point) = attribute(value, "@value") {
        return refuse_value(point, out);
    }
    if let Some(part) = part_of(value, &["width", "center"]) {
        return refuse_value(part, out);
    }
    let mut times = Vec::new();
    let mut absent = Vec::new();
    let mut refused = false;
    for (name, predicate) in [("low", PERIOD_START), ("high", PERIOD_END)] {
        let Some(bound) = items(member(value, name)).first() else {
            continue;
        };
        if let Some(written) = attribute(bound, "@value") {
            if read_time(written).is_none() {
                refused = true;
                refuse_value(written, out);
            } else if is_open(bound) {
                refused = true;
                out.refuse(out.gap("bound"), "", Some(term::text(written)));
            }
            times.push((predicate, written));
        } else if let Some(flavor) = attribute(bound, "@nullFlavor") {
            match ctx.codes.mapped(NULL_FLAVORS, &code_key(flavor)) {
                Some(reason) => absent.push((predicate, reason)),
                None => out.refuse(out.gap("null-flavor"), "", Some(term::text(flavor))),
            }
        }
    }
    if refused {
        return;
    }
    if times.is_empty() && absent.is_empty() {
        return refuse_value("IVL_TS", out);
    }
    out.write(KIND, term::iri(PERIOD_KIND));
    for (predicate, written) in times {
        write_time(predicate, written, "", out);
    }
    for (predicate, reason) in absent {
        write_absent(predicate, reason, out);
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

    /// Whether it is a number that states none.
    fn states_no_number(&self) -> bool {
        self.is_number() && self.own.is_none()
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
                write_number(out, Subject::Version, RESULT_QUANTITY, "value", own, None);
            }
        } else if self.is_ratio() {
            if let Some(numerator) = self.numerator {
                write_number(
                    out,
                    Subject::Version,
                    NUMERATOR,
                    "numerator",
                    numerator,
                    None,
                );
            }
            if let Some(denominator) = self.denominator {
                write_number(
                    out,
                    Subject::Version,
                    DENOMINATOR,
                    "denominator",
                    denominator,
                    None,
                );
            }
        } else if self.is_interval() && self.bounds() == 2 {
            if let (Some(low), Some(high)) = (self.low, self.high) {
                write_number(out, Subject::Version, RANGE_LOW, "range-low", low, None);
                write_number(out, Subject::Version, RANGE_HIGH, "range-high", high, None);
            }
        } else if self.is_interval() {
            if let Some(low) = self.low {
                let comparator = if is_open(low.0) { ">" } else { ">=" };
                write_number(
                    out,
                    Subject::Version,
                    RESULT_QUANTITY,
                    "value",
                    low,
                    Some(comparator),
                );
            }
            if let Some(high) = self.high {
                let comparator = if is_open(high.0) { "<" } else { "<=" };
                write_number(
                    out,
                    Subject::Version,
                    RESULT_QUANTITY,
                    "value",
                    high,
                    Some(comparator),
                );
            }
        }
    }
}

/// The `originalText` elements a coded value's text is read from.
fn originals(value: &Value) -> &[Value] {
    items(member(value, "originalText"))
}

/// A coded value's text: the passage its `originalText` references, else the text written there,
/// else its `displayName`. Under `OTH` or `UNC` (`unlisted`), a `displayName` that only names a
/// nullFlavor is no text, and a translation's words are, as a condition's name is read.
fn coded_text(value: &Value, unlisted: bool, ctx: &Ctx) -> Option<String> {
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
        .or_else(|| {
            attribute(value, "@displayName")
                .filter(|display| !unlisted || is_name(display))
                .map(str::to_owned)
        })
        .filter(|text| is_visible(text));
    text.or_else(|| {
        items(member(value, "translation"))
            .iter()
            .filter(|_| unlisted)
            .find_map(|translation| translation_words(translation, ctx))
            .map(|(_, words)| words)
    })
}

/// A coded value and its translations.
fn answers(value: &Value) -> impl Iterator<Item = &Value> {
    std::iter::once(value).chain(items(member(value, "translation")))
}

/// A coding's code where it is one a coded value carries: of SNOMED CT or LOINC, as an IRI.
fn answer_code(coding: &Value, ctx: &Ctx) -> Option<term::Term> {
    let system = attribute(coding, "@codeSystem")?;
    let code = attribute(coding, "@code")?;
    match read(ctx.codes, system, code) {
        Some(Read::Carried(term, true))
            if ANSWER_SYSTEMS.contains(&system_key(system).as_str()) =>
        {
            Some(term)
        }
        _ => None,
    }
}

/// A coded value: its text, and its codes and its translations' in SNOMED CT and LOINC.
fn write_coded(value: &Value, kind: &str, unlisted: bool, ctx: &Ctx, out: &mut Out) {
    let text = coded_text(value, unlisted, ctx);
    let mut codes = Vec::new();
    for coding in answers(value) {
        for qualifier in items(member(coding, "qualifier")) {
            let mut stated = Vec::new();
            for part in ["value", "name"] {
                for held in items(member(qualifier, part)) {
                    stated.extend(attribute(held, "@displayName").map(str::to_owned));
                    stated.extend(attribute(held, "@code").map(str::to_owned));
                }
            }
            let held = stated.into_iter().next().map(term::text);
            out.refuse(out.gap("qualifier"), "", held);
        }
        let Some(code) = attribute(coding, "@code") else {
            continue;
        };
        let system = attribute(coding, "@codeSystem");
        let answered =
            system.is_some_and(|system| ANSWER_SYSTEMS.contains(&system_key(system).as_str()));
        // Under `OTH` or `UNC`, a code with no code system is a part that cannot be read.
        if !answered && (system.is_some() || unlisted) {
            out.refuse(out.gap("value-code"), "", Some(term::text(code)));
        }
        codes.extend(answer_code(coding, ctx));
    }
    if text.is_none() && codes.is_empty() {
        return refuse_value(kind, out);
    }
    out.write(KIND, term::iri(CODED_KIND));
    if let Some(text) = text {
        out.write(VALUE_TEXT, term::text(text));
    }
    for code in codes {
        out.write(VALUE_CODE, code);
    }
}

/// The text of a range: the passage its `text` references, on one line; else the text written
/// there; else, where `from_bounds`, its value's bounds, with their unit.
fn text_of(range: &Value, from_bounds: bool, ctx: &Ctx) -> Option<String> {
    let texts = items(member(range, "text"));
    let one_line = |text: &str| Some(on_one_line(text)).filter(|line| !line.is_empty());
    texts
        .iter()
        .find_map(|text| referenced(text, ctx).and_then(one_line))
        .or_else(|| {
            texts
                .iter()
                .find_map(|text| said(text).next().map(str::to_owned))
        })
        .or_else(|| {
            let (low, high) = bounds_of(range);
            bounds_text(low, high, false, true).filter(|_| from_bounds)
        })
}

/// Whether a range's `value` is an interval: it has a low or a high.
fn is_interval(value: &Value) -> bool {
    ["low", "high"]
        .iter()
        .any(|name| !items(member(value, name)).is_empty())
}

/// Whether a range's `value` states anything, not only a `nullFlavor`.
fn states_something(value: &Value) -> bool {
    said(value).next().is_some()
        || ["@value", "@code", "@displayName"]
            .iter()
            .any(|name| attribute(value, name).is_some())
        || ["originalText", "center", "width", "translation"]
            .iter()
            .any(|name| !items(member(value, name)).is_empty())
}

/// The text a range's `value` states that is not an interval: an `ST`'s content, a coded value's
/// `originalText` or else its `displayName`, on one line.
fn value_text(value: &Value, ctx: &Ctx) -> Option<String> {
    let one_line = |text: &str| Some(on_one_line(text)).filter(|line| !line.is_empty());
    if is_coded(type_of(value)) {
        type_text(value, ctx).or_else(|| attribute(value, "@displayName").and_then(one_line))
    } else if type_of(value) == "ST" {
        referenced(value, ctx)
            .and_then(one_line)
            .or_else(|| said(value).next().and_then(one_line))
    } else {
        None
    }
}

/// The low and the high of a range's `value`.
fn bounds_of(range: &Value) -> (Stated<'_>, Stated<'_>) {
    items(member(range, "value"))
        .first()
        .map_or((None, None), |value| {
            (stated(value, "low"), stated(value, "high"))
        })
}

/// Who a range's `sdtc:precondition1` elements say it applies to.
#[derive(Default)]
struct Population<'v> {
    codes: Vec<(term::Term, bool)>,
    texts: Vec<String>,
    age_low: Stated<'v>,
    age_high: Stated<'v>,
}

/// Whether a coding is one of those listed, each a code system's OID and a code's key.
fn is_among(coding: &Value, listed: &[(&str, &str)]) -> bool {
    listed.iter().any(|(system, code)| {
        key_in(coding, system).is_some_and(|key| key.eq_ignore_ascii_case(code))
    })
}

/// The bounds an age criterion's `value` states, where the age terms hold them: at least one of
/// a low and a high, each inclusive, a decimal and in a UCUM unit of time, and no `width` or
/// `center`, which would set an end the two bounds do not.
fn ages(value: &Value) -> Option<(Stated<'_>, Stated<'_>)> {
    if ["width", "center"]
        .into_iter()
        .any(|end| member(value, end).is_some())
    {
        return None;
    }
    let bounds = [stated(value, "low"), stated(value, "high")];
    let held = bounds.iter().flatten().all(|(bound, written)| {
        !is_open(bound)
            && read_decimal(written).is_some()
            && attribute(bound, "@unit").is_some_and(|unit| AGE_UNITS.contains(&unit))
    });
    let every_end_read = ["low", "high"]
        .into_iter()
        .zip(&bounds)
        .all(|(name, bound)| items(member(value, name)).is_empty() || bound.is_some());
    (held && every_end_read && bounds.iter().any(Option::is_some)).then_some((bounds[0], bounds[1]))
}

/// What the preconditions of a range say of who it applies to; or, where they cannot all be
/// carried, what of the first that cannot is reported.
///
/// FHIR's `appliesTo` is an AND, so preconditions joined by any other conjunction cannot. Each
/// criterion is carried as its age, where its code asks one and the age terms hold its `value`;
/// else as the codes of its `value` and of its translations; and as its `text`, beside either or,
/// where it has no `value`, alone. One whose `value` is a yes or a no or is held by no term, or
/// that gives none of these, cannot; and no precondition can where there are several and one
/// states no conjunction, which CDA makes 1..1.
fn population<'v>(range: &'v Value, ctx: &Ctx) -> Result<Population<'v>, Option<String>> {
    let mut population = Population::default();
    let preconditions = items(member(range, "sdtc:precondition1"));
    for precondition in preconditions {
        let joined = items(member(precondition, "sdtc:conjunctionCode"))
            .iter()
            .find_map(|conjunction| attribute(conjunction, "@code"));
        if let Some(other) = joined.filter(|joined| *joined != "AND") {
            return Err(Some(other.to_owned()));
        }
        if joined.is_none() && preconditions.len() > 1 {
            return Err(items(member(precondition, "sdtc:conjunctionCode"))
                .iter()
                .find_map(|conjunction| attribute(conjunction, "@nullFlavor"))
                .map(str::to_owned));
        }
        let Some(criterion) = items(member(precondition, "sdtc:criterion1")).first() else {
            return Err(None);
        };
        let asked = items(member(criterion, "code")).first();
        let held = asked
            .and_then(|code| attribute(code, "@code"))
            .map(str::to_owned);
        let value = items(member(criterion, "value")).first();
        let codings: Vec<&Value> = value
            .iter()
            .flat_map(|value| std::iter::once(*value).chain(items(member(value, "translation"))))
            .collect();
        if let Some(answer) = codings.iter().find(|coding| is_among(coding, &YES_NO)) {
            return Err(attribute(answer, "@code").map(str::to_owned));
        }
        if value.is_some_and(|value| type_of(value) == "BL") {
            return Err(held);
        }
        let age = value
            .filter(|_| asked.is_some_and(|code| is_among(code, &AGE)))
            .and_then(ages);
        let text = items(member(criterion, "text")).iter().find_map(|text| {
            referenced(text, ctx)
                .map(on_one_line)
                .or_else(|| said(text).next().map(str::to_owned))
                .filter(|line| !line.is_empty())
        });
        if let Some((low, high)) = age {
            let twice = (low.is_some() && population.age_low.is_some())
                || (high.is_some() && population.age_high.is_some());
            if twice {
                return Err(held);
            }
            population.age_low = population.age_low.or(low);
            population.age_high = population.age_high.or(high);
        } else {
            let mut coded = false;
            for coding in codings {
                let (Some(system), Some(code)) =
                    (attribute(coding, "@codeSystem"), attribute(coding, "@code"))
                else {
                    continue;
                };
                if let Some(Read::Carried(term, iri)) = read(ctx.codes, system, code) {
                    population.codes.push((term, iri));
                    coded = true;
                }
            }
            // A value no term holds is part of the criterion: its text alone would read wider.
            if !coded && (value.is_some() || text.is_none()) {
                return Err(held);
            }
        }
        population.texts.extend(text);
    }
    Ok(population)
}

impl Population<'_> {
    /// Writes it on a range's node, whose key is `key`.
    fn write(self, key: &str, out: &mut Out<'_, '_>) {
        let on = Subject::Node(key.to_owned());
        for (term, iri) in self.codes {
            let predicate = if iri {
                APPLIES_TO_CODE
            } else {
                APPLIES_TO_CODE_OTHER
            };
            out.write_on(on.clone(), predicate, term);
        }
        for text in self.texts {
            out.write_on(on.clone(), APPLIES_TO_TEXT, term::text(text));
        }
        for (link, role, age) in [
            (AGE_LOW, "age-low", self.age_low),
            (AGE_HIGH, "age-high", self.age_high),
        ] {
            if let Some(age) = age {
                write_number(out, on.clone(), link, &format!("{key}-{role}"), age, None);
            }
        }
    }
}

/// **reference-range.** Each reference range of a result, an `observationRange`, is a node of
/// the version, whatever its type: HL7's C-CDA on FHIR mapping reads only the one interpreted `N`
/// ("If C-CDA includes multiple reference ranges, only map the one with interpretationCode = N",
/// CF-results), and the pod keeps every one, so that no range is lost and none is read as normal
/// that the source did not say is. Two that say the same in every value are one node, as the
/// converter names it, without a report.
///
/// The range's text is the passage its `text` references, on one line; else the text written
/// there; else its value's bounds, both with a hyphen between or the one after `>=` or `<=`, and
/// their unit. Its bounds are also numbers, nodes of the range as a value's are of the version. A
/// bound is inside its range, so where a bound is not inclusive, is no decimal, or states a unit
/// and no number, neither bound is a node: half a range would say it is one-sided. A bound that
/// is not inclusive or states no number is also left out of the text written from the bounds,
/// which an `inclusive` or a missing number would make untrue. Each such bound is reported at the
/// result, holding it, and one that states no number at its place.
///
/// Its type is what its `interpretationCode` states: each code of the code and its translations
/// that is in a system the row's `systems` lists as an IRI, and one in a system with no IRI form
/// typed by its system, the source's own code and never read as another; a translation in any
/// other system, or with no code, is reported as `codes-among` reports it, and a translation
/// with no code or no code system is reported under the gap of the one it lacks. The code's
/// `originalText`, as a coded value's is read, is the type's text. No `interpretationCode` is no
/// type. A range whose `interpretationCode` is stated but none of whose codings, its own or a
/// translation's, is carried (a `nullFlavor`, no code or a blank one, a code of a system the row
/// does not list) and has no text for it is no node and is reported once at the range: written
/// with no type it would read as the normal range, which the source did not state. A range that
/// states none of these makes no node.
///
/// Who it applies to is what its `sdtc:precondition1` elements state, as `population` reads them,
/// on a node that states something. A range whose preconditions cannot all be carried is no node
/// and is reported once at the range: written without them it would say it applies to everyone.
///
/// A range's `value` that is not an interval (an `ST`, a coded value, a quantity, an interval of
/// a centre and a width) is the range's text where the range has no text of its own and the value
/// has one (an `ST`'s content, a coded value's `originalText` or `displayName`); otherwise it is
/// reported at the value, holding that text or its `xsi:type`.
struct ReferenceRange {
    systems: Vec<String>,
}

/// The text of a type: the passage its `originalText` references, on one line; else the text
/// written there.
fn type_text(coded: &Value, ctx: &Ctx) -> Option<String> {
    let originals = originals(coded);
    let one_line = |text: &str| Some(on_one_line(text)).filter(|line| !line.is_empty());
    originals
        .iter()
        .find_map(|original| referenced(original, ctx).and_then(one_line))
        .or_else(|| {
            originals
                .iter()
                .find_map(|original| said(original).next().and_then(one_line))
        })
}

impl ReferenceRange {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&[
            "number",
            "bound",
            "no-number",
            "type",
            "code",
            "code-system",
            "value",
            "criterion",
        ])?;
        Ok(Box::new(ReferenceRange {
            systems: row
                .text("systems")?
                .split_whitespace()
                .map(str::to_owned)
                .collect(),
        }))
    }

    /// The type of a range, written on its node: whether it stated any.
    fn write_type(&self, range: &Value, on: &Subject, ctx: &Ctx, out: &mut Out<'_, '_>) -> bool {
        let Some(coded) = items(member(range, "interpretationCode")).first() else {
            return false;
        };
        let mut wrote = false;
        let codings = std::iter::once(coded).chain(items(member(coded, "translation")));
        for coding in codings {
            match sort_among(coding, &self.systems, true, ctx.codes) {
                Some(Among::Listed(code)) => {
                    out.write_on(on.clone(), RANGE_TYPE_CODE, code);
                    wrote = true;
                }
                Some(Among::Other(code)) => {
                    out.write_on(on.clone(), RANGE_TYPE_CODE_OTHER, code);
                    wrote = true;
                }
                Some(Among::Not(gap, system)) => {
                    out.refuse(out.gap(gap), "", Some(term::text(system)));
                }
                None if !std::ptr::eq(coding, coded) => {
                    let (code, system) =
                        (attribute(coding, "@code"), attribute(coding, "@codeSystem"));
                    match (code, system) {
                        (None, held) => out.refuse(out.gap("code"), "", held.map(term::text)),
                        (Some(held), None) => {
                            out.refuse(out.gap("code-system"), "", Some(term::text(held)));
                        }
                        _ => {}
                    }
                }
                None => {}
            }
        }
        let text = type_text(coded, ctx);
        if let Some(text) = text {
            out.write_on(on.clone(), RANGE_TYPE_TEXT, term::text(text));
            wrote = true;
        }
        wrote
    }
}

impl Rule for ReferenceRange {
    reads!(
        "text",
        "value",
        "sdtc:precondition1",
        "interpretationCode/@code",
        "interpretationCode/@codeSystem",
        "interpretationCode/@nullFlavor",
        "interpretationCode/originalText",
        "interpretationCode/translation/@code",
        "interpretationCode/translation/@codeSystem"
    );

    fn apply<'t>(&'t self, range: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        if let Some(coded) = items(member(range, "interpretationCode")).first() {
            let carried = std::iter::once(coded)
                .chain(items(member(coded, "translation")))
                .any(|coding| {
                    matches!(
                        sort_among(coding, &self.systems, true, ctx.codes),
                        Some(Among::Listed(_) | Among::Other(_))
                    )
                });
            if !carried && type_text(coded, ctx).is_none() {
                let stated = attribute(coded, "@code").or_else(|| attribute(coded, "@nullFlavor"));
                out.refuse(out.gap("type"), pointer, stated.map(term::text));
                return;
            }
        }
        let population = match population(range, ctx) {
            Ok(population) => population,
            Err(held) => {
                out.refuse(out.gap("criterion"), pointer, held.map(term::text));
                return;
            }
        };
        let key = format!("{RANGE_KEY}{}{pointer}", ctx.record.step);
        let on = Subject::Node(key.clone());
        let mut wrote = false;
        let (low, high) = bounds_of(range);
        let mut refused = false;
        let mut left_out = false;
        for (bound, written) in [low, high].into_iter().flatten() {
            if read_decimal(written).is_none() {
                refused = true;
                out.refuse(out.gap("number"), "", Some(term::text(written)));
            }
            if is_open(bound) {
                refused = true;
                left_out = true;
                out.refuse(out.gap("bound"), "", Some(term::text(written)));
            }
        }
        for value in items(member(range, "value")).iter().take(1) {
            for name in ["low", "high"] {
                for (step, bound) in each(value, name) {
                    let unit = attribute(bound, "@unit");
                    if let (None, Some(unit)) = (attribute(bound, "@value"), unit) {
                        refused = true;
                        left_out = true;
                        let at = format!("{pointer}/value/0{step}");
                        out.refuse(out.gap("no-number"), &at, Some(term::text(unit)));
                    }
                }
            }
        }
        let mut text = text_of(range, !left_out, ctx);
        if let Some(value) = items(member(range, "value")).first() {
            if !is_interval(value) && states_something(value) {
                let said = value_text(value, ctx);
                if text.is_none() && said.is_some() {
                    text = said;
                } else {
                    let held = said.unwrap_or_else(|| {
                        Some(type_of(value))
                            .filter(|name| !name.is_empty())
                            .unwrap_or("value")
                            .to_owned()
                    });
                    let at = format!("{pointer}/value/0");
                    out.refuse(out.gap("value"), &at, Some(term::text(held)));
                }
                // The text says what a coded value says, and no term holds its code.
                if is_coded(type_of(value)) && text.is_some() {
                    for coding in codings(value) {
                        if let Some(code) = attribute(coding, "@code") {
                            let at = format!("{pointer}/value/0");
                            out.refuse(out.gap("value"), &at, Some(term::text(code)));
                        }
                    }
                }
            }
        }
        if let Some(text) = text {
            out.write_on(on.clone(), RANGE_TEXT, term::text(text));
            wrote = true;
        }
        if !refused {
            if let Some(low) = low {
                write_number(
                    out,
                    on.clone(),
                    REFERENCE_LOW,
                    &format!("{key}-low"),
                    low,
                    None,
                );
            }
            if let Some(high) = high {
                write_number(
                    out,
                    on.clone(),
                    REFERENCE_HIGH,
                    &format!("{key}-high"),
                    high,
                    None,
                );
            }
        }
        wrote |= self.write_type(range, &on, ctx, out);
        if wrote {
            population.write(&key, out);
            out.write_on(Subject::Version, REFERENCE_RANGE, Object::Node(key));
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
