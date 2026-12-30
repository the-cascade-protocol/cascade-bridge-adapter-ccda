//! The rules of who a person or an organization is: names, addresses, telecoms, ids, race, ethnicity, languages,
//! marital status, the parties to contact, and what the Social History section states of the patient.

use crate::absent::{write_absent, write_node_absent};
use crate::coded::{self, code_key, null_flavor_code, null_flavor_elsewhere, system_read, Read};
use crate::entry::{self, has_template};
use crate::naming::{as_identifier, attribute, identifier_of};
use crate::narrative::is_visible;
use crate::part;
use crate::time::{read_time, write_node_padded_time};
use crate::{NULL_FLAVORS, SPACE};
use cascade_convert::rules::{items, member};
use cascade_convert::term::{self, Term};
use cascade_convert::write::local;
use cascade_convert::{CodeSystems, Ctx, Make, Object, Out, Params, Reads, Rule, Subject};
use regex::Regex;
use serde_json::Value;
use std::sync::LazyLock;

macro_rules! foaf {
    ($local:literal) => {
        concat!("http://xmlns.com/foaf/0.1/", $local)
    };
}

macro_rules! vcard {
    ($local:literal) => {
        concat!("http://www.w3.org/2006/vcard/ns#", $local)
    };
}

macro_rules! dct {
    ($local:literal) => {
        concat!("http://purl.org/dc/terms/", $local)
    };
}

/// The names a rule here reports under, which the tables give their gaps.
const REPORTS: [&str; 16] = [
    "null-flavor",
    "null-flavor-not-held",
    "element-states-nothing",
    "no-node",
    "only-first",
    "use-not-mapped",
    "time-not-read",
    "telecom-scheme",
    "identifier-no-system",
    "absent-reason",
    "code",
    "language",
    "proficiency",
    "contact-organization",
    "participant",
    "patient-observation",
];

/// What one of these rules does with the value its row gives it, which stands at a pointer.
type Apply = for<'a, 'o, 't> fn(&Value, &str, &Ctx<'a>, &mut Out<'o, 't>);

struct Detail {
    reads: &'static LazyLock<Vec<&'static str>>,
    apply: Apply,
}

impl Rule for Detail {
    fn reads(&self) -> Reads<'_> {
        if self.reads.is_empty() {
            Reads::Nothing
        } else {
            Reads::Members(self.reads)
        }
    }

    fn apply<'t>(&'t self, value: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        (self.apply)(value, pointer, ctx, out);
    }
}

macro_rules! rule {
    ($function:ident, $reads:ident) => {{
        fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
            row.reports(&REPORTS)?;
            Ok(Box::new(Detail {
                reads: &$reads,
                apply: $function,
            }))
        }
        make
    }};
}

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "person-name" => rule!(person_name, PATIENT_NAME),
        "address" => rule!(address_row, ADDRESS_ROW),
        "contact-point" => rule!(contact_point_row, TELECOM_ROW),
        "patient-identifiers" => rule!(patient_identifiers, IDENTIFIER_ROW),
        "race" => rule!(race, RACE),
        "ethnicity" => rule!(ethnicity, ETHNICITY),
        "communication" => rule!(communication, COMMUNICATION),
        "marital-status" => rule!(marital_status, MARITAL_STATUS),
        "guardian" => rule!(guardians, GUARDIAN),
        "contact-participants" => rule!(participants, NOTHING),
        "patient-observations" => rule!(observations, NOTHING),
        _ => return None,
    })
}

// What each element a rule reads is read of: every other place in it is listed as not carried.

const NAME: &[&str] = &[
    "#text",
    "@use",
    "@nullFlavor",
    "prefix/#text",
    "prefix/@nullFlavor",
    "given/#text",
    "given/@nullFlavor",
    "family/#text",
    "family/@nullFlavor",
    "suffix/#text",
    "suffix/@nullFlavor",
    "validTime/@xsi:type",
    "validTime/@nullFlavor",
    "validTime/low/@value",
    "validTime/low/@nullFlavor",
    "validTime/high/@value",
    "validTime/high/@nullFlavor",
];
const ADDRESS: &[&str] = &[
    "#text",
    "@use",
    "@nullFlavor",
    "streetAddressLine/#text",
    "streetAddressLine/@nullFlavor",
    "city/#text",
    "city/@nullFlavor",
    "county/#text",
    "county/@nullFlavor",
    "state/#text",
    "state/@nullFlavor",
    "postalCode/#text",
    "postalCode/@nullFlavor",
    "country/#text",
    "country/@nullFlavor",
    "useablePeriod/@xsi:type",
    "useablePeriod/@nullFlavor",
    "useablePeriod/low/@value",
    "useablePeriod/low/@nullFlavor",
    "useablePeriod/high/@value",
    "useablePeriod/high/@nullFlavor",
];
const TELECOM: &[&str] = &[
    "@value",
    "@use",
    "@nullFlavor",
    "useablePeriod/@xsi:type",
    "useablePeriod/@nullFlavor",
    "useablePeriod/low/@value",
    "useablePeriod/low/@nullFlavor",
    "useablePeriod/high/@value",
    "useablePeriod/high/@nullFlavor",
];
const CODED: &[&str] = &[
    "@code",
    "@codeSystem",
    "@displayName",
    "@nullFlavor",
    "originalText",
    "translation/@code",
    "translation/@codeSystem",
    "translation/@displayName",
    "translation/@nullFlavor",
    "translation/originalText",
];

/// Lists of places, each under the element they are places of.
fn under(lists: &[(&str, &[&str])]) -> Vec<&'static str> {
    lists
        .iter()
        .flat_map(|(element, places)| {
            places.iter().map(move |place| {
                if element.is_empty() {
                    (*place).to_owned()
                } else {
                    format!("{element}/{place}")
                }
            })
        })
        // Made once, for the rules the adapter is made with.
        .map(|path| &*path.leak())
        .collect()
}

