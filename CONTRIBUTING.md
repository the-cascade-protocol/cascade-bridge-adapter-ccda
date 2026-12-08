# Contributing to cascade-bridge-adapter-ccda

[`README.md`](README.md) names the parts, and [`CLAUDE.md`](CLAUDE.md) holds the rules a change here follows.

Where [cascade-vocabulary](https://github.com/the-cascade-protocol/cascade-vocabulary) is silent or wrong, the fix is a
pull request there, not a new term here.

Report a security problem privately, by email to contact@cascadeprotocol.org, never in a public issue.

## Run the checks

You need git, Node.js 24 or newer, and Rust through `rustup`; [`rust-toolchain.toml`](rust-toolchain.toml) pins the
Rust version, its components and the WebAssembly target.

```sh
sh adapter.sh check
```

It checks the format and the lints, runs the Rust tests, builds the module into `dist/` and runs the small tests on it, and holds the native program and the module to one graph for one document.
Its first run fetches the release of `wasm-bindgen` that `Cargo.lock` pins and checks it against a checksum, which
needs the network.

The small tests read a C-CDA document with `@xmldom/xmldom` and `xpath`, which the check installs under `tests/`.

To try a change to the converter with the adapter, check
[cascade-bridge-rs](https://github.com/the-cascade-protocol/cascade-bridge-rs) out and name its crate:

```sh
CONVERTER=../cascade-bridge-rs sh adapter.sh check
```

## Small tests

[`tests/`](tests/) holds a file for each kind of record, such as [`tests/allergy.test.mjs`](tests/allergy.test.mjs), with the
document it reads beside it, [`tests/allergy.xml`](tests/allergy.xml). Each test names one field and says in a line or
two what the adapter made of the document at that place. Three more files say what the adapter reads of the whole
document, over [`tests/document.xml`](tests/document.xml): [`tests/document.test.mjs`](tests/document.test.mjs) for the
header, [`tests/section.test.mjs`](tests/section.test.mjs) for a section's note, and
[`tests/reference.test.mjs`](tests/reference.test.mjs) for the references into its text. They run on the module `sh adapter.sh build --fast` builds:

```sh
node --test tests/*.test.mjs
```

`node --test --test-name-pattern=criticality tests/*.test.mjs` runs the tests whose names hold `criticality`.

A test's name starts with the field's place, its template's name and the steps to it
(`CriticalityObservation/value/@code`), and then says what it becomes. `convert` converts a document, `change(xml, xpath, value)` copies it with one place set (or removed, given
`undefined`), and `add(xml, xpath, fragment)` puts a fragment of XML at the end of an element. A place is XPath 1.0 with
the default namespace not written and `sdtc:` and `xsi:` keeping their prefix, as in the test file's `CRITICALITY` place,
`//entry/act/entryRelationship/observation/entryRelationship[observation/templateId/@root='2.16.840.1.113883.10.20.22.4.145']`.

`convert` gives `version`, `record`, `absent` and `notes`. A C-CDA is one source record, so `at` names the
clinical statement to read, and a note's place inside it is relative to it, any other from the document element.
The comments of
[`tests/small-tests.mjs`](tests/small-tests.mjs) say
the rest.

Rules for the tests of the next kind of record:

1. Keep each line under 120 characters: name a value on its own line.
2. Read one note by its place, `notes["value/@code"]`; never compare the whole of `notes`, which a new note breaks.
3. Write the expected value out when getting it from the source takes more than a property read.
4. A test that needs the shared document to have a shape (an order, a count) says so in an assert, or builds the shape with `change`.
5. One `change` call a line, and never more than two nested.
6. Remove each row of a table in turn: every break must fail the tests named for it, and no others.

## What a pull request must pass

`adapter`, which runs `sh adapter.sh check`, and `ready-to-merge`. The job names are required status checks, so do not rename
a job in a pull request.

## A change that spans two repositories

A change that must land here and in the converter is a pair of pull requests, each naming the other in its description
on a line of its own, `Depends-On: <full URL>`. The converter's `compatibility` check then builds this pull request on
its own. Once the converter's is merged, move `cascade-convert` in [`Cargo.toml`](Cargo.toml) and `Cargo.lock` to the
merged commit.

## Licence

Apache-2.0 for the package. HL7's CDA schema is under the 4-clause BSD licence, its notices intact in each file; 
[`SOURCES.md`](SOURCES.md) names each file's source.
