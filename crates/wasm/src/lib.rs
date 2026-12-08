//! The converter for JavaScript: an adapter made from its files, and `convert` on it.

#[cfg(target_arch = "wasm32")]
mod allocator;

use cascade_convert::{accepts, convert_asking, Asked, Supplied};
use js_sys::{Array, Map, Object, Reflect, Uint8Array};
use std::collections::BTreeMap;
use wasm_bindgen::prelude::*;

#[wasm_bindgen(typescript_custom_section)]
const TYPES: &str = r#"
export interface Finding {
  /** The gap the value fell in, an IRI. */
  gap: string;
  /** The record's selector in the document, and the value's JSON Pointer from there. */
  record: string;
  at: string;
  /** What was found there, as an N-Triples term. */
  value?: string;
}

export interface Conversion {
  /** The graph as N-Triples. */
  graph: Uint8Array;
  triples: number;
  records: number;
  findings: Finding[];
  /** Behaviour the converter does not have yet that the document called for, and how often. */
  notBuilt: Map<string, number>;
  /** Each stage and the seconds it took. */
  timings: Map<string, number>;
}
"#;

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(typescript_type = "Map<string, string>")]
    pub type Files;
    #[wasm_bindgen(typescript_type = "Conversion")]
    pub type Conversion;
}

fn failed(why: String) -> JsError {
    JsError::new(&why)
}

fn set(object: &Object, name: &str, value: impl Into<JsValue>) {
    Reflect::set(object, &name.into(), &value.into()).expect("a plain object takes any member");
}

/// The C-CDA adapter, under the name every adapter's module gives its own.
#[wasm_bindgen(js_name = Adapter)]
pub struct Ccda(cascade_adapter_ccda::Ccda);

#[wasm_bindgen(js_class = Adapter)]
impl Ccda {
    /// The media type of the documents the adapter reads.
    #[wasm_bindgen(js_name = mediaType)]
    pub fn media_type() -> String {
        "application/cda+xml".to_owned()
    }

    /// The files of the adapter's repository it is made from: each a path, or a folder, ending
    /// `/`, for every file in it.
    pub fn files() -> Vec<String> {
        std::iter::once("tables/")
            .chain(cascade_adapter_ccda::vocabulary_files())
            .map(str::to_owned)
            .collect()
    }

    /// The files a caller also gives the adapter to have a document checked against the
    /// schema of its format: a folder, for every `.xsd` file in it and its folders. An adapter
    /// made without them converts as well, and checks nothing.
    #[wasm_bindgen(js_name = schemaFiles)]
    pub fn schema_files() -> Vec<String> {
        vec![cascade_adapter_ccda::SCHEMA_FILES.to_owned()]
    }

    /// Makes the adapter from its files, each file's text under its name.
    #[wasm_bindgen(constructor)]
    pub fn new(files: Files) -> Result<Ccda, JsError> {
        let given: &Map = files
            .dyn_ref()
            .ok_or_else(|| failed("the adapter's files are a Map of name to text".to_owned()))?;
        let mut files = BTreeMap::new();
        let mut not_text = None;
        given.for_each(
            &mut |text, name| match (name.as_string(), text.as_string()) {
                (Some(name), Some(text)) => {
                    files.insert(name, text);
                }
                _ => not_text = Some(name),
            },
        );
        if not_text.is_some() {
            return Err(failed(
                "the adapter's files are a Map of name to text".to_owned(),
            ));
        }
        cascade_adapter_ccda::Ccda::from_files(&files)
            .map(Ccda)
            .map_err(failed)
    }

    /// Whether the adapter reads a document.
    pub fn accepts(&self, document: &[u8]) -> bool {
        accepts(document, &self.0)
    }

    /// Converts one document. `facts` is what the caller says of it beside its octets, as Turtle
    /// about `bridge:thisDocument` and `bridge:thisImport`, read against `facts_iri`.
    /// `not_carried` stands where every adapter's `convert` has it; this adapter does not answer
    /// it yet. `source_schema` asks for the rules of the format's schema that the document
    /// breaks, as findings.
    ///
    /// A failure is thrown as an `Error` named `BridgeError` whose `kind` is `document` where
    /// the adapter does not read the document, and `facts` otherwise.
    pub fn convert(
        &self,
        document: &[u8],
        facts: Option<String>,
        facts_iri: Option<String>,
        _not_carried: Option<bool>,
        source_schema: Option<bool>,
    ) -> Result<Conversion, JsValue> {
        let supplied = facts.as_deref().map(|turtle| Supplied {
            iri: facts_iri.as_deref().unwrap_or("urn:cascade:facts"),
            turtle,
        });
        let asked = Asked {
            source_schema: source_schema.unwrap_or(false),
            ..Asked::default()
        };
        let converted = convert_asking(document, &self.0, supplied, asked).map_err(|why| {
            let error = js_sys::Error::new(&why);
            error.set_name("BridgeError");
            let kind = if accepts(document, &self.0) {
                "facts"
            } else {
                "document"
            };
            set(&error, "kind", kind);
            JsValue::from(error)
        })?;
        let findings = Array::new();
        for finding in &converted.findings {
            let row = Object::new();
            set(&row, "gap", finding.gap.as_str());
            set(&row, "record", finding.record.as_str());
            set(&row, "at", finding.at.as_str());
            if let Some(value) = &finding.value {
                set(&row, "value", value.to_string());
            }
            findings.push(&row);
        }
        let not_built = Map::new();
        for (what, times) in &converted.not_built {
            not_built.set(&what.as_str().into(), &(*times as f64).into());
        }
        let timings = Map::new();
        for (stage, took) in &converted.timings {
            timings.set(&(*stage).into(), &took.as_secs_f64().into());
        }
        let conversion = Object::new();
        set(
            &conversion,
            "graph",
            Uint8Array::from(converted.graph.as_bytes()),
        );
        set(&conversion, "triples", converted.triples as f64);
        set(&conversion, "records", converted.records as f64);
        set(&conversion, "findings", findings);
        set(&conversion, "notBuilt", not_built);
        set(&conversion, "timings", timings);
        Ok(conversion.unchecked_into())
    }
}
