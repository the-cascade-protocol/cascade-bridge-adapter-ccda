//! The rules of a Medication Activity's supplies: its Supply Order, the dispense request, and its
//! Medication Dispenses, each a record of its own.

use crate::absent::write_node_absent;
use crate::coded::{code_key, codings, is_stated_code, system_key, words_of};
use crate::entry::{along, each, has_template, reported_words, said, subject_of, Statements};
use crate::naming::{attribute, identifiers, naming};
use crate::narrative::{on_one_line, referenced, Anchors};
use crate::time::{read_time, write_node_padded_time};
use crate::{statement, NULL_FLAVORS, SPACE};
use cascade_convert::organization::named_by_identifier;
use cascade_convert::rules::{items, member, ndc_digits, read_decimal};
use cascade_convert::term::{self, Term};
use cascade_convert::{Ctx, Make, Object, Out, Params, Reads, Rule, Subject};
use serde_json::Value;

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "supply-order" => SupplyOrder::make,
        "dispensed" => Dispensed::make,
        "dispense-status" => DispenseStatus::make,
        "dispense-performer" => DispensePerformer::make,
        "authorizing-prescription" => AuthorizingPrescription::make,
        _ => return None,
    })
}

const NDC: &str = "2.16.840.1.113883.6.69";
const SUPPLY_ORDER: &str = "2.16.840.1.113883.10.20.22.4.17";
const DISPENSE: &str = "2.16.840.1.113883.10.20.22.4.18";
const INSTRUCTION: &str = "2.16.840.1.113883.10.20.22.4.20";
/// The codes of FHIR R4's MedicationDispense.status, which C-CDA 3.0 states in a dispense's `code`.
const DISPENSE_STATUSES: [&str; 9] = [
    "preparation",
    "in-progress",
    "cancelled",
    "on-hold",
    "completed",
    "entered-in-error",
    "stopped",
    "declined",
    "unknown",
];

const DISPENSE_REQUEST: &str = cascade!("dispenseRequest");
const REQUEST_QUANTITY: &str = cascade!("dispenseRequestQuantity");
const REPEATS: &str = cascade!("numberOfRepeatsAllowed");
const VALIDITY_START: &str = cascade!("dispenseRequestValidityPeriodStart");
const VALIDITY_END: &str = cascade!("dispenseRequestValidityPeriodEnd");
const WORKFLOW_STATUS: &str = cascade!("workflowStatus");
const XSD_INTEGER: &str = "http://www.w3.org/2001/XMLSchema#integer";
const WAS_ATTRIBUTED_TO: &str = "http://www.w3.org/ns/prov#wasAttributedTo";
/// The key of a medication's dispense request node, and of its quantity node.
const REQUEST: &str = "dispense-request";
const REQUEST_QUANTITY_NODE: &str = "dispense-request/quantity";

/// The supplies of a Medication Activity that state a template, each with its step from it.
fn supplies<'v>(medication: &'v Value, template: &'static str) -> Vec<(String, &'v Value)> {
    along(medication, &["entryRelationship", "supply"])
        .into_iter()
        .filter(|(_, supply)| has_template(supply, template))
        .collect()
}

/// A time of the validity period: the value and, where it was padded, the text; or why there is
/// none.
#[derive(Default, PartialEq)]
struct Bound {
    time: Option<(Term, Option<String>)>,
    reason: Option<String>,
}

/// What one Supply Order states of the dispense request.
#[derive(Default, PartialEq)]
struct Order {
    /// The number as written and as a canonical decimal, and its unit.
    quantity: Option<(String, String, Option<String>)>,
    repeats: Option<u64>,
    start: Bound,
    end: Bound,
}

impl Order {
    /// Whether it states any member of a dispense request; a reason alone is none.
    fn states_something(&self) -> bool {
        self.quantity.is_some()
            || self.repeats.is_some()
            || self.start.time.is_some()
            || self.end.time.is_some()
    }
}

