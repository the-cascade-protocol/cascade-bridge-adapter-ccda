// How each field of a C-CDA organization is mapped, the custodian's and an author's: a test for each line of
// vocab/ccda-carried.txt that one of them reaches, its name starting with that line, run once for each role.
// tests/organization.xml is converted once for each; a test that needs the document to differ converts a copy with
// one place changed. Places are XPath, as `change` and `add` of the Bridge's small-tests.mjs take them.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { add, change, convert } from "../../cascade-bridge-rs/hosts/node/small-tests.mjs";

const source = readFileSync(new URL("./organization.xml", import.meta.url), "utf8");
const CLINICAL_DOCUMENT = "POCD_MT000040.ClinicalDocument";
const ROLES = [
  {
    line: `${CLINICAL_DOCUMENT}/custodian/assignedCustodian/representedCustodianOrganization`,
    at: "//custodian/assignedCustodian/representedCustodianOrganization",
    root: "2.16.840.1.113883.19.5.99999.3",
    extension: "org-1",
    name: "Meridian Health",
  },
  {
    line: `${CLINICAL_DOCUMENT}/author/assignedAuthor/representedOrganization`,
    at: "//author/assignedAuthor/representedOrganization",
    root: "2.16.840.1.113883.19.5.99999.4",
    extension: "author-org-1",
    name: "Meridian Clinic",
  },
];
const ADDRESS = ["1 Main St", "Suite 2", "Springfield", "IL", "62701", "US"];
const written = (lines) => [lines.join(String.fromCharCode(10))];

for (const { line, at, root, extension, name } of ROLES) {
  const { version, record } = convert(source, { at });
  const converted = (path, value) => convert(change(source, path, value), { at }).version;
  const address = (place, value) => converted(`${at}/addr/${place}`, value)["cascade:organizationAddress"];

  test(`${line}/id/@extension is the org:identifier, with the root as the system`, () => {
    assert.deepEqual(version["org:identifier"], [`${extension}^^urn:oid:${root}`]);
    const rooted = converted(`${at}/id/@extension`, undefined);
    assert.deepEqual(rooted["org:identifier"], [`urn:oid:${root}^^urn:ietf:rfc:3986`]);
  });

  test(`${line}/name is the foaf:name`, () => {
    assert.deepEqual(version["foaf:name"], [name]);
    assert.deepEqual(converted(`${at}/name`, "Renamed")["foaf:name"], ["Renamed"]);
  });

  test(`${line}/addr/streetAddressLine are the first lines of the organizationAddress`, () => {
    assert.deepEqual(version["cascade:organizationAddress"], written(ADDRESS));
    assert.deepEqual(address("streetAddressLine[2]", undefined), written(["1 Main St", ...ADDRESS.slice(2)]));
  });

  test(`${line}/addr/city is a line of the organizationAddress`, () => {
    const peoria = ADDRESS.map((part) => (part === "Springfield" ? "Peoria" : part));
    assert.deepEqual(address("city", "Peoria"), written(peoria));
  });

  test(`${line}/addr/state is a line of the organizationAddress`, () => {
    assert.deepEqual(address("state", undefined), written(ADDRESS.filter((part) => part !== "IL")));
  });

  test(`${line}/addr/postalCode is a line of the organizationAddress`, () => {
    assert.deepEqual(address("postalCode", undefined), written(ADDRESS.filter((part) => part !== "62701")));
  });

  test(`${line}/addr/country is a line of the organizationAddress`, () => {
    assert.deepEqual(address("country", undefined), written(ADDRESS.filter((part) => part !== "US")));
  });
}

// Beyond the list:

test("an organization with an id no identifier maps from is no record", () => {
  const at = ROLES[0].at;
  const odd = change(change(source, `${at}/id/@root`, "not-an-oid"), `${at}/id/@extension`, "x");
  assert.throws(() => convert(odd, { at }), /no record/);
});

