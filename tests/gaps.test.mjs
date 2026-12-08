// The gaps the adapter reports under, and the scheme that defines them, vocab/ccda-gaps.ttl: a rule names a gap
// with `gap!` and a table row with `gap:`.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

const root = new URL("../", import.meta.url);
const texts = (folder, ending) =>
  readdirSync(new URL(folder, root))
    .filter((name) => name.endsWith(ending))
    .map((name) => readFileSync(new URL(`${folder}${name}`, root), "utf8"));
const named = (text, pattern) => [...text.matchAll(pattern)].map(([, name]) => name);

const scheme = readFileSync(new URL("vocab/ccda-gaps.ttl", root), "utf8");
const defined = new Set(named(scheme, /^ccda:(\w+) a skos:Concept ;$/gm));
const byRules = texts("crates/adapter/src/", ".rs").flatMap((text) => named(text, /\bgap!\(\s*"(\w+)"\s*\)/g));
const byRows = texts("tables/", ".yaml").flatMap((text) => named(text, /\bgap: ccda:(\w+)/g));
const reported = new Set([...byRules, ...byRows]);

test("every gap a rule or a table row names is one the scheme defines", () => {
  assert.deepEqual([...reported].filter((gap) => !defined.has(gap)), []);
});

test("every gap the scheme defines is one a rule or a table row names", () => {
  assert.deepEqual([...defined].filter((gap) => !reported.has(gap)), []);
});