/// **supply-order.** A Medication Activity's Medication Supply Order, "the intent to supply a
/// patient with medications", is its dispense request, one node of the version: its `quantity`,
/// its `repeatNumber` less one as the repeats allowed (the template: the number of allowed
/// supplies, so 1 is no refill), and its `effectiveTime`'s `low` and `high` as the validity
/// period. A `nullFlavor` states nothing, but `PINF`, a repeat with no end, is reported. A supply
/// order that states none of these writes no node; of several, one is written where they state the
/// same, else none and each is reported. One in a mood other than `INT` is reported. Its
/// Instruction Activity is a fill instruction, which no term holds, and is reported.
struct SupplyOrder;

impl SupplyOrder {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&[
            "mood",
            "several",
            "quantity",
            "repeats",
            "fill-instruction",
            "time-not-read",
            "null-flavor",
            "only-first",
            "product",
            "another-subject",
        ])?;
        Ok(Box::new(SupplyOrder))
    }

    /// The words of an instruction, else its code.
    fn instruction(act: &Value, ctx: &Ctx) -> Option<String> {
        let passage = |element: &Value| {
            referenced(element, ctx)
                .map(on_one_line)
                .or_else(|| said(element).next().map(str::to_owned))
                .filter(|text| !text.is_empty())
        };
        items(member(act, "text"))
            .iter()
            .find_map(passage)
            .or_else(|| {
                items(member(act, "code")).iter().find_map(|code| {
                    items(member(code, "originalText"))
                        .iter()
                        .find_map(passage)
                        .or_else(|| attribute(code, "@code").map(str::to_owned))
                })
            })
    }

    fn quantity(
        order: &Value,
        at: &str,
        out: &mut Out,
    ) -> Option<(String, String, Option<String>)> {
        let (step, quantity) = each(order, "quantity").next()?;
        let at = format!("{at}{step}");
        for part in ["@value", "@unit", "@nullFlavor"] {
            out.carried(&format!("{at}/{part}"));
        }
        let written = attribute(quantity, "@value")?;
        let Some(canonical) = read_decimal(written) else {
            let held = Some(term::text(written));
            out.refuse(out.gap("quantity"), &format!("{at}/@value"), held);
            return None;
        };
        let unit = attribute(quantity, "@unit")
            .filter(|unit| !unit.trim_matches(SPACE).is_empty())
            .map(str::to_owned);
        Some((written.to_owned(), canonical, unit))
    }

    fn repeats(order: &Value, at: &str, ctx: &Ctx, out: &mut Out) -> Option<u64> {
        let (step, repeat) = each(order, "repeatNumber").next()?;
        let at = format!("{at}{step}");
        for part in ["@value", "@nullFlavor"] {
            out.carried(&format!("{at}/{part}"));
        }
        if let Some(flavor) = attribute(repeat, "@nullFlavor") {
            if flavor == "PINF" {
                out.refuse(out.gap("repeats"), &at, Some(term::text(flavor)));
            } else if ctx.codes.mapped(NULL_FLAVORS, &code_key(flavor)).is_none() {
                out.refuse(out.gap("null-flavor"), "", Some(term::text(flavor)));
            }
            return None;
        }
        let Some(written) = attribute(repeat, "@value") else {
            for bound in ["low", "high"] {
                for (step, bound) in each(repeat, bound) {
                    if let Some(value) = attribute(bound, "@value") {
                        let at = format!("{at}{step}");
                        out.carried(&format!("{at}/@value"));
                        out.refuse(out.gap("repeats"), &at, Some(term::text(value)));
                    }
                }
            }
            return None;
        };
        let allowed = written
            .trim_matches(SPACE)
            .parse::<u64>()
            .ok()
            .and_then(|supplies| supplies.checked_sub(1));
        if allowed.is_none() {
            let held = Some(term::text(written));
            out.refuse(out.gap("repeats"), &format!("{at}/@value"), held);
        }
        allowed
    }

    fn bound(time: &Value, at: &str, name: &'static str, ctx: &Ctx, out: &mut Out) -> Bound {
        let Some((step, bound)) = each(time, name).next() else {
            return Bound::default();
        };
        let at = format!("{at}{step}");
        for part in ["@value", "@nullFlavor"] {
            out.carried(&format!("{at}/{part}"));
        }
        if let Some(written) = attribute(bound, "@value") {
            let Some((read, padded)) = read_time(written) else {
                let held = Some(term::text(written));
                out.refuse(out.gap("time-not-read"), &format!("{at}/@value"), held);
                return Bound::default();
            };
            return Bound {
                time: Some((read, padded.then(|| written.to_owned()))),
                reason: None,
            };
        }
        let Some(flavor) = attribute(bound, "@nullFlavor") else {
            return Bound::default();
        };
        let reason = ctx.codes.mapped(NULL_FLAVORS, &code_key(flavor));
        if reason.is_none() {
            out.refuse(out.gap("null-flavor"), "", Some(term::text(flavor)));
        }
        Bound {
            time: None,
            reason: reason.map(str::to_owned),
        }
    }

    fn read(order: &Value, at: &str, ctx: &Ctx, out: &mut Out) -> Order {
        let mut read = Order {
            quantity: SupplyOrder::quantity(order, at, out),
            repeats: SupplyOrder::repeats(order, at, ctx, out),
            ..Order::default()
        };
        let mut times = each(order, "effectiveTime");
        if let Some((step, time)) = times.next() {
            let at = format!("{at}{step}");
            out.carried(&format!("{at}/@nullFlavor"));
            read.start = SupplyOrder::bound(time, &at, "low", ctx, out);
            read.end = SupplyOrder::bound(time, &at, "high", ctx, out);
        }
        for (step, time) in times {
            let held = ["low", "high"]
                .iter()
                .find_map(|name| attribute(items(member(time, name)).first()?, "@value"));
            let at = format!("{at}{step}");
            out.refuse(out.gap("only-first"), &at, held.map(term::text));
        }
        read
    }

    fn write(order: &Order, out: &mut Out) {
        let node = || Subject::Node(REQUEST.to_owned());
        out.write_on(
            Subject::Version,
            DISPENSE_REQUEST,
            Object::Node(REQUEST.to_owned()),
        );
        if let Some((written, canonical, unit)) = &order.quantity {
            out.write_on(
                node(),
                REQUEST_QUANTITY,
                Object::Node(REQUEST_QUANTITY_NODE.to_owned()),
            );
            let quantity = cascade_convert::write::Quantity {
                written,
                canonical,
                comparator: None,
                ucum: unit.as_deref().map(term::text),
                unit: unit.as_deref().map(term::text),
            };
            cascade_convert::write::quantity(REQUEST_QUANTITY_NODE, quantity, out);
        }
        if let Some(repeats) = order.repeats {
            let number = term::typed(repeats.to_string(), XSD_INTEGER);
            out.write_on(node(), REPEATS, number);
        }
        for (predicate, bound) in [(VALIDITY_START, &order.start), (VALIDITY_END, &order.end)] {
            if let Some((time, padded)) = &bound.time {
                out.write_on(node(), predicate, time.clone());
                if let Some(written) = padded {
                    write_node_padded_time(REQUEST, predicate, written, out);
                }
            } else if let Some(reason) = &bound.reason {
                write_node_absent(REQUEST, predicate, reason, out);
            }
        }
    }
}

