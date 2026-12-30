//! How a statement of a C-CDA document is named: by its id in the custodian's and the patient's
//! scope, else by the document and where it stands.

use crate::coded::OID;
use cascade_convert::record_name;
use cascade_convert::rules::{items, member};
use regex::Regex;
use serde_json::Value;
use std::sync::LazyLock;

const FROM_DOCUMENT: &str = cascade!("RecordFromDocumentNamingRule");
const FROM_CCDA: &str = cascade!("RecordFromCcdaNamingRule");
const WITHOUT_ID: &str = cascade!("RecordFromCcdaWithoutIdNamingRule");
const NPI_OID: &str = "2.16.840.1.113883.4.6";
pub(crate) const NPI: &str = "http://hl7.org/fhir/sid/us-npi";
const ANY_URI: &str = "urn:ietf:rfc:3986";

static UUID: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$")
        .expect("a regular expression")
});

/// An instance identifier: its root, and its extension, empty where it has none.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub(crate) struct Id {
    pub(crate) root: String,
    pub(crate) extension: String,
}

impl Id {
    /// The id as one text: its root, then a colon and its extension where it has one.
    pub(crate) fn written(&self) -> String {
        if self.extension.is_empty() {
            self.root.clone()
        } else {
            format!("{}:{}", self.root, self.extension)
        }
    }
}

pub(crate) fn attribute<'v>(element: &'v Value, name: &str) -> Option<&'v str> {
    member(element, name).and_then(Value::as_str)
}

/// What an `id` element states, where it states a root and no nullFlavor.
pub(crate) fn identifier_of(id: &Value) -> Option<Id> {
    let root = attribute(id, "@root").filter(|root| !root.is_empty())?;
    if member(id, "@nullFlavor").is_some() {
        return None;
    }
    Some(Id {
        root: root.to_owned(),
        extension: attribute(id, "@extension").unwrap_or_default().to_owned(),
    })
}

/// The `id` elements of an element that state a root and no nullFlavor.
fn ids(element: &Value) -> impl Iterator<Item = Id> + '_ {
    items(member(element, "id"))
        .iter()
        .filter_map(identifier_of)
}

/// A statement's id: the first of its `id` elements that states a root and no nullFlavor.
pub(crate) fn identifier(statement: &Value) -> Option<Id> {
    ids(statement).next()
}

/// A root as the IRI it stands for: an OID's `urn:oid:`, a UUID's `urn:uuid:` in lower case.
fn root_iri(root: &str) -> Option<String> {
    if OID.is_match(root) {
        Some(format!("urn:oid:{root}"))
    } else if UUID.is_match(root) {
        Some(format!("urn:uuid:{}", root.to_lowercase()))
    } else {
        None
    }
}

/// Whether an id is a UUID alone, with no extension.
pub(crate) fn is_bare_uuid(id: &Id) -> bool {
    id.extension.is_empty() && UUID.is_match(&id.root)
}

/// An id as the identifier HL7's CDA-to-FHIR mapping makes of it: its system, and its value.
///
/// A root and an extension give the extension, in the system the root's IRI names, an NPI's in
/// FHIR's own for it. A root alone gives its IRI, in the system of any URI; the NPI's root alone
/// names a system and no identifier. A root that is neither an OID nor a UUID gives none.
pub(crate) fn as_identifier(id: &Id) -> Option<(String, String)> {
    let iri = root_iri(&id.root);
    if id.extension.is_empty() {
        Some((ANY_URI.to_owned(), iri.filter(|_| id.root != NPI_OID)?))
    } else if id.root == NPI_OID {
        Some((NPI.to_owned(), id.extension.clone()))
    } else {
        Some((iri?, id.extension.clone()))
    }
}

/// The identifiers an element's ids give, in the order it lists them.
pub(crate) fn identifiers(element: &Value) -> impl Iterator<Item = (String, String)> + '_ {
    ids(element).filter_map(|id| as_identifier(&id))
}

/// Of some identifiers, the one a record is named by: an NPI, else the least by system, then by
/// value, so that ids listed in another order name one record.
pub(crate) fn naming(
    identifiers: impl Iterator<Item = (String, String)>,
) -> Option<(String, String)> {
    identifiers.min_by_key(|(system, value)| (system != NPI, system.clone(), value.clone()))
}

/// The custodian's scope: the id its organization's record is named by, as a root and an
/// extension. A root alone is its own scope, with no extension. A custodian with no id that
/// gives an identifier states no scope.
pub(crate) fn custodian(document: &Value) -> Option<Id> {
    let organizations = items(member(document, "custodian"))
        .iter()
        .flat_map(|custodian| items(member(custodian, "assignedCustodian")))
        .flat_map(|assigned| items(member(assigned, "representedCustodianOrganization")));
    let (system, value) = naming(organizations.flat_map(identifiers))?;
    let (root, extension) = match system.as_str() {
        ANY_URI => (value, String::new()),
        NPI => (format!("urn:oid:{NPI_OID}"), value),
        _ => (system, value),
    };
    let root = root
        .strip_prefix("urn:oid:")
        .or_else(|| root.strip_prefix("urn:uuid:"))
        .unwrap_or_default()
        .to_owned();
    Some(Id { root, extension })
}

/// A record's name, and where its source can be asked for it.
pub(crate) struct Named {
    pub(crate) name: String,
    pub(crate) address: Option<String>,
}

