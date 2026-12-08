//! A source's XML Schema, and the rules of it a document breaks. The `xsd-schema` crate
//! validates; this file gives it the schema's files and names what it reports.
//!
//! An error's place comes from the element events: the library's own path holds bare local
//! names.

use cascade_convert::schema::Broken;
use cascade_convert::xml::Namespaces;
use std::cell::RefCell;
use std::collections::{BTreeMap, HashMap};
use std::convert::Infallible;
use std::rc::Rc;
use std::sync::{Arc, Mutex};
use xsd_schema::error::{SchemaError, SchemaResult};
use xsd_schema::validation::{
    drive_quick_xml_with, ElementStartView, EndElementInfo, SchemaValidator, ValidationError,
    ValidationEventHandler, ValidationFlags, ValidationSink, ValidationWarning,
};
use xsd_schema::{EmbeddedLoader, SchemaCatalog, SchemaLoader, SchemaSet, SchemaSetBuilder};

const XSD: &str = "http://www.w3.org/2001/XMLSchema";
const DIRECTIVES: [&str; 4] = ["include", "import", "redefine", "override"];
/// Namespaces whose schema the library holds a copy of, used where the files do not have it.
const SUPPLIED: [&str; 2] = [
    "http://www.w3.org/XML/1998/namespace",
    "http://www.w3.org/1999/xlink",
];
/// What the files' paths are read under, so that one file names another as an IRI does.
const ROOT: &str = "file:///";
const UTF_8_DECLARATION: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>";

/// An XML Schema, read from its files.
///
/// What a document breaks is reported as the library reports it, its constraint's code and
/// its message, at the element that breaks it: a fault of an attribute is at the element that
/// has the attribute.
pub struct Xsd {
    set: SchemaSet,
}

/// The steps from the document element down to the element being validated, each as the tree
/// names it: the name its namespace's prefix gives it, and its place among those of its name.
/// Shared: an error reaches the sink while only the handler knows which element drew it.
type At = Rc<RefCell<Vec<String>>>;

/// A step is pushed before its element is validated, so an error the element draws is at it.
struct Walked<'n> {
    at: At,
    namespaces: &'n Namespaces,
    siblings: Vec<HashMap<String, usize>>,
}

impl ValidationEventHandler for Walked<'_> {
    type Error = Infallible;

    fn before_element(&mut self, view: ElementStartView<'_>) -> Result<(), Infallible> {
        let prefix = self
            .namespaces
            .iter()
            .find(|(uri, _)| *uri == view.namespace_uri)
            .map(|(_, prefix)| *prefix);
        let name = match prefix {
            Some("") => view.local_name.to_owned(),
            Some(prefix) => format!("{prefix}:{}", view.local_name),
            None if view.namespace_uri.is_empty() => view.local_name.to_owned(),
            None => format!("{{{}}}{}", view.namespace_uri, view.local_name),
        };
        let place = match self.siblings.last_mut() {
            Some(siblings) => {
                let seen = siblings.entry(name.clone()).or_default();
                *seen += 1;
                *seen - 1
            }
            None => 0,
        };
        self.siblings.push(HashMap::new());
        let step = cascade_convert::pointer_step(&name);
        self.at.borrow_mut().push(format!("/{step}/{place}"));
        Ok(())
    }

    fn after_end_element(&mut self, _: &EndElementInfo, _: usize) -> Result<(), Infallible> {
        self.siblings.pop();
        self.at.borrow_mut().pop();
        Ok(())
    }
}

struct Reported {
    at: At,
    broken: Rc<RefCell<Vec<Broken>>>,
}

impl ValidationSink for Reported {
    fn on_error(&mut self, error: ValidationError) {
        // The place is from the document element, which is the first step.
        let at = self.at.borrow().iter().skip(1).cloned().collect();
        self.broken.borrow_mut().push(Broken {
            at,
            message: format!("[{}] {}", error.constraint, error.message),
        });
    }

    fn on_warning(&mut self, _: ValidationWarning) {}
}