/// The drug a supply order names, held against the medication's own: a code of it the medication
/// states too, or, where it states none, words the medication has for its drug, add nothing;
/// any other is reported.
fn compare_product(
    medication: &Value,
    order: &Value,
    at: &str,
    anchors: Option<&Anchors>,
    out: &mut Out,
) {
    // A code as it is compared: an NDC as its 11 digits where its segments are known, which an
    // NDC of 10 digits without its hyphens does not say.
    let coding = |coding: &Value| {
        is_stated_code(coding).then(|| {
            let system = attribute(coding, "@codeSystem").map(system_key);
            let written = attribute(coding, "@code")
                .unwrap_or_default()
                .trim_matches(SPACE);
            let code = (system.as_deref() == Some(NDC))
                .then_some(written)
                .and_then(ndc_digits)
                .unwrap_or_else(|| written.to_owned());
            (system, code)
        })
    };
    let folded = |words: &str| on_one_line(words).to_lowercase();
    let drug = ["consumable", "manufacturedProduct", "manufacturedMaterial"];
    let materials: Vec<&Value> = along(medication, &drug)
        .into_iter()
        .map(|(_, material)| material)
        .collect();
    let codes: Vec<&Value> = materials
        .iter()
        .flat_map(|material| items(member(material, "code")))
        .flat_map(codings)
        .collect();
    let stated: Vec<_> = codes.iter().filter_map(|one| coding(one)).collect();
    let mut names: Vec<String> = codes
        .iter()
        .take(1)
        .flat_map(|code| words_of(code, anchors))
        .map(folded)
        .collect();
    let named = |material: &Value| -> Vec<String> {
        items(member(material, "name"))
            .iter()
            .flat_map(said)
            .map(str::to_owned)
            .collect()
    };
    names.extend(
        materials
            .iter()
            .flat_map(|material| named(material))
            .map(|name| folded(&name)),
    );
    let product = ["product", "manufacturedProduct", "manufacturedMaterial"];
    for (step, material) in along(order, &product) {
        let at = format!("{at}{step}");
        let mut coded = false;
        let mut words = named(material);
        for (within, _) in each(material, "name") {
            out.carried(&format!("{at}{within}"));
        }
        for (within, code) in each(material, "code") {
            let at = format!("{at}{within}");
            words.extend(words_of(code, anchors).into_iter().map(str::to_owned));
            for part in [
                "@code",
                "@codeSystem",
                "@displayName",
                "@nullFlavor",
                "originalText",
            ] {
                out.carried(&format!("{at}/{part}"));
            }
            for (translation, _) in each(code, "translation") {
                out.carried(&format!("{at}{translation}/@code"));
                out.carried(&format!("{at}{translation}/@codeSystem"));
                out.carried(&format!("{at}{translation}/@displayName"));
            }
            for one in codings(code) {
                let Some(one) = coding(one) else {
                    continue;
                };
                coded = true;
                if !stated.contains(&one) {
                    let written = codings(code)
                        .into_iter()
                        .filter(|held| coding(held).as_ref() == Some(&one))
                        .find_map(|held| attribute(held, "@code"))
                        .map_or(one.1.as_str(), |held| held.trim_matches(SPACE));
                    out.refuse(out.gap("product"), &at, Some(term::text(written)));
                }
            }
        }
        let other = words.iter().find(|word| !names.contains(&folded(word)));
        if let Some(word) = other.filter(|_| !coded) {
            out.refuse(out.gap("product"), &at, Some(term::text(word.as_str())));
        }
        // A drug given by a reference that names no words is not known to be the medication's.
        let pointer = along(material, &["code", "originalText", "reference"])
            .into_iter()
            .find_map(|(_, reference)| attribute(reference, "@value"));
        if let Some(pointer) = pointer.filter(|_| !coded && words.is_empty()) {
            out.refuse(out.gap("product"), &at, Some(term::text(pointer)));
        }
    }
}

