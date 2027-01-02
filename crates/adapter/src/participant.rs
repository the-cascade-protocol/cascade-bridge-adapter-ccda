//! Who took part: a participation element (an author, a performer, an informant and the rest) as
//! a `cascade:HealthcareParticipant` node, and the clinicians it names.

use crate::absent::{write_absent, write_node_absent};
use crate::coded::{code_key, codings, says_why_absent, system_key, system_read};
use crate::encounter::HEADER_STEP;
use crate::entry::{along, each, has_template, is_concern, said, Statement, Statements};
use crate::family;
use crate::naming::{as_identifier, attribute, identifier_of, identifiers, naming, Id, NPI};
use crate::narrative::on_one_line;
use crate::organization::name_of;
use crate::part::{display, written};
use crate::statement::{has_status, listed, CONCERN_ACTS};
use crate::time::{is_earlier, read_time, write_node_padded_time};
use crate::{NULL_FLAVORS, SPACE};
use cascade_convert::organization::{duplicates, named_by_identifier};
use cascade_convert::rules::{items, member};
use cascade_convert::term::{self, Term};
use cascade_convert::write::local;
use cascade_convert::{record_name, Ctx, Make, Object, Out, Params, Reads, Rule, Subject};
use serde_json::Value;
use std::collections::{BTreeSet, HashMap, HashSet};
use unicode_normalization::char::is_combining_mark;
use unicode_normalization::UnicodeNormalization;

const PRACTITIONER_RULE: &str = cascade!("PractitionerNamingRule");
const NAME: &str = "http://xmlns.com/foaf/0.1/name";
const PRACTITIONER: &str = cascade!("participantPractitioner");
const ORGANIZATION: &str = cascade!("participantOrganization");
const ORGANIZATION_NAME: &str = cascade!("participantOrganizationName");
const TYPE_CODE: &str = cascade!("participantTypeCode");
const PERIOD_START: &str = cascade!("participantPeriodStart");
const PERIOD_END: &str = cascade!("participantPeriodEnd");
const SPECIALTY_TEXT: &str = cascade!("specialtyText");
const SPECIALTY_CODE: &str = cascade!("specialtyCode");
const SPECIALTY_CODE_OTHER: &str = cascade!("specialtyCodeInOtherSystem");
const ABSENT: &str = cascade!("valueAbsentForReason");
const ABSENT_PROPERTY: &str = cascade!("absentValueProperty");
const ABSENT_REASON: &str = cascade!("absentReasonCode");
const PADDED: &str = cascade!("paddedDateTime");
const PADDED_PROPERTY: &str = cascade!("paddedDateTimeProperty");
const AS_WRITTEN: &str = cascade!("timeAsWritten");
const ATTRIBUTED: &str = "http://www.w3.org/ns/prov#wasAttributedTo";

/// The NUCC provider taxonomy: the one system whose code says a specialty, since an
/// `assignedEntity/code` may as well be a role or a relationship.
const NUCC: &str = "2.16.840.1.113883.6.101";
/// A tax id names no clinician: many share one.
const TAX_ID: &str = "2.16.840.1.113883.4.2";
/// HL7 v3 RoleCode, in which a person's relationship to the patient is written.
const ROLE_CODE: &str = "2.16.840.1.113883.5.111";
/// SNOMED CT "Patient", as a patient who authored an entry is coded.
const PATIENT_CODE: &str = "116154003";
const SNOMED: &str = "2.16.840.1.113883.6.96";
const PROVIDER_ROLE: &str = "2.16.840.1.113883.12.443";
const SUPPLY_ORDER: &str = "2.16.840.1.113883.10.20.22.4.17";
/// v2-0443's ordering, entering and referring provider and transcriptionist, none of whom
/// performed the act.
const NOT_WHO_ACTED: [&str; 4] = ["OP", "EP", "RP", "TR"];
const PARTICIPATION_TYPE: &str = "http://terminology.hl7.org/CodeSystem/v3-ParticipationType";

const ENTITIES: [&str; 5] = [
    "assignedEntity",
    "assignedAuthor",
    "relatedEntity",
    "intendedRecipient",
    "assignedCustodian",
];
const PERSONS: [&str; 3] = ["assignedPerson", "relatedPerson", "informationRecipient"];
const ORGANIZATIONS: [&str; 3] = [
    "representedOrganization",
    "receivedOrganization",
    "representedCustodianOrganization",
];

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "participation" => Participation::make,
        "authorship" => Authorship::make,
        "location" => Location::make,
        "managing-organization" => ManagingOrganization::make,
        "practitioner-name" => PractitionerName::make,
        "practitioner-identifiers" => PractitionerIdentifiers::make,
        "duplicate-practitioners" => DuplicatePractitioners::make,
        "document-participants" => DocumentParticipants::make,
        _ => return None,
    })
}

/// The first child of an element by one of some names, with its step from the element.
fn first<'d>(parent: &'d Value, names: &[&str]) -> Option<(String, &'d Value)> {
    names.iter().find_map(|name| {
        let child = items(member(parent, name)).first()?;
        Some((format!("/{name}/0"), child))
    })
}

/// What a participation element holds, each with its step from the element.
pub(crate) struct Parts<'d> {
    pub(crate) entity: Option<(String, &'d Value)>,
    pub(crate) person: Option<(String, &'d Value)>,
    pub(crate) organization: Option<(String, &'d Value)>,
    pub(crate) device: Option<(String, &'d Value)>,
}

pub(crate) fn parts(element: &Value) -> Parts<'_> {
    let entity = first(element, &ENTITIES);
    let within = |names: &[&str]| {
        let (step, held) = entity.as_ref()?;
        first(held, names).map(|(within, child)| (format!("{step}{within}"), child))
    };
    Parts {
        person: within(&PERSONS),
        organization: within(&ORGANIZATIONS),
        device: within(&["assignedAuthoringDevice"]),
        entity,
    }
}

// ---------------------------------------------------------------- clinicians

/// A clinician that is a record: the first element of the document that names it.
pub(crate) struct Clinician<'d> {
    pub(crate) name: String,
    /// From the document element to the `assignedEntity` or `assignedAuthor`.
    pub(crate) step: String,
    pub(crate) element: &'d Value,
}

/// What the document says of its clinicians. The participations' rules ask it.
#[derive(Default)]
pub(crate) struct Clinicians {
    /// The record each entity element names, by the element's step.
    records: HashMap<String, String>,
    /// The entity elements whose naming id the document gives to two people.
    two_people: HashSet<String>,
    /// By the step of a record's element: the identifier that names it, and each other element
    /// that holds a name or an identifier the record's own does not.
    holding_more: HashMap<String, ((String, String), Vec<String>)>,
}

/// The ids of a clinician's entity, each value without the white space around it, which is no
/// part of it. A value of white space alone is none.
fn clinician_ids(entity: &Value) -> impl Iterator<Item = Id> + '_ {
    items(member(entity, "id"))
        .iter()
        .filter_map(identifier_of)
        .filter_map(|id| {
            let extension = id.extension.trim_matches(SPACE).to_owned();
            (!extension.is_empty() || id.extension.is_empty()).then_some(Id {
                root: id.root,
                extension,
            })
        })
}

