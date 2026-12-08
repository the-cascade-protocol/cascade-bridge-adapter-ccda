//! A code and the code system it is written with, as every rule reads them.

use crate::naming::attribute;
use crate::{NULL_FLAVOR_CODES, SPACE};
use cascade_convert::term::{self, Term};
use cascade_convert::CodeSystems;
use regex::Regex;
use serde_json::Value;
use std::sync::LazyLock;

pub(crate) const SNOMED_CT: &str = "2.16.840.1.113883.6.96";
pub(crate) const LOINC: &str = "2.16.840.1.113883.6.1";
/// The code systems whose codes say why a value is absent: HL7's NullFlavor, and FHIR's
/// data-absent-reason.
const SAYING_WHY_ABSENT: [&str; 2] = ["2.16.840.1.113883.5.1008", "2.16.840.1.113883.4.642.4.1048"];
/// The data types of a value that is a code.
const CODED_TYPES: [&str; 4] = ["CD", "CE", "CV", "CO"];

pub(crate) static OID: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[0-2](\.(0|[1-9][0-9]*))+$").expect("a regular expression"));

/// The data type a value states as its `xsi:type`, less a prefix; empty where it states none.
pub(crate) fn type_of(value: &Value) -> &str {
    attribute(value, "@xsi:type")
        .map_or("", |written| written.rsplit(':').next().unwrap_or(written))
}

/// Whether a data type is one of a code.
pub(crate) fn is_coded(data_type: &str) -> bool {
    CODED_TYPES.contains(&data_type)
}

pub(crate) use cascade_convert::rules::label as code_key;

/// A code system as written, as the key it is compared by: without the white space around it
/// and a `urn:oid:` before it, in lower case.
pub(crate) fn system_key(written: &str) -> String {
    let trimmed = written.trim_matches(SPACE);
    let bare = match trimmed.get(..8) {
        Some(prefix) if prefix.eq_ignore_ascii_case("urn:oid:") => &trimmed[8..],
        _ => trimmed,
    };
    bare.to_lowercase()
}

/// A coded element's code where it is written in `system`: the code's key.
pub(crate) fn key_in(coded: &Value, system: &str) -> Option<String> {
    let in_system =
        attribute(coded, "@codeSystem").is_some_and(|written| system_key(written) == system);
    attribute(coded, "@code")
        .filter(|_| in_system)
        .map(code_key)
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

#[cfg(test)]
mod tests {
    use super::{code_key, system_key, type_of};
    use serde_json::json;

    #[test]
    fn a_code_systems_key_has_no_space_around_it_no_urn_oid_before_it_and_is_in_lower_case() {
        assert_eq!(
            system_key(" 2.16.840.1.113883.6.96\n"),
            "2.16.840.1.113883.6.96"
        );
        assert_eq!(
            system_key("URN:OID:2.16.840.1.113883.6.1"),
            "2.16.840.1.113883.6.1"
        );
        assert_eq!(system_key("Local-System"), "local-system");
    }

    #[test]
    fn a_codes_key_is_trimmed_and_in_lower_case() {
        assert_eq!(code_key("\tActive "), "active");
    }

    #[test]
    fn a_values_type_is_its_xsi_type_less_a_prefix() {
        assert_eq!(type_of(&json!({ "@xsi:type": "xsi:PQ" })), "PQ");
        assert_eq!(type_of(&json!({ "@xsi:type": "CD" })), "CD");
        assert_eq!(type_of(&json!({})), "");
    }
}
