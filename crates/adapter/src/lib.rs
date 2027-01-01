//! The C-CDA adapter: its tables, which statements of a document are records, how each is named,
//! and the rules C-CDA alone needs.

/// A term of the Cascade vocabulary.
macro_rules! cascade {
    ($local:literal) => {
        concat!("https://ns.cascadeprotocol.org/cascade#", $local)
    };
}

/// What a rule reads of the value its row gives it: these of its members, each a path of names.
/// What a document holds that nothing carries is worked out from them.
macro_rules! reads {
    ($($member:literal),+ $(,)?) => {
        fn reads(&self) -> cascade_convert::Reads<'_> {
            cascade_convert::Reads::Members(&[$($member),+])
        }
    };
}

mod absent;
mod allergy;
mod category;
mod coded;
mod condition;
mod detail;
mod dosage;
mod encounter;
mod entry;
mod family;
mod header;
mod medication;
mod naming;
mod narrative;
mod none_known;
mod note;
mod organization;
mod part;
mod participant;
mod patient;
mod person;
mod result;
mod section;
mod specimen;
mod statement;
mod supply;
mod table;
mod time;
mod xsd;

use cascade_convert::rules::{items, member};
use cascade_convert::schema::RULE_BROKEN;
use cascade_convert::xml::{xpath, Namespaces};
use cascade_convert::{
    Adapter, CodeSystems, Finding, Index, Record, Release, Scheme, Source, Table,
};
use serde_json::Value;
use std::borrow::Cow;
use std::cmp::Reverse;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::OnceLock;
use xsd::Xsd;

/// The namespaces of a C-CDA document's names. A name of HL7 v3 is written bare.
pub const NAMESPACES: &Namespaces = &[
    ("urn:hl7-org:v3", ""),
    ("urn:hl7-org:sdtc", "sdtc"),
    ("http://www.w3.org/2001/XMLSchema-instance", "xsi"),
];

const PREFIXES: [(&str, &str); 6] = [
    ("obo", "http://purl.obolibrary.org/obo/"),
    ("dct", "http://purl.org/dc/terms/"),
    ("foaf", "http://xmlns.com/foaf/0.1/"),
    ("org", "http://www.w3.org/ns/org#"),
    ("cascade", "https://ns.cascadeprotocol.org/cascade#"),
    ("ccda", GAPS),
];
/// The white space XML trims.
pub(crate) const SPACE: [char; 4] = [' ', '\t', '\r', '\n'];
pub(crate) const GAPS: &str = "https://ns.cascadeprotocol.org/adapter/ccda/v1-draft#";
/// The map from a nullFlavor, in lower case, to the reason a value is absent.
pub(crate) const NULL_FLAVORS: &str = "null-flavors";
/// The map from an AdministrativeGender code, in lower case, to FHIR's administrative gender.
pub(crate) const GENDERS: &str = "administrative-genders";
/// The IRIs of the NullFlavor codes.
pub(crate) const NULL_FLAVOR_CODES: &str = "null-flavor-codes";
/// The map from a section's code, in lower case, to the category of the problems it lists.
const PROBLEM_CATEGORIES: &str = "problem-categories";
const CODE_SYSTEMS: &str = "vocab/ccda-code-systems.ttl";
/// Each concept map the rules read a code through, by its name. A map's file is
/// `vocab/ccda-<name>.ttl`, and its scheme the name in camel case, in the adapter's namespace.
const MAPS: [&str; 19] = [
    GENDERS,
    condition::PROBLEM_STATUSES,
    condition::CONCERN_STATUSES,
    PROBLEM_CATEGORIES,
    "allergy-intolerance-types",
    "allergy-intolerance-categories",
    "no-known-allergies",
    "allergy-statuses",
    "allergy-concern-statuses",
    "criticalities",
    "severities",
    "procedure-statuses",
    "medication-statuses",
    "dispense-statuses",
    "result-statuses",
    "report-statuses",
    "immunization-statuses",
    "note-statuses",
    "encounter-statuses",
];

/// The file of a concept map.
fn file_of(map: &str) -> String {
    format!("vocab/ccda-{map}.ttl")
}

/// The scheme of a concept map: its name in camel case, in the adapter's namespace.
fn scheme_of(map: &str) -> String {
    let mut scheme = GAPS.to_owned();
    for (at, word) in map.split('-').enumerate() {
        let mut letters = word.chars();
        match letters.next().filter(|_| at > 0) {
            Some(first) => {
                scheme.extend(first.to_uppercase());
                scheme.push_str(letters.as_str());
            }
            None => scheme.push_str(word),
        }
    }
    scheme
}

/// The list of the codes a concept map holds, whether or not it reads each as anything.
pub(crate) fn codes_of(map: &str) -> String {
    format!("{map} codes")
}

/// The list of the labels a concept map gives its codes: a code, a line feed, and a label of
/// it trimmed and in lower case.
pub(crate) fn labels_of(map: &str) -> String {
    format!("{map} labels")
}
const NULL_FLAVOR_FILE: &str = "vocab/ccda-null-flavors.ttl";