/// Whether a value is an NPI: ten digits, the last the check digit of the nine before it by the
/// Luhn formula, as if the prefix 80840, which adds 24, stood before them (45 CFR 162.406(a)).
fn is_npi(value: &str) -> bool {
    if value.len() != 10 || !value.bytes().all(|byte| byte.is_ascii_digit()) {
        return false;
    }
    let digits: Vec<u32> = value.bytes().map(|byte| u32::from(byte - b'0')).collect();
    let sum: u32 = digits[..9]
        .iter()
        .enumerate()
        .map(|(at, &digit)| match at % 2 {
            0 => digit * 2 / 10 + digit * 2 % 10,
            _ => digit,
        })
        .sum::<u32>()
        + 24;
    (10 - sum % 10) % 10 == digits[9]
}

/// The identifier that names a clinician, by PractitionerNamingRule: of an entity's ids, an OID
/// root with no extension, a tax id and an NPI that is none aside, the NPI, else the least by
/// system, then value. Two different NPIs name none, so what is left does.
fn clinician_id(entity: &Value) -> Option<(String, String)> {
    let named: Vec<(String, String)> = clinician_ids(entity)
        .filter(|id| {
            !(id.extension.is_empty() && crate::coded::OID.is_match(&id.root)) && id.root != TAX_ID
        })
        .filter_map(|id| as_identifier(&id))
        .filter(|(system, value)| system != NPI || is_npi(value))
        .collect();
    let npis: BTreeSet<&str> = named
        .iter()
        .filter(|(system, _)| system == NPI)
        .map(|(_, value)| value.as_str())
        .collect();
    let two = npis.len() > 1;
    naming(
        named
            .iter()
            .filter(|(system, _)| !two || system != NPI)
            .cloned(),
    )
}

/// Whether an entity is the patient's own, or a relative's: its id is one the header gives the
/// patient or a guardian, or its `code` says a relationship.
fn is_no_clinician(entity: &Value, of_the_patient: &[Id]) -> bool {
    items(member(entity, "id"))
        .iter()
        .filter_map(identifier_of)
        .any(|id| of_the_patient.contains(&id))
        || items(member(entity, "code"))
            .iter()
            .flat_map(codings)
            .any(|coding| {
                let system = attribute(coding, "@codeSystem").map(system_key);
                system.as_deref() == Some(ROLE_CODE)
                    || (system.as_deref() == Some(SNOMED)
                        && attribute(coding, "@code") == Some(PATIENT_CODE))
            })
}

/// A person's family name and given names, or their whole name, each in lower case with no dots.
fn name_words(person: &Value) -> Option<(Vec<String>, Vec<String>)> {
    let name = items(member(person, "name")).first()?;
    let words = |part: &str| -> Vec<String> {
        items(member(name, part))
            .iter()
            .flat_map(said)
            .flat_map(|text| text.split(|c: char| c.is_whitespace() || c == ','))
            .map(|word| word.trim_matches('.').to_lowercase())
            .filter(|word| !word.is_empty())
            .collect()
    };
    let (family, given) = (words("family"), words("given"));
    if !family.is_empty() {
        return Some((family, given));
    }
    let whole: Vec<String> = said(name)
        .flat_map(|text| text.split(|c: char| c.is_whitespace() || c == ','))
        .map(|word| word.trim_matches('.').to_lowercase())
        .filter(|word| !word.is_empty())
        .collect();
    (!whole.is_empty()).then(|| (Vec::new(), whole))
}

/// A name's words as two spellings of it are compared: with no accents.
fn folded((family, given): (Vec<String>, Vec<String>)) -> (Vec<String>, Vec<String>) {
    let fold = |words: Vec<String>| {
        words
            .iter()
            .map(|word| word.nfd().filter(|c| !is_combining_mark(*c)).collect())
            .collect()
    };
    (fold(family), fold(given))
}

/// Whether two words are one, or one is the other's initial.
fn same_word(one: &str, other: &str) -> bool {
    one == other
        || (one.chars().count() == 1 && other.starts_with(one))
        || (other.chars().count() == 1 && one.starts_with(other))
}

/// Whether two names may be one person's. Family names, where both state one, are the same, and
/// the first given names agree as far as the shorter is written. A name in one piece holds
/// every word of the other's family name, or all its words are the other's, an initial standing
/// for a word that starts with it.
fn may_be_one(one: &(Vec<String>, Vec<String>), other: &(Vec<String>, Vec<String>)) -> bool {
    let holds = |words: &[String], all: &[String]| {
        all.iter()
            .all(|word| words.iter().any(|held| same_word(held, word)))
    };
    match (one.0.is_empty(), other.0.is_empty()) {
        (false, false) => {
            one.0 == other.0
                && match (one.1.first(), other.1.first()) {
                    (Some(a), Some(b)) => a.starts_with(b.as_str()) || b.starts_with(a.as_str()),
                    _ => true,
                }
        }
        (false, true) => holds(&other.1, &one.0),
        (true, false) => holds(&one.1, &other.0),
        (true, true) => holds(&other.1, &one.1) || holds(&one.1, &other.1),
    }
}

/// An identifier, and the entities that name it, each with its step.
type Group<'d> = ((String, String), Vec<(String, &'d Value)>);

