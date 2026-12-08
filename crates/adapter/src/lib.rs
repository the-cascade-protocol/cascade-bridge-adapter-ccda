//! The C-CDA adapter: its tables, which statements of a document are records, how each is named,
//! and the rules C-CDA alone needs.

mod naming;
mod organization;
mod patient;

use cascade_convert::rules::{items, member};
use cascade_convert::xml::{xpath, Namespaces};
use cascade_convert::{
    exact_matches, matched_notations, Adapter, CodeSystems, Index, Record, Release, Source, Table,
};
use serde_json::Value;
use std::collections::{BTreeMap, HashMap};
use std::path::Path;

/// The namespaces of a C-CDA document's names. A name of HL7 v3 is written bare.
pub const NAMESPACES: &Namespaces = &[
    ("urn:hl7-org:v3", ""),
    ("urn:hl7-org:sdtc", "sdtc"),
    ("http://www.w3.org/2001/XMLSchema-instance", "xsi"),
];

const PREFIXES: [(&str, &str); 4] = [
    ("foaf", "http://xmlns.com/foaf/0.1/"),
    ("org", "http://www.w3.org/ns/org#"),
    ("cascade", "https://ns.cascadeprotocol.org/cascade#"),
    ("ccda", GAPS),
];
pub(crate) const GAPS: &str = "https://ns.cascadeprotocol.org/adapter/ccda/v1-draft#";
/// The map from a nullFlavor, in lower case, to the reason a value is absent.
pub(crate) const NULL_FLAVORS: &str = "null-flavors";
/// The map from an AdministrativeGender code, in lower case, to FHIR's administrative gender.
pub(crate) const GENDERS: &str = "administrative-genders";
const FILES: [(&str, &str); 2] = [
    (NULL_FLAVORS, "vocab/ccda-null-flavors.ttl"),
    (GENDERS, "vocab/ccda-administrative-genders.ttl"),
];
const DOCUMENT: &str = "ClinicalDocument";
/// Where the document element stands: every record's selector.
const SELECTOR: &str = "/ClinicalDocument/0";

pub struct Ccda {
    tables: Vec<Table>,
    codes: CodeSystems,
    /// The table of each kind of statement, by the name of its element.
    kinds: HashMap<String, usize>,
}

/// A rule by its name: one of the adapter's own, else a shared one.
pub fn rule(name: &str) -> Option<cascade_convert::Make> {
    patient::named(name)
        .or_else(|| organization::named(name))
        .or_else(|| cascade_convert::rules::shared(name))
}

impl Ccda {
    /// Reads the adapter from its folder: the tables in `tables/`, and the vocabulary files they
    /// are read with.
    pub fn load(folder: &Path) -> Result<Self, String> {
        let mut files = BTreeMap::new();
        let mut read = |name: String| {
            let path = folder.join(&name);
            let text = std::fs::read_to_string(&path)
                .map_err(|error| format!("{}: {error}", path.display()))?;
            files.insert(name, text);
            Ok::<(), String>(())
        };
        for (_, file) in FILES {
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
        Self::from_files(&files)
    }

    /// Makes the adapter from its files, each under its path from the adapter's folder:
    /// `vocab/ccda-null-flavors.ttl`, `vocab/ccda-administrative-genders.ttl`, and one
    /// `tables/<kind>.yaml` per kind of record.
    pub fn from_files(files: &BTreeMap<String, String>) -> Result<Self, String> {
        let read = |name: &str| {
            files
                .get(name)
                .ok_or_else(|| format!("the adapter has no {name}"))
        };
        let mut codes = CodeSystems::default();
        codes.map(
            NULL_FLAVORS,
            exact_matches(read(FILES[0].1)?, &format!("{GAPS}nullFlavors"))?,
        );
        codes.map(
            GENDERS,
            matched_notations(read(FILES[1].1)?, &format!("{GAPS}administrativeGenders"))?,
        );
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
        })
    }
}

impl Adapter for Ccda {
    fn accepts(&self, document: &Value) -> bool {
        member(document, DOCUMENT).is_some()
    }

    fn xml(&self) -> Option<&'static Namespaces> {
        Some(NAMESPACES)
    }

    /// A record is each `patientRole` of a `recordTarget`, named as `naming::named` says, a
    /// patient being in its own scope, and each organization `organization::found` finds. Every
    /// record's selector is the document element.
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
        for (step, role) in patients.iter().filter(|_| table("patientRole").is_some()) {
            let id = naming::identifier(role);
            let repeated = id.is_some()
                && patients.iter().any(|(_, other)| {
                    naming::identifier(other) == id && patient::key(other) != patient::key(role)
                });
            let place = format!("{SELECTOR}{step}");
            let named = naming::named(
                source.name,
                &xpath(&place, NAMESPACES),
                custodian.as_ref(),
                id.as_ref(),
                id.as_ref(),
                repeated,
            );
            records.push(Record {
                table: table("patientRole").expect("the patient's table"),
                name: named.name,
                selector: SELECTOR.to_owned(),
                step: step.clone(),
                envelope: root,
                resource: role,
                place,
                address: named.address,
            });
        }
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