impl Xsd {
    /// Reads a schema from its files, each file's text under its path, `/` between the path's
    /// parts. `primary` is the path of the file the others are included or imported from. A
    /// file one of them names that is not among them is refused, but for the schema of a
    /// namespace the library holds a copy of.
    pub fn read(files: &BTreeMap<String, String>, primary: &str) -> Result<Xsd, String> {
        let mut catalog = SchemaCatalog::new();
        catalog.add_xml_catalog();
        let mut read: HashMap<String, String> = HashMap::new();
        let mut answered_by_the_library: HashMap<String, String> = HashMap::new();
        let mut pending = vec![primary.to_owned()];
        while let Some(path) = pending.pop() {
            let location = format!("{ROOT}{path}");
            if read.contains_key(&key(&location)) {
                continue;
            }
            let text = files.get(&path).ok_or_else(|| {
                format!("the source schema names {path}, which is not among its files")
            })?;
            let directed = directives(text).map_err(|error| format!("{path}: {error}"))?;
            for Directive { namespace, named } in directed {
                let joined = joined(&path, &named);
                let copy = namespace
                    .filter(|namespace| SUPPLIED.contains(&namespace.as_str()))
                    .and_then(|namespace| catalog.lookup(&namespace).map(str::to_owned));
                match copy {
                    Some(copy) if !files.contains_key(&joined) => {
                        answered_by_the_library.insert(key(&format!("{ROOT}{joined}")), copy);
                    }
                    _ => pending.push(joined),
                }
            }
            read.insert(key(&location), text.clone());
        }
        let location = format!("{ROOT}{primary}");
        let first = read
            .get(&key(&location))
            .ok_or_else(|| format!("{primary} was not read"))?
            .clone();
        let unanswered = Arc::new(Mutex::new(Vec::new()));
        let loader = Preloaded {
            documents: read,
            answered_by_the_library,
            supplied_by_the_library: SUPPLIED
                .iter()
                .filter_map(|namespace| catalog.lookup(namespace))
                .map(str::to_owned)
                .collect(),
            unanswered: Arc::clone(&unanswered),
        };
        let compiled = SchemaSetBuilder::with_loader(Box::new(loader))
            .add_bytes(first.as_bytes(), &location)
            .and_then(|builder| builder.compile())
            .map_err(|error| format!("the source schema {primary}: {error}"))?;
        let unanswered = unanswered
            .lock()
            .map_err(|_| "the source schema's loader is not to be had".to_owned())?;
        if !unanswered.is_empty() {
            return Err(format!(
                "the source schema {primary} names a schema that is not among its files: {}",
                unanswered.join(", ")
            ));
        }
        Ok(Xsd {
            set: compiled.into_schema_set(),
        })
    }

    /// The rules a document breaks, in document order: each at the element that breaks it, a
    /// JSON Pointer from the document element as the tree of `xml::parse` names its steps.
    pub fn broken(&self, document: &[u8], namespaces: &Namespaces) -> Result<Vec<Broken>, String> {
        let text = std::str::from_utf8(document)
            .map_err(|error| format!("the document is not UTF-8: {error}"))?;
        let text = utf8_declaration(text);
        let at: At = Rc::default();
        let broken: Rc<RefCell<Vec<Broken>>> = Rc::default();
        let mut walked = Walked {
            at: Rc::clone(&at),
            namespaces,
            siblings: Vec::new(),
        };
        let reported = Reported {
            at,
            broken: Rc::clone(&broken),
        };
        let validator = SchemaValidator::new(
            &self.set,
            ValidationFlags::default() | ValidationFlags::PROCESS_IDENTITY_CONSTRAINTS,
        );
        let mut runtime = validator.start_run(reported);
        drive_quick_xml_with(text.as_bytes(), &mut runtime, &self.set, &mut walked)
            .map_err(|error| format!("the document is not XML: {error}"))?;
        // Driven this way the run is not ended for us, and what an end-of-document check
        // reports is reported here or nowhere.
        runtime
            .end_validation()
            .map_err(|error| format!("the document is not XML: {error}"))?;
        drop(runtime);
        let broken = std::mem::take(&mut *broken.borrow_mut());
        Ok(broken)
    }
}