/// The clinicians of a document that are records, and what the document says of each. `of` are
/// the participation elements the rules read, each with its step from the document element, in
/// the order that says which gives a record's version.
///
/// A person, an `assignedEntity` or `assignedAuthor` with an `assignedPerson`, with an identifier
/// that names one (`clinician_id`) names a record. The patient, a guardian and a relative are
/// none, nor is a person whose identifier is an organization's of the document. Where the
/// document gives one identifier to two people, it names neither.
pub(crate) fn clinicians<'d>(
    of: &[(String, &'d Value)],
    of_the_patient: &[Id],
    organizations: &HashSet<(String, String)>,
) -> (Vec<Clinician<'d>>, Clinicians) {
    // The entities that name each identifier, in the order of the first of each.
    let mut groups: Vec<Group<'d>> = Vec::new();
    let mut group_of: HashMap<(String, String), usize> = HashMap::new();
    let mut seen = HashSet::new();
    for (step, element) in of {
        let held = parts(element);
        let (Some((sub, entity)), Some((_, person))) = (held.entity, held.person) else {
            continue;
        };
        let is_assigned = sub.starts_with("/assignedEntity") || sub.starts_with("/assignedAuthor");
        let entity_step = format!("{step}{sub}");
        if !is_assigned
            || attribute(person, "@nullFlavor").is_some()
            || is_no_clinician(entity, of_the_patient)
            || !seen.insert(entity_step.clone())
        {
            continue;
        }
        let Some(id) = clinician_id(entity).filter(|id| !organizations.contains(id)) else {
            continue;
        };
        let at = *group_of.entry(id.clone()).or_insert_with(|| {
            groups.push((id, Vec::new()));
            groups.len() - 1
        });
        groups[at].1.push((entity_step, entity));
    }
    let mut records = Vec::new();
    let mut said = Clinicians::default();
    for (id, members) in groups {
        // An NPI is given to one person, whatever its names; another identifier's are compared.
        let names: BTreeSet<_> = members
            .iter()
            .filter(|_| id.0 != NPI)
            .filter_map(|(_, entity)| name_words(items(member(entity, "assignedPerson")).first()?))
            .map(folded)
            .collect();
        let names: Vec<_> = names.into_iter().collect();
        let two = names
            .iter()
            .enumerate()
            .any(|(at, one)| names[at + 1..].iter().any(|other| !may_be_one(one, other)));
        if two {
            said.two_people
                .extend(members.into_iter().map(|(step, _)| step));
            continue;
        }
        let contents: Vec<(usize, BTreeSet<String>)> = members
            .iter()
            .enumerate()
            .map(|(at, (_, entity))| (at, content(entity)))
            .collect();
        let Some((kept, more)) = duplicates(&contents) else {
            continue;
        };
        let name = record_name(PRACTITIONER_RULE, &[&id.0, &id.1]);
        let (step, element) = &members[kept];
        records.push(Clinician {
            name: name.clone(),
            step: step.clone(),
            element,
        });
        let more = more.into_iter().map(|at| members[at].0.clone()).collect();
        said.holding_more.insert(step.clone(), (id, more));
        said.records
            .extend(members.into_iter().map(|(step, _)| (step, name.clone())));
    }
    (records, said)
}

/// What a version would carry of a clinician: its name and each identifier.
fn content(entity: &Value) -> BTreeSet<String> {
    let name = items(member(entity, "assignedPerson"))
        .first()
        .and_then(name_words)
        .map(|(family, given)| format!("name {family:?} {given:?}"));
    let ids = clinician_ids(entity)
        .filter_map(|id| as_identifier(&id))
        .map(|(system, value)| format!("identifier {system} {value}"));
    name.into_iter().chain(ids).collect()
}

// ---------------------------------------------------------------- what a key holds

/// The moods of a plan or a request.
pub(crate) const PLANNED_MOODS: &str = "INT RQO PRP ARQ PRMS APT";

/// The words a key holds of an organization: what names it, else its name in lower case.
pub(crate) fn organization_told_by(element: &Value) -> Option<String> {
    naming(identifiers(element))
        .map(|(system, value)| format!("id {system} {value}"))
        .or_else(|| name_of(element).map(str::to_lowercase))
}

/// Whether a participant's function is one of a provider who did not perform the act.
fn did_not_act(element: &Value) -> bool {
    ["functionCode", "sdtc:functionCode"]
        .iter()
        .flat_map(|name| items(member(element, name)))
        .flat_map(codings)
        .any(|coding| {
            attribute(coding, "@codeSystem").map(system_key).as_deref() == Some(PROVIDER_ROLE)
                && attribute(coding, "@code")
                    .is_some_and(|code| NOT_WHO_ACTED.contains(&code.trim()))
        })
}

/// The words a key holds of a participation: of its person, the identifier that names them, else
/// their whole name in lower case, and of its organization, as `organization_told_by` says.
///
/// Only a participant the record writes is held, as `read` says: `who()` is every one;
/// `actor()` none of a planned statement, and none who did not perform the act; `supplier()`, a
/// medication's, every one of a prescription and, of what the person takes, those who acted.
pub(crate) fn told_by(read: &str, element: &Value, statement: &Value) -> Option<String> {
    let left_out = match read {
        "actor()" => in_moods(PLANNED_MOODS, statement) || did_not_act(element),
        "supplier()" => match attribute(statement, "@moodCode") {
            Some("INT") => false,
            Some("EVN") => did_not_act(element),
            _ => true,
        },
        _ => false,
    };
    if left_out {
        return None;
    }
    let held = parts(element);
    let person = held.person.and_then(|(_, person)| {
        held.entity
            .and_then(|(_, entity)| clinician_id(entity))
            .map(|(system, value)| format!("id {system} {value}"))
            .or_else(|| {
                items(member(person, "name"))
                    .iter()
                    .map(family::written_name)
                    .find(|name| !name.is_empty())
                    .map(|name| name.to_lowercase())
            })
    });
    let organization = held
        .organization
        .and_then(|(_, organization)| organization_told_by(organization));
    (person.is_some() || organization.is_some()).then(|| {
        format!(
            "{}|{}",
            person.unwrap_or_default(),
            organization.unwrap_or_default()
        )
    })
}

/// What a participant element is called: its person's name, else its organization's.
pub(crate) fn called(element: &Value) -> Option<String> {
    let held = parts(element);
    held.person
        .and_then(|(_, person)| {
            items(member(person, "name"))
                .iter()
                .map(family::written_name)
                .find(|name| !name.is_empty())
        })
        .or_else(|| {
            let (_, organization) = held.organization?;
            name_of(organization).map(str::to_owned)
        })
}

// ---------------------------------------------------------------- the node

/// Where an element stands, for what is said of it: under the record's resource, by its JSON
/// Pointer from there, or beside it, by its step from the document element.
#[derive(Clone)]
pub(crate) enum Place {
    Resource(String),
    Beside(String),
}

impl Place {
    pub(crate) fn join(&self, sub: &str) -> Place {
        match self {
            Place::Resource(at) => Place::Resource(format!("{at}{sub}")),
            Place::Beside(at) => Place::Beside(format!("{at}{sub}")),
        }
    }

    /// The step from the document element.
    pub(crate) fn step(&self, ctx: &Ctx) -> String {
        match self {
            Place::Resource(at) => format!("{}{at}", ctx.record.step),
            Place::Beside(at) => at.clone(),
        }
    }

    /// Reports what stands at `sub` of the element, under the gap the row or the tables name.
    pub(crate) fn refuse(&self, gap: &str, sub: &str, holding: Option<&str>, out: &mut Out) {
        let gap = out.gap(gap);
        let holding = holding.map(term::text);
        match self {
            Place::Resource(at) => out.refuse(gap, &format!("{at}{sub}"), holding),
            Place::Beside(at) => out.refuse_beside(gap, &format!("{at}{sub}"), holding),
        }
    }

    /// Says what stands at `sub` of the element was read.
    pub(crate) fn carried(&self, sub: &str, out: &mut Out) {
        if let Place::Resource(at) = self {
            out.carried(&format!("{at}{sub}"));
        }
    }
}

/// What the `typeCode` of a participation says.
#[derive(Clone, Copy, Default, PartialEq)]
pub(crate) enum TypeCode {
    /// The template fixes it, and it says nothing.
    #[default]
    Fixed,
    /// It says the part the participant took.
    Stated,
    /// The element's name says it, as `responsibleParty` says `RESP`.
    Named(&'static str),
}

#[derive(Clone, Copy, Default)]
pub(crate) struct Options {
    /// Whether the element's `time` is the period the participant took part in.
    pub(crate) period: bool,
    /// Whether the element is itself an organization, as a manufacturer's is.
    pub(crate) organization: bool,
    pub(crate) type_code: TypeCode,
}

/// A participant node as it will be written.
#[derive(Default)]
pub(crate) struct Node {
    facts: Vec<(&'static str, Term)>,
    absent: Vec<(&'static str, String)>,
    padded: Vec<(&'static str, String)>,
    /// Whether its function is one of a provider who did not perform the act.
    pub(crate) not_who_acted: bool,
    /// The organization that took the part itself, where no person did.
    pub(crate) alone: Option<String>,
    /// What it calls who took part.
    pub(crate) called: Option<String>,
    /// What else it says of who took part, each with its step from the participation element.
    also: Vec<(String, String)>,
    /// The first identifier of one it has no name for: what says who, where nothing names them.
    identifier: Option<String>,
}

impl Node {
    /// Whether it says who took part, or why that is not known: a period alone does not.
    pub(crate) fn says_who(&self) -> bool {
        self.facts
            .iter()
            .any(|(predicate, _)| ![PERIOD_START, PERIOD_END].contains(predicate))
            || self
                .absent
                .iter()
                .any(|(predicate, _)| [NAME, ORGANIZATION_NAME].contains(predicate))
    }

    fn state(&mut self, predicate: &'static str, object: Term) {
        self.facts.push((predicate, object));
    }

    /// Whether it names a person or an organization.
    fn names_someone(&self) -> bool {
        self.facts.iter().any(|(predicate, _)| {
            [NAME, ORGANIZATION_NAME, ORGANIZATION, PRACTITIONER].contains(predicate)
        })
    }

    /// Reports under `gap` all it says of who took part: the node is not written.
    pub(crate) fn refuse(&self, gap: &str, place: &Place, out: &mut Out) {
        let who = self.called.as_deref().or(self.identifier.as_deref());
        place.refuse(gap, "", who, out);
        for (sub, words) in &self.also {
            if who != Some(words.as_str()) {
                place.refuse(gap, sub, Some(words), out);
            }
        }
    }
}

/// Where a participant's node hangs from.
#[derive(Clone, Copy)]
pub(crate) enum Under<'a> {
    Version,
    Node(&'a str),
    Document,
}

/// Writes a participant's node, by the link `link`.
pub(crate) fn emit<'t>(
    node: Node,
    link: &'t str,
    under: Under,
    place: &Place,
    ctx: &Ctx,
    out: &mut Out<'_, 't>,
) {
    let key = format!("{}{}", local(link), place.step(ctx));
    let document = matches!(under, Under::Document);
    let on = |key: &str| {
        if document {
            Subject::DocumentNode(key.to_owned())
        } else {
            Subject::Node(key.to_owned())
        }
    };
    let to = |key: String| {
        if document {
            Object::DocumentNode(key)
        } else {
            Object::Node(key)
        }
    };
    let parent = match under {
        Under::Version => Subject::Version,
        Under::Node(node) => Subject::Node(node.to_owned()),
        Under::Document => Subject::Document,
    };
    out.write_on(parent, link, to(key.clone()));
    for (predicate, object) in node.facts {
        out.write_on(on(&key), predicate, object);
    }
    for (predicate, reason) in node.absent {
        if document {
            let kept = format!("{key}-absent-{}", local(predicate));
            out.write_on(on(&key), ABSENT, to(kept.clone()));
            out.write_on(on(&kept), ABSENT_PROPERTY, term::iri(predicate));
            out.write_on(on(&kept), ABSENT_REASON, term::iri(reason));
        } else {
            write_node_absent(&key, predicate, &reason, out);
        }
    }
    for (predicate, written) in node.padded {
        if document {
            let kept = format!("{key}-padded-{}", local(predicate));
            out.write_on(on(&key), PADDED, to(kept.clone()));
            out.write_on(on(&kept), PADDED_PROPERTY, term::iri(predicate));
            out.write_on(on(&kept), AS_WRITTEN, term::text(written));
        } else {
            write_node_padded_time(&key, predicate, &written, out);
        }
    }
}

/// Holds the identifiers of one that has no name, to be said where the node is refused.
fn unnamed(element: &Value, sub: &str, node: &mut Node) {
    for (step, id) in each(element, "id") {
        if let Some(held) = attribute(id, "@extension").or_else(|| attribute(id, "@root")) {
            node.identifier.get_or_insert_with(|| held.to_owned());
            node.also.push((format!("{sub}{step}"), held.to_owned()));
        }
    }
}

/// The reason an element's nullFlavor gives, where it is one of HL7's; else it is reported.
fn reason(element: &Value, place: &Place, sub: &str, ctx: &Ctx, out: &mut Out) -> Option<String> {
    let flavor = attribute(element, "@nullFlavor")?;
    let listed = ctx.codes.mapped(NULL_FLAVORS, &code_key(flavor));
    if listed.is_none() {
        place.refuse(
            "null-flavor",
            &format!("{sub}/@nullFlavor"),
            Some(flavor),
            out,
        );
    }
    listed.map(str::to_owned)
}

/// Marks what an element's attributes that only say how it is structured state.
fn structure(place: &Place, sub: &str, out: &mut Out) {
    for part in [
        "templateId",
        "@classCode",
        "@determinerCode",
        "@typeCode",
        "@nullFlavor",
    ] {
        place.carried(&format!("{sub}/{part}"), out);
    }
}

/// The words of a person's name, and each further name reported.
fn person_name(person: &Value, place: &Place, sub: &str, out: &mut Out) -> Option<String> {
    let mut words = None;
    for (step, name) in each(person, "name") {
        let at = format!("{sub}{step}");
        let held = family::written_name(name);
        if words.is_none() && !held.is_empty() {
            for part in family::NAME_PARTS {
                for (within, _) in each(name, part) {
                    place.carried(&format!("{at}{within}/#text"), out);
                }
            }
            place.carried(&format!("{at}/#text"), out);
            place.carried(&format!("{at}/#runs"), out);
            words = Some(held);
        } else if !held.is_empty() {
            place.refuse("only-first", &at, Some(&held), out);
        }
    }
    words
}

/// An address or a telecom no record holds is reported.
fn contact(holder: &Value, place: &Place, sub: &str, out: &mut Out) {
    for kind in ["addr", "telecom"] {
        for (step, held) in each(holder, kind) {
            let at = format!("{sub}{step}");
            let words = attribute(held, "@value")
                .map(str::to_owned)
                .or_else(|| {
                    held.as_object()?
                        .keys()
                        .filter(|name| !name.starts_with(['@', '#']))
                        .find_map(|name| {
                            items(member(held, name))
                                .iter()
                                .find_map(|x| said(x).next())
                        })
                        .map(on_one_line)
                })
                .or_else(|| said(held).next().map(on_one_line))
                .or_else(|| attribute(held, "@nullFlavor").map(str::to_owned));
            place.refuse("participant-contact", &at, words.as_deref(), out);
        }
        place.carried(&format!("{sub}/{kind}"), out);
    }
}

/// An organization a participant is, or acted for: its name, and the link to its record where
/// it has an identifier.
fn organization(
    element: &Value,
    place: &Place,
    sub: &str,
    ctx: &Ctx,
    node: &mut Node,
    out: &mut Out,
) -> Option<String> {
    structure(place, sub, out);
    let mut states = false;
    if let Some(name) = name_of(element) {
        node.also.push((format!("{sub}/name"), name.to_owned()));
        node.state(ORGANIZATION_NAME, term::text(name));
        place.carried(&format!("{sub}/name"), out);
        states = true;
    } else if let Some(reason) = std::iter::once(element)
        .chain(items(member(element, "name")))
        .find(|held| attribute(held, "@nullFlavor").is_some())
        .and_then(|held| reason(held, place, sub, ctx, out))
    {
        node.absent.push((ORGANIZATION_NAME, reason));
        states = true;
    }
    if name_of(element).is_none() {
        unnamed(element, sub, node);
    }
    let record =
        naming(identifiers(element)).map(|(system, value)| named_by_identifier(&system, &value));
    if let Some(record) = &record {
        node.state(ORGANIZATION, term::iri(record.as_str()));
        place.carried(&format!("{sub}/id"), out);
        // Its address and telecoms are its record's.
        place.carried(&format!("{sub}/addr"), out);
        place.carried(&format!("{sub}/telecom"), out);
        states = true;
    } else {
        contact(element, place, sub, out);
        for (step, id) in each(element, "id") {
            let held = attribute(id, "@extension").or_else(|| attribute(id, "@root"));
            place.refuse("participant-id", &format!("{sub}{step}"), held, out);
        }
        place.carried(&format!("{sub}/id"), out);
    }
    if !states {
        place.refuse("element-states-nothing", sub, None, out);
    }
    record
}

/// The participant's function: each coding typed by its system.
fn functions(element: &Value, place: &Place, ctx: &Ctx, node: &mut Node, out: &mut Out) {
    for name in ["functionCode", "sdtc:functionCode"] {
        for (step, function) in each(element, name) {
            for part in [
                "@code",
                "@codeSystem",
                "@codeSystemName",
                "@codeSystemVersion",
                "@displayName",
                "@nullFlavor",
                "originalText",
                "translation",
            ] {
                place.carried(&format!("{step}/{part}"), out);
            }
            let mut coded = false;
            for coding in codings(function) {
                let system = attribute(coding, "@codeSystem");
                let Some(code) = attribute(coding, "@code").map(str::trim) else {
                    continue;
                };
                match system
                    .filter(|_| !code.is_empty() && !says_why_absent(system))
                    .and_then(|system| system_read(ctx.codes, system))
                {
                    Some((key, uri)) => {
                        node.not_who_acted |= key == PROVIDER_ROLE && NOT_WHO_ACTED.contains(&code);
                        node.also.push((step.clone(), code.to_owned()));
                        node.state(TYPE_CODE, term::typed(code, uri));
                        coded = true;
                    }
                    None => place.refuse("participant-code", &step, Some(code), out),
                }
            }
            if !coded {
                let words = written(function, ctx).or_else(|| display(function));
                if let Some(words) = &words {
                    place.refuse("participant-code", &step, Some(words), out);
                }
                if let Some(reason) = reason(function, place, &step, ctx, out) {
                    node.absent.push((TYPE_CODE, reason));
                }
            }
        }
    }
}

/// An entity's `code`: a specialty where it is in the NUCC provider taxonomy, else reported.
fn specialty(entity: &Value, place: &Place, sub: &str, ctx: &Ctx, node: &mut Node, out: &mut Out) {
    for (step, code) in each(entity, "code") {
        let at = format!("{sub}{step}");
        place.carried(&at, out);
        let mut nucc = Vec::new();
        for coding in codings(code) {
            let system = attribute(coding, "@codeSystem");
            let value = attribute(coding, "@code")
                .map(str::trim)
                .filter(|c| !c.is_empty());
            if system.map(system_key).as_deref() == Some(NUCC) {
                match value.zip(system.and_then(|system| system_read(ctx.codes, system))) {
                    Some((value, (_, uri))) => {
                        node.also.push((at.clone(), value.to_owned()));
                        node.state(SPECIALTY_CODE_OTHER, term::typed(value, uri));
                        nucc.push(coding);
                    }
                    None => {
                        if let Some(reason) = reason(coding, place, &at, ctx, out) {
                            node.absent.push((SPECIALTY_CODE, reason));
                        }
                    }
                }
            } else if let Some(held) = value.map(str::to_owned).or_else(|| display(coding)) {
                place.refuse("participant-code", &at, Some(&held), out);
            }
        }
        let words = match written(code, ctx) {
            Some(words) if !nucc.is_empty() => Some(words),
            Some(words) => {
                place.refuse("participant-code", &at, Some(&words), out);
                None
            }
            None => nucc.iter().find_map(|one| display(one)),
        };
        if let Some(words) = words {
            node.also.push((at.clone(), words.clone()));
            node.state(SPECIALTY_TEXT, term::text(words));
        }
        let nothing = codings(code).iter().all(|one| {
            attribute(one, "@code").is_none()
                && attribute(one, "@codeSystem").map(system_key).as_deref() != Some(NUCC)
        });
        if let Some(flavor) = attribute(code, "@nullFlavor").filter(|_| nothing) {
            place.refuse("participant-code", &at, Some(flavor), out);
        }
    }
}

/// The period a `time` states: its `low`, else its `value`, to its `high`.
fn period(element: &Value, place: &Place, ctx: &Ctx, node: &mut Node, out: &mut Out) {
    let Some((step, time)) = each(element, "time").next() else {
        return;
    };
    let low = items(member(time, "low")).first();
    let high = items(member(time, "high")).first();
    let stated =
        |held: Option<&Value>| held.is_some_and(|held| attribute(held, "@value").is_some());
    let start = match low {
        Some(low) if stated(Some(low)) => Some((low, "/low/0")),
        _ if stated(Some(time)) => Some((time, "")),
        Some(low) => Some((low, "/low/0")),
        None => Some((time, "")),
    };
    let end = high.map(|high| (high, "/high/0"));
    for (predicate, bound) in [(PERIOD_START, start), (PERIOD_END, end)] {
        let Some((held, within)) = bound else {
            continue;
        };
        let at = format!("{step}{within}");
        place.carried(&format!("{at}/@value"), out);
        place.carried(&format!("{at}/@nullFlavor"), out);
        match attribute(held, "@value") {
            Some(written) => match read_time(written) {
                Some((read, padded)) => {
                    node.also.push((at.clone(), written.to_owned()));
                    node.state(predicate, read);
                    if padded {
                        node.padded.push((predicate, written.to_owned()));
                    }
                }
                None => place.refuse("time-not-read", &format!("{at}/@value"), Some(written), out),
            },
            None => {
                if let Some(reason) = reason(held, place, &at, ctx, out) {
                    node.absent.push((predicate, reason));
                }
            }
        }
    }
}

/// Reads a participation element into a participant node, reporting what of it no node holds.
/// Nothing is given where it says nothing of who took part, which is reported.
///
/// A person's name is `foaf:name`, the organization they acted for its own name and record. A
/// device is no participant. The participant names a clinician's record where
/// `clinicians` found one.
pub(crate) fn read(
    element: &Value,
    place: &Place,
    options: Options,
    ctx: &Ctx,
    out: &mut Out,
) -> Option<Node> {
    let mut node = Node::default();
    structure(place, "", out);
    if options.organization {
        organization(element, place, "", ctx, &mut node, out);
        node.called = name_of(element).map(str::to_owned);
        return node.says_who().then_some(node);
    }
    let held = parts(element);
    if let (Some((sub, device)), None) = (&held.device, &held.person) {
        let words = ["manufacturerModelName", "softwareName"]
            .iter()
            .flat_map(|name| items(member(device, name)))
            .find_map(|one| said(one).next().map(on_one_line));
        place.refuse("participant-device", sub, words.as_deref(), out);
        place.carried("", out);
        for name in ENTITIES {
            place.carried(&format!("/{name}"), out);
        }
        place.carried("/time", out);
        return None;
    }
    if let Some((sub, person)) = &held.person {
        structure(place, sub, out);
        let words = person_name(person, place, sub, out);
        match words {
            Some(words) => {
                node.called = Some(words.clone());
                node.state(NAME, term::text(words));
            }
            None => {
                let flavored = std::iter::once(*person)
                    .chain(items(member(person, "name")))
                    .find(|held| attribute(held, "@nullFlavor").is_some());
                if let Some(reason) = flavored.and_then(|held| reason(held, place, sub, ctx, out)) {
                    place.carried(&format!("{sub}/name/@nullFlavor"), out);
                    node.absent.push((NAME, reason));
                }
            }
        }
    }
    let mut record = None;
    if let Some((sub, organized)) = &held.organization {
        record = organization(organized, place, sub, ctx, &mut node, out);
        if node.called.is_none() {
            node.called = name_of(organized).map(str::to_owned);
        }
    }
    if held.person.is_none() {
        node.alone = record;
    }
    if let Some((sub, entity)) = &held.entity {
        structure(place, sub, out);
        if !node.facts.iter().any(|(predicate, _)| *predicate == NAME) {
            unnamed(entity, sub, &mut node);
        }
        let step = format!("{}{sub}", place.step(ctx));
        let clinicians = ctx.index.kept::<Clinicians>();
        let practitioner = clinicians.and_then(|said| said.records.get(&step));
        match practitioner {
            Some(record) => node.state(PRACTITIONER, term::iri(record.as_str())),
            None => {
                let two = clinicians.is_some_and(|said| said.two_people.contains(&step));
                let gap = if two {
                    "clinician-id"
                } else {
                    "participant-id"
                };
                for (step, id) in each(entity, "id") {
                    let held = attribute(id, "@extension").or_else(|| attribute(id, "@root"));
                    if held.is_some() {
                        place.refuse(gap, &format!("{sub}{step}"), held, out);
                    }
                }
            }
        }
        place.carried(&format!("{sub}/id"), out);
        specialty(entity, place, sub, ctx, &mut node, out);
        contact(entity, place, sub, out);
    }
    functions(element, place, ctx, &mut node, out);
    let type_code = match options.type_code {
        TypeCode::Fixed => None,
        TypeCode::Stated => attribute(element, "@typeCode"),
        TypeCode::Named(code) => Some(code),
    };
    if let Some(code) = type_code {
        node.state(TYPE_CODE, term::typed(code, PARTICIPATION_TYPE));
    }
    if options.period {
        period(element, place, ctx, &mut node, out);
    }
    if node.says_who() {
        return Some(node);
    }
    if let Some(reason) = reason(element, place, "", ctx, out) {
        node.absent.push((NAME, reason));
        return Some(node);
    }
    place.refuse("element-states-nothing", "", None, out);
    None
}

// ---------------------------------------------------------------- rules

/// Whether a statement is in a mood of a plan or a request, or is a visit its source holds, which C-CDA on FHIR reads as
/// planned.
pub(crate) fn is_planned(statement: &Value) -> bool {
    in_moods(PLANNED_MOODS, statement) || (is_encounter(statement) && has_status(statement, "held"))
}

/// Whether a mood is one of those listed, apart by spaces.
fn in_moods(listed: &str, record: &Value) -> bool {
    attribute(record, "@moodCode")
        .is_some_and(|mood| listed.split_whitespace().any(|one| one == mood))
}

/// The moods a row writes in, or none in.
struct Moods {
    of: Option<String>,
    not: Option<String>,
}

impl Moods {
    fn of_row(row: &mut Params) -> Moods {
        Moods {
            of: row.optional("moods"),
            not: row.optional("not-moods"),
        }
    }

    fn admits(&self, record: &Value) -> bool {
        self.of.as_deref().is_none_or(|of| in_moods(of, record))
            && !self.not.as_deref().is_some_and(|not| in_moods(not, record))
    }
}

pub(crate) const GAPS: [&str; 11] = [
    "participant-device",
    "participant-contact",
    "participant-code",
    "participant-id",
    "clinician-id",
    "element-states-nothing",
    "null-flavor",
    "time-not-read",
    "only-first",
    "not-who-acted",
    "planned-performer",
];

/// **participation.** Each element at the row's path as a participant of the version, by the
/// row's predicate: its person's name, its organization, its clinician's record, its function,
/// and, where the row says `period`, the period of its `time`. Where the row says `organization`,
/// the element is an organization's own. Where it says `one`, the version holds one, and each
/// further is reported.
///
/// Where the row lists `acted`, the moods of a plan, the participant is one who did the act: one
/// of a planned act is reported, and so is one whose function is an ordering, entering or
/// referring provider's or a transcriptionist's (v2-0443). Where the row says `attributed`, an
/// organization that alone took part is also `prov:wasAttributedTo`, where one does.
struct Participation {
    predicate: String,
    options: Options,
    moods: Moods,
    one: bool,
    acted: Option<String>,
    attributed: bool,
}

impl Participation {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&GAPS)?;
        let type_code = match row.optional("types").as_deref() {
            Some("RESP") => TypeCode::Named("RESP"),
            Some("stated") => TypeCode::Stated,
            Some(other) => return Err(format!("participation: no type `{other}`")),
            None => TypeCode::Fixed,
        };
        Ok(Box::new(Participation {
            options: Options {
                period: row.optional("period").is_some(),
                organization: row.optional("organization").is_some(),
                type_code,
            },
            moods: Moods::of_row(row),
            one: row.optional("one").is_some(),
            acted: row.optional("acted"),
            attributed: row.optional("attributed").is_some(),
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for Participation {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[])
    }

    fn apply<'t>(&'t self, list: &Value, at: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        if !self.moods.admits(ctx.record.resource) {
            return;
        }
        let mut written = false;
        let mut alone = BTreeSet::new();
        for (step, element) in listed(list, at) {
            let place = Place::Resource(step);
            let Some(node) = read(element, &place, self.options, ctx, out) else {
                continue;
            };
            if let Some(planned) = &self.acted {
                if in_moods(planned, ctx.record.resource) {
                    node.refuse("planned-performer", &place, out);
                    continue;
                }
                if node.not_who_acted {
                    node.refuse("not-who-acted", &place, out);
                    continue;
                }
            }
            if self.one && written {
                node.refuse("only-first", &place, out);
                continue;
            }
            written = true;
            alone.extend(node.alone.clone());
            emit(node, &self.predicate, Under::Version, &place, ctx, out);
        }
        if self.attributed && alone.len() == 1 {
            for record in alone {
                out.write(ATTRIBUTED, term::iri(record));
            }
        }
    }
}

/// The authors of a statement: its own, else those of the concern act that holds it.
pub(crate) fn authors<'d>(
    statement: &'d Value,
    document: &'d Value,
    act: Option<&str>,
) -> Vec<(Place, &'d Value)> {
    let own: Vec<_> = each(statement, "author")
        .map(|(step, author)| (Place::Resource(step), author))
        .collect();
    if !own.is_empty() {
        return own;
    }
    let Some((act_step, act)) = act.and_then(|step| Some((step, document.pointer(step)?))) else {
        return Vec::new();
    };
    if !is_concern(act, &CONCERN_ACTS) {
        return Vec::new();
    }
    each(act, "author")
        .map(|(step, author)| (Place::Beside(format!("{act_step}{step}")), author))
        .collect()
}

/// The latest `time/@value` an author states.
fn authored(author: &Value) -> Option<&str> {
    along(author, &["time"])
        .into_iter()
        .filter_map(|(_, time)| attribute(time, "@value"))
        .filter(|written| read_time(written).is_some())
        .fold(None, |latest, written| match latest {
            Some(held) if !is_earlier(held, written) => Some(held),
            _ => Some(written),
        })
}

/// **authorship.** The authors of a statement, and, where it has none, of the concern act that
/// holds it, as participants by the row's predicate. Where the row says `latest`, only the
/// author with the latest time is written, the first of those that tie, and each other is
/// reported; an author with no time is earlier than one with a time, and one who names nobody
/// counts after every one who names someone. An author's time is not
/// written here: the rules of a record's dates read it.
struct Authorship {
    predicate: String,
    moods: Moods,
    latest: bool,
}

impl Authorship {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&GAPS)?;
        row.reports(&["other-author"])?;
        Ok(Box::new(Authorship {
            moods: Moods::of_row(row),
            latest: row.optional("latest").is_some(),
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for Authorship {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[])
    }

    fn apply<'t>(&'t self, statement: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        if !self.moods.admits(statement) {
            return;
        }
        let act = ctx
            .index
            .kept::<Statements>()
            .and_then(|statements| statements.around.get(&ctx.record.step))
            .and_then(|around| around.act.as_deref());
        let mut read_authors = Vec::new();
        for (place, author) in authors(statement, ctx.record.envelope, act) {
            if let Some(node) = read(author, &place, Options::default(), ctx, out) {
                read_authors.push((place, authored(author), node));
            }
        }
        if self.latest {
            let mut latest = 0;
            for at in 1..read_authors.len() {
                // One who names nobody records only where no author names someone.
                let (held, other) = (&read_authors[latest], &read_authors[at]);
                let named = (held.2.names_someone(), other.2.names_someone());
                let later = match (named, held.1, other.1) {
                    ((false, true), _, _) => true,
                    ((true, false), _, _) => false,
                    (_, Some(held), Some(other)) => is_earlier(held, other),
                    (_, None, Some(_)) => true,
                    _ => false,
                };
                if later {
                    latest = at;
                }
            }
            for (at, (place, _, node)) in read_authors.into_iter().enumerate() {
                if at == latest {
                    emit(node, &self.predicate, Under::Version, &place, ctx, out);
                } else {
                    node.refuse("other-author", &place, out);
                }
            }
        } else {
            for (place, _, node) in read_authors {
                emit(node, &self.predicate, Under::Version, &place, ctx, out);
            }
        }
    }
}

/// The places a `participant` of typeCode `LOC` names: each name of its playing entity.
pub(crate) fn place_names(participant: &Value) -> Vec<(String, String)> {
    along(participant, &["participantRole", "playingEntity", "name"])
        .into_iter()
        .map(|(step, name)| (step, on_one_line(&said(name).collect::<Vec<_>>().join(" "))))
        .filter(|(_, words)| !words.is_empty())
        .collect()
}

/// Reads a `participant` of typeCode `LOC` or a device's: a location's names, or a report that
/// a device is left out. Any other is not read.
pub(crate) fn location<'t>(
    participant: &Value,
    place: &Place,
    predicate: &'t str,
    out: &mut Out<'_, 't>,
) {
    let device = attribute(participant, "@typeCode") == Some("DEV")
        || !along(participant, &["participantRole", "playingDevice"]).is_empty();
    if device {
        let words = along(participant, &["participantRole", "playingDevice", "code"])
            .into_iter()
            .find_map(|(_, code)| display(code));
        place.refuse("participant-device", "", words.as_deref(), out);
        // Reported whole, so nothing of it is listed beside.
        place.carried("", out);
        return;
    }
    if attribute(participant, "@typeCode") != Some("LOC") {
        return;
    }
    structure(place, "", out);
    structure(place, "/participantRole", out);
    structure(place, "/participantRole/playingEntity", out);
    let names = place_names(participant);
    if names.is_empty() {
        let held = along(participant, &["participantRole", "id"])
            .into_iter()
            .find_map(|(_, id)| attribute(id, "@extension").or_else(|| attribute(id, "@root")));
        place.refuse("location", "", held, out);
    }
    for (step, words) in names {
        place.carried(&format!("{step}/#text"), out);
        out.write(predicate, term::text(words));
    }
}

/// **location.** The name of each place a statement's `participant` of typeCode `LOC` gives, as
/// the row's predicate. One that names nothing is reported, and so is a participant that is a
/// device: devices are left out.
struct Location {
    predicate: String,
}

impl Location {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&["location", "participant-device"])?;
        Ok(Box::new(Location {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for Location {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[])
    }

    fn apply<'t>(&'t self, list: &Value, at: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        for (step, participant) in listed(list, at) {
            location(participant, &Place::Resource(step), &self.predicate, out);
        }
    }
}

/// **managing-organization.** The organization a `patientRole` names as its provider, by the
/// name of its record. One with no identifier has no record, and is reported.
struct ManagingOrganization {
    predicate: String,
}

impl ManagingOrganization {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&["managing", "only-first"])?;
        Ok(Box::new(ManagingOrganization {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for ManagingOrganization {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[])
    }

    fn apply<'t>(&'t self, list: &Value, at: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let mut written = false;
        for (step, element) in listed(list, at) {
            let place = Place::Resource(step);
            let name = name_of(element);
            let record = naming(identifiers(element))
                .map(|(system, value)| named_by_identifier(&system, &value));
            match record {
                Some(record) if !written => {
                    written = true;
                    for part in ["templateId", "@classCode", "@determinerCode", "name", "id"] {
                        place.carried(&format!("/{part}"), out);
                    }
                    place.carried("/addr", out);
                    place.carried("/telecom", out);
                    out.write(&self.predicate, term::iri(record));
                }
                Some(_) => place.refuse("only-first", "", name, out),
                None => place.refuse("managing", "", name, out),
            }
        }
    }
}

/// **practitioner-name.** A clinician's name as written, the first `name` of its
/// `assignedPerson`; where it states none and a nullFlavor, why it is absent. What else the
/// entity states, the participants that name it hold or report.
struct PractitionerName {
    predicate: String,
}

impl PractitionerName {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&["only-first", "null-flavor", "identifier-no-system"])?;
        Ok(Box::new(PractitionerName {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for PractitionerName {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[])
    }

    fn apply<'t>(&'t self, entity: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        for name in ["templateId", "@classCode", "code", "addr", "telecom"] {
            out.carried(&format!("/{name}"));
        }
        for name in ORGANIZATIONS {
            out.carried(&format!("/{name}"));
        }
        for (step, id) in each(entity, "id") {
            let extension = attribute(id, "@extension");
            if let Some(extension) = extension
                .filter(|_| identifier_of(id).is_some_and(|id| as_identifier(&id).is_none()))
            {
                out.refuse(
                    out.gap("identifier-no-system"),
                    &step,
                    Some(term::text(extension)),
                );
            }
        }
        let Some(person) = items(member(entity, "assignedPerson")).first() else {
            return;
        };
        let place = Place::Resource("/assignedPerson/0".to_owned());
        structure(&place, "", out);
        match person_name(person, &place, "", out) {
            Some(words) => out.write(&self.predicate, term::text(words)),
            None => {
                let flavored = items(member(person, "name"))
                    .iter()
                    .find(|held| attribute(held, "@nullFlavor").is_some());
                if let Some(reason) =
                    flavored.and_then(|held| reason(held, &place, "/name", ctx, out))
                {
                    place.carried("/name/@nullFlavor", out);
                    write_absent(&self.predicate, &reason, out);
                }
            }
        }
    }
}

/// **practitioner-identifiers.** Each id of a clinician's entity that gives an identifier, as
/// its value, without the white space around it, typed by its system. An NPI that is none is
/// stated as written where another identifier names the clinician.
struct PractitionerIdentifiers {
    predicate: String,
}

impl PractitionerIdentifiers {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(PractitionerIdentifiers {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for PractitionerIdentifiers {
    reads!("id");

    fn apply<'t>(&'t self, entity: &Value, _: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        for (system, value) in clinician_ids(entity).filter_map(|id| as_identifier(&id)) {
            out.write(&self.predicate, term::typed(value, system));
        }
    }
}

/// **duplicate-practitioners.** Another element of the document that names the record's
/// clinician and holds a name or an identifier the record's own element does not is reported at
/// that element, holding the identifier the record is named by.
struct DuplicatePractitioners {
    gap: String,
}

impl DuplicatePractitioners {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(DuplicatePractitioners { gap: row.gap()? }))
    }
}

impl Rule for DuplicatePractitioners {
    fn reads(&self) -> Reads<'_> {
        Reads::Nothing
    }

    fn apply<'t>(&'t self, _: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let Some(((system, value), steps)) = ctx
            .index
            .kept::<Clinicians>()
            .and_then(|said| said.holding_more.get(&ctx.record.step))
        else {
            return;
        };
        for step in steps {
            out.refuse_beside(
                &self.gap,
                step,
                Some(term::typed(value.as_str(), system.as_str())),
            );
        }
    }
}