/// The places of a contact party's person and of how to reach it, under the element that holds them.
fn party(holder: &str, person: &str) -> Vec<&'static str> {
    let in_holder = |place: &str| format!("{holder}{place}");
    let relationship = in_holder(&format!("{person}/sdtc:asPatientRelationship"));
    under(&[
        (
            holder.trim_end_matches('/'),
            &["@classCode", "@nullFlavor", "templateId"],
        ),
        (&in_holder("code"), CODED),
        (&in_holder("addr"), ADDRESS),
        (&in_holder("telecom"), TELECOM),
        (&in_holder(&format!("{person}/name")), NAME),
        (&relationship, &["@classCode", "templateId"]),
        (&format!("{relationship}/code"), CODED),
        (&format!("{relationship}/sdtc:code"), CODED),
    ])
}

static NOTHING: LazyLock<Vec<&str>> = LazyLock::new(Vec::new);
static PATIENT_NAME: LazyLock<Vec<&str>> = LazyLock::new(|| under(&[("name", NAME)]));
static ADDRESS_ROW: LazyLock<Vec<&str>> = LazyLock::new(|| under(&[("", ADDRESS)]));
static TELECOM_ROW: LazyLock<Vec<&str>> = LazyLock::new(|| under(&[("", TELECOM)]));
static IDENTIFIER_ROW: LazyLock<Vec<&str>> = LazyLock::new(|| vec!["id"]);
static RACE: LazyLock<Vec<&str>> =
    LazyLock::new(|| under(&[("raceCode", CODED), ("sdtc:raceCode", CODED)]));
static ETHNICITY: LazyLock<Vec<&str>> =
    LazyLock::new(|| under(&[("ethnicGroupCode", CODED), ("sdtc:ethnicGroupCode", CODED)]));
static COMMUNICATION: LazyLock<Vec<&str>> = LazyLock::new(|| {
    under(&[(
        "",
        &[
            "templateId",
            "languageCode/@code",
            "languageCode/@nullFlavor",
            "preferenceInd/@value",
            "preferenceInd/@nullFlavor",
            "modeCode",
            "proficiencyLevelCode",
        ],
    )])
});
static MARITAL_STATUS: LazyLock<Vec<&str>> = LazyLock::new(|| under(&[("", CODED)]));
static GUARDIAN: LazyLock<Vec<&str>> = LazyLock::new(|| {
    let mut places = party("", "guardianPerson");
    places.push("guardianOrganization");
    places
});
/// What a participant that is a contact party is read of.
pub(crate) static PARTICIPANT: LazyLock<Vec<&str>> = LazyLock::new(|| {
    let mut places = party("associatedEntity/", "associatedPerson");
    places.extend(under(&[
        ("", &["templateId", "@nullFlavor"]),
        (
            "time",
            &[
                "@xsi:type",
                "@nullFlavor",
                "low/@value",
                "low/@nullFlavor",
                "high/@value",
                "high/@nullFlavor",
            ],
        ),
    ]));
    places.push("associatedEntity/scopingOrganization");
    places
});

/// Where a value stands: a pointer from the record's resource, or, beside it, from its selector.
#[derive(Clone)]
struct At {
    pointer: String,
    beside: bool,
}

impl At {
    fn new(pointer: &str) -> At {
        At {
            pointer: pointer.to_owned(),
            beside: false,
        }
    }

    fn step(&self, more: &str) -> At {
        At {
            pointer: format!("{}{more}", self.pointer),
            beside: self.beside,
        }
    }

    /// Reports under the gap the tables name `gap`.
    fn refuse(&self, out: &mut Out, gap: &str, holding: Option<&str>) {
        let gap = out.gap(gap);
        let holding = holding.map(term::text);
        if self.beside {
            out.refuse_beside(gap, &self.pointer, holding);
        } else {
            out.refuse(gap, &self.pointer, holding);
        }
    }

    /// Each element of a name under this one, with where it stands.
    fn each<'v>(&self, of: &'v Value, name: &str) -> Vec<(At, &'v Value)> {
        items(member(of, name))
            .iter()
            .enumerate()
            .map(|(at, element)| (self.step(&format!("/{name}/{at}")), element))
            .collect()
    }
}

/// A node of the version, or of one of its nodes, linked once something is written on it.
struct Node {
    parent: Subject,
    link: &'static str,
    key: String,
    linked: bool,
}

impl Node {
    fn new(parent: &Subject, link: &'static str, at: &At) -> Node {
        Node {
            parent: parent.clone(),
            link,
            key: format!("{}{}", local(link), at.pointer),
            linked: false,
        }
    }

    fn subject(&self) -> Subject {
        Subject::Node(self.key.clone())
    }

    fn link(&mut self, out: &mut Out) {
        if !self.linked {
            out.write_on(
                self.parent.clone(),
                self.link,
                Object::Node(self.key.clone()),
            );
            self.linked = true;
        }
    }

    fn say<'t>(&mut self, out: &mut Out<'_, 't>, predicate: &'t str, object: Term) {
        self.link(out);
        out.write_on(self.subject(), predicate, object);
    }

    fn absent<'t>(&mut self, out: &mut Out<'_, 't>, predicate: &'t str, reason: &str) {
        self.link(out);
        write_node_absent(&self.key, predicate, reason, out);
    }
}

/// An element's text, without the white space around it and with one space for each run within, where it is
/// visible.
fn text_of(element: &Value) -> Option<String> {
    let words: Vec<&str> = attribute(element, "#text")?
        .split(SPACE)
        .filter(|word| !word.is_empty())
        .collect();
    Some(words.join(" ")).filter(|text| is_visible(text))
}