/// A path of these segments with `.`, `..` and each empty segment worked out.
fn settled<'a>(segments: impl Iterator<Item = &'a str>) -> String {
    let mut kept: Vec<&str> = Vec::new();
    for segment in segments {
        match segment {
            "." | "" => {}
            ".." => {
                kept.pop();
            }
            other => kept.push(other),
        }
    }
    kept.join("/")
}

/// The path one file names from its own: its folder and what it names.
fn joined(from: &str, named: &str) -> String {
    let folder = from.rsplit_once('/').map_or("", |(folder, _)| folder);
    settled(folder.split('/').chain(named.split('/')))
}

struct Directive {
    namespace: Option<String>,
    named: String,
}

/// The files a schema document includes or imports, with the namespace an import names.
fn directives(text: &str) -> Result<Vec<Directive>, roxmltree::Error> {
    let options = roxmltree::ParsingOptions {
        allow_dtd: true,
        ..roxmltree::ParsingOptions::default()
    };
    let document = roxmltree::Document::parse_with_options(text, options)?;
    let directed = document.descendants().filter(|node| {
        let name = node.tag_name();
        node.is_element() && name.namespace() == Some(XSD) && DIRECTIVES.contains(&name.name())
    });
    Ok(directed
        .filter_map(|node| {
            let imported = node.tag_name().name() == "import";
            Some(Directive {
                namespace: node
                    .attribute("namespace")
                    .filter(|_| imported)
                    .map(str::to_owned),
                named: node.attribute("schemaLocation")?.to_owned(),
            })
        })
        .collect())
}

/// One spelling for a location however the library asks for it. It asks for a relative
/// location as a filesystem path: a double slash collapses, and natively the current directory
/// goes in front of an IRI it does not take for absolute.
fn key(location: &str) -> String {
    let spelled = location.replace('\\', "/");
    let segments: Vec<&str> = spelled.split('/').collect();
    match segments.iter().position(|segment| *segment == "file:") {
        Some(at) => format!("file:///{}", settled(segments[at + 1..].iter().copied())),
        None => location.to_owned(),
    }
}

/// The document with a declaration of UTF-8 in place of its own, or where it had none: its
/// characters no longer carry the encoding it was written in.
fn utf8_declaration(xml: &str) -> String {
    let declaration = xml
        .strip_prefix("<?xml")
        .filter(|rest| rest.starts_with([' ', '\t', '\r', '\n', '?']));
    let body = match declaration {
        Some(rest) => match rest.find("?>") {
            Some(end) => &rest[end + 2..],
            None => return format!("{UTF_8_DECLARATION}{xml}"),
        },
        None => xml,
    };
    format!("{UTF_8_DECLARATION}{body}")
}

/// The library treats a location that loads nothing as no failure, so this records it.
struct Preloaded {
    documents: HashMap<String, String>,
    answered_by_the_library: HashMap<String, String>,
    supplied_by_the_library: Vec<String>,
    unanswered: Arc<Mutex<Vec<String>>>,
}

impl std::fmt::Debug for Preloaded {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("the schema's files")
    }
}

impl SchemaLoader for Preloaded {
    fn load(&self, location: &str) -> SchemaResult<String> {
        if self
            .supplied_by_the_library
            .iter()
            .any(|supplied| supplied == location)
        {
            return EmbeddedLoader.load(location);
        }
        if let Some(copy) = self.answered_by_the_library.get(&key(location)) {
            return EmbeddedLoader.load(copy);
        }
        match self.documents.get(&key(location)) {
            Some(text) => Ok(text.clone()),
            None => {
                if let Ok(mut unanswered) = self.unanswered.lock() {
                    unanswered.push(location.to_owned());
                }
                Err(SchemaError::resolution(format!(
                    "not among the schema's files: {location}"
                )))
            }
        }
    }