/// The header's participations: the path of names to each, the link from the document, whether
/// the document holds one, and how it is read.
pub(crate) const HEADER: [(&[&str], &str, bool, Options); 8] = {
    const PLAIN: Options = Options {
        period: false,
        organization: false,
        type_code: TypeCode::Fixed,
    };
    [
        (&["author"], cascade!("author"), false, PLAIN),
        (&["dataEnterer"], cascade!("dataEnterer"), true, PLAIN),
        (&["informant"], cascade!("informationSource"), false, PLAIN),
        (&["custodian"], cascade!("custodian"), true, PLAIN),
        (
            &["informationRecipient"],
            cascade!("intendedRecipient"),
            false,
            PLAIN,
        ),
        (
            &["legalAuthenticator"],
            cascade!("legalAuthenticator"),
            true,
            PLAIN,
        ),
        (&["authenticator"], cascade!("authenticator"), false, PLAIN),
        (
            &["documentationOf", "serviceEvent", "performer"],
            cascade!("documentedServicePerformer"),
            false,
            Options {
                period: true,
                organization: false,
                type_code: TypeCode::Stated,
            },
        ),
    ]
};

/// **document-participants.** The header's participations, each a participant of the document,
/// written once, by the document's first record: its authors, who entered it, who gave its
/// information, who keeps it, whom it is addressed to, who attests it, and who performed the
/// service it documents. Where the document holds one of a kind, each further is reported.
struct DocumentParticipants;

