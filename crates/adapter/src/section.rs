//! What a document says outside its statements: the note a section makes of the text no
//! statement references, the note an unstructured document's body is, and what of the header
//! and of the narrative no record carries.

use crate::entry::{along, each, has_template, said, Around, Statement, MATERIAL_CODE};
use crate::naming::{self, attribute};
use crate::narrative::{is_visible, lines, on_one_line};
use crate::patient::{read_time, SPACE};
use crate::statement::system_read;
use cascade_convert::rules::{items, member};
use cascade_convert::CodeSystems;
use serde_json::Value;
use std::collections::{HashMap, HashSet};

const FREE_TEXT_SIG: &str = "2.16.840.1.113883.10.20.22.4.147";
const CODED_TYPES: [&str; 4] = ["CD", "CE", "CV", "CO"];
/// The parts of a table or a list that are about its rows or items, and are kept only beside
/// one.
const FURNITURE: [&str; 3] = ["caption", "thead", "tfoot"];

/// What stands beside every record: reported once for the document, at a place from the
/// document element.
pub(crate) struct Beside {
    pub(crate) gap: &'static str,
    pub(crate) at: String,
    pub(crate) holding: Option<String>,
}

/// What a document's sections and header give beside its statements.
pub(crate) struct Read<'d> {
    /// The notes: each section with kept text, and an unstructured document's body.
    pub(crate) notes: Vec<Statement<'d>>,
    /// The kept text of each section that is a note, by the section's step.
    pub(crate) kept: HashMap<String, String>,
    pub(crate) beside: Vec<Beside>,
}

/// One thing inside an element of prose: a run of text, or an element by its name.
enum Child<'d> {
    Run(&'d str),
    Element(&'d str, &'d Value),
}

/// What an element of prose holds, in document order.
fn children(element: &Value) -> Vec<Child<'_>> {
    let Some(Value::Array(runs)) = element.get("#runs") else {
        return Vec::new();
    };
    runs.iter()
        .filter_map(|run| match run {
            Value::String(written) => Some(Child::Run(written)),
            Value::Array(child) => {
                let name = child.first()?.as_str()?;
                let place = usize::try_from(child.get(1)?.as_u64()?).ok()?;
                Some(Child::Element(name, element.get(name)?.get(place)?))
            }
            _ => None,
        })
        .collect()
}

/// The elements an element of prose holds, in document order.
fn elements(element: &Value) -> impl Iterator<Item = (&str, &Value)> {
    children(element)
        .into_iter()
        .filter_map(|child| match child {
            Child::Element(name, element) => Some((name, element)),
            Child::Run(_) => None,
        })
}

/// The IDs the references under an element name: each `reference`'s value, trimmed, less its
/// `#`, where it has one and more.
fn anchors<'d>(element: &'d Value, found: &mut HashSet<&'d str>) {
    fn walk<'d>(name: &str, element: &'d Value, found: &mut HashSet<&'d str>) {
        let Some(inside) = element.as_object() else {
            return;
        };
        if name == "reference" {
            let anchor = attribute(element, "@value")
                .and_then(|written| written.trim_matches(SPACE).strip_prefix('#'))
                .filter(|anchor| !anchor.is_empty());
            found.extend(anchor);
        }
        for (member, value) in inside {
            if !member.starts_with(['@', '#']) {
                for child in items(Some(value)) {
                    walk(member, child, found);
                }
            }
        }
    }
    walk("", element, found);
}

/// The elements of a statement whose references its rules read: its own text, a report's
/// `sdtc:text`, the `originalText` its name is read from, a medication's sig, and of a result
/// its code's `originalText`, its first value's where that is coded, and its first reference
/// range's text. A statement nested in one, a reaction or a comment, is read by no rule.
fn read_by_rules<'d>(statement: &Statement<'d>) -> Vec<&'d Value> {
    let element = statement.element;
    let at = |path: &[&str]| along(element, path).into_iter().map(|(_, held)| held);
    let mut read: Vec<&Value> = at(&["text"]).collect();
    let material: Vec<&str> = MATERIAL_CODE
        .iter()
        .copied()
        .chain(["originalText"])
        .collect();
    match statement.kind {
        "report" => read = at(&["sdtc:text"]).collect(),
        "allergy" => read.extend(at(&[
            "participant",
            "participantRole",
            "playingEntity",
            "code",
            "originalText",
        ])),
        "problem" => read.extend(at(&["value", "originalText"])),
        "procedure" => read.extend(at(&["code", "originalText"])),
        "immunization" => read.extend(at(&material)),
        "medication" => {
            read.extend(at(&material));
            let sigs = at(&["entryRelationship", "substanceAdministration"]);
            for sig in sigs.filter(|sig| has_template(sig, FREE_TEXT_SIG)) {
                read.extend(items(member(sig, "text")));
            }
        }
        "result" => {
            read.extend(at(&["code", "originalText"]));
            if let Some(value) = items(member(element, "value")).first() {
                let kind = attribute(value, "@xsi:type")
                    .map_or("", |written| written.rsplit(':').next().unwrap_or(written));
                if CODED_TYPES.contains(&kind) {
                    read.extend(items(member(value, "originalText")));
                }
            }
            if let Some(range) = items(member(element, "referenceRange")).first() {
                let texts = along(range, &["observationRange", "text"]);
                read.extend(texts.into_iter().map(|(_, text)| text));
            }
        }
        _ => {}
    }
    read
}

