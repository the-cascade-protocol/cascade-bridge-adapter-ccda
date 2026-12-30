// What the adapter's small tests in tests/ call, on the module `sh adapter.sh build` builds into dist/:
// `convert` runs the adapter over one document and gives back what it made as plain objects;
// `audit` lists what it loses of a whole document; `change` copies a document with one place set or removed, and
// `add` with a fragment put in.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DOMParser, XMLSerializer } from "@xmldom/xmldom";
import xpath from "xpath";
import init, { Adapter } from "../dist/adapter.js";

const root = new URL("../", import.meta.url);
await init({ module_or_path: readFileSync(new URL("../dist/adapter_bg.wasm", import.meta.url)) });
const adapter = new Adapter(
  new Map(
    Adapter.files()
      .flatMap((path) =>
        path.endsWith("/") ? readdirSync(new URL(path, root)).map((name) => `${path}${name}`) : [path],
      )
      .map((name) => [name, readFileSync(new URL(name, root), "utf8")]),
  ),
);

// The names the graph is read by. The longest namespace is tried first.
const NAMED = {
  "https://ns.cascadeprotocol.org/cascade#": "cascade:",
  "http://www.w3.org/2001/XMLSchema#": "xsd:",
  "http://www.w3.org/ns/prov#": "prov:",
  "http://www.w3.org/ns/oa#": "oa:",
  "http://www.w3.org/1999/02/22-rdf-syntax-ns#": "rdf:",
  "https://ns.cascadeprotocol.org/bridge/v1-draft#": "bridge:",
  "https://ns.cascadeprotocol.org/adapter/ccda/v1-draft#": "ccda:",
  "http://xmlns.com/foaf/0.1/": "foaf:",
  "http://www.w3.org/ns/org#": "org:",
  "http://purl.obolibrary.org/obo/": "obo:",
  "http://purl.org/dc/terms/": "dct:",
  "http://www.w3.org/2006/vcard/ns#": "vcard:",
};

const PREFIXES = Object.entries(NAMED).sort(([a], [b]) => b.length - a.length);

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

function run(document) {
  const bytes = new TextEncoder().encode(document);
  const conversion = adapter.convert(bytes);
  const made = nodes(new TextDecoder().decode(conversion.graph));
  const get = (id) => made.get(id) ?? {};
  const arrivals = [...made.values()].filter((node) => node["bridge:arrivedAs"]);
  const placeOf = (node) => get(node["oa:hasSelector"]?.[0])["rdf:value"]?.[0];
  return { conversion, get, arrivals, placeOf, detected: adapter.accepts(bytes) };
}

// That the XML text `document` makes no record at `at`, a negated entry that names nothing, and is told so there.
export function namesNothing(document, at) {
  assert.throws(() => convert(document, { at }), /made no record/);
  const told = audit(document).findings.filter(({ gap }) => gap === "ccda:negatedEntryNamesNothing");
  const places = told.map(({ record, at: within }) => (within ? `${record}/${within}` : record));
  assert.equal(told.length, 1, JSON.stringify(told));
  assert.ok(places[0].endsWith(at.slice(1).split("/").pop()), places[0]);
}

// What the adapter says the XML text `document` holds that nothing carries, as { place: { count, first } }:
// how many values stand at the place, and where the first is, as `plain` writes it.
export function notCarried(document) {
  const left = adapter.convert(new TextEncoder().encode(document), undefined, undefined, true).notCarried;
  return Object.fromEntries(left.map(({ place, count, first }) => [place, { count, first: plain(first) }]));
}

// What the adapter loses of a whole document: `notCarried`, each place nothing carries, sorted;
// and `findings`, each gap it reported, as { record: the record's place, at: the place in it, gap }, both places as `plain` writes them.
export function audit(document) {
  const conversion = adapter.convert(new TextEncoder().encode(document), undefined, undefined, true);
  return {
    notCarried: conversion.notCarried.map(({ place }) => place).sort(),
    findings: conversion.findings.map(({ record, at, gap }) => ({
      record: plain(record),
      at: plain(at ?? ""),
      gap: short(gap),
    })),
  };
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

// Each record the adapter makes of the XML text `document`: its place, as `plain` writes it, its type and its name.
export function records(document) {
  const { get, arrivals, placeOf } = run(document);
  return arrivals.map((arrival) => {
    const name = get(arrival["bridge:arrivedAs"][0])["prov:specializationOf"]?.[0];
    return { place: plain(placeOf(arrival)), name, type: get(name)["rdf:type"]?.[0] };
  });
}

// The values the adapter reports under `gap` anywhere in the XML text `document`.
export function reported(document, gap) {
  const conversion = adapter.convert(new TextEncoder().encode(document), undefined, undefined, true);
  return conversion.findings.filter((finding) => short(finding.gap) === gap).map(({ value }) => term(value));
}

// What the adapter makes of the XML text `document` for the record at `at`: the record's XPath as
// `plain` writes it, or `//` and the end of it where that names one record:
// - `version`: the facts it wrote; `record`: the record they are a version of. Each is keyed by
//   term, every value a sorted list; a term not written is undefined.
// - `absent`: each value the source said was absent and why, as { property: reason }.
// - `notes`: what it reported, as { place: { note: value } }: a place inside the record at `at` is
//   written relative to it ("value/@code", "" for the record itself), any other from the document
//   element.
// - `node(term)`: the node a term of the version points at, in the shape of `version`.
// - `document`: `{ attributedTo, associations, facts, node }`, what the document says of who wrote it, every fact
//   written on the document's own node, keyed by term, every value a sorted list (a fact written twice is listed twice),
//   and `node(term)`, the node a term of the document points at, in the shape of `facts`.
// - `detected`: whether the adapter accepts the document as one it reads.
export function convert(document, { at = "" } = {}) {
  const { conversion, get, arrivals, placeOf, detected } = run(document);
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
  const node = (term) => get(Array.isArray(term) ? term[0] : term);
  return { attributedTo: source["prov:wasAttributedTo"] ?? [], associations, facts: source, node };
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

// `change` and `add` read a document with @xmldom/xmldom and xpath, which tests/package.json names.
// A path is XPath 1.0, evaluated as any XPath tool would, with one difference: the document's default namespace
// urn:hl7-org:v3 is not written (`//entry/act`, never `//cda:entry/cda:act`), and `sdtc:` and `xsi:` are bound.
// `change` sets an attribute's value or an element's text, removes either, or sets an attribute its element
// lacks; a path selecting nothing to remove, no element to set an attribute on, or several places, throws, naming
// it. `add` puts an XML fragment at the end
// of the one element a path selects. The text it gives back is the document serialised, so a byte may differ.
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
  return new DOMParser({ onError }).parseFromString(text.replaceAll(HL7, HIDDEN), "text/xml");
}

function serialize(document, text) {
  const written = new XMLSerializer().serializeToString(document).replaceAll(HIDDEN, HL7);
  return written.trimEnd() + text.slice(text.trimEnd().length);
}

function select(document, path) {
  const found = xpath.useNamespaces(NAMESPACES)(path, document);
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

// An attribute its element lacks is set on it.
function make(document, path, value) {
  const [, above, attribute] = /^(.*)\/@([\w.:-]+)$/.exec(path) ?? [];
  const element = above && elementAt(document, above);
  if (element === undefined) throw new Error(`${path} selects nothing, and change makes only an attribute`);
  element.setAttribute(attribute, value);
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