impl DocumentParticipants {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&GAPS)?;
        Ok(Box::new(DocumentParticipants))
    }
}

impl Rule for DocumentParticipants {
    fn reads(&self) -> Reads<'_> {
        Reads::Nothing
    }

    fn apply<'t>(&'t self, _: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let first = ctx.index.kept::<Statements>().is_some_and(|statements| {
            statements.first.as_deref() == Some(ctx.record.step.as_str())
        });
        if !first {
            return;
        }
        for (path, link, one, options) in HEADER {
            let mut written = false;
            for (step, element) in along(ctx.record.envelope, path) {
                let place = Place::Beside(step);
                // A custodian is an organization: its node says nothing of a person.
                let Some(node) = read(element, &place, options, ctx, out) else {
                    continue;
                };
                if one && written {
                    node.refuse("only-first", &place, out);
                    continue;
                }
                written = true;
                emit(node, link, Under::Document, &place, ctx, out);
            }
        }
    }
}

/// Whether an element is an Encounter Activity or a Planned Encounter.
pub(crate) fn is_encounter(element: &Value) -> bool {
    has_template(element, crate::encounter::ACTIVITY)
        || has_template(element, crate::encounter::PLANNED)
}

// ---------------------------------------------------------------- what a document's records read

/// Elements of a document, each with its step from the document element.
type Placed<'d> = Vec<(String, &'d Value)>;