/// The reason an element's `nullFlavor` gives, where it is a code of NullFlavor; one that is not is reported.
fn reason(element: &Value, at: &At, ctx: &Ctx, out: &mut Out) -> Option<String> {
    let flavor = attribute(element, "@nullFlavor")?;
    let listed = ctx.codes.mapped(NULL_FLAVORS, &code_key(flavor));
    if listed.is_none() {
        at.refuse(out, "null-flavor", Some(flavor));
    }
    listed.map(str::to_owned)
}

/// Reports a `nullFlavor` that stands beside what is stated, or where no term holds why a value is absent.
fn not_held(element: &Value, at: &At, ctx: &Ctx, out: &mut Out) {
    if reason(element, at, ctx, out).is_some() {
        at.refuse(
            out,
            "null-flavor-not-held",
            attribute(element, "@nullFlavor"),
        );
    }
}

/// The text of a part of a name or an address. A part that states none, and a `nullFlavor`, are reported.
fn part_text(element: &Value, at: &At, ctx: &Ctx, out: &mut Out) -> Option<String> {
    let text = text_of(element);
    if attribute(element, "@nullFlavor").is_some() {
        not_held(element, at, ctx, out);
    } else if text.is_none() {
        at.refuse(out, "element-states-nothing", None);
    }
    text
}

fn texts(of: &Value, name: &str, at: &At, ctx: &Ctx, out: &mut Out) -> Vec<(At, String)> {
    at.each(of, name)
        .into_iter()
        .filter_map(|(at, element)| part_text(element, &at, ctx, out).map(|text| (at, text)))
        .collect()
}

/// Writes the first of some texts, and reports each later one.
fn first<'t>(node: &mut Node, predicate: &'t str, found: Vec<(At, String)>, out: &mut Out<'_, 't>) {
    for (place, (at, text)) in found.into_iter().enumerate() {
        if place == 0 {
            node.say(out, predicate, term::text(text));
        } else {
            at.refuse(out, "only-first", Some(&text));
        }
    }
}

/// Writes the texts of a list as one, apart by `between`.
fn joined<'t>(
    node: &mut Node,
    predicate: &'t str,
    found: &[(At, String)],
    between: &str,
    out: &mut Out<'_, 't>,
) {
    if !found.is_empty() {
        let texts: Vec<&str> = found.iter().map(|(_, text)| text.as_str()).collect();
        node.say(out, predicate, term::text(texts.join(between)));
    }
}

/// The code a `@use` or another set of codes states, mapped. A code the map does not hold is reported, and so is
/// each that leads to another term after the first.
fn one_use<'t>(
    node: &mut Node,
    predicate: &'t str,
    element: &Value,
    at: &At,
    map: impl Fn(&str) -> Option<&'static str>,
    out: &mut Out<'_, 't>,
) {
    let mut held = None;
    for code in attribute(element, "@use").unwrap_or_default().split(SPACE) {
        if code.is_empty() {
            continue;
        }
        match map(code) {
            Some(term) if held.is_none() => {
                held = Some(term);
                node.say(out, predicate, term::text(term));
            }
            Some(term) if held != Some(term) => at.refuse(out, "only-first", Some(code)),
            Some(_) => {}
            None => at.refuse(out, "use-not-mapped", Some(code)),
        }
    }
}

/// The first time a period states, for the finding that holds it.
fn bound_of(time: &Value) -> Option<&str> {
    ["low", "high"]
        .into_iter()
        .flat_map(|bound| items(member(time, bound)))
        .find_map(|bound| attribute(bound, "@value"))
}

/// Reports the use and the periods of a name, an address or a telecom that no node is written for.
fn no_node(element: &Value, period: &str, at: &At, out: &mut Out) {
    if let Some(used) = attribute(element, "@use") {
        at.refuse(out, "no-node", Some(used));
    }
    for (at, time) in at.each(element, period) {
        at.refuse(out, "no-node", bound_of(time));
    }
}

/// The start and the end a period states, on a node, each typed by the precision it is written to. A bound under a
/// `nullFlavor` is why that time is absent.
fn period<'t>(
    node: &mut Node,
    [start, end]: [&'t str; 2],
    element: &Value,
    name: &str,
    at: &At,
    ctx: &Ctx,
    out: &mut Out<'_, 't>,
) {
    for (place, (at, time)) in at.each(element, name).into_iter().enumerate() {
        if place > 0 {
            at.refuse(out, "only-first", bound_of(time));
            continue;
        }
        not_held(time, &at, ctx, out);
        let bounds = [("low", start), ("high", end)];
        if attribute(time, "@nullFlavor").is_none()
            && bounds
                .iter()
                .all(|(bound, _)| member(time, bound).is_none())
        {
            at.refuse(out, "element-states-nothing", None);
        }
        for (bound, predicate) in bounds {
            for (place, (at, item)) in at.each(time, bound).into_iter().enumerate() {
                let written = attribute(item, "@value");
                if place > 0 {
                    at.refuse(out, "only-first", written);
                } else if let Some(written) = written {
                    not_held(item, &at, ctx, out);
                    match read_time(written) {
                        Some((read, padded)) => {
                            node.say(out, predicate, read);
                            if padded {
                                write_node_padded_time(&node.key, predicate, written, out);
                            }
                        }
                        None => at.refuse(out, "time-not-read", Some(written)),
                    }
                } else if attribute(item, "@nullFlavor").is_some() {
                    if let Some(reason) = reason(item, &at, ctx, out) {
                        node.absent(out, predicate, &reason);
                    }
                } else {
                    at.refuse(out, "element-states-nothing", None);
                }
            }
        }
    }
}

/// FHIR's uses of a name, the one of several that is written first: a name is current unless it says it is not.
const NAME_USES: [&str; 7] = [
    "old",
    "anonymous",
    "temp",
    "maiden",
    "nickname",
    "official",
    "usual",
];

