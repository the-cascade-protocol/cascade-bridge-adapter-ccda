# Contributing to cascade-bridge-adapter-ccda

[`README.md`](README.md) names the parts, and [`CLAUDE.md`](CLAUDE.md) holds the rules a change here follows.

Where [cascade-vocabulary](https://github.com/the-cascade-protocol/cascade-vocabulary) is silent or wrong, the fix is a
pull request there, not a new term here.

Report a security problem privately, by email to contact@cascadeprotocol.org, never in a public issue.

## Run the checks

You need git, Node.js 24 or newer, and Rust through `rustup`; [`rust-toolchain.toml`](rust-toolchain.toml) pins the
Rust version, its components and the WebAssembly target.

```sh
sh check.sh
```

It checks the format and the lints, runs the Rust tests, builds the module into `dist/` and runs the small tests on it.
Its first run installs `wasm-bindgen-cli` with `cargo install`, which needs the network and is slow.

The small tests read a C-CDA document with `@xmldom/xmldom` and `xpath`, which `check.sh` installs under `tests/`.

To try a change to the converter with the adapter, check
[cascade-bridge-rs](https://github.com/the-cascade-protocol/cascade-bridge-rs) out and name its crate:

```sh
CONVERTER=../cascade-bridge-rs/crates/convert sh check.sh
```

## Small tests

[`tests/`](tests/) holds a file for each kind of record, such as [`tests/allergy.test.mjs`](tests/allergy.test.mjs), with the
document it reads beside it, [`tests/allergy.xml`](tests/allergy.xml). Each test names one field and says in a line or
two what the adapter made of the document at that place. Three more files say what the adapter reads of the whole
document, over [`tests/document.xml`](tests/document.xml): [`tests/document.test.mjs`](tests/document.test.mjs) for the
header, [`tests/section.test.mjs`](tests/section.test.mjs) for a section's note, and
[`tests/reference.test.mjs`](tests/reference.test.mjs) for the references into its text. They run on the module `sh crates/wasm/build.sh --fast` builds:

```sh
node --test
```

`node --test --test-name-pattern=criticality` runs the tests whose names hold `criticality`.

A test's name starts with the field's line of [`vocab/ccda-carried.txt`](vocab/ccda-carried.txt) and then says what it
becomes. `convert` converts a document, `change(xml, xpath, value)` copies it with one place set (or removed, given
`undefined`), and `add(xml, xpath, fragment)` puts a fragment of XML at the end of an element. A place is XPath 1.0 with
the default namespace not written and `sdtc:` and `xsi:` keeping their prefix, as in the test file's `CRITICALITY` place,
`//entry/act/entryRelationship/observation/entryRelationship[observation/templateId/@root='2.16.840.1.113883.10.20.22.4.145']`.

`convert` gives `version`, `record`, `arrival`, `absent` and `notes`. A C-CDA is one source record, so `at` names the
clinical statement to read, and a note's place inside it is relative to it, any other from the document element.
The comments of
[`tests/small-tests.mjs`](tests/small-tests.mjs) say
the rest. The tests run from the adapter's root, from `tests/` or from any other folder.

Rules for the tests of the next kind of record:

1. Keep each line under 120 characters: name a value on its own line.
2. Read one note by its place, `notes["value/@code"]`; never compare the whole of `notes`, which a new note breaks.
3. Write the expected value out when getting it from the source takes more than a property read.
4. A test that needs the shared document to have a shape (an order, a count) says so in an assert, or builds the shape with `change`.
5. One `change` call a line, and never more than two nested.
6. Remove each row of a table in turn: every break must fail the tests named for it, and no others.

## Say what the adapter carries

[`vocab/ccda-carried.txt`](vocab/ccda-carried.txt) lists what the adapter carries.

- **Names.** A template is written once, at the top, as `Name = id`: HL7's name for it (the end of the address of its
  page in the C-CDA implementation guide) and its id. A name stays only if a line is written on it. An element none of
  whose template ids the list names is judged by the lines of its schema type (`POCD_MT000040.Section/...` for any
  section), and is one row only when none of them reaches anything in it. Lines of a schema type are for what every
  element of that type carries; the list has them only for `ClinicalDocument` and `Section`.
- **A new template a mapping reads through** needs its `Name = id` line and a line that reaches it, the holder above it
  (`AllergyConcernAct/entryRelationship`); without the second, its fields count wherever they appear.
- **Steps** take the schema's prefix (`sdtc:deceasedInd`); an attribute is `@name`.
- **The two `*` lines** carry every template's version (`*/templateId/@extension`) and every `xsi:type`
  (`*/@xsi:type`), once, instead of a line for each place.
- **The data-type lines** (`II/@root`, `II/@nullFlavor`, `IVL_TS/@value`, `ED/reference/@value`) apply inside every
  field the list reaches whose declared type is that type. A line is written on a type only where every place the list
  reaches it carries the field. `II/@nullFlavor` is there because every id the adapter reads is read for whether it is
  used.
- **`/**`** is on `POCD_MT000040.Section/text` alone: a section's narrative is carried whole, and its markup attributes
  (`styleCode`, `border`, `width`) are not listed.

## What a pull request must pass

`adapter`, which runs `sh check.sh`, and `ready-to-merge`. The job names are required status checks, so do not rename
a job in a pull request.

## A change that spans two repositories

A change that must land here and in the converter is a pair of pull requests, each naming the other in its description
on a line of its own, `Depends-On: <full URL>`. The converter's `compatibility` check then builds this pull request on
its own. Once the converter's is merged, move `cascade-convert` in [`Cargo.toml`](Cargo.toml) and `Cargo.lock` to the
merged commit.

## Licence

Apache-2.0 for the package. HL7's CDA schema is under the 4-clause BSD licence, its notices intact in each file; 
[`SOURCES.md`](SOURCES.md) names each file's source.