fn placed<'d>(base: &str, element: &'d Value, path: &[&str]) -> Placed<'d> {
    along(element, path)
        .into_iter()
        .map(|(step, child)| (format!("{base}{step}"), child))
        .collect()
}

/// The participations of the header that are read, the visit's among them.
pub(crate) fn of_header(document: &Value) -> Placed<'_> {
    let mut found: Placed = HEADER
        .iter()
        .flat_map(|(path, ..)| placed("", document, path))
        .collect();
    for name in ["responsibleParty", "encounterParticipant"] {
        let path = ["componentOf", "encompassingEncounter", name];
        found.extend(placed("", document, &path));
    }
    found
}

/// The participations of a statement that are read, and the organizations that made what it
/// gives.
pub(crate) fn of_statement<'d>(
    statement: &Statement<'d>,
    document: &'d Value,
) -> (Placed<'d>, Placed<'d>) {
    let (step, element) = (statement.step.as_str(), statement.element);
    let names: &[&str] = match statement.kind.as_str() {
        "specimen" | "family-history" => &[],
        "problem" | "allergy" | "note" => &["author", "informant"],
        "encounter" if step == HEADER_STEP => &[],
        _ => &["author", "informant", "performer"],
    };
    let mut participations: Placed = names
        .iter()
        .flat_map(|name| placed(step, element, &[name]))
        .collect();
    if ["problem", "allergy"].contains(&statement.kind.as_str()) {
        let act = statement.around.act.as_deref();
        participations.extend(authors(element, document, act).into_iter().filter_map(
            |(place, author)| match place {
                Place::Beside(at) => Some((at, author)),
                Place::Resource(_) => None,
            },
        ));
    }
    if statement.kind == "medication" {
        for (within, supply) in along(element, &["entryRelationship", "supply"]) {
            if has_template(supply, SUPPLY_ORDER) && attribute(supply, "@moodCode") == Some("INT") {
                let base = format!("{step}{within}");
                participations.extend(placed(&base, supply, &["author"]));
                participations.extend(placed(&base, supply, &["performer"]));
            }
        }
    }
    let product = match statement.kind.as_str() {
        "medication" | "immunization" => Some("consumable"),
        "medication-dispense" => Some("product"),
        _ => None,
    };
    let manufacturers = product.map_or_else(Vec::new, |product| {
        let path = [product, "manufacturedProduct", "manufacturerOrganization"];
        placed(step, element, &path)
    });
    (participations, manufacturers)
}