impl Rule for SupplyOrder {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[])
    }

    fn apply<'t>(&'t self, medication: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let mut orders = Vec::new();
        for (at, order) in supplies(medication, SUPPLY_ORDER) {
            if subject_of(ctx.record.envelope, &format!("{}{at}", ctx.record.step)).is_some() {
                let words = ctx
                    .index
                    .kept::<Anchors>()
                    .and_then(|anchors| reported_words("supply-order", order, anchors));
                out.refuse(out.gap("another-subject"), &at, words.map(term::text));
                continue;
            }
            for (step, act) in along(order, &["entryRelationship", "act"]) {
                if !has_template(act, INSTRUCTION) {
                    continue;
                }
                let at = format!("{at}{step}");
                for part in [
                    "@negationInd",
                    "text",
                    "code/originalText",
                    "code/@code",
                    "code/@codeSystem",
                ] {
                    out.carried(&format!("{at}/{part}"));
                }
                let held = SupplyOrder::instruction(act, ctx).map(term::text);
                out.refuse(out.gap("fill-instruction"), &at, held);
            }
            compare_product(medication, order, &at, ctx.index.kept::<Anchors>(), out);
            out.carried(&format!("{at}/@moodCode"));
            let mood = attribute(order, "@moodCode");
            if mood != Some("INT") {
                out.refuse(out.gap("mood"), &at, mood.map(term::text));
                continue;
            }
            let read = SupplyOrder::read(order, &at, ctx, out);
            if read.states_something() {
                orders.push((at, read));
            }
        }
        let Some((_, first)) = orders.first() else {
            return;
        };
        if orders.iter().any(|(_, other)| other != first) {
            for (at, order) in &orders {
                let held = order
                    .quantity
                    .as_ref()
                    .map(|(written, ..)| written.clone())
                    .or_else(|| order.repeats.map(|repeats| repeats.to_string()));
                out.refuse(out.gap("several"), at, held.map(term::text));
            }
            return;
        }
        SupplyOrder::write(first, out);
    }
}

