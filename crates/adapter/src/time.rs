//! An HL7 time, as the rules that read one read it.

use crate::absent::write_absent;
use crate::coded::code_key;
use crate::naming::attribute;
use crate::NULL_FLAVORS;
use cascade_convert::rules::{items, member};
use cascade_convert::term::{self, Term};
use cascade_convert::write::local;
use cascade_convert::{Ctx, Object, Out, Subject};
use oxsdatatypes::{Date, DateTime, GYear, GYearMonth};
use regex::Regex;
use serde_json::Value;
use std::str::FromStr;
use std::sync::LazyLock;

const XSD: &str = "http://www.w3.org/2001/XMLSchema#";
const PADDED_DATE_TIME: &str = cascade!("paddedDateTime");
const PADDED_DATE_TIME_PROPERTY: &str = cascade!("paddedDateTimeProperty");
const TIME_AS_WRITTEN: &str = cascade!("timeAsWritten");

/// A time's digits, by how far it is written: its year, month, day, hour, minute and second,
/// then its offset.
static WRITTEN: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r"^([0-9]{4})(?:([0-9]{2})(?:([0-9]{2})",
        r"(?:([0-9]{2})(?:([0-9]{2})([0-9]{2}(?:\.[0-9]+)?)?)?)?)?)?([+-][0-9]{4})?$",
    ))
    .expect("a regular expression")
});

/// An HL7 time as the XSD value it stands for, and whether it was padded.
///
/// To the hour or finer it is an `xsd:dateTime`, its minutes and seconds `00` where it states
/// none, which is padding; to the day an `xsd:date`, to the month an `xsd:gYearMonth`, to the
/// year an `xsd:gYear`. An offset is kept, written with a colon, and an offset of zero as `Z`.
/// Anything else is no time, and neither is a value of that form that XSD does not take as one
/// of its type: a month 13, a day 45.
pub(crate) fn read_time(written: &str) -> Option<(Term, bool)> {
    let (read, datatype, padded) = lexical(written)?;
    Some((term::typed(read, format!("{XSD}{datatype}")), padded))
}

/// A time as the lexical form and the datatype's name of the value it stands for, and whether it
/// was padded.
fn lexical(written: &str) -> Option<(String, &'static str, bool)> {
    let parts = WRITTEN.captures(written)?;
    let part = |at: usize| parts.get(at).map(|part| part.as_str());
    let zone = match part(7) {
        None => String::new(),
        Some(offset) if offset.ends_with("0000") => "Z".to_owned(),
        Some(offset) => format!("{}:{}", &offset[..3], &offset[3..]),
    };
    let year = &parts[1];
    let (read, datatype, is_one, padded) = match (part(2), part(3), part(4)) {
        (Some(month), Some(day), Some(hour)) => {
            let minute = part(5).unwrap_or("00");
            let second = part(6).unwrap_or("00");
            let read = format!("{year}-{month}-{day}T{hour}:{minute}:{second}{zone}");
            let is_one = DateTime::from_str(&read).is_ok();
            (read, "dateTime", is_one, part(6).is_none())
        }
        (Some(month), Some(day), None) => {
            let read = format!("{year}-{month}-{day}{zone}");
            let is_one = Date::from_str(&read).is_ok();
            (read, "date", is_one, false)
        }
        (Some(month), _, _) => {
            let read = format!("{year}-{month}{zone}");
            let is_one = GYearMonth::from_str(&read).is_ok();
            (read, "gYearMonth", is_one, false)
        }
        _ => {
            let read = format!("{year}{zone}");
            let is_one = GYear::from_str(&read).is_ok();
            (read, "gYear", is_one, false)
        }
    };
    is_one.then_some((read, datatype, padded))
}

/// The instant a time names, where it states a time of day and an offset.
fn instant(written: &str) -> Option<DateTime> {
    let zoned = WRITTEN.captures(written)?.get(7).is_some();
    let (read, datatype, _) = lexical(written)?;
    DateTime::from_str(&read)
        .ok()
        .filter(|_| zoned && datatype == "dateTime")
}

/// The digits of a time's day, as far as it is written.
fn day(written: &str) -> &str {
    let digits = written.split(['+', '-']).next().unwrap_or_default();
    &digits[..digits.len().min(8)]
}

/// A time's digits without its offset.
fn digits(written: &str) -> &str {
    written.split(['+', '-']).next().unwrap_or_default()
}