/// The elements of the narrative that the statements' references name.
struct Targets<'d> {
    /// How many elements hold each ID.
    holders: HashMap<&'d str, usize>,
    /// The IDs a reference anywhere in a statement names.
    referenced: HashSet<&'d str>,
    /// The IDs a reference a rule reads names.
    read: HashSet<&'d str>,
}

impl<'d> Targets<'d> {
    fn of(document: &'d Value, statements: &[Statement<'d>]) -> Self {
        fn count<'d>(element: &'d Value, holders: &mut HashMap<&'d str, usize>) {
            let Some(inside) = element.as_object() else {
                return;
            };
            if let Some(id) = attribute(element, "@ID") {
                *holders.entry(id).or_default() += 1;
            }
            for (member, value) in inside {
                if !member.starts_with(['@', '#']) {
                    for child in items(Some(value)) {
                        count(child, holders);
                    }
                }
            }
        }
        let mut targets = Targets {
            holders: HashMap::new(),
            referenced: HashSet::new(),
            read: HashSet::new(),
        };
        count(document, &mut targets.holders);
        for statement in statements {
            anchors(statement.element, &mut targets.referenced);
            for read in read_by_rules(statement) {
                for reference in items(member(read, "reference")) {
                    let anchor = attribute(reference, "@value")
                        .and_then(|written| written.trim_matches(SPACE).strip_prefix('#'))
                        .filter(|anchor| !anchor.is_empty());
                    targets.read.extend(anchor);
                }
            }
        }
        targets
    }

    /// The ID an element alone holds, where it holds one.
    fn id_of(&self, element: &'d Value) -> Option<&'d str> {
        attribute(element, "@ID").filter(|id| self.holders.get(id) == Some(&1))
    }

    /// Whether a statement's reference names this element.
    fn is_referenced(&self, element: &'d Value) -> bool {
        self.id_of(element)
            .is_some_and(|id| self.referenced.contains(id))
    }

    /// Whether a reference a rule reads names this element.
    fn is_read(&self, element: &'d Value) -> bool {
        self.id_of(element).is_some_and(|id| self.read.contains(id))
    }

    /// Whether a statement's reference names an element under this one.
    fn holds_below(&self, element: &'d Value) -> bool {
        elements(element).any(|(_, child)| self.holds(child))
    }

    /// Whether a statement's reference names this element or one under it.
    fn holds(&self, element: &'d Value) -> bool {
        self.is_referenced(element) || self.holds_below(element)
    }
}

/// A section's kept text: the blocks of its text no statement's reference names, a line feed
/// between them, in document order.
///
/// A text no reference points into is one block, whole. Else a block is a run of text directly
/// in the text, or an element no reference names, points into or holds, whose parent is the
/// text or a container with a referenced element under it: a table, its `thead`, `tbody` and
/// `tfoot`, and a list are containers, and every other element is kept or dropped whole, so a
/// referenced row goes with its unreferenced cells and a referenced table with its rows. A
/// table's `thead`, `tfoot` and `caption`, and a list's `caption`, are kept only beside a row
/// or an item kept.
fn kept_text<'d>(text: &'d Value, targets: &Targets<'d>) -> Vec<String> {
    if !targets.holds(text) {
        return vec![lines(text)];
    }
    if targets.is_referenced(text) {
        return Vec::new();
    }
    let mut blocks = Vec::new();
    for child in children(text) {
        let (name, element) = match child {
            Child::Run(run) => {
                blocks.push(run.trim_matches(SPACE).to_owned());
                continue;
            }
            Child::Element(name, element) => (name, element),
        };
        if !targets.holds(element) {
            if !FURNITURE.contains(&name) {
                blocks.push(lines(element));
            }
            continue;
        }
        if targets.is_referenced(element) || !["table", "list"].contains(&name) {
            continue;
        }
        let member_kept = members(name, element).any(|member| !targets.holds(member));
        for (part_name, part) in elements(element) {
            if !targets.holds(part) {
                if member_kept || !FURNITURE.contains(&part_name) {
                    blocks.push(lines(part));
                }
            } else if !targets.is_referenced(part)
                && name == "table"
                && ["thead", "tbody", "tfoot"].contains(&part_name)
            {
                for (_, row) in elements(part) {
                    if !targets.holds(row) {
                        blocks.push(lines(row));
                    }
                }
            }
        }
    }
    blocks.retain(|block| !block.is_empty());
    blocks
}