/// **dispensed.** A Medication Dispense of the activity is a record of its own, so what only it
/// states is carried there and not by the medication. What a Supply Order states too is left to
/// the order's rule, since places are told by name.
struct Dispensed;

impl Dispensed {
    fn make(_: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(Dispensed))
    }

    fn carry(dispense: &Value, orders: &[&Value], at: &str, out: &mut Out) {
        for (name, held) in dispense.as_object().into_iter().flatten() {
            let in_orders: Vec<&Value> = orders
                .iter()
                .filter_map(|order| member(order, name))
                .flat_map(|held| match held {
                    Value::Array(items) => items.iter().collect(),
                    one => vec![one],
                })
                .collect();
            let at = format!("{at}/{name}");
            if in_orders.is_empty() {
                out.carried(&at);
                continue;
            }
            for (place, child) in items(Some(held)).iter().enumerate() {
                Dispensed::carry(child, &in_orders, &format!("{at}/{place}"), out);
            }
        }
    }
}

impl Rule for Dispensed {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[])
    }

    fn apply<'t>(&'t self, medication: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let Some(statements) = ctx.index.kept::<Statements>() else {
            return;
        };
        let orders: Vec<&Value> = supplies(medication, SUPPLY_ORDER)
            .into_iter()
            .map(|(_, order)| order)
            .collect();
        for (at, dispense) in supplies(medication, DISPENSE) {
            let step = format!("{}{at}", ctx.record.step);
            if statements.records.contains_key(&step) {
                Dispensed::carry(dispense, &orders, &at, out);
            }
        }
    }
}

/// **dispense-status.** A dispense's status: the code of FHIR's MedicationDispense.status its
/// `code` states, as C-CDA 3.0 states it beside a `statusCode` fixed `completed`; else its
/// `statusCode` through the row's `map`, as **workflow-status** reads one.
struct DispenseStatus {
    of_status_code: Box<dyn Rule>,
}

impl DispenseStatus {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        let of_status_code =
            statement::named("workflow-status")
                .ok_or("dispense-status: there is no workflow-status")?(row)?;
        Ok(Box::new(DispenseStatus { of_status_code }))
    }
}

impl Rule for DispenseStatus {
    reads!("statusCode/@code");

    fn apply<'t>(&'t self, dispense: &Value, at: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let stated = items(member(dispense, "code"))
            .iter()
            .filter_map(|code| attribute(code, "@code"))
            .find(|code| DISPENSE_STATUSES.contains(code));
        match stated {
            Some(status) => {
                out.carried("/code/@code");
                out.carried("/code/@codeSystem");
                out.write(WORKFLOW_STATUS, term::text(status));
            }
            None => self.of_status_code.apply(dispense, at, ctx, out),
        }
    }
}

/// The organization a dispense's performer is, where it is one and no person: its
/// `assignedEntity`'s `representedOrganization`, with its step from the performer.
pub(crate) fn performing_organizations(performer: &Value) -> Vec<(String, &Value)> {
    each(performer, "assignedEntity")
        .filter(|(_, entity)| items(member(entity, "assignedPerson")).is_empty())
        .flat_map(|(step, entity)| {
            each(entity, "representedOrganization")
                .map(move |(within, held)| (format!("{step}{within}"), held))
        })
        .collect()
}

/// **dispense-performer.** A dispense is attributed to the organization that performed it, by the
/// name of its record, where its performer is only an organization with an identifier and no
/// more than one is named. A performer that is a person, or an organization with no identifier,
/// is reported, holding the organization's name, else the performer's id.
struct DispensePerformer {
    gap: String,
}

