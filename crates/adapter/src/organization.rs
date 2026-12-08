//! The organizations a document names: its custodian's, and each author's.

use crate::naming::{attribute, identifiers, naming};
use cascade_convert::rules::{items, member};
use cascade_convert::term;
use cascade_convert::{record_name, Ctx, Make, Object, Out, Params, Rule, Subject};
use serde_json::Value;
use std::collections::{BTreeSet, HashMap};

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "organization-name" => Name::make,
        "organization-identifiers" | "identifiers" => Identifiers::make,
        "address" => Address::make,
        "document-roles" => DocumentRoles::make,
        "duplicate-organizations" => Duplicates::make,
        _ => return None,
    })
}

const NAMING_RULE: &str = "https://ns.cascadeprotocol.org/cascade#OrganizationNamingRule";
const CUSTODIAN_ROLE: &str = "https://ns.cascadeprotocol.org/cascade#CustodianRole";
const AUTHOR_ROLE: &str = "https://ns.cascadeprotocol.org/cascade#AuthorRole";
const WAS_GENERATED_BY: &str = "http://www.w3.org/ns/prov#wasGeneratedBy";
const WAS_ATTRIBUTED_TO: &str = "http://www.w3.org/ns/prov#wasAttributedTo";
const QUALIFIED_ASSOCIATION: &str = "http://www.w3.org/ns/prov#qualifiedAssociation";
const AGENT: &str = "http://www.w3.org/ns/prov#agent";
const HAD_ROLE: &str = "http://www.w3.org/ns/prov#hadRole";

/// An organization that is a record: the first element of the document that names it.
pub(crate) struct Organization<'d> {
    /// The record's IRI.
    pub(crate) name: String,
    /// From the document element to the organization's.
    pub(crate) step: String,
    pub(crate) element: &'d Value,
}

/// What the document says of one organization beside its record's own element.
struct Said {
    /// The roles its elements play, a custodian's before an author's.
    roles: Vec<&'static str>,
    /// The identifier the record is named by.
    named_by: (String, String),
    /// From the document element, each other element naming the organization that holds a name,
    /// an identifier or an address the record's element does not.
    holding_more: Vec<String>,
}

/// What the document says of each organization, by the step of its record's element. The
/// organizations' rules ask it.
#[derive(Default)]
pub(crate) struct Organizations {
    said: HashMap<String, Said>,
}

/// The organization elements of a document that an id names, the custodian's before any
/// author's, each with its step from the document element, whether it is an author's, and the
/// identifier that names it.
fn elements(document: &Value) -> Vec<(String, &Value, bool, (String, String))> {
    let mut found = Vec::new();
    let roles = [
        (
            "custodian",
            "assignedCustodian",
            "representedCustodianOrganization",
        ),
        ("author", "assignedAuthor", "representedOrganization"),
    ];
    for (participation, assigned, organization) in roles {
        for (p, one) in items(member(document, participation)).iter().enumerate() {
            for (a, one) in items(member(one, assigned)).iter().enumerate() {
                for (o, element) in items(member(one, organization)).iter().enumerate() {
                    if let Some(named_by) = naming(identifiers(element)) {
                        let step =
                            format!("/{participation}/{p}/{assigned}/{a}/{organization}/{o}");
                        found.push((step, element, participation == "author", named_by));
                    }
                }
            }
        }
    }
    found
}

/// The organizations of a document that are records, and what the document says of each.
///
/// An organization element with an id that gives an identifier names a record, by the
/// vocabulary's OrganizationNamingRule from the identifier `naming` picks. Several elements
/// naming one record give it one version, read from the first of them, the custodian's before
/// any author's.
pub(crate) fn found(document: &Value) -> (Vec<Organization<'_>>, Organizations) {
    let mut records: Vec<Organization> = Vec::new();
    let mut organizations = Organizations::default();
    let mut first: HashMap<(String, String), usize> = HashMap::new();
    for (step, element, author, named_by) in elements(document) {
        let role = if author { AUTHOR_ROLE } else { CUSTODIAN_ROLE };
        match first.get(&named_by) {
            None => {
                first.insert(named_by.clone(), records.len());
                records.push(Organization {
                    name: record_name(NAMING_RULE, &[&named_by.0, &named_by.1]),
                    step: step.clone(),
                    element,
                });
                organizations.said.insert(
                    step,
                    Said {
                        roles: vec![role],
                        named_by,
                        holding_more: Vec::new(),
                    },
                );
            }
            Some(&at) => {
                let record = &records[at];
                let said = organizations
                    .said
                    .get_mut(&record.step)
                    .expect("every record's step is kept");
                if !said.roles.contains(&role) {
                    said.roles.push(role);
                }
                if !content(element).is_subset(&content(record.element)) {
                    said.holding_more.push(step);
                }
            }
        }
    }
    (records, organizations)
}