/// What tells a statement with no id from the others in its scope.
pub(crate) struct Told<'a> {
    /// The class its record is.
    pub(crate) class: &'a str,
    /// Its key, where its key's fields hold anything.
    pub(crate) key: Option<&'a str>,
    /// Everything it holds, read where it has no key.
    pub(crate) members: Option<&'a str>,
}

/// What a patient or a statement is named from.
pub(crate) struct Naming<'a> {
    /// The document's name, and where the patient or statement stands in it.
    pub(crate) document: &'a str,
    pub(crate) selector: &'a str,
    /// The custodian's scope, and the patient's.
    pub(crate) custodian: Option<&'a Id>,
    pub(crate) patient: Option<&'a Id>,
    pub(crate) id: Option<&'a Id>,
    /// Whether the id is another's of the document with other content.
    pub(crate) repeated: bool,
    /// What tells a statement with no id from the others. A patient has none.
    pub(crate) told: Option<&'a Told<'a>>,
}

/// Names a patient or a statement.
///
/// In the custodian's and the patient's scope, a statement with an id is named by the two scopes
/// and its id (RecordFromCcdaNamingRule), and its address is its id: `urn:hl7ii:` with its root
/// and extension, or, with no extension, its root's `urn:oid:` or `urn:uuid:`. One with no id is
/// named by the two scopes, its class and what it is `told` by: its key, else everything it
/// holds (RecordFromCcdaWithoutIdNamingRule), and has no address.
///
/// Where the document states no custodian's scope or no patient's, where the id is `repeated`,
/// or where a statement with no id is told by nothing, it is named by the document and its
/// selector (RecordFromDocumentNamingRule), and has no address.
pub(crate) fn named(of: &Naming) -> Named {
    let Naming {
        document,
        selector,
        id,
        told,
        ..
    } = *of;
    let from_document = || Named {
        name: record_name(FROM_DOCUMENT, &[document, selector]),
        address: None,
    };
    let (Some(custodian), Some(patient), false) = (of.custodian, of.patient, of.repeated) else {
        return from_document();
    };
    let scopes = [
        &custodian.root,
        &custodian.extension,
        &patient.root,
        &patient.extension,
    ]
    .map(String::as_str);
    let Some(id) = id else {
        let Some(told) = told else {
            return from_document();
        };
        let members = if told.key.is_some() {
            ""
        } else {
            told.members.unwrap_or_default()
        };
        let [custodian_root, custodian_extension, patient_root, patient_extension] = scopes;
        let inputs = [
            custodian_root,
            custodian_extension,
            patient_root,
            patient_extension,
            told.class,
            told.key.unwrap_or_default(),
            members,
        ];
        return Named {
            name: record_name(WITHOUT_ID, &inputs),
            address: None,
        };
    };
    let [custodian_root, custodian_extension, patient_root, patient_extension] = scopes;
    let inputs = [
        custodian_root,
        custodian_extension,
        patient_root,
        patient_extension,
        &id.root,
        &id.extension,
    ];
    let address = if id.extension.is_empty() {
        root_iri(&id.root)
    } else {
        Some(format!(
            "urn:hl7ii:{}:{}",
            urlencoding::encode(&id.root),
            urlencoding::encode(&id.extension)
        ))
    };
    Named {
        name: record_name(FROM_CCDA, &inputs),
        address,
    }
}

#[cfg(test)]
mod tests {
    use super::{as_identifier, naming, Id, ANY_URI, NPI, NPI_OID};

    fn id(root: &str, extension: &str) -> Id {
        Id {
            root: root.to_owned(),
            extension: extension.to_owned(),
        }
    }

    fn pair(system: &str, value: &str) -> Option<(String, String)> {
        Some((system.to_owned(), value.to_owned()))
    }

    #[test]
    fn a_root_and_an_extension_are_the_extension_in_the_system_the_root_names() {
        assert_eq!(as_identifier(&id("1.2.3", "a")), pair("urn:oid:1.2.3", "a"));
    }

    #[test]
    fn a_root_alone_is_its_iri_in_the_system_of_any_uri() {
        assert_eq!(
            as_identifier(&id("1.2.3", "")),
            pair(ANY_URI, "urn:oid:1.2.3")
        );
        let uuid = "0A1B2C3D-0000-4000-8000-00000000000F";
        let iri = "urn:uuid:0a1b2c3d-0000-4000-8000-00000000000f";
        assert_eq!(as_identifier(&id(uuid, "")), pair(ANY_URI, iri));
    }

    #[test]
    fn the_npi_root_gives_fhirs_system_for_an_npi_and_alone_gives_no_identifier() {
        assert_eq!(
            as_identifier(&id(NPI_OID, "1234567893")),
            pair(NPI, "1234567893")
        );
        assert_eq!(as_identifier(&id(NPI_OID, "")), None);
    }

    #[test]
    fn a_root_that_is_no_oid_and_no_uuid_gives_no_identifier() {
        assert_eq!(as_identifier(&id("local", "a")), None);
        assert_eq!(as_identifier(&id("local", "")), None);
    }

    #[test]
    fn a_record_is_named_by_an_npi_else_by_the_least_system_then_the_least_value() {
        let some = |pairs: &[(&str, &str)]| {
            let pairs: Vec<_> = pairs.iter().filter_map(|(s, v)| pair(s, v)).collect();
            naming(pairs.into_iter())
        };
        assert_eq!(some(&[("a", "1"), (NPI, "9"), ("b", "0")]), pair(NPI, "9"));
        assert_eq!(some(&[("b", "0"), ("a", "2"), ("a", "1")]), pair("a", "1"));
        assert_eq!(some(&[]), None);
    }
}