/// The seconds since 1970 of the instant a time names, and how many seconds its last written
/// part spans, where it states a time of day and an offset.
fn seconds(written: &str) -> Option<(i64, i64)> {
    instant(written)?;
    let parts = WRITTEN.captures(written)?;
    let number = |at: usize| -> i64 {
        parts
            .get(at)
            .and_then(|part| part.as_str().split('.').next()?.parse().ok())
            .unwrap_or_default()
    };
    let days = days_from_civil(number(1), number(2), number(3));
    let offset = number(7);
    let offset = (offset / 100 * 60 + offset % 100) * 60;
    let unit = match (parts.get(5), parts.get(6)) {
        (None, _) => 3600,
        (Some(_), None) => 60,
        _ => 1,
    };
    let at = days * 86400 + number(4) * 3600 + number(5) * 60 + number(6) - offset;
    Some((at, unit))
}

/// The days from 1970 to a date of the civil calendar, counted from March so that a leap day is
/// last.
fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let year = year - i64::from(month <= 2);
    let of_year = (153 * ((month + 9) % 12) + 2) / 5 + day - 1;
    year * 365 + year / 4 - year / 100 + year / 400 + of_year - 719_468
}

/// The date of a day counted from 1970, as HL7 writes it: `days_from_civil` undone.
fn civil_from_days(days: i64) -> String {
    let days = days + 719_468;
    let era = days.div_euclid(146_097);
    let of_era = days.rem_euclid(146_097);
    let year = (of_era - of_era / 1460 + of_era / 36_524 - of_era / 146_096) / 365;
    let of_year = of_era - (365 * year + year / 4 - year / 100);
    let from_march = (5 * of_year + 2) / 153;
    let day = of_year - (153 * from_march + 2) / 5 + 1;
    let month = (from_march + 2) % 12 + 1;
    let year = year + era * 400 + i64::from(month <= 2);
    format!("{year:04}{month:02}{day:02}")
}

/// The low, and the value and the unit of the width, of an interval that states no `high`.
///
/// The CDA R2 schema, of IVL_TS: a width is "the difference between high and low boundary", and "only two of the three
/// properties high, low, and width need to be stated and the third can be derived".
fn low_and_width(time: &Value) -> Option<(&str, &str, &str)> {
    if !items(member(time, "high")).is_empty() {
        return None;
    }
    let low = items(member(time, "low")).first()?;
    let width = items(member(time, "width")).first()?;
    Some((
        attribute(low, "@value")?,
        attribute(width, "@value")?,
        attribute(width, "@unit")?,
    ))
}

/// The latest day on which an interval that states no `high` may end, by its `low` and its `width`.
pub(crate) fn stop_by_width(time: &Value) -> Option<String> {
    let (low, width, unit) = low_and_width(time)?;
    latest_day_after(low, width, unit)
}

/// The day an interval that states no `high` ends, where its `low` and its `width` tell it: the low is written to the
/// day, and the width is whole days. A month and a year of UCUM are a mean one, so neither tells a day.
pub(crate) fn end_by_width(time: &Value) -> Option<String> {
    let (low, width, unit) = low_and_width(time)?;
    let unit = unit.trim();
    if day(low).len() < 8 || ["mo", "a"].contains(&unit) {
        return None;
    }
    let days = lasted(width, unit)? / 86_400.0;
    let low = WRITTEN.captures(low).filter(|_| read_time(low).is_some())?;
    let number = |at: usize| low.get(at)?.as_str().parse::<i64>().ok();
    let from = days_from_civil(number(1)?, number(2)?, number(3)?);
    (days.fract() == 0.0).then(|| civil_from_days(from + days as i64))
}

/// The seconds of a width, a number of a UCUM unit of time, a month taken as 31 days and a year as 366. `None` where
/// it is not read.
fn lasted(width: &str, unit: &str) -> Option<f64> {
    let unit = match unit.trim() {
        "s" => 1.0,
        "min" => 60.0,
        "h" => 3600.0,
        "d" => 86_400.0,
        "wk" => 7.0 * 86_400.0,
        "mo" => 31.0 * 86_400.0,
        "a" => 366.0 * 86_400.0,
        _ => return None,
    };
    let lasted = width.trim().parse::<f64>().ok()? * unit;
    // Past a thousand years it is no course.
    (0.0..=366_000.0 * 86_400.0)
        .contains(&lasted)
        .then_some(lasted)
}