    fn can_load(&self, _: &str) -> bool {
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NAMESPACES: &Namespaces = &[("urn:example:list", ""), ("urn:example:more", "more")];

    fn schema() -> Xsd {
        let list = r#"<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns="urn:example:list"
              targetNamespace="urn:example:list" elementFormDefault="qualified">
            <xs:include schemaLocation="../parts/item.xsd"/>
            <xs:element name="list">
              <xs:complexType><xs:sequence>
                <xs:element name="item" type="Item" maxOccurs="unbounded"/>
              </xs:sequence></xs:complexType>
            </xs:element>
          </xs:schema>"#;
        let item = r#"<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns="urn:example:list"
              targetNamespace="urn:example:list" elementFormDefault="qualified">
            <xs:complexType name="Item">
              <xs:sequence><xs:element name="size" type="xs:int" minOccurs="0"/></xs:sequence>
              <xs:attribute name="name" type="xs:string" use="required"/>
            </xs:complexType>
          </xs:schema>"#;
        let files = BTreeMap::from([
            ("schema/top/list.xsd".to_owned(), list.to_owned()),
            ("schema/parts/item.xsd".to_owned(), item.to_owned()),
        ]);
        Xsd::read(&files, "schema/top/list.xsd").expect("a schema")
    }

    /// Where a document breaks the schema, and the code of the constraint it breaks there.
    fn broken(document: &str) -> Vec<(String, String)> {
        let broken = schema().broken(document.as_bytes(), NAMESPACES);
        let code = |message: &str| {
            message[1..]
                .split(']')
                .next()
                .unwrap_or_default()
                .to_owned()
        };
        broken
            .expect("a check")
            .into_iter()
            .map(|broken| (broken.at, code(&broken.message)))
            .collect()
    }

    #[test]
    fn a_document_that_breaks_no_rule_has_no_finding() {
        let document =
            r#"<list xmlns="urn:example:list"><item name="a"><size>1</size></item></list>"#;
        assert_eq!(broken(document), []);
    }

    #[test]
    fn a_value_that_is_not_of_its_type_is_reported_at_its_element_by_its_place_among_its_name() {
        let document = r#"<list xmlns="urn:example:list"><item name="a"/><item name="b"><size>big</size></item></list>"#;
        let places: Vec<String> = broken(document).into_iter().map(|(at, _)| at).collect();
        assert!(!places.is_empty());
        assert!(places.iter().all(|at| at == "/item/1/size/0"), "{places:?}");
    }

    #[test]
    fn an_attribute_that_is_required_and_missing_is_reported_at_its_element() {
        let document = r#"<list xmlns="urn:example:list"><item/></list>"#;
        let places: Vec<String> = broken(document).into_iter().map(|(at, _)| at).collect();
        assert_eq!(places, ["/item/0"]);
    }

    #[test]
    fn the_schema_of_the_xml_namespace_is_the_librarys_where_the_files_have_none() {
        let note = r#"<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns="urn:example:list"
              targetNamespace="urn:example:list" elementFormDefault="qualified">
            <xs:import namespace="http://www.w3.org/XML/1998/namespace" schemaLocation="xml.xsd"/>
            <xs:element name="note">
              <xs:complexType><xs:attribute ref="xml:lang"/></xs:complexType>
            </xs:element>
          </xs:schema>"#;
        let files = BTreeMap::from([("note.xsd".to_owned(), note.to_owned())]);
        let schema = Xsd::read(&files, "note.xsd").expect("a schema");
        let document = br#"<note xmlns="urn:example:list" xml:lang="en"/>"#;
        assert_eq!(schema.broken(document, NAMESPACES).expect("a check"), []);
    }

    #[test]
    fn a_file_the_schema_names_that_is_not_among_its_files_is_refused() {
        let alone = BTreeMap::from([(
            "list.xsd".to_owned(),
            r#"<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema">
                 <xs:include schemaLocation="item.xsd"/></xs:schema>"#
                .to_owned(),
        )]);
        assert!(Xsd::read(&alone, "list.xsd").is_err_and(|why| why.contains("item.xsd")));
    }
}