/// A name's use, by C-CDA on FHIR's ConceptMap CF-NameUse of the EntityNameUse CDA R2 writes, else by FHIR's
/// cm-name-use-v3 for a code that map does not hold. A code neither holds, and each that leads to another use than
/// the one written, is reported.
fn name_use(node: &mut Node, element: &Value, at: &At, nicknamed: bool, out: &mut Out) {
    let mut uses = Vec::new();
    for code in attribute(element, "@use").unwrap_or_default().split(SPACE) {
        let term = match code {
            "" => continue,
            "L" => "usual",
            "C" | "OR" => "official",
            "A" => "nickname",
            "P" if nicknamed => "nickname",
            "P" | "ANON" => "anonymous",
            "T" => "temp",
            "OLD" => "old",
            "M" => "maiden",
            _ => {
                at.refuse(out, "use-not-mapped", Some(code));
                continue;
            }
        };
        uses.push((term, code));
    }
    let Some(held) = NAME_USES
        .into_iter()
        .find(|term| uses.iter().any(|(used, _)| used == term))
    else {
        return;
    };
    node.say(out, cascade!("nameUse"), term::text(held));
    for (_, code) in uses.into_iter().filter(|(used, _)| *used != held) {
        at.refuse(out, "only-first", Some(code));
    }
}

/// Writes one name of a person as a node, and says whether anything was written.
fn name(element: &Value, at: &At, parent: &Subject, ctx: &Ctx, out: &mut Out) -> bool {
    let mut node = Node::new(parent, cascade!("name"), at);
    let mut given = texts(element, "given", at, ctx, out).into_iter();
    if let Some((_, text)) = given.next() {
        node.say(out, foaf!("givenName"), term::text(text));
    }
    let others: Vec<(At, String)> = given.collect();
    joined(&mut node, cascade!("otherGivenNames"), &others, " ", out);
    let family = texts(element, "family", at, ctx, out);
    first(&mut node, foaf!("familyName"), family, out);
    for (part, predicate) in [
        ("prefix", cascade!("namePrefix")),
        ("suffix", cascade!("nameSuffix")),
    ] {
        let found = texts(element, part, at, ctx, out);
        joined(&mut node, predicate, &found, " ", out);
    }
    if let Some(text) = text_of(element) {
        node.say(out, foaf!("name"), term::text(text));
    }
    if !node.linked {
        let holds_parts = ["given", "family", "prefix", "suffix"]
            .iter()
            .any(|part| member(element, part).is_some());
        if !holds_parts && attribute(element, "@nullFlavor").is_none() {
            at.refuse(out, "element-states-nothing", attribute(element, "@use"));
        } else {
            no_node(element, "validTime", at, out);
        }
        return false;
    }
    let nicknamed = items(member(element, "given"))
        .iter()
        .chain(items(member(element, "family")))
        .filter_map(|part| attribute(part, "@qualifier"))
        .any(|qualifier| qualifier.split(SPACE).any(|one| one == "CL"));
    name_use(&mut node, element, at, nicknamed, out);
    let bounds = [cascade!("namePeriodStart"), cascade!("namePeriodEnd")];
    period(&mut node, bounds, element, "validTime", at, ctx, out);
    true
}

/// Writes a person's names, each as a node of `parent`. Where none is written, the reason the first `nullFlavor`
/// gives is why there is no name.
fn names(person: &Value, at: &At, parent: &Subject, ctx: &Ctx, out: &mut Out) -> Option<String> {
    let mut written = false;
    let mut flavored = Vec::new();
    for (at, element) in at.each(person, "name") {
        let this = name(element, &at, parent, ctx, out);
        written |= this;
        if attribute(element, "@nullFlavor").is_some() {
            flavored.push((this, at, element));
        }
    }
    let mut why = None;
    for (this, at, element) in flavored {
        if written || this || why.is_some() {
            not_held(element, &at, ctx, out);
        } else {
            why = reason(element, &at, ctx, out);
        }
    }
    why
}

fn person_name<'t>(patient: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
    let why = names(patient, &At::new(pointer), &Subject::Version, ctx, out);
    if let Some(why) = why {
        write_absent(cascade!("name"), &why, out);
    }
}

/// Writes an address as a node of `parent`.
fn address(element: &Value, at: &At, parent: &Subject, ctx: &Ctx, out: &mut Out) {
    let mut node = Node::new(parent, cascade!("address"), at);
    let lines = texts(element, "streetAddressLine", at, ctx, out);
    joined(&mut node, vcard!("street-address"), &lines, "\n", out);
    for (part, predicate) in [
        ("city", vcard!("locality")),
        ("county", cascade!("addressDistrict")),
        ("state", vcard!("region")),
        ("postalCode", vcard!("postal-code")),
        ("country", vcard!("country-name")),
    ] {
        let found = texts(element, part, at, ctx, out);
        first(&mut node, predicate, found, out);
    }
    if let Some(text) = text_of(element) {
        node.say(out, cascade!("addressText"), term::text(text));
    }
    if !node.linked {
        match attribute(element, "@nullFlavor") {
            Some(_) => {
                not_held(element, at, ctx, out);
                no_node(element, "useablePeriod", at, out);
            }
            None => at.refuse(out, "element-states-nothing", attribute(element, "@use")),
        }
        return;
    }
    not_held(element, at, ctx, out);
    let codes: Vec<&str> = attribute(element, "@use")
        .unwrap_or_default()
        .split(SPACE)
        .collect();
    let kind = match (codes.contains(&"PST"), codes.contains(&"PHYS")) {
        (true, true) => Some("both"),
        (true, false) => Some("postal"),
        (false, true) => Some("physical"),
        (false, false) => None,
    };
    if let Some(kind) = kind {
        node.say(out, cascade!("addressType"), term::text(kind));
    }
    let mut held = None;
    for code in codes {
        let term = match code {
            "" | "PST" | "PHYS" => continue,
            "H" | "HP" | "HV" => "home",
            "WP" | "DIR" | "PUB" => "work",
            "TMP" => "temp",
            "BAD" => "old",
            _ => {
                at.refuse(out, "use-not-mapped", Some(code));
                continue;
            }
        };
        match held {
            None => {
                held = Some(term);
                node.say(out, cascade!("addressUse"), term::text(term));
            }
            Some(first) if first != term => at.refuse(out, "only-first", Some(code)),
            Some(_) => {}
        }
    }
    let bounds = [cascade!("addressPeriodStart"), cascade!("addressPeriodEnd")];
    period(&mut node, bounds, element, "useablePeriod", at, ctx, out);
}

