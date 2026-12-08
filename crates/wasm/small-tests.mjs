// What the adapter's small tests in tests/ call, on the module crates/wasm/build.sh builds:
// `convert` runs the adapter over one document and gives back what it made as plain objects;
// `change` copies a document with one place set or removed, and `add` with a fragment put in.
//
// The tests name the helper of the Bridge the SPARQL adapter runs on. To run them on this one:
//   node --test --import ./crates/wasm/small-tests-here.mjs tests/
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import init, { Adapter } from "../../dist/adapter.js";

const root = new URL("../../", import.meta.url);
await init({ module_or_path: readFileSync(new URL("../../dist/adapter_bg.wasm", import.meta.url)) });
const adapter = new Adapter(
  new Map(
    Adapter.files()
      .flatMap((path) =>
        path.endsWith("/") ? readdirSync(new URL(path, root)).map((name) => `${path}${name}`) : [path],
      )
      .map((name) => [name, readFileSync(new URL(name, root), "utf8")]),
  ),
);

// The names the graph is read by: these, and each prefix a query of the SPARQL adapter declares,
// which is what the tests were written against. The longest namespace is tried first.
const NAMED = {
  "https://ns.cascadeprotocol.org/cascade#": "cascade:",
  "http://www.w3.org/2001/XMLSchema#": "xsd:",
  "http://www.w3.org/ns/prov#": "prov:",
  "http://purl.org/pav/": "pav:",
  "http://www.w3.org/ns/oa#": "oa:",
  "http://www.w3.org/1999/02/22-rdf-syntax-ns#": "rdf:",
  "https://ns.cascadeprotocol.org/bridge/v1-draft#": "bridge:",
};

function declared() {
  const taken = new Set(Object.values(NAMED));
  const found = {};
  const queries = new URL("in/sparql/", root);
  for (const name of readdirSync(queries).filter((name) => name.endsWith(".rq")).sort()) {
    const query = readFileSync(new URL(name, queries), "utf8");
    for (const [, prefix, iri] of query.matchAll(/^PREFIX\s+([A-Za-z][\w.-]*:)\s*<([^>]*)>/gim)) {
      if (!taken.has(prefix)) found[iri] ??= prefix;
    }
  }
  return found;
}

const PREFIXES = Object.entries({ ...declared(), ...NAMED }).sort(([a], [b]) => b.length - a.length);

function short(iri) {
  for (const [namespace, prefix] of PREFIXES) {
    if (iri.startsWith(namespace)) return prefix + iri.slice(namespace.length);
  }
  return iri;
}

const TERM = String.raw`(<[^>]*>|_:\S+|"(?:[^"\\]|\\.)*"(?:\^\^<[^>]*>|@[A-Za-z0-9-]+)?)`;
const TRIPLE = new RegExp(String.raw`^${TERM}\s+${TERM}\s+${TERM}\s*\.\s*$`);

// An IRI is its text, shortened by a prefix where one fits; a plain string is itself; a string in
// a language is `value@language`; any other literal is `value^^type`; a blank node is its text.
function term(text) {
  if (text.startsWith("<")) return short(text.slice(1, -1));
  if (!text.startsWith('"')) return text;
  const [, escaped, datatype, language] = /^"((?:[^"\\]|\\.)*)"(?:\^\^<([^>]*)>|@(.+))?$/.exec(text);
  const value = JSON.parse(
    `"${escaped.replace(/\\U([0-9A-Fa-f]{8})/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))}"`,
  );
  if (language !== undefined) return `${value}@${language}`;
  return datatype === undefined || datatype.endsWith("#string") ? value : `${value}^^${short(datatype)}`;
}

function nodes(ntriples) {
  const bySubject = new Map();
  for (const line of ntriples.split("\n")) {
    const triple = TRIPLE.exec(line);
    if (triple === null) continue;
    const [s, p, o] = triple.slice(1).map(term);
    const node = bySubject.get(s) ?? bySubject.set(s, { id: s }).get(s);
    (node[p] ??= []).push(o);
  }
  for (const node of bySubject.values()) for (const key of Object.keys(node)) if (key !== "id") node[key].sort();
  return bySubject;
}

function run(document, envelope, facts) {
  const bytes = new TextEncoder().encode(typeof document === "string" ? document : JSON.stringify(document));
  const conversion = adapter.convert(bytes, facts && readFileSync(new URL(facts, root), "utf8"));
  const made = nodes(new TextDecoder().decode(conversion.graph));
  const get = (id) => made.get(id) ?? {};
  const arrivals = [...made.values()].filter((node) => node["bridge:arrivedAs"]);
  const placeOf = (node) => get(node["oa:hasSelector"]?.[0])["rdf:value"]?.[0];
  return { conversion, get, arrivals, placeOf, detected: adapter.accepts(bytes) };
}

