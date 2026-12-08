//! The C-CDA adapter: its tables, which statements of a document are records, how each is named,
//! and the rules C-CDA alone needs.

/// A term of the Cascade vocabulary.
macro_rules! cascade {
    ($local:literal) => {
        concat!("https://ns.cascadeprotocol.org/cascade#", $local)
    };
}

mod absent;
mod allergy;
mod coded;
mod condition;
mod entry;
mod medication;
mod naming;
mod narrative;
mod note;
mod organization;
mod patient;
mod result;
mod section;
mod statement;
mod time;

use cascade_convert::rules::{items, member};
use cascade_convert::schema::{Xsd, RULE_BROKEN};
use cascade_convert::xml::{xpath, Namespaces};
use cascade_convert::{
    exact_matches, labels, matched_notations, notations, Adapter, CodeSystems, Finding, Index,
    Record, Release, Source, Table,
};
use serde_json::Value;
use std::collections::{BTreeMap, HashMap};
use std::path::Path;
use std::sync::OnceLock;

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
/// Each concept map the rules read a code through: its name, its file and its scheme.
const MAPS: [(&str, &str, &str); 15] = [
    (
        GENDERS,
        "vocab/ccda-administrative-genders.ttl",
        "administrativeGenders",
    ),
    (
        condition::PROBLEM_STATUSES,
        "vocab/ccda-problem-statuses.ttl",
        "problemStatuses",
    ),
    (
        condition::CONCERN_STATUSES,
        "vocab/ccda-concern-statuses.ttl",
        "concernStatuses",
    ),
    (
        PROBLEM_CATEGORIES,
        "vocab/ccda-problem-categories.ttl",
        "problemCategories",
    ),
    (
        "allergy-types",
        "vocab/ccda-allergy-intolerance-types.ttl",
        "allergyIntoleranceTypes",
    ),
    (
        "allergy-categories",
        "vocab/ccda-allergy-intolerance-categories.ttl",
        "allergyIntoleranceCategories",
    ),
    (
        "allergy-statuses",
        "vocab/ccda-allergy-statuses.ttl",
        "allergyStatuses",
    ),
    (
        "allergy-concern-statuses",
        "vocab/ccda-allergy-concern-statuses.ttl",
        "allergyConcernStatuses",
    ),
    (
        "criticalities",
        "vocab/ccda-criticalities.ttl",
        "criticalities",
    ),
    ("severities", "vocab/ccda-severities.ttl", "severities"),
    (
        "procedure-statuses",
        "vocab/ccda-procedure-statuses.ttl",
        "procedureStatuses",
    ),
    (
        "medication-statuses",
        "vocab/ccda-medication-statuses.ttl",
        "medicationStatuses",
    ),
    (
        "result-statuses",
        "vocab/ccda-result-statuses.ttl",
        "resultStatuses",
    ),
    (
        "report-statuses",
        "vocab/ccda-report-statuses.ttl",
        "reportStatuses",
    ),
    (
        "immunization-statuses",
        "vocab/ccda-immunization-statuses.ttl",
        "immunizationStatuses",
    ),
];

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
pub fn vocabulary_files() -> Vec<&'static str> {
    let mut files = vec![CODE_SYSTEMS, NULL_FLAVOR_FILE];
    files.extend(MAPS.map(|(_, file, _)| file));
    files
}
const DOCUMENT: &str = "ClinicalDocument";
/// The template a C-CDA's header claims, whatever its extension: the US Realm Header.
const US_REALM_HEADER: &str = "2.16.840.1.113883.10.20.22.1.1";
/// The folder of HL7's XML Schema for CDA with the SDTC extensions, and the file of it the
/// others are included from. The adapter converts without them; they are read only for a
/// caller who asks for a document to be checked against the schema.
pub const SCHEMA_FILES: &str = "schema/";
const SCHEMA: &str = "schema/infrastructure/cda/CDA_SDTC.xsd";
/// Where the document element stands: every record's selector.
const SELECTOR: &str = "/ClinicalDocument/0";

pub struct Ccda {
    tables: Vec<Table>,
    codes: CodeSystems,
    /// The table of each kind of statement, by the name of its element.
    kinds: HashMap<String, usize>,
    /// The source schema's files where the adapter was given them, and the schema read from
    /// them, the first time a document is checked.
    schema: Option<Schema>,
}

/// The source schema's files, and the schema read from them.
type Schema = (BTreeMap<String, String>, OnceLock<Result<Xsd, String>>);