/// Each participation's organization, where it holds one.
pub(crate) fn organizations_of<'d>(participations: &[(String, &'d Value)]) -> Placed<'d> {
    participations
        .iter()
        .filter_map(|(step, element)| {
            let (within, organization) = parts(element).organization?;
            Some((format!("{step}{within}"), organization))
        })
        .collect()
}

/// The paths, from a participation element, that its participant reads: with `time` where the
/// element's time is a period.
pub(crate) fn reads_of_participation(time: bool) -> Vec<String> {
    let mut reads: Vec<String> = [
        "templateId",
        "@typeCode",
        "@contextControlCode",
        "@nullFlavor",
        "functionCode",
        "sdtc:functionCode",
    ]
    .map(str::to_owned)
    .to_vec();
    if time {
        reads.push("time".to_owned());
    }
    let held = [
        "templateId",
        "@classCode",
        "@nullFlavor",
        "id",
        "code",
        "addr",
        "telecom",
        "assignedAuthoringDevice",
    ];
    for entity in ENTITIES {
        for name in held.iter().chain(&PERSONS) {
            reads.push(format!("{entity}/{name}"));
        }
        for organization in ORGANIZATIONS {
            for name in [
                "templateId",
                "@classCode",
                "@determinerCode",
                "@nullFlavor",
                "id",
                "name",
                "addr",
                "telecom",
            ] {
                reads.push(format!("{entity}/{organization}/{name}"));
            }
        }
    }
    reads
}