/// The files of the adapter's folder it is made from, beside its tables.
fn vocabulary_files() -> Vec<String> {
    let mut files = vec![CODE_SYSTEMS.to_owned(), NULL_FLAVOR_FILE.to_owned()];
    files.extend(MAPS.map(file_of));
    files
}
const DOCUMENT: &str = "ClinicalDocument";
/// The kind of a problem's supporting observation.
const SUPPORTING: &str = "supporting-observation";
/// The template a C-CDA's header claims, whatever its extension: the US Realm Header.
const US_REALM_HEADER: &str = "2.16.840.1.113883.10.20.22.1.1";
/// The folder of HL7's XML Schema for CDA with the SDTC extensions, and the file of it the
/// others are included from. The adapter converts without them; they are read only for a
/// caller who asks for a document to be checked against the schema.
const SCHEMA_FILES: &str = "schema/";
const SCHEMA: &str = "schema/infrastructure/cda/CDA_SDTC.xsd";
/// Where the document element stands: every record's selector.
const SELECTOR: &str = "/ClinicalDocument/0";
/// The children of the document element the adapter reads whole: what tells a C-CDA, the
/// patients, the organizations, the body, and the id and type that a note carries or
/// `beside-records` reports. The header's times are read in part, as `header::READ_IN_PART` says.
const READ_OF_HEADER: [&str; 8] = [
    "title",
    "templateId",
    "recordTarget",
    "custodian",
    "author",
    "component",
    "id",
    "code",
];

/// The paths the adapter reads of a child of the header it reads in part, where it is one:
/// `visit` where the header's visit is a record.
fn header_reads(name: &str, visit: bool) -> Option<Vec<String>> {
    let in_part = header::READ_IN_PART
        .iter()
        .find(|(read, _)| *read == name)
        .map(|(_, reads)| reads.iter().map(|read| (*read).to_owned()));
    let participations = |prefix: &str, time| {
        participant::reads_of_participation(time)
            .into_iter()
            .map(|read| format!("{prefix}{read}"))
            .collect::<Vec<_>>()
    };
    match name {
        "documentationOf" => {
            let performers = participations("serviceEvent/performer/", true);
            Some(in_part.into_iter().flatten().chain(performers).collect())
        }
        "dataEnterer"
        | "informant"
        | "informationRecipient"
        | "legalAuthenticator"
        | "authenticator" => Some(participations("", false)),
        "componentOf" if visit => {
            let mut reads: Vec<String> = [
                "templateId",
                "id",
                "code",
                "effectiveTime",
                "dischargeDispositionCode",
                "location/healthCareFacility/location/name",
                "location/healthCareFacility/serviceProviderOrganization",
            ]
            .iter()
            .map(|read| format!("encompassingEncounter/{read}"))
            .collect();
            for party in ["responsibleParty", "encounterParticipant"] {
                let prefix = format!("encompassingEncounter/{party}/");
                reads.extend(participations(&prefix, true));
            }
            Some(reads)
        }
        _ => in_part.map(Iterator::collect),
    }
}

/// A patient or a statement of a document: what it is named by.
struct Stated<'a, 'd> {
    /// Its kind, as its table's `from` names it.
    kind: &'a str,
    /// From the document element to it.
    step: String,
    element: &'d Value,
    /// The statement, where it is one and no patient.
    of: Option<&'a entry::Statement<'d>>,
    id: Option<naming::Id>,
    /// Whether it is a visit's diagnosis, which its id does not name.
    of_visit: bool,
    /// A statement's key, where its key's fields hold anything.
    key: Option<String>,
    /// Everything a statement holds, read where it has no key.
    members: Option<String>,
    /// What tells it from another of the document that states its id.
    told_by: String,
}

/// Each `patientRole` of a document's `recordTarget` elements, then each of its statements.
fn stated<'a, 'd>(
    root: &'d Value,
    codes: &CodeSystems,
    statements: &'a [entry::Statement<'d>],
    kept: &HashMap<String, section::Kept>,
    of_every_kind: &[String],
    keys: &HashMap<&str, &[String]>,
    with: entry::Keying,
) -> Vec<Stated<'a, 'd>> {
    let anchors = with.anchors;
    let patients = entry::along(root, &["recordTarget", "patientRole"]);
    let mut stated: Vec<Stated> = patients
        .into_iter()
        .map(|(step, role)| Stated {
            kind: "patientRole",
            step,
            element: role,
            of: None,
            id: naming::identifier(role),
            of_visit: false,
            key: None,
            members: None,
            told_by: format!("{:?}", patient::key(role)),
        })
        .collect();
    // The ids that name a condition of the document.
    let conditions: HashSet<naming::Id> = statements
        .iter()
        .filter(|statement| {
            statement.kind == "problem"
                && !part::denied(statement.element)
                && !condition::says_none_known(statement.element, Some(anchors), codes)
        })
        .flat_map(|statement| items(member(statement.element, "id")))
        .filter_map(naming::identifier_of)
        .collect();
    for statement in statements {
        let kept = kept.get(&statement.step).map(|kept| kept.told_by.as_str());
        let of_its_kind = keys
            .get(statement.kind.as_str())
            .copied()
            .unwrap_or_default();
        let element = match statement.kind.as_str() {
            "medication" => {
                medication::as_keyed(statement.element, &conditions, root, anchors, codes)
            }
            "problem" | "allergy" => part::keyed_as_denied(statement.element),
            _ => Cow::Borrowed(statement.element),
        };
        let (key, told) = entry::key(
            statement,
            &element,
            root,
            kept,
            of_every_kind,
            of_its_kind,
            with,
        );
        let members = key
            .is_none()
            .then(|| entry::members(statement.element))
            .flatten();
        stated.push(Stated {
            kind: &statement.kind,
            step: statement.step.clone(),
            element: statement.element,
            of: Some(statement),
            id: entry::id_of(statement, root),
            of_visit: entry::is_visits(statement),
            told_by: format!("{told:?} {members:?}"),
            key,
            members,
        });
    }
    stated
}

