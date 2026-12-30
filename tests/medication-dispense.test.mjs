// A Medication Activity's supply order and dispense: the order is the activity's dispense request, and each dispense is
// a record of its own naming it. tests/medication-dispense.xml is converted once; a test that needs the document to
// differ converts a copy with one place changed, as `change` and `add` of small-tests.mjs take places.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { add, change, convert } from "./small-tests.mjs";

const source = readFileSync(new URL("./medication-dispense.xml", import.meta.url), "utf8");
const AT = "//entry/substanceAdministration";
const ORDER = `${AT}/entryRelationship[1]/supply`;
const FILL = `${AT}/entryRelationship[2]/supply`;

const medication = (document = source) => convert(document, { at: AT });
const dispense = (document = source) => convert(document, { at: FILL });
const request = (document = source) => {
  const made = medication(document);
  return made.node(made.version["cascade:dispenseRequest"]);
};
const changed = (path, value) => change(source, path, value);
const quantityOf = (made, node, term) => {
  const quantity = made.node(node[term]);
  return [quantity["cascade:decimalValue"], quantity["cascade:ucumUnit"]];
};

// Medication Supply Order (2.16.840.1.113883.10.20.22.4.17): "This template records the intent to supply a patient
// with medications."

test("SupplyOrder is the medication's dispense request: quantity, repeats allowed and validity, none on the version", () => {
  const made = medication();
  const node = request();
  assert.match(made.version["cascade:dispenseRequest"][0], /#dispense-request-[A-Za-z0-9_-]{16}$/);
  assert.deepEqual(quantityOf(made, node, "cascade:dispenseRequestQuantity"), [["30^^xsd:decimal"], ["{tablet}"]]);
  assert.deepEqual(node["cascade:dispenseRequestValidityPeriodStart"], ["2012-08-01^^xsd:date"]);
  assert.deepEqual(node["cascade:dispenseRequestValidityPeriodEnd"], ["2013-08-01^^xsd:date"]);
  assert.equal(made.version["cascade:dispenseRequestQuantity"], undefined);
  assert.equal(made.version["cascade:numberOfRepeatsAllowed"], undefined);
});

test("SupplyOrder/repeatNumber is the supplies allowed, so numberOfRepeatsAllowed is one fewer", () => {
  assert.deepEqual(request()["cascade:numberOfRepeatsAllowed"], ["2^^xsd:integer"]);
  assert.deepEqual(request(changed(`${ORDER}/repeatNumber/@value`, "1"))["cascade:numberOfRepeatsAllowed"], [
    "0^^xsd:integer",
  ]);
});

test("SupplyOrder/repeatNumber that allows no supply, or no whole number, or an unbounded one, is reported", () => {
  for (const [value, held] of [["0", "0"], ["1.5", "1.5"], ["-2", "-2"]]) {
    const made = medication(changed(`${ORDER}/repeatNumber/@value`, value));
    assert.equal(made.node(made.version["cascade:dispenseRequest"])["cascade:numberOfRepeatsAllowed"], undefined);
    assert.equal(made.notes["entryRelationship/supply/repeatNumber/@value"]["ccda:repeatsAllowedNotCarried"], held);
  }
  const unbounded = change(changed(`${ORDER}/repeatNumber/@value`, undefined), `${ORDER}/repeatNumber/@nullFlavor`, "PINF");
  const made = medication(unbounded);
  assert.equal(made.notes["entryRelationship/supply/repeatNumber"]["ccda:repeatsAllowedNotCarried"], "PINF");
});

test("SupplyOrder with a nullFlavor for quantity states none and reports none", () => {
  const document = change(change(changed(`${ORDER}/quantity/@value`, undefined), `${ORDER}/quantity/@unit`, undefined),
    `${ORDER}/quantity/@nullFlavor`, "UNK");
  const made = medication(document);
  assert.equal(made.node(made.version["cascade:dispenseRequest"])["cascade:dispenseRequestQuantity"], undefined);
  assert.equal(Object.keys(made.notes).filter((at) => at.includes("quantity")).length, 0);
});

test("SupplyOrder stating no quantity, repeats or validity writes no node", () => {
  let document = source;
  for (const part of ["effectiveTime", "repeatNumber", "quantity"]) document = change(document, `${ORDER}/${part}`, undefined);
  assert.equal(medication(document).version["cascade:dispenseRequest"], undefined);
});

test("SupplyOrder/effectiveTime/high with a nullFlavor is why the end is absent, and a number with no unit is its value", () => {
  const document = change(change(changed(`${ORDER}/effectiveTime/high/@value`, undefined),
    `${ORDER}/effectiveTime/high/@nullFlavor`, "UNK"), `${ORDER}/quantity/@unit`, undefined);
  const made = medication(document);
  const node = made.node(made.version["cascade:dispenseRequest"]);
  assert.equal(node["cascade:dispenseRequestValidityPeriodEnd"], undefined);
  const absent = made.node(node["cascade:valueAbsentForReason"]);
  assert.deepEqual(absent["cascade:absentValueProperty"], ["cascade:dispenseRequestValidityPeriodEnd"]);
  assert.deepEqual(quantityOf(made, node, "cascade:dispenseRequestQuantity"), [["30^^xsd:decimal"], undefined]);
});

test("SupplyOrder in a mood other than INT is no request, and is reported", () => {
  const made = medication(changed(`${ORDER}/@moodCode`, "EVN"));
  assert.equal(made.version["cascade:dispenseRequest"], undefined);
  assert.equal(made.notes["entryRelationship/supply"]["ccda:supplyOrderNotInIntentMood"], "EVN");
});

const secondOrder = (quantity) =>
  add(source, AT, `<entryRelationship typeCode="REFR"><supply classCode="SPLY" moodCode="INT">
    <templateId root="2.16.840.1.113883.10.20.22.4.17" extension="2014-06-09"/><id root="2.16.840.1.113883.19.5.99999.8" extension="order-2"/>
    <effectiveTime xsi:type="IVL_TS"><low value="20120801"/><high value="20130801"/></effectiveTime>
    <repeatNumber value="3"/><quantity value="${quantity}" unit="{tablet}"/></supply></entryRelationship>`);

test("two Supply Orders stating the same are one request; two that differ are none, and each is reported", () => {
  assert.deepEqual(request(secondOrder("30"))["cascade:numberOfRepeatsAllowed"], ["2^^xsd:integer"]);
  const made = medication(secondOrder("90"));
  assert.equal(made.version["cascade:dispenseRequest"], undefined);
  assert.equal(
    Object.values(made.notes).filter((note) => note["ccda:severalSupplyOrders"] !== undefined).length,
    2,
  );
});

// Instruction (2.16.840.1.113883.10.20.22.4.20): "can be used in several ways, such as to record patient instructions
// within a Medication Activity or to record fill instructions within a supply order".

test("SupplyOrder's Instruction is a fill instruction, not the patient's, and is reported holding its words", () => {
  const document = add(source, ORDER, `<entryRelationship typeCode="SUBJ" inversionInd="true"><act classCode="ACT" moodCode="INT">
    <templateId root="2.16.840.1.113883.10.20.22.4.20" extension="2014-06-09"/>
    <code code="409073007" codeSystem="2.16.840.1.113883.6.96"/><text>Label in Spanish</text></act></entryRelationship>`);
  const made = medication(document);
  assert.equal(made.node(made.version["cascade:structuredDosage"])["cascade:dosagePatientInstructionText"], undefined);
  assert.equal(
    made.notes["entryRelationship/supply/entryRelationship/act"]["ccda:fillInstructionNotCarried"],
    "Label in Spanish",
  );
});

// Medication Dispense (2.16.840.1.113883.10.20.22.4.18): "records the act of supplying medications (i.e., dispensing).
// The moodCode equaling "EVN" (Event), signals that the "supply" has occurred and thus has been dispensed."

test("MedicationDispense is a record of its own: status, handed over, quantity, drug and the prescription it fills", () => {
  const made = dispense();
  assert.deepEqual(made.record["rdf:type"], ["cascade:MedicationDispense"]);
  assert.deepEqual(made.version["cascade:workflowStatus"], ["completed"]);
  assert.deepEqual(made.version["cascade:dispenseHandedOverTime"], ["2012-08-15^^xsd:date"]);
  assert.deepEqual(quantityOf(made, made.version, "cascade:dispenseQuantity"), [["30^^xsd:decimal"], ["{tablet}"]]);
  assert.match(made.version["cascade:dispenseQuantity"][0], /#dispense-quantity-[A-Za-z0-9_-]{16}$/);
  assert.deepEqual(made.version["cascade:drugName"], ["lisinopril 10 MG Oral Tablet"]);
  assert.equal(made.version["cascade:rxNormCode"].length, 1);
  assert.deepEqual(made.version["cascade:authorizingPrescription"], [medication().record.id]);
  assert.equal(made.version["cascade:numberOfRepeatsAllowed"], undefined);
});

test("MedicationDispense/repeatNumber is which fill it is, never repeats allowed, and is reported", () => {
  const made = dispense();
  assert.equal(made.notes["repeatNumber/@value"]["ccda:dispenseFillNumberNotCarried"], "1");
});

test("MedicationDispense/quantity with a nullFlavor states none and reports none", () => {
  const document = change(change(changed(`${FILL}/quantity/@value`, undefined), `${FILL}/quantity/@unit`, undefined),
    `${FILL}/quantity/@nullFlavor`, "UNK");
  const made = dispense(document);
  assert.equal(made.version["cascade:dispenseQuantity"], undefined);
  assert.equal(made.notes["quantity"], undefined);
});

test("MedicationDispense/statusCode maps to FHIR's dispense status, and one outside the map is reported", () => {
  for (const [code, status] of [["aborted", "stopped"], ["suspended", "on-hold"], ["nullified", "entered-in-error"]]) {
    assert.deepEqual(dispense(changed(`${FILL}/statusCode/@code`, code)).version["cascade:workflowStatus"], [status]);
  }
  const made = dispense(changed(`${FILL}/statusCode/@code`, "active"));
  assert.equal(made.version["cascade:workflowStatus"], undefined);
  assert.equal(made.notes["statusCode/@code"]["ccda:dispenseStatusNotMapped"], "active");
});

// C-CDA 3.0 (template extension 2023-05-01) fixes statusCode "completed" and states the status in `code`.
test("MedicationDispense/code holding a FHIR dispense status is the status, over statusCode", () => {
  const document = add(source, FILL, '<code code="cancelled" codeSystem="2.16.840.1.113883.4.642.1.1313"/>');
  assert.deepEqual(dispense(document).version["cascade:workflowStatus"], ["cancelled"]);
});

test("MedicationDispense/effectiveTime's low is when, and a high alone or a nullFlavor is no time", () => {
  const time = `${FILL}/effectiveTime`;
  const bare = changed(`${time}/@value`, undefined);
  const low = dispense(add(bare, time, '<low value="20120816"/>'));
  assert.deepEqual(low.version["cascade:dispenseHandedOverTime"], ["2012-08-16^^xsd:date"]);
  assert.equal(dispense(add(bare, time, '<high value="20120816"/>')).version["cascade:dispenseHandedOverTime"], undefined);
  const unknown = dispense(change(bare, `${time}/@nullFlavor`, "UNK"));
  assert.equal(unknown.version["cascade:dispenseHandedOverTime"], undefined);
  assert.ok(unknown.absent["cascade:dispenseHandedOverTime"]);
});

test("MedicationDispense under an INT activity with no id still names it", () => {
  const document = changed(`${AT}/id`, undefined);
  assert.deepEqual(dispense(document).version["cascade:authorizingPrescription"], [medication(document).record.id]);
});

// FHIR R4 MedicationDispense.authorizingPrescription: "Indicates the medication order that is being dispensed
// against." A Medication Activity in EVN mood is a reported use, no order.
test("MedicationDispense under an EVN activity is a record naming no prescription, reported holding the mood", () => {
  const made = dispense(changed(`${AT}/@moodCode`, "EVN"));
  assert.deepEqual(made.record["rdf:type"], ["cascade:MedicationDispense"]);
  assert.equal(made.version["cascade:authorizingPrescription"], undefined);
  assert.equal(made.notes[""]["ccda:authorizingPrescriptionNotNamed"], "EVN");
});

test("MedicationDispense under an activity that is no record is reported as naming none", () => {
  const made = dispense(changed(`${AT}/@moodCode`, "RQO"));
  assert.equal(made.version["cascade:authorizingPrescription"], undefined);
  assert.equal(made.notes[""]["ccda:authorizingPrescriptionNotNamed"], "RQO");
});

// What tells a dispense with no id from another is its own content, so two identical ones are one record, which
// names one version and so one prescription.
test("MedicationDispense with no id, the same under two INT activities, is reported as one of several activities", () => {
  const fill = `<supply classCode="SPLY" moodCode="EVN"><templateId root="2.16.840.1.113883.10.20.22.4.18" extension="2014-06-09"/>
    <statusCode code="completed"/><effectiveTime value="20120901"/><quantity value="30" unit="{tablet}"/></supply>`;
  const activity = (id) => `<entry><substanceAdministration classCode="SBADM" moodCode="INT">
    <templateId root="2.16.840.1.113883.10.20.22.4.16" extension="2014-06-09"/>
    <id root="2.16.840.1.113883.19.5.99999.5" extension="${id}"/><statusCode code="active"/>
    <consumable><manufacturedProduct classCode="MANU"><manufacturedMaterial>
      <code code="314076" codeSystem="2.16.840.1.113883.6.88"/>
    </manufacturedMaterial></manufacturedProduct></consumable>
    <entryRelationship typeCode="REFR">${fill}</entryRelationship></substanceAdministration></entry>`;
  const document = add(add(source, "//section", activity("med-2")), "//section", activity("med-3"));
  const notes = convert(document, { at: "/ClinicalDocument/recordTarget/patientRole" }).notes;
  const held = Object.values(notes).flatMap((note) => note["ccda:dispenseNamedUnderSeveralActivities"] ?? []);
  const activities = [2, 3].map((entry) =>
    convert(document, { at: `//entry[${entry}]/substanceAdministration` }).record.id);
  assert.deepEqual(held.sort(), activities.sort());
});

test("MedicationDispense with no id, the same under an INT and an EVN activity, is one record that reports the EVN activity", () => {
  const fill = `<supply classCode="SPLY" moodCode="EVN"><templateId root="2.16.840.1.113883.10.20.22.4.18" extension="2014-06-09"/>
    <statusCode code="completed"/><effectiveTime value="20120901"/><quantity value="30" unit="{tablet}"/></supply>`;
  const activity = (id, mood) => `<entry><substanceAdministration classCode="SBADM" moodCode="${mood}">
    <templateId root="2.16.840.1.113883.10.20.22.4.16" extension="2014-06-09"/>
    <id root="2.16.840.1.113883.19.5.99999.5" extension="${id}"/><statusCode code="active"/>
    <consumable><manufacturedProduct classCode="MANU"><manufacturedMaterial>
      <code code="314076" codeSystem="2.16.840.1.113883.6.88"/>
    </manufacturedMaterial></manufacturedProduct></consumable>
    <entryRelationship typeCode="REFR">${fill}</entryRelationship></substanceAdministration></entry>`;
  const document = add(add(source, "//section", activity("med-2", "INT")), "//section", activity("med-3", "EVN"));
  const notes = Object.values(convert(document, { at: "/ClinicalDocument/recordTarget/patientRole" }).notes);
  const held = notes.flatMap((note) => note["ccda:dispenseNamedUnderSeveralActivities"] ?? []);
  const record = (entry) => convert(document, { at: `//entry[${entry}]/substanceAdministration` }).record.id;
  assert.ok(held.includes(record(3)) || held.includes(record(2)), JSON.stringify(held));
});

test("MedicationDispense in a mood other than EVN is no record", () => {
  assert.throws(() => dispense(changed(`${FILL}/@moodCode`, "INT")), /no record/);
});

const performer = (inside) => `<performer><assignedEntity><id root="2.16.840.1.113883.4.6" extension="333"/>${inside}</assignedEntity></performer>`;
const PHARMACY =
  '<representedOrganization><id root="2.16.840.1.113883.19.5.99999.9" extension="pharmacy-1"/><name>Corner Pharmacy</name></representedOrganization>';

test("MedicationDispense/performer that is only an organization is what the dispense is attributed to", () => {
  const document = add(source, FILL, performer(PHARMACY));
  const organization = convert(document, { at: `${FILL}/performer/assignedEntity/representedOrganization` });
  assert.deepEqual(organization.version["foaf:name"], ["Corner Pharmacy"]);
  assert.deepEqual(dispense(document).version["prov:wasAttributedTo"], [organization.record.id]);
});

test("MedicationDispense/performer is a performer: a person's name, or an organization's", () => {
  for (const [inside, term, value] of [
    [`<assignedPerson><name>Sue</name></assignedPerson>${PHARMACY}`, "foaf:name", "Sue"],
    ["<representedOrganization><name>No Id</name></representedOrganization>", "cascade:participantOrganizationName", "No Id"],
  ]) {
    const made = dispense(add(source, FILL, performer(inside)));
    assert.equal(made.version["prov:wasAttributedTo"], undefined);
    assert.deepEqual(made.node(made.version["cascade:performer"])[term], [value]);
  }
});

test("SupplyOrder/author is the dispense request's requester, performer its intendedDispenser", () => {
  const person = "<assignedPerson><name>Doc</name></assignedPerson>";
  const document = add(add(source, ORDER, `<author><assignedAuthor><id nullFlavor="UNK"/>${person}</assignedAuthor></author>`),
    ORDER, performer(PHARMACY));
  const made = medication(document);
  const order = request(document);
  assert.deepEqual(made.node(order["cascade:requester"])["foaf:name"], ["Doc"]);
  assert.deepEqual(made.node(order["cascade:intendedDispenser"])["cascade:participantOrganizationName"], ["Corner Pharmacy"]);
});

test("MedicationDispense/id/@extension is a dct:identifier", () => {
  assert.ok(convert(source, { at: "//supply" }).version["dct:identifier"].includes("fill-1^^urn:oid:1.2.3.4.56789.1"));
});
