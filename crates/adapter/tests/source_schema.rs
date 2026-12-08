//! The check of a document against HL7's XML Schema for CDA.
//!
//! A caller asks for it. The whole document is held to the schema, and what it breaks is a
//! finding at the element that breaks it, holding what the library that checked it says. Not asked for, the check is not
//! made. An adapter made without the schema converts, and refuses the check.

use cascade_adapter_ccda::{vocabulary_files, Ccda};
use cascade_convert::{convert_asking, Asked};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use cascade_convert::schema::RULE_BROKEN;

const TITLE: &str = "*[local-name()='title' and namespace-uri()='urn:hl7-org:v3'][1]";

fn folder() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// The adapter's vocabulary files and every file under each of `folders`, each under its
/// path from the adapter's folder.
fn files(folders: &[&str]) -> BTreeMap<String, String> {
    let mut names = vocabulary_files();
    let mut folders: Vec<String> = folders.iter().map(|name| (*name).to_owned()).collect();
    while let Some(inside) = folders.pop() {
        for entry in std::fs::read_dir(folder().join(&inside)).unwrap() {
            let entry = entry.unwrap();
            let name = format!("{inside}/{}", entry.file_name().to_str().unwrap());
            if entry.path().is_dir() {
                folders.push(name);
            } else if name.ends_with(".yaml") || name.ends_with(".xsd") {
                names.push(name);
            }
        }
    }
    names
        .into_iter()
        .map(|name| {
            let text = std::fs::read_to_string(folder().join(&name)).unwrap();
            (name, text)
        })
        .collect()
}

/// The adapter, made with the source schema's files.
fn with_schema() -> Ccda {
    Ccda::from_files(&files(&["tables", "schema"])).unwrap()
}

fn document() -> String {
    std::fs::read_to_string(folder().join("tests/document.xml")).unwrap()
}

/// The document with an attribute on its title that the schema gives a title no such
/// attribute: its complex type does not allow it (cvc-complex-type).
fn with_an_attribute_the_schema_does_not_allow() -> String {
    let document = document();
    assert_eq!(document.matches("<title>Sections</title>").count(), 1);
    document.replace("<title>Sections<", "<title shade=\"blue\">Sections<")
}

/// Where the schema's check found something, and whether it says what.
fn broken(adapter: &Ccda, document: &str, source_schema: bool) -> Vec<(String, bool)> {
    let asked = Asked {
        source_schema,
        ..Asked::default()
    };
    let result = convert_asking(document.as_bytes(), adapter, None, asked).unwrap();
    result
        .findings
        .into_iter()
        .filter(|finding| finding.gap == RULE_BROKEN)
        .map(|finding| (finding.at, finding.value.is_some()))
        .collect()
}

#[test]
fn a_document_that_breaks_nothing_has_no_finding() {
    let adapter = with_schema();
    assert_eq!(broken(&adapter, &document(), true), []);
}

#[test]
fn what_an_element_breaks_is_a_finding_at_that_element_that_says_what() {
    let adapter = with_schema();
    let expected = (TITLE.to_owned(), true);
    let document = with_an_attribute_the_schema_does_not_allow();
    assert_eq!(broken(&adapter, &document, true), [expected]);
}

#[test]
fn not_asked_for_the_check_is_not_made() {
    let adapter = with_schema();
    let document = with_an_attribute_the_schema_does_not_allow();
    assert_eq!(broken(&adapter, &document, false), []);
}

#[test]
fn an_adapter_made_without_the_schema_converts_and_refuses_the_check() {
    let files = files(&["tables"]);
    let adapter = Ccda::from_files(&files).unwrap();
    let document = document();
    let plain = convert_asking(document.as_bytes(), &adapter, None, Asked::default());
    assert!(plain.unwrap().records > 0);
    let asked = Asked {
        source_schema: true,
        ..Asked::default()
    };
    let checked = convert_asking(document.as_bytes(), &adapter, None, asked);
    assert!(checked.is_err_and(|why| why.contains("schema/")));
}