/// Whether an id is repeated: another patient or statement of the document states it and is
/// of another kind or is told from this one by another key, the key's details aside. A
/// supporting observation never renames what is not one, nor a visit's diagnosis what is not one.
fn is_repeated(stated: &[Stated], at: usize) -> bool {
    let one = &stated[at];
    one.id.is_some()
        && stated.iter().any(|other| {
            other.id == one.id
                && other.of_visit == one.of_visit
                && (other.kind != SUPPORTING || one.kind == SUPPORTING)
                && (other.kind != one.kind || other.told_by != one.told_by)
        })
}

/// What an element around a record states that is read: the templates a statement is found by,
/// and the status and the code of an act, which the rules of a status read.
const READ_AROUND: [&str; 3] = ["templateId", "statusCode", "code"];

/// Calls `found` with what stands around the records of an entry and is in none: of the entry
/// and of each element in it that holds a record, each attribute, and each child that is no
/// record, holds none and is not read. A place is called by its names from the entry:
/// `entry/encounter`, `entry/act/effectiveTime`.
fn around_records(
    element: &Value,
    step: &str,
    names: &str,
    records: &HashMap<String, String>,
    found: &mut dyn FnMut(&str, &str),
) {
    for (name, held) in element.as_object().into_iter().flatten() {
        let called = format!("{names}/{name}");
        let Some(children) = held.as_array() else {
            found(&called, &format!("{SELECTOR}{step}/{name}"));
            continue;
        };
        for (at, child) in children.iter().enumerate() {
            let child_step = format!("{step}/{name}/{at}");
            let below = format!("{child_step}/");
            if records.contains_key(&child_step) {
                continue;
            }
            if records.keys().any(|record| record.starts_with(&below)) {
                around_records(child, &child_step, &called, records, found);
            } else if !READ_AROUND.contains(&name.as_str()) {
                for (place, step) in unread_places(&called, name, child, &child_step) {
                    found(&place, &format!("{SELECTOR}{step}"));
                }
            }
        }
    }
}

/// The observations and organizers a record's neighbours are, which some templates read and
/// some do not: each is called by its templates in brackets, each once. So is the one an
/// `entryRelationship` or a `component` that holds nothing else wraps.
const TOLD_BY_TEMPLATE: [&str; 2] = ["observation", "organizer"];

/// C-CDA's templates of what is planned, and what a person calls each. Of a Planned Observation, "Examples of these
/// observations are laboratory tests, diagnostic imaging tests, EEGs, and EKGs."
const PLANNED_IN_WORDS: [(&str, &str); 8] = [
    ("2.16.840.1.113883.10.20.22.4.39", "planned act"),
    ("2.16.840.1.113883.10.20.22.4.40", "planned visit"),
    ("2.16.840.1.113883.10.20.22.4.41", "planned procedure"),
    ("2.16.840.1.113883.10.20.22.4.42", "planned medication"),
    ("2.16.840.1.113883.10.20.22.4.43", "planned supply"),
    ("2.16.840.1.113883.10.20.22.4.44", "planned test"),
    ("2.16.840.1.113883.10.20.22.4.120", "planned vaccine"),
    ("2.16.840.1.113883.10.20.22.4.146", "planned intervention"),
];

/// What a person calls a planned statement: what its template plans, or a goal where its mood is GOL, and that its
/// entry negates it, where it does: "No planned tests" is no planned test.
fn planned_in_words(element: &Value) -> Option<String> {
    let (_, words) = PLANNED_IN_WORDS
        .iter()
        .find(|(template, _)| entry::has_template(element, template))?;
    let goal = naming::attribute(element, "@moodCode") == Some("GOL");
    let words = if goal { "goal" } else { *words };
    let negated = naming::attribute(element, "@negationInd") == Some("true");
    Some(if negated {
        format!("{words}, negated in the file")
    } else {
        words.to_owned()
    })
}

/// The places of an element no record is and none holds: its own, or, for an `entryRelationship`
/// or a `component` that holds only observations and organizers, theirs, each with its step. A planned
/// statement's is called in words, `entry/planned medication`.
fn unread_places(called: &str, name: &str, element: &Value, step: &str) -> Vec<(String, String)> {
    if let Some(words) = planned_in_words(element) {
        let holder = called.strip_suffix(name).unwrap_or(called);
        return vec![(format!("{holder}{words}"), step.to_owned())];
    }
    if TOLD_BY_TEMPLATE.contains(&name) {
        return vec![(told_by_template(called, element), step.to_owned())];
    }
    let wrapped: Vec<(String, String)> = TOLD_BY_TEMPLATE
        .iter()
        .flat_map(|inner| {
            items(member(element, inner))
                .iter()
                .enumerate()
                .map(move |(at, held)| {
                    (
                        told_by_template(&format!("{called}/{inner}"), held),
                        format!("{step}/{inner}/{at}"),
                    )
                })
        })
        .collect();
    let holds_only_those = element.as_object().is_some_and(|members| {
        members
            .iter()
            .all(|(held, _)| held.starts_with('@') || TOLD_BY_TEMPLATE.contains(&held.as_str()))
    });
    if ["entryRelationship", "component"].contains(&name) && holds_only_those && !wrapped.is_empty()
    {
        wrapped
    } else {
        vec![(called.to_owned(), step.to_owned())]
    }
}

/// An element's place with the templates it states in brackets, each once.
fn told_by_template(called: &str, element: &Value) -> String {
    let mut roots: Vec<&str> = Vec::new();
    for template in items(member(element, "templateId")) {
        if let Some(root) = naming::attribute(template, "@root") {
            if !roots.contains(&root) {
                roots.push(root);
            }
        }
    }
    if roots.is_empty() {
        called.to_owned()
    } else {
        format!("{called}[{}]", roots.join(","))
    }
}

