//! An HL7 time, as the rules that read one read it.

use cascade_convert::term::{self, Term};
use cascade_convert::write::local;
use cascade_convert::{Object, Out, Subject};
use oxsdatatypes::{Date, DateTime, GYear, GYearMonth};
use regex::Regex;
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
    is_one.then(|| (term::typed(read, format!("{XSD}{datatype}")), padded))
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

#[cfg(test)]
mod tests {
    use super::read_time;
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
    fn what_is_not_written_as_digits_is_no_time() {
        assert_eq!(read("2019-03-14"), None);
        assert_eq!(read("March 2019"), None);
        assert_eq!(read("201"), None);
        assert_eq!(read(""), None);
    }
}