fn address_row<'t>(element: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
    address(element, &At::new(pointer), &Subject::Version, ctx, out);
}

/// Writes a telecom as a contact point of `parent`: its system the scheme of its URL, its value what follows.
fn contact_point(element: &Value, at: &At, parent: &Subject, ctx: &Ctx, out: &mut Out) {
    let Some(written) = attribute(element, "@value").filter(|value| is_visible(value)) else {
        match attribute(element, "@nullFlavor") {
            Some(_) => not_held(element, at, ctx, out),
            None => at.refuse(out, "element-states-nothing", None),
        }
        no_node(element, "useablePeriod", at, out);
        return;
    };
    let uses: Vec<&str> = attribute(element, "@use")
        .unwrap_or_default()
        .split(SPACE)
        .collect();
    let trimmed = written.trim_matches(SPACE);
    let (scheme, rest) = trimmed.split_once(':').unwrap_or(("", trimmed));
    let (system, value) = match scheme.to_ascii_lowercase().as_str() {
        "tel" if uses.contains(&"PG") => ("pager", rest),
        "tel" => ("phone", rest),
        "fax" | "x-text-fax" => ("fax", rest),
        "mailto" => ("email", rest),
        "sms" => ("sms", rest),
        "http" | "https" => ("url", trimmed),
        _ => {
            at.refuse(out, "telecom-scheme", Some(written));
            return;
        }
    };
    let value = value.trim_matches(SPACE);
    // A scheme alone names nothing to reach.
    if rest.trim_matches(SPACE).trim_start_matches('/').is_empty() {
        at.refuse(out, "element-states-nothing", Some(written));
        return;
    }
    not_held(element, at, ctx, out);
    let mut node = Node::new(parent, cascade!("contactPoint"), at);
    node.say(out, cascade!("contactPointSystem"), term::text(system));
    node.say(out, cascade!("contactPointValue"), term::text(value));
    one_use(
        &mut node,
        cascade!("contactPointUse"),
        element,
        at,
        |code| {
            Some(match code {
                "H" | "HP" | "HV" => "home",
                "WP" | "AS" | "DIR" | "PUB" => "work",
                "TMP" => "temp",
                "BAD" => "old",
                "MC" | "PG" => "mobile",
                _ => return None,
            })
        },
        out,
    );
    let bounds = [
        cascade!("contactPointPeriodStart"),
        cascade!("contactPointPeriodEnd"),
    ];
    period(&mut node, bounds, element, "useablePeriod", at, ctx, out);
}

fn contact_point_row<'t>(element: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
    contact_point(element, &At::new(pointer), &Subject::Version, ctx, out);
}

const SSN_ROOT: &str = "2.16.840.1.113883.4.1";
const SSN_SYSTEM: &str = "http://hl7.org/fhir/sid/us-ssn";

fn patient_identifiers<'t>(role: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
    for (at, element) in At::new(pointer).each(role, "id") {
        let extension = attribute(element, "@extension").filter(|value| is_visible(value));
        let held = extension.or_else(|| attribute(element, "@root"));
        if attribute(element, "@nullFlavor").is_some() {
            not_held(element, &at, ctx, out);
            continue;
        }
        let blank = attribute(element, "@extension")
            .is_some_and(|written| !written.is_empty() && !is_visible(written));
        if blank {
            at.refuse(out, "element-states-nothing", held);
            continue;
        }
        let identifier = identifier_of(element)
            .filter(|id| id.root != SSN_ROOT || extension.is_some())
            .and_then(|id| {
                let (system, value) = as_identifier(&id)?;
                Some(match id.root.as_str() {
                    SSN_ROOT => (SSN_SYSTEM.to_owned(), value),
                    _ => (system, value),
                })
            });
        match identifier {
            Some((system, value)) => out.write_on(
                Subject::Version,
                dct!("identifier"),
                term::typed(value, system),
            ),
            None if extension.is_some() => at.refuse(out, "identifier-no-system", held),
            None => at.refuse(out, "element-states-nothing", held),
        }
    }
}

/// What the codings of an element and of its translations state.
#[derive(Default)]
struct Concept {
    /// Each code typed by its system, and its IRI where the system has a form for one.
    codes: Vec<(Term, Option<Term>)>,
    words: Vec<String>,
    /// Each reason the value is absent, as its IRI, as written and where.
    reasons: Vec<(String, String, At)>,
}

impl Concept {
    fn read(&mut self, element: &Value, at: &At, ctx: &Ctx, out: &mut Out) {
        self.coding(element, at, ctx, out);
        for (at, translation) in at.each(element, "translation") {
            self.coding(translation, &at, ctx, out);
        }
    }

