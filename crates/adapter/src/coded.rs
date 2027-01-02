//! A code and the code system it is written with, as every rule reads them.

use crate::entry::said;
use crate::naming::attribute;
use crate::narrative::{is_visible, Anchors};
use crate::{NULL_FLAVORS, NULL_FLAVOR_CODES, SPACE};
use cascade_convert::rules::{items, member};
use cascade_convert::term::{self, Term};
use cascade_convert::CodeSystems;
use regex::Regex;
use serde_json::Value;
use std::sync::LazyLock;

pub(crate) const SNOMED_CT: &str = "2.16.840.1.113883.6.96";
pub(crate) const LOINC: &str = "2.16.840.1.113883.6.1";
pub(crate) const OBSERVATION_INTERPRETATION: &str = "2.16.840.1.113883.5.83";
/// The code systems whose codes say why a value is absent: HL7's NullFlavor, and FHIR's
/// data-absent-reason.
const SAYING_WHY_ABSENT: [&str; 2] = ["2.16.840.1.113883.5.1008", "2.16.840.1.113883.4.642.4.1048"];
/// Whether a code system as written is one whose codes say why a value is absent.
pub(crate) fn says_why_absent(system: Option<&str>) -> bool {
    system.is_some_and(|system| SAYING_WHY_ABSENT.contains(&system_key(system).as_str()))
}

const ROLE_CODE: &str = "2.16.840.1.113883.5.111";

/// The reason a code gives, as its IRI, where it is a code of NullFlavor in the upper case HL7 writes it in.
pub(crate) fn null_flavor_code<'a>(codes: &'a CodeSystems, code: &str) -> Option<&'a str> {
    let code = code.trim_matches(SPACE);
    codes
        .mapped(NULL_FLAVORS, &code_key(code))
        .filter(|_| code == code.to_ascii_uppercase())
}

/// The arcs of the code systems HL7 publishes.
const HL7_SYSTEMS: [&str; 2] = ["2.16.840.1.113883.5.", "2.16.840.1.113883.6."];

/// The reason a code of NullFlavor written under another code system gives, where the adapter lists the system
/// or HL7 publishes it: such a code is no code, unless that system defines it, as RoleCode does `INV`. Under any
/// other system, a hospital's own, it is that system's code: `NA` is sodium in many.
pub(crate) fn null_flavor_elsewhere<'a>(
    codes: &'a CodeSystems,
    system: &str,
    code: &str,
) -> Option<&'a str> {
    let own = system_key(system) == ROLE_CODE && code.trim_matches(SPACE) == "INV";
    let known = system_read(codes, system).is_some_and(|(key, uri)| {
        !uri.starts_with("urn:oid:") || HL7_SYSTEMS.iter().any(|arc| key.starts_with(arc))
    });
    null_flavor_code(codes, code).filter(|_| known && !own && !says_why_absent(Some(system)))
}

/// The displays of HL7 v3's NullFlavor codes (CodeSystem v3-NullFlavor, read 2026-12-29), in
/// lower case: words that say why there is no name, and are none.
const NULL_FLAVOR_DISPLAYS: [&str; 20] = [
    "noinformation",
    "no information",
    "invalid",
    "derived",
    "other",
    "negative infinity",
    "positive infinity",
    "un-encoded",
    "unencoded",
    "masked",
    "not applicable",
    "unknown",
    "asked but unknown",
    "temporarily unavailable",
    "temporarily not available",
    "not asked",
    "not available",
    "not present",
    "sufficient quantity",
    "trace",
];

/// Whether words name something: a reader sees them, and they are no display of a NullFlavor.
pub(crate) fn is_name(words: &str) -> bool {
    is_visible(words)
        && !NULL_FLAVOR_DISPLAYS.contains(&words.trim_matches(SPACE).to_lowercase().as_str())
}

/// Whether a record writes anything that names what an element, a `code` or a `value`, states:
/// a code of it or of a translation that is read, or words that are a name, as the rule
/// `coded-name` takes them: an `originalText`, written or read in the narrative, or a
/// `displayName`, of the element; of a translation where the element has a `nullFlavor`.
pub(crate) fn writes_name(element: &Value, anchors: &Anchors, systems: &CodeSystems) -> bool {
    let translations = items(member(element, "translation"));
    let coded = std::iter::once(element).chain(translations).any(|coding| {
        let system = attribute(coding, "@codeSystem");
        system
            .zip(attribute(coding, "@code"))
            .is_some_and(|(system, code)| {
                matches!(read(systems, system, code), Some(Read::Carried(..)))
            })
    });
    let flavored = attribute(element, "@nullFlavor").is_some();
    let named = std::iter::once(element)
        .chain(translations.iter().filter(|_| flavored))
        .any(|coding| {
            let originals = items(member(coding, "originalText"));
            let written = originals.iter().any(|text| {
                said(text).any(is_name)
                    || items(member(text, "reference"))
                        .iter()
                        .filter_map(|reference| attribute(reference, "@value"))
                        .filter_map(|held| anchors.passage(held))
                        .any(is_name)
            });
            written || attribute(coding, "@displayName").is_some_and(is_name)
        });
    coded || named
}

/// An element and its translations, and theirs.
pub(crate) fn codings(element: &Value) -> Vec<&Value> {
    let mut found = vec![element];
    for translation in items(member(element, "translation")) {
        found.extend(codings(translation));
    }
    found
}

/// Whether a coding states a code: one that is not blank, of no code system that says why a
/// value is absent.
pub(crate) fn is_stated_code(coding: &Value) -> bool {
    attribute(coding, "@code").is_some_and(is_visible)
        && !says_why_absent(attribute(coding, "@codeSystem"))
}

/// The words of an element and of its translations: each one's own text, `displayName`, and
/// `originalText`, written or read in the narrative.
pub(crate) fn words_of<'a>(element: &'a Value, anchors: Option<&'a Anchors>) -> Vec<&'a str> {
    let read = |holder: &'a Value| {
        items(member(holder, "reference"))
            .iter()
            .filter_map(|reference| attribute(reference, "@value"))
            .filter_map(move |held| anchors?.passage(held))
    };
    let mut words = Vec::new();
    for coding in codings(element) {
        words.extend(attribute(coding, "@displayName"));
        words.extend(said(coding));
        words.extend(read(coding));
        for text in items(member(coding, "originalText")) {
            words.extend(said(text));
            words.extend(read(text));
        }
    }
    words
}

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
/// data-absent-reason says why a value is absent, and is no code of what the value would be; so
/// is a code of NullFlavor written under another system (`null_flavor_elsewhere`).
pub(crate) fn read(codes: &CodeSystems, system: &str, code: &str) -> Option<Read> {
    let elsewhere = null_flavor_elsewhere(codes, system, code);
    let (key, system) = system_read(codes, system)?;
    let code = code.trim_matches(SPACE);
    if code.is_empty() {
        return None;
    }
    if let Some(reason) = elsewhere {
        return Some(Read::AbsentReason(reason.to_owned()));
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