/// The latest day on which what began at a time and lasted a width, a number of a UCUM unit of
/// time, may have ended: from the last day the time may name, a month taken as 31 days and a
/// year as 366. `None` where either is not read.
fn latest_day_after(written: &str, width: &str, unit: &str) -> Option<String> {
    let (_, end) = local_span(digits(written))?;
    let last = end - 1 + lasted(width, unit)?.ceil() as i64;
    Some(civil_from_days(last.div_euclid(86_400)))
}

/// The first second a time with no offset may be, and the first after it, each as if it were
/// UTC.
fn local_span(written: &str) -> Option<(i64, i64)> {
    read_time(written)?;
    let parts = WRITTEN.captures(written)?;
    if parts.get(7).is_some() {
        return None;
    }
    let number =
        |at: usize| -> Option<i64> { parts.get(at)?.as_str().split('.').next()?.parse().ok() };
    let (year, month, day) = (number(1)?, number(2), number(3));
    let start = days_from_civil(year, month.unwrap_or(1), day.unwrap_or(1)) * 86400
        + number(4).unwrap_or(0) * 3600
        + number(5).unwrap_or(0) * 60
        + number(6).unwrap_or(0);
    let end = match (month, day, number(4), number(5), number(6)) {
        (None, ..) => days_from_civil(year + 1, 1, 1) * 86400,
        (Some(month), None, ..) => days_from_civil(year + month / 12, month % 12 + 1, 1) * 86400,
        (_, _, None, ..) => start + 86400,
        (_, _, _, None, _) => start + 3600,
        (.., None) => start + 60,
        _ => start + 1,
    };
    Some((start, end))
}

/// Whether a time with no offset may be the instant another names: some offset from -12:00 to
/// +14:00 makes them one, to the precision both write.
fn may_be_at((at, unit): (i64, i64), zoneless: &str) -> bool {
    local_span(zoneless)
        .is_some_and(|(start, end)| start < at + unit + 14 * 3600 && at - 12 * 3600 < end)
}

/// Whether two times name the same instants: they are written alike, or each states a time of
/// day and an offset and they are one second.
pub(crate) fn same_instant(one: &str, other: &str) -> bool {
    one == other
        || seconds(one)
            .zip(seconds(other))
            .is_some_and(|((one, _), (other, _))| one == other)
}

/// Whether a time had passed by another: it is earlier, or both are written to the day at least and it is not later.
/// Of a year or a month the other time is in, nobody can say.
pub(crate) fn has_passed(written: &str, by: &str) -> bool {
    read_time(written).is_some()
        && (is_earlier(written, by)
            || (!is_earlier(by, written) && shared_digits(written, by) >= "20240101".len()))
}

/// How many of two times' digits both write.
pub(crate) fn shared_digits(one: &str, other: &str) -> usize {
    digits(one).len().min(digits(other).len())
}

/// Whether two times may be one. Two that each state a time of day and an offset are compared as
/// instants; one that does beside one with no offset by the offsets that would make them one; any
/// other two by their digits; each as far as both are written.
pub(crate) fn same_time(one: &str, other: &str) -> bool {
    match (seconds(one), seconds(other)) {
        (Some((at, unit)), Some((other_at, other_unit))) => {
            let unit = unit.max(other_unit);
            at.div_euclid(unit) == other_at.div_euclid(unit)
        }
        (Some(zoned), None) if local_span(other).is_some() => may_be_at(zoned, other),
        (None, Some(zoned)) if local_span(one).is_some() => may_be_at(zoned, one),
        _ if read_time(one).is_some() && read_time(other).is_some() => {
            let (one, other) = (digits(one), digits(other));
            let shared = one.len().min(other.len());
            one[..shared] == other[..shared]
        }
        _ => one == other,
    }
}

/// Whether a time is written further than another, as to the minute beside the day.
pub(crate) fn is_finer(written: &str, than: &str) -> bool {
    digits(written).len() > digits(than).len()
}

/// Whether a time is earlier than another. Two that each state a time of day and an offset are
/// compared as instants; any other two by their days, as far as both are written, so that a day
/// is not earlier than the year it is in.
pub(crate) fn is_earlier(written: &str, than: &str) -> bool {
    match (instant(written), instant(than)) {
        (Some(one), Some(other)) => one < other,
        _ => {
            let (one, other) = (day(written), day(than));
            let shared = one.len().min(other.len());
            one[..shared] < other[..shared]
        }
    }
}