    fn coding(&mut self, coding: &Value, at: &At, ctx: &Ctx, out: &mut Out) {
        let mut states = false;
        if let Some(flavor) = attribute(coding, "@nullFlavor") {
            states = true;
            if let Some(why) = reason(coding, at, ctx, out) {
                self.reason(why, flavor, at);
            }
        }
        let code = attribute(coding, "@code").filter(|code| is_visible(code));
        let system = attribute(coding, "@codeSystem");
        let elsewhere = system
            .zip(code)
            .and_then(|(system, code)| null_flavor_elsewhere(ctx.codes, system, code));
        if let (Some(why), Some(code)) = (elsewhere, code) {
            states = true;
            self.reason(why.to_owned(), code, at);
        }
        match (system, code.filter(|_| elsewhere.is_none())) {
            (Some(system), Some(code)) => {
                states = true;
                match coded::read(ctx.codes, system, code) {
                    Some(Read::Carried(term, is_iri)) => {
                        let uri = system_read(ctx.codes, system).map(|(_, uri)| uri);
                        let typed = term::typed(code.trim_matches(SPACE), uri.unwrap_or_default());
                        let held = (typed, is_iri.then_some(term));
                        if !self.codes.contains(&held) {
                            self.codes.push(held);
                        }
                    }
                    Some(Read::AbsentReason(why)) => self.reason(why, code, at),
                    Some(Read::NotListed(code)) => at.refuse(out, "absent-reason", Some(&code)),
                    None => at.refuse(out, "code", Some(code)),
                }
            }
            (None, Some(code)) => {
                states = true;
                at.refuse(out, "code", Some(code));
            }
            (Some(system), None) if elsewhere.is_none() => {
                states = true;
                at.refuse(out, "code", Some(system));
            }
            (_, None) => {}
        }
        let original = part::written(coding, ctx);
        if original.is_none() && member(coding, "originalText").is_some() {
            states = true;
            at.step("/originalText")
                .refuse(out, "element-states-nothing", None);
        }
        if let Some(words) = original.or_else(|| part::display(coding)) {
            states = true;
            if !self.words.contains(&words) {
                self.words.push(words);
            }
        }
        if !states && member(coding, "translation").is_none() {
            at.refuse(
                out,
                "element-states-nothing",
                attribute(coding, "@displayName"),
            );
        }
    }

    fn reason(&mut self, why: String, written: &str, at: &At) {
        if !self.reasons.iter().any(|(held, ..)| *held == why) {
            self.reasons.push((why, written.to_owned(), at.clone()));
        }
    }

    /// Reports each reason, where no term holds it beside what is stated.
    fn not_held(&self, out: &mut Out) {
        for (_, written, at) in &self.reasons {
            at.refuse(out, "null-flavor-not-held", Some(written));
        }
    }
}

/// The codes of each of `elements` of the patient as one node, `link`: the codes, their words as one text, and why
/// the code is absent.
fn category<'t>(
    patient: &Value,
    pointer: &str,
    elements: [&str; 2],
    [link, code, text]: [&'static str; 3],
    ctx: &Ctx,
    out: &mut Out<'_, 't>,
) {
    let at = At::new(pointer);
    let mut concept = Concept::default();
    for element in elements {
        for (at, element) in at.each(patient, element) {
            concept.read(element, &at, ctx, out);
        }
    }
    let mut node = Node::new(&Subject::Version, link, &at);
    for (typed, _) in concept.codes {
        node.say(out, code, typed);
    }
    if !concept.words.is_empty() {
        node.say(out, text, term::text(concept.words.join(", ")));
    }
    for (why, ..) in &concept.reasons {
        node.absent(out, code, why);
    }
}

fn race<'t>(patient: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
    let terms = [cascade!("race"), cascade!("raceCode"), cascade!("raceText")];
    category(
        patient,
        pointer,
        ["raceCode", "sdtc:raceCode"],
        terms,
        ctx,
        out,
    );
}

fn ethnicity<'t>(patient: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
    let terms = [
        cascade!("ethnicity"),
        cascade!("ethnicityCode"),
        cascade!("ethnicityText"),
    ];
    let elements = ["ethnicGroupCode", "sdtc:ethnicGroupCode"];
    category(patient, pointer, elements, terms, ctx, out);
}

static LANGUAGE_TAG: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^[A-Za-z]{1,8}(-[A-Za-z0-9]{1,8})*$").expect("a regular expression")
});

fn communication<'t>(element: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
    let at = At::new(pointer);
    let mut node = Node::new(&Subject::Version, cascade!("communication"), &at);
    for (place, (at, language)) in at.each(element, "languageCode").into_iter().enumerate() {
        let tag = attribute(language, "@code").map(|code| code.trim_matches(SPACE));
        if place > 0 {
            at.refuse(out, "only-first", tag);
        } else if let Some(why) = tag.and_then(|tag| null_flavor_code(ctx.codes, tag)) {
            not_held(language, &at, ctx, out);
            node.absent(out, dct!("language"), why);
        } else if let Some(tag) = tag.filter(|tag| LANGUAGE_TAG.is_match(tag)) {
            not_held(language, &at, ctx, out);
            node.say(out, dct!("language"), term::text(tag));
        } else if let Some(written) = tag {
            at.refuse(out, "language", Some(written));
        } else if attribute(language, "@nullFlavor").is_some() {
            if let Some(why) = reason(language, &at, ctx, out) {
                node.absent(out, dct!("language"), &why);
            }
        } else {
            at.refuse(out, "element-states-nothing", None);
        }
    }
    for (at, preference) in at.each(element, "preferenceInd") {
        not_held(preference, &at, ctx, out);
        match attribute(preference, "@value") {
            Some(value @ ("true" | "false")) => {
                let boolean = "http://www.w3.org/2001/XMLSchema#boolean";
                let value = term::typed(value, boolean);
                node.say(out, cascade!("languagePreferred"), value);
            }
            None if attribute(preference, "@nullFlavor").is_some() => {}
            written => at.refuse(out, "element-states-nothing", written),
        }
    }
    for name in ["modeCode", "proficiencyLevelCode"] {
        for (at, coded) in at.each(element, name) {
            let held = attribute(coded, "@code").or_else(|| attribute(coded, "@nullFlavor"));
            at.refuse(out, "proficiency", held);
        }
    }
    let read = [
        "languageCode",
        "preferenceInd",
        "modeCode",
        "proficiencyLevelCode",
    ];
    if read.iter().all(|name| member(element, name).is_none()) {
        at.refuse(out, "element-states-nothing", None);
    }
}