/// The rows of a table's bodies, or the items of a list.
fn members<'d>(name: &str, holder: &'d Value) -> Box<dyn Iterator<Item = &'d Value> + 'd> {
    if name == "table" {
        Box::new(
            elements(holder)
                .filter(|(name, _)| *name == "tbody")
                .flat_map(|(_, body)| elements(body))
                .filter(|(name, _)| *name == "tr")
                .map(|(_, row)| row),
        )
    } else {
        Box::new(
            elements(holder)
                .filter(|(name, _)| *name == "item")
                .map(|(_, item)| item),
        )
    }
}

/// The runs of text at and under an element that a reader sees, each on one line, in document
/// order, but for what stands at or under an element a rule reads.
fn words<'d>(element: &'d Value, targets: &Targets<'d>, found: &mut Vec<String>) {
    if targets.is_read(element) {
        return;
    }
    for child in children(element) {
        match child {
            Child::Run(run) if is_visible(run) => {
                let line: Vec<&str> = run.split(SPACE).filter(|word| !word.is_empty()).collect();
                found.push(line.join(" "));
            }
            Child::Run(_) => {}
            Child::Element(_, child) => words(child, targets, found),
        }
    }
}

/// What of a section's text reaches neither its note nor a record, a line for each run of
/// text.
///
/// A block is out of the note where a statement's reference names it, points into it or holds
/// it. A record carries of it only what a rule reads through a reference: the element named,
/// and all under it. What the block holds beside that is carried by nothing: a row's other
/// cells, the text only a nested statement references, and a table's or a list's caption,
/// header and footer where every row or item is out. A header or footer row is a block of its
/// own where a reference names something in its header or footer.
fn lost_words<'d>(text: &'d Value, targets: &Targets<'d>) -> Vec<String> {
    let mut found = Vec::new();
    if targets.is_referenced(text) {
        words(text, targets, &mut found);
        return found;
    }
    for (name, unit) in elements(text) {
        if !["table", "list"].contains(&name) {
            if targets.holds(unit) {
                words(unit, targets, &mut found);
            }
            continue;
        }
        if targets.is_read(unit) {
            continue;
        }
        let named = targets.is_referenced(unit);
        let (count, kept) = members(name, unit).fold((0, 0), |(count, kept), member| {
            let out = named || targets.holds(member);
            (count + 1, kept + usize::from(!out))
        });
        let all_out = count > 0 && kept == 0;
        for (part_name, part) in elements(unit) {
            if targets.is_read(part) {
                continue;
            }
            if name == "table" && part_name == "tbody" {
                for (_, row) in elements(part) {
                    if named || targets.is_referenced(part) || targets.holds(row) {
                        words(row, targets, &mut found);
                    }
                }
                continue;
            }
            let related = named || targets.holds(part);
            let furniture = FURNITURE.contains(&part_name);
            let rows = furniture && part_name != "caption" && targets.holds_below(part);
            if rows {
                // The header's rows are blocks of their own.
                for (_, row) in elements(part).filter(|(name, _)| *name == "tr") {
                    if named || targets.is_referenced(part) || targets.holds(row) {
                        words(row, targets, &mut found);
                    }
                }
            } else if related || (furniture && all_out) {
                words(part, targets, &mut found);
            }
        }
    }
    found
}

/// A title as one line of text.
fn title_of(section: &Value) -> Option<String> {
    items(member(section, "title"))
        .iter()
        .map(|title| on_one_line(&said(title).collect::<Vec<_>>().join(" ")))
        .find(|title| !title.is_empty())
}