const STEP = /\*\[local-name\(\)='([^']*)' and namespace-uri\(\)='([^']*)'\]/g;
const isAt = (place, at) =>
  place === at || plain(place) === at || (at.startsWith("//") && plain(place).endsWith(at.slice(1)));

// A place the adapter writes as XPath, `/*[local-name()='observation' and namespace-uri()='urn:hl7-org:v3'][1]`,
// written as a person writes it: `/observation`. A step is numbered only past the first, and a name in the
// sdtc namespace keeps its prefix.
function plain(place) {
  const named = (_, name, uri) => (uri === "urn:hl7-org:sdtc" ? `sdtc:${name}` : name);
  return place.replace(STEP, named).replace(/\[1\]/g, "");
}

// What the adapter makes of the XML text `document` for the record at `at`: the record's XPath as
// `plain` writes it, or `//` and the end of it where that names one record:
// - `version`: the facts it wrote; `record`: the record they are a version of; `arrival`: how it
//   arrived. Each is keyed by term, every value a sorted list; a term not written is undefined.
// - `absent`: each value the source said was absent and why, as { property: reason }.
// - `notes`: what it reported, as { place: { note: value } }: a place inside the record at `at` is
//   written relative to it ("value/@code", "" for the record itself), any other from the document
//   element.
// - `node(term)`: the node a term of the version points at, in the shape of `version`.
// - `document`: `{ attributedTo, associations }`, what the document says of who wrote it.
// `facts` is a path in the adapter.
export function convert(document, { at = "", envelope, facts } = {}) {
  const { conversion, get, arrivals, placeOf, detected } = run(document, envelope, facts);
  const here = arrivals.filter((node) => isAt(placeOf(node), at));
  const places = () => arrivals.map((node) => JSON.stringify(plain(placeOf(node)))).join(", ") || "none";
  if (here.length === 0) {
    throw new Error(`the adapter made no record of the document at "${at}"; the places it made one at: ${places()}`);
  }
  if (here.length > 1) throw new Error(`"${at}" names ${here.length} records; the places: ${places()}`);
  const arrival = here[0];
  const version = get(arrival["bridge:arrivedAs"][0]);
  const record = get(version["prov:specializationOf"]?.[0]);
  const absent = Object.fromEntries(
    (version["cascade:valueAbsentForReason"] ?? []).map((id) => [
      get(id)["cascade:absentValueProperty"][0],
      get(id)["cascade:absentReasonCode"][0],
    ]),
  );
  const node = (term) => get(Array.isArray(term) ? term[0] : term);
  return {
    version,
    record,
    arrival,
    absent,
    notes: notesAt(conversion, placeOf(arrival)),
    node,
    detected,
    document: documentOf(get, arrival),
  };
}

function documentOf(get, arrival) {
  const source = get(arrival["oa:hasSource"]?.[0]);
  const associations = (source["prov:wasGeneratedBy"] ?? [])
    .flatMap((id) => get(id)["prov:qualifiedAssociation"] ?? [])
    .map((id) => ({ agent: get(id)["prov:agent"]?.[0], role: get(id)["prov:hadRole"]?.[0] }))
    .sort((a, b) => `${a.role}${a.agent}`.localeCompare(`${b.role}${b.agent}`));
  return { attributedTo: source["prov:wasAttributedTo"] ?? [], associations };
}

// A note raised twice at one place keeps both values, as a sorted list; a note raised once is its value.
function keep(at, body, value) {
  if (!(body in at)) at[body] = value;
  else if (value !== undefined && ![].concat(at[body]).includes(value))
    at[body] = [].concat(at[body] ?? [], value).sort();
}

function notesAt(conversion, at) {
  const notes = {};
  const record = plain(at);
  for (const finding of conversion.findings) {
    const whole = plain(finding.at ? `${finding.record}/${finding.at}` : finding.record);
    const key = whole === record ? "" : whole.startsWith(`${record}/`) ? whole.slice(record.length + 1) : whole;
    const value = finding.value === undefined ? undefined : term(finding.value);
    keep((notes[key] ??= {}), short(finding.gap), value);
  }
  return notes;
}

// XML documents are read with @xmldom/xmldom and xpath (crates/wasm/package.json), loaded only when a test gives XML.
// A path is XPath 1.0, evaluated as any XPath tool would, with one difference: the document's default namespace
// urn:hl7-org:v3 is not written (`//entry/act`, never `//cda:entry/cda:act`), and `sdtc:` and `xsi:` are bound.
// `change` sets an attribute's value or an element's text, removes either, or makes the places a path names that
// the document lacks (`recordTarget[2]/patientRole/id/@root`, an element only as the next one of its name); a path
// selecting nothing to set or remove, or several places, throws, naming it. `add` puts an XML fragment at the end
// of the one element a path selects. The text it gives back is the document serialised, so a byte may differ.
const require = createRequire(import.meta.url);
const HL7 = ' xmlns="urn:hl7-org:v3"';
const HIDDEN = ' hl7-namespace="urn:hl7-org:v3"';
const NAMESPACES = {
  sdtc: "urn:hl7-org:sdtc",
  xsi: "http://www.w3.org/2001/XMLSchema-instance",
};

function parse(text) {
  const onError = (level, message) => {
    if (level !== "warning") throw new Error(`not well formed: ${message}`);
  };
  const { DOMParser } = require("@xmldom/xmldom");
  return new DOMParser({ onError }).parseFromString(text.replaceAll(HL7, HIDDEN), "text/xml");
}

function serialize(document, text) {
  const { XMLSerializer } = require("@xmldom/xmldom");
  const written = new XMLSerializer().serializeToString(document).replaceAll(HIDDEN, HL7);
  return written.trimEnd() + text.slice(text.trimEnd().length);
}

function select(document, path) {
  const found = require("xpath").useNamespaces(NAMESPACES)(path, document);
  if (!Array.isArray(found)) throw new Error(`${path} does not select places in the document`);
  if (found.length > 1) throw new Error(`${path} selects ${found.length} places in the document; name one`);
  return found[0];
}

export function change(text, path, value) {
  const document = parse(text);
  const place = select(document, path);
  if (place === undefined) {
    if (value === undefined) throw new Error(`${path} selects nothing, so there is nothing to remove`);
    make(document, path, value);
  } else if (value === undefined) {
    if (place.ownerElement) place.ownerElement.removeAttributeNode(place);
    else place.parentNode.removeChild(place);
  } else if (place.ownerElement) place.ownerElement.setAttribute(place.name, value);
  else place.textContent = value;
  return serialize(document, text);
}

// The missing steps of `path` are made under the nearest element above them that it selects.
function make(document, path, value) {
  const steps = path.split(/\/(?![^[\]]*\])/);
  const present = steps.map((_, count) => elementAt(document, steps.slice(0, count).join("/")));
  const known = present.findLastIndex((element) => element !== undefined);
  if (known < 0) throw new Error(`${path} selects nothing, and no element of it is in the document`);
  let parent = present[known];
  const attribute = steps.at(-1).startsWith("@") ? steps.pop().slice(1) : undefined;
  steps.slice(known).forEach((step, index) => {
    const [, name, position] = /^([\w.:-]+)(?:\[(\d+)\])?$/.exec(step) ?? [];
    const siblings = [...parent.childNodes].filter((child) => child.nodeName === name).length;
    if (name === undefined || (index === 0 ? Number(position ?? siblings + 1) !== siblings + 1 : position)) {
      throw new Error(`${path} selects nothing, and ${step} is not a place change can make`);
    }
    const [prefix] = name.split(":");
    parent = parent.appendChild(
      prefix === name ? document.createElement(name) : document.createElementNS(NAMESPACES[prefix], name),
    );
  });
  if (attribute === undefined) parent.textContent = value;
  else parent.setAttribute(attribute, value);
}

const elementAt = (document, path) => {
  const place = path && select(document, path);
  return place?.nodeType === 1 ? place : undefined;
};

// A copy of the XML text `document` with the XML text `fragment` put at the end of the one element `path` selects.
export function add(document, path, fragment) {
  const xml = parse(document);
  const parent = elementAt(xml, path);
  if (parent === undefined) throw new Error(`${path} selects no element of the document`);
  const declared = Object.entries(NAMESPACES)
    .map(([prefix, uri]) => ` xmlns:${prefix}="${uri}"`)
    .join("");
  for (const child of [...parse(`<fragment${declared}>${fragment}</fragment>`).documentElement.childNodes]) {
    parent.appendChild(xml.importNode(child, true));
  }
  return serialize(xml, document);
}