/// When a document says it was made: the first `effectiveTime` of its header that is a time.
pub(crate) fn documented(document: &Value) -> Option<&str> {
    items(member(document, "effectiveTime"))
        .iter()
        .filter_map(|time| attribute(time, "@value"))
        .find(|written| read_time(written).is_some())
}

/// A time as the XSD value it stands for. One padded to the second is also kept as written, on
/// a node of the version that names the property. What is no time is reported at `at`, holding
/// it as written.
pub(crate) fn write_time<'t>(predicate: &'t str, written: &str, at: &str, out: &mut Out<'_, 't>) {
    let Some((read, padded)) = read_time(written) else {
        out.refuse(out.gap("time-not-read"), at, Some(term::text(written)));
        return;
    };
    out.write(predicate, read);
    if padded {
        cascade_convert::write::padded_time(predicate, written, out);
    }
}

/// A time of a node of the version that was padded to the second, kept as written: a node of
/// that node, `<node>-padded-` and the property's local name, that names the property and holds
/// the source's text.
pub(crate) fn write_node_padded_time<'t>(
    node: &str,
    predicate: &'t str,
    as_written: &str,
    out: &mut Out<'_, 't>,
) {
    let kept = format!("{node}-padded-{}", local(predicate));
    let on = |key: &str| Subject::Node(key.to_owned());
    out.write_on(on(node), PADDED_DATE_TIME, Object::Node(kept.clone()));
    out.write_on(on(&kept), PADDED_DATE_TIME_PROPERTY, term::iri(predicate));
    out.write_on(on(&kept), TIME_AS_WRITTEN, term::text(as_written));
}

/// The earliest of the times that the `@value` of `times` states, each element with its step,
/// the first of those that tie. Each value that is no time is reported at the value. Steps are
/// from the record's resource, or, `beside` it, from the record's selector.
pub(crate) fn earliest<'v>(
    times: &[(String, &'v Value)],
    beside: bool,
    out: &mut Out,
) -> Option<&'v str> {
    let mut earliest: Option<&str> = None;
    for (step, time) in times {
        let Some(written) = attribute(time, "@value") else {
            continue;
        };
        if read_time(written).is_none() {
            let gap = out.gap("time-not-read");
            let at = format!("{step}/@value");
            let held = Some(term::text(written));
            if beside {
                out.refuse_beside(gap, &at, held);
            } else {
                out.refuse(gap, &at, held);
            }
        } else if earliest.is_none_or(|held| is_earlier(written, held)) {
            earliest = Some(written);
        }
    }
    earliest
}

/// Writes the earliest of `times`, as `earliest` takes it. Where none is a time, a `nullFlavor`
/// that is a NullFlavor code is why there is none. One that is no such code is reported.
pub(crate) fn write_earliest<'t>(
    predicate: &'t str,
    times: &[(String, &Value)],
    beside: bool,
    ctx: &Ctx,
    out: &mut Out<'_, 't>,
) {
    let mut reason = None;
    for (_, time) in times {
        let Some(flavor) = attribute(time, "@nullFlavor") else {
            continue;
        };
        match ctx.codes.mapped(NULL_FLAVORS, &code_key(flavor)) {
            Some(listed) => reason = reason.or(Some(listed)),
            None => out.refuse(out.gap("null-flavor"), "", Some(term::text(flavor))),
        }
    }
    if let Some(written) = earliest(times, beside, out) {
        write_time(predicate, written, "", out);
    } else if let Some(reason) = reason {
        write_absent(predicate, reason, out);
    }
}

#[cfg(test)]
mod tests {
    use super::{
        civil_from_days, days_from_civil, is_earlier, latest_day_after, read_time, same_time,
    };
    use cascade_convert::term::{self, Term};

    fn read(written: &str) -> Option<(Term, bool)> {
        read_time(written)
    }

    fn typed(value: &str, datatype: &str) -> Term {
        term::typed(
            value,
            format!("http://www.w3.org/2001/XMLSchema#{datatype}"),
        )
    }