/// What a version would carry of an organization element: its name, each identifier and each
/// address, each told from the others by its kind.
fn content(element: &Value) -> BTreeSet<String> {
    let name = name_of(element).map(|name| format!("name {name}"));
    let ids = identifiers(element).map(|(system, value)| format!("identifier {system} {value}"));
    let addresses = items(member(element, "addr"))
        .iter()
        .filter_map(address_of)
        .map(|address| format!("address {address}"));
    name.into_iter().chain(ids).chain(addresses).collect()
}

/// Whether an element holds text and no element.
fn is_text_alone(element: &Value) -> bool {
    element.as_object().is_some_and(|members| {
        members
            .keys()
            .all(|name| name.starts_with('@') || name == "#text")
    })
}

/// An organization's name: its first `name` that is text alone.
fn name_of(element: &Value) -> Option<&str> {
    items(member(element, "name"))
        .iter()
        .filter(|name| is_text_alone(name))
        .find_map(|name| attribute(name, "#text"))
}

/// An address as lines: its first four street address lines, then its city, state, postal code
/// and country, each where it has one. An address with a nullFlavor, or with none of these, is
/// none.
fn address_of(addr: &Value) -> Option<String> {
    if member(addr, "@nullFlavor").is_some() {
        return None;
    }
    let texts = |name: &'static str| {
        items(member(addr, name))
            .iter()
            .filter_map(|part| attribute(part, "#text"))
    };
    let lines: Vec<&str> = texts("streetAddressLine")
        .take(4)
        .chain(texts("city").take(1))
        .chain(texts("state").take(1))
        .chain(texts("postalCode").take(1))
        .chain(texts("country").take(1))
        .collect();
    (!lines.is_empty()).then(|| lines.join("\n"))
}

/// **organization-name.** An organization's first `name` that is text alone. A second name is
/// not carried.
struct Name {
    predicate: String,
}

impl Name {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(Name {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for Name {
    fn apply<'t>(&'t self, element: &Value, _: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        if let Some(name) = name_of(element) {
            out.write(&self.predicate, term::text(name));
        }
    }
}

/// **organization-identifiers.** Each id of an organization that gives an identifier, as its
/// value typed by its system. An id with a nullFlavor, or whose root is neither an OID nor a
/// UUID, gives none.
struct Identifiers {
    predicate: String,
}

impl Identifiers {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(Identifiers {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for Identifiers {
    fn apply<'t>(&'t self, element: &Value, _: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        for (system, value) in identifiers(element) {
            out.write(&self.predicate, term::typed(value, system));
        }
    }
}

/// **address.** An address as one text, a line to each part: its first four street address
/// lines, then its city, state, postal code and country.
struct Address {
    predicate: String,
}

impl Address {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(Address {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for Address {
    fn apply<'t>(&'t self, addr: &Value, _: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        if let Some(address) = address_of(addr) {
            out.write(&self.predicate, term::text(address));
        }
    }
}

/// **document-roles.** The document is attributed to the organization, and for each role the
/// organization's elements play, a custodian's or an author's, an activity that generated the
/// document is associated with the organization in that role.
struct DocumentRoles;

impl DocumentRoles {
    fn make(_: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(DocumentRoles))
    }
}

impl Rule for DocumentRoles {
    fn apply<'t>(&'t self, _: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let Some(said) = said_of(ctx) else {
            return;
        };
        let organization = || term::iri(ctx.record.name.as_str());
        out.write_on(Subject::Document, WAS_ATTRIBUTED_TO, organization());
        for role in &said.roles {
            let writing = format!("writing {role}");
            let association = format!("association {role}");
            out.write_on(
                Subject::Document,
                WAS_GENERATED_BY,
                Object::Unnamed(writing.clone()),
            );
            out.write_on(
                Subject::Unnamed(writing),
                QUALIFIED_ASSOCIATION,
                Object::Unnamed(association.clone()),
            );
            out.write_on(Subject::Unnamed(association.clone()), AGENT, organization());
            out.write_on(Subject::Unnamed(association), HAD_ROLE, term::iri(*role));
        }
    }
}

/// **duplicate-organizations.** Another element of the document that names the record's
/// organization and holds a name, an identifier or an address the record's own element does not
/// is reported at that element, holding the identifier the record is named by.
struct Duplicates {
    gap: String,
}

impl Duplicates {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(Duplicates { gap: row.gap()? }))
    }
}

impl Rule for Duplicates {
    fn apply<'t>(&'t self, _: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let Some(said) = said_of(ctx) else {
            return;
        };
        let (system, value) = &said.named_by;
        for step in &said.holding_more {
            out.refuse_beside(
                &self.gap,
                step,
                Some(term::typed(value.as_str(), system.as_str())),
            );
        }
    }
}

fn said_of<'a>(ctx: &'a Ctx) -> Option<&'a Said> {
    ctx.index
        .kept::<Organizations>()?
        .said
        .get(&ctx.record.step)
}