test("an organization's second name is not carried", () => {
  const at = ROLES[0].at;
  assert.deepEqual(convert(add(source, at, "<name>Second</name>"), { at }).version["foaf:name"], ["Meridian Health"]);
});

const CUSTODIAN = ROLES[0].at;
const AUTHOR = ROLES[1].at;
const NPI_ROOT = "2.16.840.1.113883.4.6";
const NPI_SYSTEM = "http://hl7.org/fhir/sid/us-npi";
const CUSTODIAN_ID = `${CUSTODIAN}/id`;
const AUTHOR_ID = `${AUTHOR}/id`;
const AUTHOR_PLACE = "/ClinicalDocument/author/assignedAuthor/representedOrganization";
const npiOnly = change(change(source, `${CUSTODIAN_ID}/@root`, NPI_ROOT), `${CUSTODIAN_ID}/@extension`, "1234567893");
const alsoNpi = add(source, CUSTODIAN, `<id root="${NPI_ROOT}" extension="1234567893"/>`);
const custodianAuthor = change(change(source, `${AUTHOR_ID}/@root`, ROLES[0].root), `${AUTHOR_ID}/@extension`, "org-1");
const duplicateOf = (document) => convert(document, { at: CUSTODIAN }).notes[AUTHOR_PLACE];

test("an organization's id with the NPI's root and an extension is an org:identifier of the NPI's system", () => {
  assert.deepEqual(convert(npiOnly, { at: CUSTODIAN }).version["org:identifier"], [`1234567893^^${NPI_SYSTEM}`]);
});

test("an organization whose only id is the NPI's root, with no extension, is no record", () => {
  assert.throws(() => convert(change(npiOnly, `${CUSTODIAN_ID}/@extension`, undefined), { at: CUSTODIAN }), /no record/);
});

test("an organization whose only id is a UUID root is the urn:uuid: IRI in lower case, typed urn:ietf:rfc:3986", () => {
  const uuid = change(change(source, `${CUSTODIAN_ID}/@root`, "5B0E7A0C-1F2D-4E3B-9A8C-7D6E5F4A3B2C"), `${CUSTODIAN_ID}/@extension`, undefined);
  assert.deepEqual(convert(uuid, { at: CUSTODIAN }).version["org:identifier"],
    ["urn:uuid:5b0e7a0c-1f2d-4e3b-9a8c-7d6e5f4a3b2c^^urn:ietf:rfc:3986"]);
});

test("an organization with several ids that map carries each as an org:identifier", () => {
  assert.deepEqual(convert(alsoNpi, { at: CUSTODIAN }).version["org:identifier"],
    [`1234567893^^${NPI_SYSTEM}`, `org-1^^urn:oid:${ROLES[0].root}`]);
});

test("an organization with an NPI among its ids is named by it, whatever its other ids", () => {
  assert.equal(convert(alsoNpi, { at: CUSTODIAN }).record.id, convert(npiOnly, { at: CUSTODIAN }).record.id);
});

test("an organization's id with only a nullFlavor is not carried", () => {
  const flavored = add(change(source, CUSTODIAN_ID, undefined), CUSTODIAN, `<id nullFlavor="NI"/><id root="${ROLES[0].root}" extension="org-1"/>`);
  assert.deepEqual(convert(flavored, { at: CUSTODIAN }).version["org:identifier"], [`org-1^^urn:oid:${ROLES[0].root}`]);
});

test("an author's organization naming the custodian's is one record, made at the custodian's", () => {
  assert.throws(() => convert(custodianAuthor, { at: AUTHOR }), /no record/);
});

test("an author's organization naming the custodian's with a name the record lacks is reported by the identifier", () => {
  assert.deepEqual(duplicateOf(custodianAuthor), { "ccda:duplicateOrganizationNotCarried": `org-1^^urn:oid:${ROLES[0].root}` });
});

test("an author's organization naming the custodian's with nothing the record lacks is not reported", () => {
  assert.equal(duplicateOf(change(custodianAuthor, `${AUTHOR}/name`, "Meridian Health")), undefined);
});