/// Calls `found` with what an element of the header states that none of `reads` is: each
/// attribute, and each child, that is not read and holds nothing that is. `reads` are paths of
/// names from the element, `at` the path of the element itself, `called` its name from the
/// document element.
fn unread(
    element: &Value,
    step: &str,
    called: &str,
    at: &str,
    reads: &[&str],
    found: &mut dyn FnMut(&str, &str),
) {
    for (name, held) in element.as_object().into_iter().flatten() {
        let path = if at.is_empty() {
            name.clone()
        } else {
            format!("{at}/{name}")
        };
        if reads.contains(&path.as_str()) {
            continue;
        }
        let called = format!("{called}/{name}");
        let Some(children) = held.as_array() else {
            found(&called, &format!("{SELECTOR}{step}/{name}"));
            continue;
        };
        let below = format!("{path}/");
        let holds_read = reads.iter().any(|read| read.starts_with(&below));
        for (at_child, child) in children.iter().enumerate() {
            let child_step = format!("{step}/{name}/{at_child}");
            if holds_read {
                unread(child, &child_step, &called, &path, reads, found);
            } else {
                found(&called, &format!("{SELECTOR}{child_step}"));
            }
        }
    }
}

pub struct Ccda {
    tables: Vec<Table>,
    codes: CodeSystems,
    /// The table of each kind of statement, by the name of its element.
    kinds: HashMap<String, usize>,
    /// The table of a result that is a laboratory's.
    laboratory: Option<usize>,
    /// The source schema's files where the adapter was given them, and the schema read from
    /// them, the first time a document is checked.
    schema: Option<Schema>,
}

/// The source schema's files, and the schema read from them.
type Schema = (BTreeMap<String, String>, OnceLock<Result<Xsd, String>>);

/// A rule by its name: one of the adapter's own, else a shared one.
pub fn rule(name: &str) -> Option<cascade_convert::Make> {
    patient::named(name)
        .or_else(|| organization::named(name))
        .or_else(|| person::named(name))
        .or_else(|| statement::named(name))
        .or_else(|| narrative::named(name))
        .or_else(|| condition::named(name))
        .or_else(|| detail::named(name))
        .or_else(|| allergy::named(name))
        .or_else(|| medication::named(name))
        .or_else(|| supply::named(name))
        .or_else(|| dosage::named(name))
        .or_else(|| result::named(name))
        .or_else(|| category::named(name))
        .or_else(|| part::named(name))
        .or_else(|| specimen::named(name))
        .or_else(|| note::named(name))
        .or_else(|| header::named(name))
        .or_else(|| family::named(name))
        .or_else(|| encounter::named(name))
        .or_else(|| participant::named(name))
        .or_else(|| cascade_convert::rules::shared(name))
}

impl cascade_convert::Packaged for Ccda {
    const MEDIA_TYPE: &'static str = "application/cda+xml";
    const PROGRAM: &'static str = "cascade-ccda";

    fn files() -> Vec<String> {
        std::iter::once("tables/".to_owned())
            .chain(vocabulary_files())
            .collect()
    }

    /// A folder, for every `.xsd` file in it and its folders.
    fn schema_files() -> Vec<String> {
        vec![SCHEMA_FILES.to_owned()]
    }

    fn from_files(files: &BTreeMap<String, String>) -> Result<Self, String> {
        Self::from_files(files)
    }
}

impl Ccda {
    /// Makes the adapter from its files, each under its path from the adapter's folder:
    /// each of `vocabulary_files`, and one `tables/<kind>.yaml` per kind of record. The `.xsd`
    /// files under `schema/` may be among them, or not.
    pub fn from_files(files: &BTreeMap<String, String>) -> Result<Self, String> {
        let read = |name: &str| {
            files
                .get(name)
                .ok_or_else(|| format!("the adapter has no {name}"))
        };
        let schema: BTreeMap<String, String> = files
            .iter()
            .filter(|(name, _)| name.starts_with(SCHEMA_FILES) && name.ends_with(".xsd"))
            .map(|(name, text)| (name.clone(), text.clone()))
            .collect();
        let scheme = |name: &str| format!("{GAPS}{name}");
        let mut codes = CodeSystems::from_turtle(
            read(CODE_SYSTEMS)?,
            &scheme("codeSystems"),
            &scheme("dataAbsentReasons"),
        )?;
        let null_flavors =
            Scheme::read(read(NULL_FLAVOR_FILE)?, &scheme("nullFlavors"))?.exact_matches();
        codes.list(NULL_FLAVOR_CODES, null_flavors.values().cloned().collect());
        codes.map(NULL_FLAVORS, null_flavors);
        for name in MAPS {
            let (file, scheme) = (file_of(name), scheme_of(name));
            let scheme = Scheme::read(read(&file)?, &scheme)?;
            codes.map(name, scheme.matched_notations());
            codes.list(&codes_of(name), scheme.notations());
            let listed = scheme
                .labels()
                .into_iter()
                .flat_map(|(code, labels)| {
                    labels.into_iter().map(move |label| {
                        format!("{code}\n{}", cascade_convert::rules::label(&label))
                    })
                })
                .collect();
            codes.list(&labels_of(name), listed);
        }
        let files: Vec<String> = files
            .iter()
            .filter(|(name, _)| name.starts_with("tables/") && name.ends_with(".yaml"))
            .map(|(_, text)| text.clone())
            .collect();
        let tables = Table::load(&files, &PREFIXES, &rule)?;
        if let Some(why) = tables.iter().find_map(entry::refused) {
            return Err(why);
        }
        // A laboratory's result is found as any result is, and told apart by what it states.
        let laboratory = tables
            .iter()
            .position(|table| table.class.as_deref() == Some(cascade!("LaboratoryTestResult")));
        let kinds = tables
            .iter()
            .enumerate()
            .filter(|(place, table)| table.kind != "all" && Some(*place) != laboratory)
            .filter_map(|(place, table)| Some((table.source_type.clone()?, place)))
            .collect();
        Ok(Ccda {
            tables,
            codes,
            kinds,
            laboratory,
            schema: schema
                .contains_key(SCHEMA)
                .then(|| (schema, OnceLock::new())),
        })
    }
}