    #[test]
    fn a_time_is_typed_by_how_far_it_is_written() {
        assert_eq!(read("2019"), Some((typed("2019", "gYear"), false)));
        assert_eq!(
            read("201903"),
            Some((typed("2019-03", "gYearMonth"), false))
        );
        assert_eq!(read("20190314"), Some((typed("2019-03-14", "date"), false)));
        let second = typed("2019-03-14T09:30:15", "dateTime");
        assert_eq!(read("20190314093015"), Some((second, false)));
    }

    #[test]
    fn a_time_with_no_second_is_padded_to_the_second() {
        let hour = typed("2019-03-14T09:00:00", "dateTime");
        assert_eq!(read("2019031409"), Some((hour, true)));
        let minute = typed("2019-03-14T09:30:00", "dateTime");
        assert_eq!(read("201903140930"), Some((minute, true)));
    }

    #[test]
    fn an_offset_is_written_with_a_colon_and_zero_as_z() {
        let west = typed("2019-03-14T09:30:15-05:00", "dateTime");
        assert_eq!(read("20190314093015-0500"), Some((west, false)));
        assert_eq!(
            read("20190314+0000"),
            Some((typed("2019-03-14Z", "date"), false))
        );
    }

    #[test]
    fn a_fraction_of_a_second_is_kept() {
        let fraction = typed("2019-03-14T09:30:15.25", "dateTime");
        assert_eq!(read("20190314093015.25"), Some((fraction, false)));
    }

    #[test]
    fn a_month_a_day_or_an_hour_that_does_not_exist_is_no_time() {
        assert_eq!(read("20231345"), None);
        assert_eq!(read("20231301"), None);
        assert_eq!(read("20230145"), None);
        assert_eq!(read("20230230"), None);
        assert_eq!(read("202313"), None);
        assert_eq!(read("2023011425"), None);
        assert_eq!(read("202301141261"), None);
    }

    #[test]
    fn two_times_with_a_time_of_day_and_an_offset_are_compared_as_instants() {
        assert!(is_earlier("202001011100+0500", "202001011000+0000"));
        assert!(!is_earlier("202001011000+0000", "202001011100+0500"));
    }

    #[test]
    fn any_other_two_times_are_compared_by_their_days_as_far_as_both_are_written() {
        assert!(is_earlier("20200101", "202001022300+0000"));
        assert!(is_earlier("202001012300+0000", "20200102"));
        assert!(is_earlier("2019", "20200101"));
        assert!(!is_earlier("20200101", "2020"));
        assert!(!is_earlier("2020", "20200101"));
        assert!(!is_earlier("202001010800", "202001012300+0000"));
    }

    #[test]
    fn two_times_are_one_as_instants_or_as_far_as_both_are_written() {
        assert!(same_time("20240214140000+0000", "20240214090000-0500"));
        assert!(same_time("202403010030+0100", "202402292330+0000"));
        assert!(same_time("2024021414+0000", "202402140930-0430"));
        assert!(same_time("20240214", "20240214090000-0500"));
        assert!(!same_time("20240214090000+0000", "20240214090000-0500"));
        assert!(!same_time("20240214", "20240215"));
    }

    #[test]
    fn a_day_counted_from_1970_is_written_as_its_date() {
        for (year, month, day) in [(1970, 1, 1), (2000, 2, 29), (2024, 12, 31), (2025, 3, 1)] {
            let written = format!("{year:04}{month:02}{day:02}");
            assert_eq!(civil_from_days(days_from_civil(year, month, day)), written);
        }
    }

    #[test]
    fn what_lasted_a_width_ended_by_the_latest_day_it_may_have() {
        let after = |low, width, unit| latest_day_after(low, width, unit);
        assert_eq!(after("20240101", "10", "d").as_deref(), Some("20240111"));
        assert_eq!(after("20240228", "1", "wk").as_deref(), Some("20240306"));
        assert_eq!(
            after("202401012300+0000", "1.5", "h").as_deref(),
            Some("20240102")
        );
        assert_eq!(after("2024", "1", "mo").as_deref(), Some("20250131"));
        assert_eq!(after("20240101", "1", "{dose}"), None);
        assert_eq!(after("20240101", "-1", "d"), None);
        assert_eq!(after("soon", "1", "d"), None);
    }

    #[test]
    fn what_is_not_written_as_digits_is_no_time() {
        assert_eq!(read("2019-03-14"), None);
        assert_eq!(read("March 2019"), None);
        assert_eq!(read("201"), None);
        assert_eq!(read(""), None);
    }
}