/// A rule by its name: one of the adapter's own, else a shared one.
pub fn rule(name: &str) -> Option<cascade_convert::Make> {
    patient::named(name)
        .or_else(|| time::named(name))
        .or_else(|| organization::named(name))
        .or_else(|| statement::named(name))
        .or_else(|| narrative::named(name))
        .or_else(|| condition::named(name))
        .or_else(|| allergy::named(name))
        .or_else(|| medication::named(name))
        .or_else(|| result::named(name))
        .or_else(|| note::named(name))
        .or_else(|| cascade_convert::rules::shared(name))
}

impl Ccda {
    /// Reads the adapter from its folder: the tables in `tables/`, the vocabulary files they
    /// are read with, and the source schema's files where the folder has them.
    pub fn load(folder: &Path) -> Result<Self, String> {
        let mut files = BTreeMap::new();
        let mut read = |name: String| {
            let path = folder.join(&name);
            let text = std::fs::read_to_string(&path)
                .map_err(|error| format!("{}: {error}", path.display()))?;
            files.insert(name, text);
            Ok::<(), String>(())
        };
        for file in vocabulary_files() {
            read(file.to_owned())?;
        }
        let tables = folder.join("tables");
        let listed =
            std::fs::read_dir(&tables).map_err(|error| format!("{}: {error}", tables.display()))?;
        for name in listed.filter_map(|entry| entry.ok()?.file_name().into_string().ok()) {
            if name.ends_with(".yaml") {
                read(format!("tables/{name}"))?;
            }
        }
        let mut folders = vec![SCHEMA_FILES.trim_end_matches('/').to_owned()];
        while let Some(inside) = folders.pop() {
            let Ok(listed) = std::fs::read_dir(folder.join(&inside)) else {
                continue;
            };
            for entry in listed.filter_map(Result::ok) {
                let Ok(name) = entry.file_name().into_string() else {
                    continue;
                };
                if entry.path().is_dir() {
                    folders.push(format!("{inside}/{name}"));
                } else if name.ends_with(".xsd") {
                    read(format!("{inside}/{name}"))?;
                }
            }
        }
        Self::from_files(&files)
    }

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
        let mut codes = CodeSystems::from_turtle(
            read(CODE_SYSTEMS)?,
            &format!("{GAPS}codeSystems"),
            &format!("{GAPS}dataAbsentReasons"),
        )?;
        let null_flavors = exact_matches(read(NULL_FLAVOR_FILE)?, &format!("{GAPS}nullFlavors"))?;
        codes.list(NULL_FLAVOR_CODES, null_flavors.values().cloned().collect());
        codes.map(NULL_FLAVORS, null_flavors);
        for (name, file, scheme) in MAPS {
            let scheme = format!("{GAPS}{scheme}");
            codes.map(name, matched_notations(read(file)?, &scheme)?);
            codes.list(&codes_of(name), notations(read(file)?, &scheme)?);
            {
                let listed = labels(read(file)?, &scheme)?
                    .into_iter()
                    .flat_map(|(code, labels)| {
                        labels.into_iter().map(move |label| {
                            format!("{code}\n{}", label.trim_matches(SPACE).to_lowercase())
                        })
                    })
                    .collect();
                codes.list(&labels_of(name), listed);
            }
        }
        let files: Vec<String> = files
            .iter()
            .filter(|(name, _)| name.starts_with("tables/") && name.ends_with(".yaml"))
            .map(|(_, text)| text.clone())
            .collect();
        let tables = Table::load(&files, &PREFIXES, &rule)?;
        let kinds = tables
            .iter()
            .enumerate()
            .filter_map(|(place, table)| Some((table.resource_type.clone()?, place)))
            .collect();
        Ok(Ccda {
            tables,
            codes,
            kinds,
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

    /// A record is each `patientRole` of a `recordTarget`, a patient being in its own scope, each
    /// statement `entry::found` finds, in the custodian's scope and the patient's where the
    /// document is about one patient, each named as `naming::named` says, and each organization
    /// `organization::found` finds. Every record's selector is the document element.
    ///
    /// An id is repeated where another patient or statement of the document states it and is of
    /// another kind or is told from this one by another key.
    fn records<'d>(
        &self,
        document: &'d Value,
        source: &Source,
        _: &mut BTreeMap<String, usize>,
    ) -> (Vec<Record<'d>>, Index<'d>) {
        let mut records = Vec::new();
        let mut index = Index::default();
        let Some(root) = items(member(document, DOCUMENT)).first() else {
            return (records, index);
        };
        let table = |kind: &str| self.kinds.get(kind).copied();
        let custodian = naming::custodian(root);
        let patients: Vec<(String, &Value)> = items(member(root, "recordTarget"))
            .iter()
            .enumerate()
            .flat_map(|(target_at, target)| {
                items(member(target, "patientRole"))
                    .iter()
                    .enumerate()
                    .map(move |(at, role)| {
                        (format!("/recordTarget/{target_at}/patientRole/{at}"), role)
                    })
            })
            .collect();
        let mut statements = entry::found(root);
        let beside_statements = section::read(root, &statements, &self.codes);
        statements.extend(beside_statements.notes);
        let kept = beside_statements.kept;
        // Each patient and statement: its kind, its id, and what it is told by.
        let mut stated: Vec<(&str, Option<naming::Id>, String)> = patients
            .iter()
            .map(|(_, role)| {
                let key = format!("{:?}", patient::key(role));
                ("patientRole", naming::identifier(role), key)
            })
            .collect();
        let told: Vec<(Option<String>, Option<String>)> = statements
            .iter()
            .map(|statement| {
                let key = entry::key(
                    statement,
                    root,
                    kept.get(&statement.step).map(String::as_str),
                );
                let members = key
                    .is_none()
                    .then(|| entry::members(statement.element))
                    .flatten();
                (key, members)
            })
            .collect();
        for (statement, (key, members)) in statements.iter().zip(&told) {
            let told_by = format!("{key:?} {members:?}");
            stated.push((statement.kind, entry::id_of(statement, root), told_by));
        }
        let repeated = |at: usize| {
            let (kind, id, told_by) = &stated[at];
            id.is_some()
                && stated.iter().any(|(other_kind, other_id, other_told_by)| {
                    other_id == id && (other_kind != kind || other_told_by != told_by)
                })
        };
        let mut patient_record = None;
        let mut how_named = HashMap::new();
        let kind_of = |table: usize| self.tables[table].kind.clone();
        let repeated_id = |at: usize| {
            stated[at]
                .1
                .as_ref()
                .filter(|_| repeated(at))
                .map(naming::Id::written)
        };
        for (at, (step, role)) in patients.iter().enumerate() {
            let Some(table) = table("patientRole") else {
                continue;
            };
            how_named.insert(
                step.clone(),
                entry::HowNamed {
                    kind: kind_of(table),
                    repeated: repeated_id(at),
                },
            );
            let id = naming::identifier(role);
            let repeated = repeated(at);
            let place = format!("{SELECTOR}{step}");
            let named = naming::named(
                source.name,
                &xpath(&place, NAMESPACES),
                custodian.as_ref(),
                id.as_ref(),
                id.as_ref(),
                repeated,
                None,
            );
            patient_record = Some(named.name.clone());
            records.push(Record {
                table,
                name: named.name,
                selector: SELECTOR.to_owned(),
                step: step.clone(),
                envelope: root,
                resource: role,
                place,
                address: named.address,
            });
        }
        let one_patient = match patients.as_slice() {
            [(_, role)] => Some(role),
            _ => None,
        };
        let patient_scope = one_patient.and_then(|role| naming::identifier(role));
        let mut around = HashMap::new();
        let mut record_of = HashMap::new();
        for (at, (statement, (key, members))) in statements.iter().zip(&told).enumerate() {
            let Some(table) = table(statement.kind) else {
                continue;
            };
            let place = format!("{SELECTOR}{}", statement.step);
            let id = entry::id_of(statement, root);
            let told = naming::Told {
                class: self.tables[table].class.as_deref().unwrap_or_default(),
                key: key.as_deref(),
                members: members.as_deref(),
            };
            let named = naming::named(
                source.name,
                &xpath(&place, NAMESPACES),
                custodian.as_ref(),
                patient_scope.as_ref(),
                id.as_ref(),
                repeated(patients.len() + at),
                Some(&told),
            );
            around.insert(statement.step.clone(), statement.around.clone());
            record_of.insert(statement.step.clone(), named.name.clone());
            how_named.insert(
                statement.step.clone(),
                entry::HowNamed {
                    kind: kind_of(table),
                    repeated: repeated_id(patients.len() + at),
                },
            );
            records.push(Record {
                table,
                name: named.name,
                selector: SELECTOR.to_owned(),
                step: statement.step.clone(),
                envelope: root,
                resource: statement.element,
                place,
                address: named.address,
            });
        }
        index.keep(narrative::Anchors::of(root));
        let (organizations, said) = organization::found(root);
        if let Some(table) = table("organization") {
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
        index.keep(said);
        index.keep(entry::Statements {
            around,
            patient: one_patient.and(patient_record),
            patients: patients.len(),
            in_scope: custodian.is_some() && patient_scope.is_some(),
            named: how_named,
            records: record_of,
            kept,
            beside: beside_statements.beside,
            first: records.first().map(|record| record.step.clone()),
        });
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