impl Adapter for Ccda {
    /// A C-CDA is a CDA whose header claims the US Realm Header. Any other CDA, Apple's
    /// `export_cda.xml` among them, is not one, and is not read.
    fn accepts(&self, document: &Value) -> bool {
        items(member(document, DOCUMENT))
            .iter()
            .any(|document| entry::has_template(document, US_REALM_HEADER))
    }

    /// The whole document is held to the schema; what it breaks is at the element that breaks
    /// it, in the words of the library that checked it.
    fn broken_schema_rules(
        &self,
        bytes: &[u8],
        _: &Value,
        _: &[Record],
    ) -> Result<Vec<Finding>, String> {
        let (files, read) = self
            .schema
            .as_ref()
            .ok_or_else(|| format!("the adapter was made without {SCHEMA}"))?;
        let broken = read
            .get_or_init(|| Xsd::read(files, SCHEMA))
            .as_ref()
            .map_err(Clone::clone)?
            .broken(bytes, NAMESPACES)?;
        Ok(broken
            .into_iter()
            .map(|broken| Finding {
                gap: RULE_BROKEN.to_owned(),
                record: SELECTOR.to_owned(),
                at: broken.at,
                value: Some(cascade_convert::term::text(broken.message)),
            })
            .collect())
    }

    fn xml(&self) -> Option<&'static Namespaces> {
        Some(NAMESPACES)
    }

    fn prose(&self) -> &[&str] {
        &narrative::PROSE
    }

    /// A statement is found by its templates and named by its ids.
    fn reads(&self) -> &[&str] {
        &["templateId", "id"]
    }

    /// Beside the records, what a document holds that nothing carries is: each child of the
    /// document element that the adapter reads nothing of, called `ClinicalDocument/<name>`;
    /// each place `beside-records` reports, called by its names from the document element, a
    /// section's lost narrative as its `text`; and what stands around the records of a section's
    /// entry, as `around_records` finds it.
    fn left_beside_records(
        &self,
        document: &Value,
        index: &Index,
        found: &mut dyn FnMut(&str, &str),
    ) {
        let Some(root) = items(member(document, DOCUMENT)).first() else {
            return;
        };
        let Some(said) = index.kept::<entry::Statements>() else {
            return;
        };
        for (name, held) in root.as_object().into_iter().flatten() {
            // With one patient, a participant is the patient's contact party, read in part, or is reported.
            if name == "participant" && said.patients == 1 {
                for (at, child) in items(Some(held)).iter().enumerate() {
                    if person::is_contact(child) {
                        let step = format!("/{name}/{at}");
                        let called = format!("{DOCUMENT}/{name}");
                        unread(child, &step, &called, "", &person::PARTICIPANT, found);
                    }
                }
                continue;
            }
            if READ_OF_HEADER.contains(&name.as_str()) {
                continue;
            }
            if let Some(reads) = header_reads(name, said.header_visit.is_some()) {
                let reads: Vec<&str> = reads.iter().map(String::as_str).collect();
                for (at, child) in items(Some(held)).iter().enumerate() {
                    let step = format!("/{name}/{at}");
                    unread(
                        child,
                        &step,
                        &format!("{DOCUMENT}/{name}"),
                        "",
                        &reads,
                        found,
                    );
                }
                continue;
            }
            let first = if held.is_array() { "/0" } else { "" };
            found(
                &format!("{DOCUMENT}/{name}"),
                &format!("{SELECTOR}/{name}{first}"),
            );
        }
        for beside in &said.beside {
            let names: String = beside
                .at
                .split('/')
                .filter(|step| !step.is_empty() && step.parse::<usize>().is_err())
                .flat_map(|name| ["/", name])
                .collect();
            let text = if beside.gap == "narrative" {
                "/text"
            } else {
                ""
            };
            found(
                &format!("{DOCUMENT}{names}{text}"),
                &format!("{SELECTOR}{}", beside.at),
            );
        }
        let sections = [
            "component",
            "structuredBody",
            "component",
            "section",
            "entry",
        ];
        // What is observed of one patient is read onto the patient, and stands around no record.
        let mut read = said.records.clone();
        let observed = if said.patients == 1 {
            person::observed(root)
        } else {
            Vec::new()
        };
        for (step, observation, template) in observed {
            let called = format!("{DOCUMENT}/{}/observation", sections.join("/"));
            let called = told_by_template(&called, observation);
            let reads = person::observation_reads(observation, template, &self.codes);
            unread(observation, &step, &called, "", &reads, found);
            read.insert(step, String::new());
        }
        // A concern act's author that is the recorder of a record it holds is read.
        for step in &said.read_around {
            read.insert(step.clone(), String::new());
        }
        for (entry_step, entry) in entry::along(root, &sections) {
            around_records(entry, &entry_step, "entry", &read, found);
        }
    }

    /// A record is each `patientRole` of a `recordTarget`, a patient being in its own scope, each
    /// statement `entry::found` finds, in the custodian's scope and the patient's where the
    /// document is about one patient, each named as `naming::named` says, and each organization
    /// `organization::found` finds. Every record's selector is the document element.
    fn records<'d>(&self, document: &'d Value, source: &Source) -> (Vec<Record<'d>>, Index<'d>) {
        let mut records = Vec::new();
        let mut index = Index::default();
        let Some(root) = items(member(document, DOCUMENT)).first() else {
            return (records, index);
        };
        let anchors = narrative::Anchors::of(root);
        // A statement about another person is no record of the patient. A family history is of the relative
        // its organizer names.
        let (mut theirs, found): (Vec<_>, Vec<_>) = entry::found(root, &self.tables)
            .into_iter()
            .partition(|statement| {
                statement.kind != "family-history"
                    && entry::subject_of(root, &statement.step).is_some()
            });
        let (nameless, mut statements): (Vec<_>, Vec<_>) = found
            .into_iter()
            .partition(|statement| entry::names_nothing(statement, &anchors, &self.codes));
        // An organizer that names no relative is no family history.
        statements.retain(|statement| {
            statement.kind != "family-history" || family::has_relative(statement.element)
        });
        // Nor is a negated allergy whose words except a thing from none known, or that names none the record can write.
        let mut denied = Vec::new();
        statements.retain(|statement| {
            let why = (statement.kind == "allergy")
                .then(|| allergy::unrecorded(statement.element, &anchors, &self.codes))
                .flatten();
            let record = why.is_none();
            denied.extend(why.map(|why| {
                let (gap, holding) = match why {
                    allergy::Unrecorded::Exception(words) => {
                        ("negated-no-known-phrase", Some(words))
                    }
                    allergy::Unrecorded::Unwritten(held) => ("negated-names-nothing", held),
                };
                section::Beside {
                    gap,
                    at: statement.step.clone(),
                    holding,
                }
            }));
            record
        });
        // Nor is one that says no medication or procedure is known, or that no vaccination or procedure is planned.
        statements.retain(|statement| {
            let none_known = medication::says_none_known(statement, &anchors);
            denied.extend(none_known.then(|| section::Beside {
                gap: "none-known",
                at: statement.step.clone(),
                holding: entry::reported_words(&statement.kind, statement.element, &anchors),
            }));
            !none_known
        });
        // Nor is a visit its entry negates, or what that visit holds.
        statements.retain(|statement| {
            let why = encounter::unrecorded(statement, root);
            denied.extend(why.map(|gap| section::Beside {
                gap,
                at: statement.step.clone(),
                holding: if statement.kind == "encounter" {
                    statement
                        .element
                        .pointer("/id/0")
                        .and_then(|id| naming::attribute(id, "@extension"))
                        .map(str::to_owned)
                } else {
                    entry::reported_words(&statement.kind, statement.element, &anchors)
                },
            }));
            why.is_none()
        });
        // An entry's first record is the first of the statements that are one.
        let mut entries = HashSet::new();
        for statement in &mut statements {
            statement.around.first_of_entry = entries.insert(statement.around.entry.clone());
        }
        let (specimens, specimens_told, of_specimens) =
            specimen::found(root, &statements, &anchors);
        statements.extend(specimens);
        let (supporting, others): (Vec<_>, Vec<_>) =
            detail::observed(&statements, &anchors, &self.codes)
                .into_iter()
                .partition(|statement| entry::subject_of(root, &statement.step).is_none());
        statements.extend(supporting);
        theirs.extend(others);
        let overridden: Vec<section::Beside> = statements
            .iter()
            .filter_map(|statement| {
                let holding = statement.class.overridden.clone()?;
                Some(section::Beside {
                    gap: "organizer-category",
                    at: statement.step.clone(),
                    holding: Some(holding),
                })
            })
            .collect();
        let mut beside_statements =
            section::read(root, &statements, &theirs, &self.tables, &anchors);
        let (notes, others): (Vec<_>, Vec<_>) = std::mem::take(&mut beside_statements.notes)
            .into_iter()
            .partition(|note| entry::subject_of(root, &note.step).is_none());
        statements.extend(notes);
        let mut kept = beside_statements.kept;
        let mut about_others: Vec<section::Beside> = theirs
            .iter()
            .map(|statement| section::Beside {
                gap: "another-subject",
                at: statement.step.clone(),
                holding: entry::reported_words(&statement.kind, statement.element, &anchors),
            })
            .collect();
        about_others.extend(others.into_iter().map(|note| section::Beside {
            gap: "another-subject",
            holding: kept.remove(&note.step).map(|kept| kept.text),
            at: note.step,
        }));
        // The activities the header's visit may be: which of them it is, is told once each is
        // named.
        let mut of_header_visit: Vec<String> = Vec::new();
        let header_visit = encounter::header_of(root).map(|header| {
            of_header_visit.extend(
                statements
                    .iter()
                    .filter(|statement| {
                        statement.kind == "encounter" && encounter::is_of(header, statement.element)
                    })
                    .map(|statement| statement.step.clone()),
            );
            if let Some(activity) = of_header_visit.first() {
                return activity.clone();
            }
            // One that states an activity's id and differs from it is another visit.
            let shared = naming::identifier(header).is_some_and(|id| {
                statements.iter().any(|statement| {
                    statement.kind == "encounter"
                        && naming::identifier(statement.element).as_ref() == Some(&id)
                })
            });
            let step = encounter::HEADER_STEP.to_owned();
            statements.push(entry::Statement {
                kind: "encounter".to_owned(),
                step: step.clone(),
                element: header,
                note: None,
                around: entry::Around {
                    section: String::new(),
                    entry: step.clone(),
                    act: None,
                    first_of_entry: true,
                },
                class: category::Class::default(),
                told: shared.then(|| vec![step.clone()]),
            });
            step
        });
        let of_every_kind = self
            .tables
            .iter()
            .find(|table| table.kind == "all" && table.source_type.is_none())
            .map_or(&[][..], |table| &table.key);
        let keys: HashMap<&str, &[String]> = self
            .tables
            .iter()
            .filter(|table| table.kind != "all")
            .filter_map(|table| Some((table.source_type.as_deref()?, &table.key[..])))
            .collect();
        let mut read_around = Vec::new();
        let mut participations = participant::of_header(root);
        let mut manufacturers = Vec::new();
        for statement in &statements {
            let (read, made) = participant::of_statement(statement, root);
            participations.extend(read);
            manufacturers.extend(made);
            read_around.extend(
                participant::authors(statement.element, root, statement.around.act.as_deref())
                    .into_iter()
                    .filter(|_| ["problem", "allergy"].contains(&statement.kind.as_str()))
                    .filter_map(|(place, _)| match place {
                        participant::Place::Beside(at) => Some(at),
                        participant::Place::Resource(_) => None,
                    }),
            );
        }
        // The dispensing organizations first, as they give a record's version, then the rest.
        let mut performers: Vec<(String, &Value)> = statements
            .iter()
            .filter(|statement| statement.kind == "medication-dispense")
            .flat_map(|statement| {
                entry::each(statement.element, "performer").flat_map(move |(step, performer)| {
                    supply::performing_organizations(performer).into_iter().map(
                        move |(within, organization)| {
                            (format!("{}{step}{within}", statement.step), organization)
                        },
                    )
                })
            })
            .collect();
        let mut listed: HashSet<String> = performers.iter().map(|(step, _)| step.clone()).collect();
        let provided = [
            &["recordTarget", "patientRole", "providerOrganization"][..],
            &[
                "componentOf",
                "encompassingEncounter",
                "location",
                "healthCareFacility",
                "serviceProviderOrganization",
            ],
        ];
        performers.extend(
            participant::organizations_of(&participations)
                .into_iter()
                .chain(manufacturers)
                .chain(provided.iter().flat_map(|path| entry::along(root, path)))
                // The custodian and the header's authors are found by their own role.
                .filter(|(step, _)| {
                    !step.starts_with("/custodian/") && !step.starts_with("/author/")
                })
                .filter(|(step, _)| listed.insert(step.clone())),
        );
        let of_the_patient: Vec<naming::Id> = entry::along(root, &["recordTarget", "patientRole"])
            .into_iter()
            .flat_map(|(_, role)| {
                let guardians = entry::along(role, &["patient", "guardian"]);
                std::iter::once(role).chain(guardians.into_iter().map(|(_, guardian)| guardian))
            })
            .flat_map(|element| items(member(element, "id")))
            .filter_map(naming::identifier_of)
            .collect();
        let of_organizations: HashSet<(String, String)> = performers
            .iter()
            .map(|(_, element)| *element)
            .chain(
                participant::organizations_of(&participant::of_header(root))
                    .into_iter()
                    .map(|(_, element)| element),
            )
            .flat_map(naming::identifiers)
            .collect();
        let (clinicians, said_of_clinicians) =
            participant::clinicians(&participations, &of_the_patient, &of_organizations);
        let stated = stated(
            root,
            &self.codes,
            &statements,
            &kept,
            of_every_kind,
            &keys,
            entry::Keying { anchors: &anchors },
        );
        let custodian = naming::custodian(root);
        let patients: Vec<&Stated> = stated.iter().filter(|one| one.of.is_none()).collect();
        let patient_scope = match patients.as_slice() {
            [only] => only.id.as_ref(),
            _ => None,
        };
        let mut said = entry::Statements {
            header_visit,
            scopes: custodian.clone().zip(patient_scope.cloned()),
            patients: patients.len(),
            in_scope: custodian.is_some() && patient_scope.is_some(),
            kept,
            beside: nameless
                .into_iter()
                .map(|statement| section::Beside {
                    gap: "negated-names-nothing",
                    at: statement.step,
                    holding: None,
                })
                .chain(denied)
                .chain(about_others)
                .chain(beside_statements.beside)
                .chain(of_specimens)
                .chain(overridden)
                .collect(),
            specimens: specimens_told,
            read_around,
            ..entry::Statements::default()
        };
        said.others = said
            .beside
            .iter()
            .filter(|beside| beside.gap == "another-subject")
            .map(|beside| beside.at.clone())
            .collect();
        // What names a problem by an id the problem list gives means the list's record, not a visit's.
        let listed: HashSet<naming::Id> = stated
            .iter()
            .filter(|one| one.kind == "problem" && !one.of_visit)
            .filter(|one| {
                !part::denied(one.element)
                    && !condition::says_none_known(one.element, Some(&anchors), &self.codes)
            })
            .flat_map(|one| items(member(one.element, "id")))
            .filter_map(naming::identifier_of)
            .collect();
        for (at, one) in stated.iter().enumerate() {
            let laboratory = one.of.is_some_and(|statement| statement.class.laboratory);
            let found = self.laboratory.filter(|_| laboratory);
            let Some(table) = found.or_else(|| self.kinds.get(one.kind).copied()) else {
                continue;
            };
            let repeated = is_repeated(&stated, at);
            let place = format!("{SELECTOR}{}", one.step);
            // A statement told by nothing but where it stands is named by its place.
            let placed =
                |statement: &&entry::Statement| !statement.told.as_ref().is_some_and(Vec::is_empty);
            let id = one.id.as_ref().filter(|_| !one.of_visit);
            let of_visit = one.id.as_ref().filter(|_| one.of_visit);
            let of_visit = of_visit.and_then(entry::visits_key);
            let told = one.of.filter(placed).map(|_| naming::Told {
                class: self.tables[table].class.as_deref().unwrap_or_default(),
                key: of_visit.as_deref().or(one.key.as_deref()),
                members: one.members.as_deref(),
            });
            let named = naming::named(&naming::Naming {
                document: source.name,
                selector: &xpath(&place, NAMESPACES),
                custodian: custodian.as_ref(),
                patient: match one.of {
                    Some(_) => patient_scope,
                    None => one.id.as_ref(),
                },
                id,
                repeated,
                told: told.as_ref(),
            });
            let how_named = entry::HowNamed {
                kind: self.tables[table].kind.clone(),
                repeated: one
                    .id
                    .as_ref()
                    .filter(|_| repeated)
                    .map(naming::Id::written),
            };
            said.named.insert(one.step.clone(), how_named);
            if entry::has_template(one.element, detail::PROBLEM)
                && !part::denied(one.element)
                && !condition::says_none_known(one.element, Some(&anchors), &self.codes)
            {
                let condition = self.tables[table].kind == detail::CONDITION;
                for id in items(member(one.element, "id"))
                    .iter()
                    .filter_map(naming::identifier_of)
                    .filter(|id| !one.of_visit || !listed.contains(id))
                {
                    let held = said.problems.entry(id).or_default();
                    held.push((condition, named.name.clone()));
                }
            }
            match one.of {
                Some(statement) => {
                    let step = || one.step.clone();
                    said.around.insert(step(), statement.around.clone());
                    said.records.insert(step(), named.name.clone());
                    said.recorded.insert(named.name.clone());
                    if statement.kind == "medication-dispense" {
                        said.dispenses
                            .entry(named.name.clone())
                            .or_default()
                            .push(step());
                    }
                    said.notes.extend(statement.note.map(|note| (step(), note)));
                }
                None if patients.len() == 1 => said.patient = Some(named.name.clone()),
                None => {}
            }
            records.push(Record {
                table,
                name: named.name,
                selector: SELECTOR.to_owned(),
                step: one.step.clone(),
                envelope: root,
                resource: one.element,
                place,
                address: named.address,
            });
        }
        said.linked = detail::linked(&detail::Among {
            document: root,
            theirs: &theirs,
            statements: &statements,
            records: &said.records,
            custodian: custodian.as_ref(),
            patient: patient_scope,
            lines: [
                of_every_kind,
                keys.get(SUPPORTING).copied().unwrap_or_default(),
            ],
            with: entry::Keying { anchors: &anchors },
        });
        index.keep(anchors);
        // Of several, the header's visit is the nearest in its times, then the least by what
        // tells it from another and by its record's name: never by the order of the entries.
        if let Some(header) = encounter::header_of(root) {
            let nearest = stated
                .iter()
                .filter(|one| of_header_visit.contains(&one.step))
                .min_by_key(|one| {
                    (
                        Reverse(encounter::closeness(header, one.element)),
                        &one.told_by,
                        said.records.get(&one.step),
                    )
                });
            if let Some(nearest) = nearest {
                said.header_visit = Some(nearest.step.clone());
            }
        }
        // Each visit a statement can name: by each id of its element, and the header's.
        for statement in statements.iter().filter(|one| one.kind == "encounter") {
            let Some(name) = said.records.get(&statement.step).cloned() else {
                continue;
            };
            let header = encounter::header_of(root)
                .filter(|_| said.header_visit.as_ref() == Some(&statement.step));
            let ids = std::iter::once(statement.element)
                .chain(header)
                .flat_map(|element| items(member(element, "id")))
                .filter_map(naming::identifier_of);
            if participant::is_planned(statement.element) {
                said.planned_visits.insert(name.clone());
            }
            for id in ids {
                said.visits
                    .entry(id.written())
                    .or_default()
                    .insert(name.clone());
            }
        }
        let (organizations, said_of_organizations) = organization::found(root, &performers);
        if let Some(&table) = self.kinds.get("organization") {
            for organization in organizations {
                records.push(Record {
                    table,
                    name: organization.name,
                    selector: SELECTOR.to_owned(),
                    place: format!("{SELECTOR}{}", organization.step),
                    step: organization.step,
                    envelope: root,
                    resource: organization.element,
                    address: None,
                });
            }
        }
        if let Some(&table) = self.kinds.get("practitioner") {
            for clinician in clinicians {
                records.push(Record {
                    table,
                    name: clinician.name,
                    selector: SELECTOR.to_owned(),
                    place: format!("{SELECTOR}{}", clinician.step),
                    step: clinician.step,
                    envelope: root,
                    resource: clinician.element,
                    address: None,
                });
            }
        }
        index.keep(said_of_clinicians);
        index.keep(said_of_organizations);
        said.first = records.first().map(|record| record.step.clone());
        index.keep(said);
        (records, index)
    }

    fn tables(&self) -> &[Table] {
        &self.tables
    }

    fn codes(&self) -> &CodeSystems {
        &self.codes
    }

    fn release(&self) -> Release {
        Release {
            label: "ccda".to_owned(),
            version: env!("CARGO_PKG_VERSION").to_owned(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{file_of, scheme_of, GAPS};

    #[test]
    fn a_concept_maps_file_is_named_by_it_and_its_scheme_is_its_name_in_camel_case() {
        assert_eq!(file_of("genders"), "vocab/ccda-genders.ttl");
        assert_eq!(scheme_of("genders"), format!("{GAPS}genders"));
        let scheme = format!("{GAPS}allergyIntoleranceTypes");
        assert_eq!(scheme_of("allergy-intolerance-types"), scheme);
    }
}