/// Reads the sections and the header of a document, given its statements.
///
/// A section of the structured body with no `nullFlavor` whose kept text is not empty is a
/// note. A section that holds a Note Activity and makes no note of its own carries its title
/// nowhere, and the title is reported. What of a section's text reaches neither a note nor a
/// record is reported at the section. An unstructured document's `nonXMLBody` is a note.
///
/// The document's own id, type and time are reported where no note carries them: an id unless
/// an unstructured body's note is named by it or carries it as its master identifier, a type
/// unless such a note reads its code, a time unless it is a time and some note is dated by it.
pub(crate) fn read<'d>(
    document: &'d Value,
    statements: &[Statement<'d>],
    codes: &CodeSystems,
) -> Read<'d> {
    let targets = Targets::of(document, statements);
    let mut read = Read {
        notes: Vec::new(),
        kept: HashMap::new(),
        beside: Vec::new(),
    };
    let around = |section: &str| Around {
        section: section.to_owned(),
        entry: String::new(),
        act: None,
        first_of_entry: false,
    };
    let mut bodies = Vec::new();
    for (outer_step, outer) in each(document, "component") {
        for (step, body) in each(outer, "nonXMLBody") {
            bodies.push(Statement {
                kind: "note",
                step: format!("{outer_step}{step}"),
                element: body,
                around: around(""),
            });
        }
        for (step, section) in along(outer, &["structuredBody", "component", "section"]) {
            let step = format!("{outer_step}{step}");
            let flavored = attribute(section, "@nullFlavor").is_some();
            let named = targets.is_referenced(section);
            let mut kept = Vec::new();
            let mut lost = Vec::new();
            for text in items(member(section, "text")) {
                if flavored || named {
                    words(text, &targets, &mut lost);
                } else {
                    kept.extend(kept_text(text, &targets));
                    lost.extend(lost_words(text, &targets));
                }
            }
            if !lost.is_empty() {
                read.beside.push(Beside {
                    gap: "narrative",
                    at: step.clone(),
                    holding: Some(lost.join("\n")),
                });
            }
            let kept = kept.join("\n");
            if kept.is_empty() {
                let holds_note = statements
                    .iter()
                    .any(|statement| statement.kind == "note" && statement.around.section == step);
                if let Some(title) = title_of(section).filter(|_| holds_note) {
                    read.beside.push(Beside {
                        gap: "sectionTitleNotCarried",
                        at: format!("{step}/title/0"),
                        holding: Some(title),
                    });
                }
                continue;
            }
            read.kept.insert(step.clone(), kept);
            read.notes.push(Statement {
                kind: "note",
                step: step.clone(),
                element: section,
                around: around(&step),
            });
        }
    }

    let body_id = bodies
        .first()
        .and_then(|body| crate::entry::id_of(body, document));
    let unstructured = !bodies.is_empty();
    for (step, id) in each(document, "id") {
        let flavor = attribute(id, "@nullFlavor");
        let root = attribute(id, "@root");
        let extension = attribute(id, "@extension").filter(|extension| !extension.is_empty());
        let stated = naming::identifier_of(id);
        let carried = unstructured
            && stated.as_ref().is_some_and(|stated| {
                naming::as_identifier(stated).is_some() || body_id.as_ref() == Some(stated)
            });
        if carried {
            continue;
        }
        let written = root.map(|root| match extension {
            Some(extension) => format!("{root}|{extension}"),
            None => root.to_owned(),
        });
        let holding = flavor
            .map(str::to_owned)
            .or(written)
            .or(extension.map(str::to_owned))
            .or(attribute(id, "@assigningAuthorityName").map(str::to_owned));
        read.beside.push(Beside {
            gap: "documentId",
            at: step,
            holding,
        });
    }
    for (step, code) in each(document, "code") {
        let stated = attribute(code, "@code");
        let is_read = stated.is_some_and(|stated| !stated.trim_matches(SPACE).is_empty())
            && attribute(code, "@codeSystem")
                .is_some_and(|system| system_read(codes, system).is_some());
        if unstructured && is_read {
            continue;
        }
        let originals = items(member(code, "originalText"));
        let holding = stated
            .or(attribute(code, "@nullFlavor"))
            .or(attribute(code, "@displayName"))
            .map(str::to_owned)
            .or_else(|| {
                originals
                    .iter()
                    .flat_map(|original| cascade_convert::xml::runs(original))
                    .find(|run| is_visible(run))
                    .map(on_one_line)
            })
            .or_else(|| {
                originals
                    .iter()
                    .flat_map(|original| items(member(original, "reference")))
                    .find_map(|reference| attribute(reference, "@value"))
                    .map(str::to_owned)
            });
        read.beside.push(Beside {
            gap: "documentType",
            at: step,
            holding,
        });
    }
    let dated = unstructured || !read.notes.is_empty();
    for (step, time) in each(document, "effectiveTime") {
        let value = attribute(time, "@value");
        if dated && value.is_some_and(|value| read_time(value).is_some()) {
            continue;
        }
        read.beside.push(Beside {
            gap: "documentTime",
            at: step,
            holding: value.or(attribute(time, "@nullFlavor")).map(str::to_owned),
        });
    }
    read.notes.extend(bodies);
    read
}
