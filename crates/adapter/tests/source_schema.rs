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
    let adapter = Ccda::load(&folder()).unwrap();
    assert_eq!(broken(&adapter, &document(), true), []);
}

#[test]
fn what_an_element_breaks_is_a_finding_at_that_element_that_says_what() {
    let adapter = Ccda::load(&folder()).unwrap();
    let expected = (TITLE.to_owned(), true);
    let document = with_an_attribute_the_schema_does_not_allow();
    assert_eq!(broken(&adapter, &document, true), [expected]);
}

#[test]
fn not_asked_for_the_check_is_not_made() {
    let adapter = Ccda::load(&folder()).unwrap();
    let document = with_an_attribute_the_schema_does_not_allow();
    assert_eq!(broken(&adapter, &document, false), []);
}

#[test]
fn an_adapter_made_without_the_schema_converts_and_refuses_the_check() {
    let mut names: Vec<String> = vocabulary_files().into_iter().map(str::to_owned).collect();
    for entry in std::fs::read_dir(folder().join("tables")).unwrap() {
        let name = entry.unwrap().file_name();
        names.push(format!("tables/{}", name.to_str().unwrap()));
    }
    let files: BTreeMap<String, String> = names
        .into_iter()
        .map(|name| {
            let text = std::fs::read_to_string(folder().join(&name)).unwrap();
            (name, text)
        })
        .collect();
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