impl DispensePerformer {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(DispensePerformer { gap: row.gap()? }))
    }

    fn held(performer: &Value) -> Option<&str> {
        let entities = items(member(performer, "assignedEntity"));
        let name = entities
            .iter()
            .flat_map(|entity| items(member(entity, "representedOrganization")))
            .flat_map(|organization| items(member(organization, "name")))
            .find_map(|name| said(name).next());
        name.or_else(|| {
            entities
                .iter()
                .flat_map(|entity| items(member(entity, "id")))
                .find_map(|id| attribute(id, "@extension").or_else(|| attribute(id, "@root")))
        })
    }
}

impl Rule for DispensePerformer {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[])
    }

    fn apply<'t>(&'t self, performers: &Value, at: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let mut attributed: Vec<String> = Vec::new();
        let mut places: Vec<(String, &Value)> = Vec::new();
        for (place, performer) in items(Some(performers)).iter().enumerate() {
            let at = format!("{at}/{place}");
            let named: Vec<(String, String)> = performing_organizations(performer)
                .into_iter()
                .filter_map(|(step, organization)| {
                    let (system, value) = naming(identifiers(organization))?;
                    Some((format!("{at}{step}"), named_by_identifier(&system, &value)))
                })
                .collect();
            if named.is_empty() {
                let held = DispensePerformer::held(performer);
                out.refuse(&self.gap, &at, held.map(term::text));
                continue;
            }
            for (step, organization) in named {
                out.carried(&step);
                if !attributed.contains(&organization) {
                    attributed.push(organization);
                }
            }
            places.push((at, performer));
        }
        match attributed.as_slice() {
            [only] => out.write(WAS_ATTRIBUTED_TO, term::iri(only.as_str())),
            _ => {
                for (at, performer) in places {
                    let held = DispensePerformer::held(performer);
                    out.refuse(&self.gap, &at, held.map(term::text));
                }
            }
        }
    }
}

/// **authorizing-prescription.** FHIR R4's MedicationDispense.authorizingPrescription "Indicates
/// the medication order that is being dispensed against", so only the medication record of a
/// Medication Activity that is an order (mood `INT`) is named. An activity in `EVN` mood is a
/// reported use, and one in a mood that makes no record is nothing to name: the link is reported as
/// not kept, holding the mood. Dispenses that get one record name are one record, which names one
/// version's prescription: where one under another activity would name another, or none, each
/// reports that activity, holding its record's name, else its step.
struct AuthorizingPrescription {
    predicate: String,
    not_named: String,
    several: String,
}

impl AuthorizingPrescription {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        row.reports(&["not-named", "several-activities"])?;
        Ok(Box::new(AuthorizingPrescription {
            not_named: "not-named".to_owned(),
            several: "several-activities".to_owned(),
            predicate: row.predicate()?,
        }))
    }
}

/// The step of the Medication Activity a dispense at `step` is nested under.
fn holder(step: &str) -> Option<&str> {
    let (activity, _) = step.rsplit_once("/entryRelationship/")?;
    Some(activity)
}

impl Rule for AuthorizingPrescription {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[])
    }

    fn apply<'t>(&'t self, _: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let Some(statements) = ctx.index.kept::<Statements>() else {
            return;
        };
        let step = ctx.record.step.as_str();
        let Some(activity) = holder(step) else {
            return;
        };
        let mood = |activity: &str| {
            ctx.record
                .envelope
                .pointer(activity)
                .and_then(|activity| attribute(activity, "@moodCode"))
        };
        let prescription = |activity: &str| {
            statements
                .records
                .get(activity)
                .filter(|_| mood(activity) == Some("INT"))
        };
        let named = prescription(activity);
        match named {
            Some(record) => out.write(&self.predicate, term::iri(record.as_str())),
            None => out.refuse(out.gap(&self.not_named), "", mood(activity).map(term::text)),
        }
        let other = statements
            .records
            .get(step)
            .and_then(|record| statements.dispenses.get(record))
            .into_iter()
            .flatten()
            .filter(|other| other.as_str() != step)
            .filter_map(|other| holder(other))
            .filter(|other| prescription(other) != named)
            .map(|other| match statements.records.get(other) {
                Some(record) => (record.as_str(), true),
                None => (other, false),
            })
            .min();
        if let Some((held, is_record)) = other {
            let held = if is_record {
                term::iri(held)
            } else {
                term::text(held)
            };
            out.refuse(out.gap(&self.several), "", Some(held));
        }
    }
}