fn marital_status<'t>(element: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
    let at = At::new(pointer);
    let mut concept = Concept::default();
    concept.read(element, &at, ctx, out);
    for (typed, iri) in &concept.codes {
        match iri {
            Some(iri) => out.write_on(Subject::Version, cascade!("maritalStatusCode"), iri.clone()),
            None => out.write_on(
                Subject::Version,
                cascade!("maritalStatusCodeInOtherSystem"),
                typed.clone(),
            ),
        }
    }
    if !concept.words.is_empty() {
        let words = term::text(concept.words.join(", "));
        out.write_on(Subject::Version, cascade!("maritalStatusText"), words);
    }
    if concept.codes.is_empty() {
        for (why, ..) in &concept.reasons {
            write_absent(cascade!("maritalStatusCode"), why, out);
        }
    } else {
        concept.not_held(out);
    }
}

const ROLE_CODE: &str = "2.16.840.1.113883.5.111";

/// What a contact party is read from: the element that holds its role, the name of the element of its person, and
/// the code of the role the source states by what the element is.
struct Party<'v> {
    holder: &'v Value,
    person: &'static str,
    role: &'v str,
}

/// Writes a contact party of the patient as a node, and returns it.
fn contact_party(party: Party, at: &At, ctx: &Ctx, out: &mut Out) -> Node {
    let mut node = Node::new(&Subject::Version, cascade!("contactParty"), at);
    let system = system_read(ctx.codes, ROLE_CODE).map_or_else(String::new, |(_, uri)| uri);
    let role = term::typed(party.role, system);
    node.say(out, cascade!("relationshipToSubject"), role.clone());
    let holder = party.holder;
    let mut relationships = at.each(holder, "code");
    let people = at.each(holder, party.person);
    for (at, person) in &people {
        for (at, relationship) in at.each(person, "sdtc:asPatientRelationship") {
            relationships.extend(at.each(relationship, "code"));
            relationships.extend(at.each(relationship, "sdtc:code"));
        }
    }
    let mut concept = Concept::default();
    for (at, code) in relationships {
        concept.read(code, &at, ctx, out);
    }
    for (typed, _) in concept.codes.iter().filter(|(typed, _)| *typed != role) {
        node.say(out, cascade!("relationshipToSubject"), typed.clone());
    }
    for words in &concept.words {
        node.say(
            out,
            cascade!("relationshipToSubjectText"),
            term::text(words),
        );
    }
    concept.not_held(out);
    let subject = node.subject();
    for (at, person) in &people {
        if let Some(why) = names(person, at, &subject, ctx, out) {
            node.absent(out, cascade!("name"), &why);
        }
    }
    for (at, element) in at.each(holder, "addr") {
        address(element, &at, &subject, ctx, out);
    }
    for (at, element) in at.each(holder, "telecom") {
        contact_point(element, &at, &subject, ctx, out);
    }
    node
}

/// The words that name an organization of a contact party, which no term of the party holds.
fn organizations(holder: &Value, name: &str, at: &At, out: &mut Out) {
    for (at, organization) in at.each(holder, name) {
        let named = items(member(organization, "name")).iter().find_map(text_of);
        at.refuse(out, "contact-organization", named.as_deref());
    }
}

fn guardians<'t>(element: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
    let at = At::new(pointer);
    let party = Party {
        holder: element,
        person: "guardianPerson",
        role: "GUARD",
    };
    contact_party(party, &at, ctx, out);
    not_held(element, &at, ctx, out);
    organizations(element, "guardianOrganization", &at, out);
}

/// The classes of an associated entity that make a participant a party to contact: a next of kin and an emergency
/// contact.
const CONTACT_CLASSES: [&str; 2] = ["NOK", "ECON"];

/// Whether a participant of the header is a party to contact.
pub(crate) fn is_contact(participant: &Value) -> bool {
    items(member(participant, "associatedEntity"))
        .first()
        .and_then(|entity| attribute(entity, "@classCode"))
        .is_some_and(|class| CONTACT_CLASSES.contains(&class))
}

/// Whether the document is about one patient, whom what stands outside its record is then of.
fn one_patient(ctx: &Ctx) -> bool {
    ctx.index
        .kept::<entry::Statements>()
        .is_some_and(|said| said.patients == 1)
}

fn participants<'t>(_: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
    if !one_patient(ctx) {
        return;
    }
    let document = At {
        pointer: String::new(),
        beside: true,
    };
    for (at, participant) in document.each(ctx.record.envelope, "participant") {
        let entity = at.each(participant, "associatedEntity").into_iter().next();
        let class = entity
            .as_ref()
            .and_then(|(_, entity)| attribute(entity, "@classCode"));
        let Some(((inner, entity), class)) = entity
            .clone()
            .zip(class)
            .filter(|_| is_contact(participant))
        else {
            at.refuse(out, "participant", class);
            continue;
        };
        let party = Party {
            holder: entity,
            person: "associatedPerson",
            role: class,
        };
        let mut node = contact_party(party, &inner, ctx, out);
        let bounds = [
            cascade!("contactPartyPeriodStart"),
            cascade!("contactPartyPeriodEnd"),
        ];
        period(&mut node, bounds, participant, "time", &at, ctx, out);
        not_held(participant, &at, ctx, out);
        not_held(entity, &inner, ctx, out);
        organizations(entity, "scopingOrganization", &inner, out);
    }
}

const SOCIAL_HISTORY_SECTION: &str = "2.16.840.1.113883.10.20.22.2.17";
const BIRTH_SEX: &str = "2.16.840.1.113883.10.20.22.4.200";
const SEX: &str = "2.16.840.1.113883.10.20.22.4.507";
const GENDER_IDENTITY: &str = "2.16.840.1.113883.10.20.34.3.45";
const TRIBAL_AFFILIATION: &str = "2.16.840.1.113883.10.20.22.4.506";

