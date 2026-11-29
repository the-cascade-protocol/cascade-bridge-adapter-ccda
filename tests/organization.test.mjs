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
const OID = `urn:oid:${ROLES[0].root}`;
const NPI_ROOT = "2.16.840.1.113883.4.6";
const NPI_SYSTEM = "http://hl7.org/fhir/sid/us-npi";
const CUSTODIAN_ID = `${CUSTODIAN}/id`;
const AUTHOR_PLACE = "/ClinicalDocument/author/assignedAuthor/representedOrganization";
const UUID = "5B0E7A0C-1F2D-4E3B-9A8C-7D6E5F4A3B2C";
const withId = (document, at, root, extension) =>
  change(change(document, `${at}/id/@root`, root), `${at}/id/@extension`, extension);
const identifiers = (document) => convert(document, { at: CUSTODIAN }).version["org:identifier"];
const npiOnly = withId(source, CUSTODIAN, NPI_ROOT, "1234567893");
const alsoNpi = add(source, CUSTODIAN, `<id root="${NPI_ROOT}" extension="1234567893"/>`);
const custodianAuthor = withId(source, AUTHOR, ROLES[0].root, "org-1");
const duplicateOf = (document) => convert(document, { at: CUSTODIAN }).notes[AUTHOR_PLACE];

test("an organization's id with the NPI's root and an extension is an org:identifier of the NPI's system", () => {
  assert.deepEqual(identifiers(npiOnly), [`1234567893^^${NPI_SYSTEM}`]);
});

test("an organization whose only id is the NPI's root, with no extension, is no record", () => {
  const bare = change(npiOnly, `${CUSTODIAN_ID}/@extension`, undefined);
  assert.throws(() => convert(bare, { at: CUSTODIAN }), /no record/);
});

test("an organization whose only id is a UUID root is its urn:uuid: IRI, typed urn:ietf:rfc:3986", () => {
  const uuid = withId(source, CUSTODIAN, UUID, undefined);
  assert.deepEqual(identifiers(uuid), [`urn:uuid:${UUID.toLowerCase()}^^urn:ietf:rfc:3986`]);
});

test("an organization with several ids that map carries each as an org:identifier", () => {
  assert.deepEqual(identifiers(alsoNpi), [`1234567893^^${NPI_SYSTEM}`, `org-1^^${OID}`]);
});

test("an organization with an NPI among its ids is named by it, whatever its other ids", () => {
  assert.equal(convert(alsoNpi, { at: CUSTODIAN }).record.id, convert(npiOnly, { at: CUSTODIAN }).record.id);
  assert.equal(convert(npiOnly, { at: CUSTODIAN }).record.id, "urn:uuid:b272d9d2-08db-8fd9-9d33-eca1e48c75ba");
});

test("an organization's id with only a nullFlavor is not carried beside one that maps", () => {
  const flavored = add(source, CUSTODIAN, `<id nullFlavor="NI"/>`);
  assert.deepEqual(identifiers(flavored), [`org-1^^${OID}`]);
});

test("an author's organization naming the custodian's is one record, made at the custodian's", () => {
  assert.throws(() => convert(custodianAuthor, { at: AUTHOR }), /no record/);
});

test("an author's organization naming the custodian's with a name the record lacks is reported", () => {
  assert.deepEqual(duplicateOf(custodianAuthor), { "ccda:duplicateOrganizationNotCarried": `org-1^^${OID}` });
});

test("an author's organization naming the custodian's with nothing the record lacks is not reported", () => {
  assert.equal(duplicateOf(change(custodianAuthor, `${AUTHOR}/name`, "Meridian Health")), undefined);
});

test("a second custodian's organization naming the first's with a name the record lacks is reported", () => {
  const second = `<custodian><assignedCustodian><representedCustodianOrganization>
    <id root="${ROLES[0].root}" extension="org-1"/><name>Other Name Hospital</name>
    </representedCustodianOrganization></assignedCustodian></custodian>`;
  const twice = add(source, "/ClinicalDocument", second);
  const place = "/ClinicalDocument/custodian[2]/assignedCustodian/representedCustodianOrganization";
  const reported = convert(twice, { at: CUSTODIAN }).notes[place];
  assert.deepEqual(reported, { "ccda:duplicateOrganizationNotCarried": `org-1^^${OID}` });
});

const SECOND_AUTHOR = (name) => `<author><time value="20250702090000+0000"/><assignedAuthor>
  <id root="${ROLES[1].root}" extension="author-2"/><representedOrganization>
  <id root="${ROLES[1].root}" extension="author-org-1"/><name>${name}</name>
  </representedOrganization></assignedAuthor></author>`;
const SECOND_AUTHOR_PLACE = "/ClinicalDocument/author[2]/assignedAuthor/representedOrganization";
const ADDRESS_LINE = `${AUTHOR}/addr/city`;
const sameName = change(custodianAuthor, `${AUTHOR}/name`, "Meridian Health");

test("an author's organization naming the custodian's with an identifier the record lacks is reported", () => {
  const extra = add(sameName, AUTHOR, `<id root="${ROLES[1].root}" extension="extra"/>`);
  assert.deepEqual(duplicateOf(extra), { "ccda:duplicateOrganizationNotCarried": `org-1^^${OID}` });
});

test("an author's organization naming the custodian's with an address the record lacks is reported", () => {
  const peoria = change(sameName, ADDRESS_LINE, "Peoria");
  assert.deepEqual(duplicateOf(peoria), { "ccda:duplicateOrganizationNotCarried": `org-1^^${OID}` });
});

test("a second author's organization naming the first's with a name the record lacks is reported", () => {
  const twice = add(source, "/ClinicalDocument", SECOND_AUTHOR("Other clinic"));
  const reported = convert(twice, { at: AUTHOR }).notes[SECOND_AUTHOR_PLACE];
  assert.deepEqual(reported, { "ccda:duplicateOrganizationNotCarried": `author-org-1^^urn:oid:${ROLES[1].root}` });
});

const attribution = (document) => convert(document, { at: CUSTODIAN }).document;
const roleOf = ({ associations }, role) => associations.filter((one) => one.role === role).map((one) => one.agent);
const custodied = convert(custodianAuthor, { at: CUSTODIAN });

test("a document whose author's organization is its custodian is attributed to that one organization", () => {
  assert.deepEqual(custodied.document.attributedTo, [custodied.record.id]);
});

test("a document whose author's organization is its custodian names it in the custodian's role", () => {
  assert.deepEqual(roleOf(custodied.document, "cascade:CustodianRole"), [custodied.record.id]);
});

test("a document whose author's organization is its custodian names it in the author's role", () => {
  assert.deepEqual(roleOf(custodied.document, "cascade:AuthorRole"), [custodied.record.id]);
});

test("a document with two organizations is attributed to both, each in its own role", () => {
  const both = attribution(source);
  assert.equal(new Set(both.attributedTo).size, 2);
  assert.notDeepEqual(roleOf(both, "cascade:CustodianRole"), roleOf(both, "cascade:AuthorRole"));
});

test("a document with no author organization is attributed to its custodian alone", () => {
  const custodianOnly = change(source, "/ClinicalDocument/author/assignedAuthor/representedOrganization", undefined);
  assert.deepEqual(attribution(custodianOnly).associations.map((one) => one.role), ["cascade:CustodianRole"]);
});