/// An observation of the Social History section that states something of a person.
pub(crate) struct Observed<'d> {
    pub(crate) step: String,
    pub(crate) observation: &'d Value,
    pub(crate) template: &'static str,
    /// Whether its section is of a subject of its own, which holds for the section's entries.
    of_another: bool,
}

/// Each observation of the Social History section that states something of a person.
pub(crate) fn observed(document: &Value) -> Vec<Observed<'_>> {
    let sections = ["component", "structuredBody", "component", "section"];
    let mut found = Vec::new();
    for (section_step, section) in entry::along(document, &sections) {
        if !has_template(section, SOCIAL_HISTORY_SECTION) {
            continue;
        }
        for (step, observation) in entry::along(section, &["entry", "observation"]) {
            let template = [BIRTH_SEX, SEX, GENDER_IDENTITY, TRIBAL_AFFILIATION]
                .into_iter()
                .find(|template| has_template(observation, template));
            if let Some(template) = template {
                found.push(Observed {
                    step: format!("{section_step}{step}"),
                    observation,
                    template,
                    of_another: member(section, "subject").is_some(),
                });
            }
        }
    }
    found
}

/// What an observation of the patient is read of: its words where a term holds them, and a `displayName` where it
/// repeats a code.
pub(crate) fn observation_reads(
    observation: &Value,
    template: &str,
    codes: &CodeSystems,
) -> Vec<&'static str> {
    let worded = template == GENDER_IDENTITY || template == TRIBAL_AFFILIATION;
    let coded = items(member(observation, "value")).iter().any(|value| {
        attribute(value, "@code").is_some_and(|code| {
            attribute(value, "@codeSystem")
                .and_then(|system| null_flavor_elsewhere(codes, system, code))
                .is_none()
        })
    });
    let mut places = vec![
        "@classCode",
        "@moodCode",
        "@negationInd",
        "templateId",
        "code",
        "statusCode",
        "value/@xsi:type",
    ];
    places.extend(under(&[("value", CODED)]).into_iter().filter(|place| {
        worded || !place.ends_with("originalText") && (coded || !place.ends_with("@displayName"))
    }));
    places
}

/// Why an observation is no statement of the patient, where it is none.
fn not_stated<'d>(observed: &Observed<'d>) -> Option<&'d str> {
    let observation = observed.observation;
    let negated = attribute(observation, "@negationInd").filter(|value| *value == "true");
    let mood = attribute(observation, "@moodCode").filter(|mood| *mood != "EVN");
    let status = items(member(observation, "statusCode"))
        .iter()
        .filter_map(|status| attribute(status, "@code"))
        .find(|status| ["nullified", "cancelled", "aborted"].contains(status));
    let other = member(observation, "subject")
        .map(|_| "subject")
        .or(observed.of_another.then_some("subject"));
    negated.map(|_| "negationInd").or(mood).or(status).or(other)
}

fn observations<'t>(_: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
    if !one_patient(ctx) {
        return;
    }
    let mut sex = Concept::default();
    let mut birth_sex = Concept::default();
    let mut identity = Concept::default();
    for one in observed(ctx.record.envelope) {
        let why = not_stated(&one);
        let (observation, template) = (one.observation, one.template);
        let at = At {
            pointer: one.step,
            beside: true,
        };
        if let Some(why) = why {
            at.refuse(out, "patient-observation", Some(why));
            continue;
        }
        let values = at.each(observation, "value");
        if values.is_empty() {
            at.refuse(out, "element-states-nothing", None);
        }
        if template == TRIBAL_AFFILIATION {
            tribe(&values, &at, ctx, out);
            continue;
        }
        let concept = match template {
            SEX => &mut sex,
            BIRTH_SEX => &mut birth_sex,
            _ => &mut identity,
        };
        for (at, value) in values {
            concept.read(value, &at, ctx, out);
        }
    }
    for (concept, predicate) in [(sex, cascade!("sex")), (birth_sex, cascade!("birthSex"))] {
        for (typed, _) in &concept.codes {
            out.write_on(Subject::Version, predicate, typed.clone());
        }
        if concept.codes.is_empty() {
            for (why, ..) in &concept.reasons {
                write_absent(predicate, why, out);
            }
        } else {
            concept.not_held(out);
        }
    }
    for (typed, _) in identity.codes {
        out.write_on(Subject::Version, cascade!("genderIdentity"), typed);
    }
    for words in identity.words {
        let words = term::text(words);
        out.write_on(Subject::Version, cascade!("genderIdentityText"), words);
    }
    for (why, ..) in &identity.reasons {
        write_absent(cascade!("genderIdentity"), why, out);
    }
}

/// A Tribal Affiliation Observation as a node. Its template states no enrollment.
fn tribe(values: &[(At, &Value)], at: &At, ctx: &Ctx, out: &mut Out) {
    let mut concept = Concept::default();
    for (at, value) in values {
        concept.read(value, at, ctx, out);
    }
    let mut node = Node::new(&Subject::Version, cascade!("tribalAffiliation"), at);
    for (typed, iri) in &concept.codes {
        match iri {
            Some(iri) => node.say(out, cascade!("tribalAffiliationCode"), iri.clone()),
            None => node.say(
                out,
                cascade!("tribalAffiliationCodeInOtherSystem"),
                typed.clone(),
            ),
        }
    }
    if !concept.words.is_empty() {
        let words = term::text(concept.words.join(", "));
        node.say(out, cascade!("tribalAffiliationText"), words);
    }
    if concept.codes.is_empty() {
        for (why, ..) in &concept.reasons {
            node.absent(out, cascade!("tribalAffiliationCode"), why);
        }
    } else {
        concept.not_held(out);
    }
}
