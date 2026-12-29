// The gaps the adapter reports under, and the scheme that defines them, vocab/ccda-gaps.ttl: the tables name every gap,
// on a row or under the name a rule reports it by.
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
const reported = new Set(texts("tables/", ".yaml").flatMap((text) => named(text, /\bccda:(\w+)/g)));

test("every gap the tables name is one the scheme defines", () => {
  assert.deepEqual([...reported].filter((gap) => !defined.has(gap)), []);
});

test("every gap the scheme defines is one the tables name", () => {
  assert.deepEqual([...defined].filter((gap) => !reported.has(gap)), []);
});

test("the gap of a planned act's negation cites the vocabulary issue that asks for a term for it", () => {
  const gap = scheme.slice(scheme.indexOf("ccda:plannedActStateNotCarried a"));
  assert.match(gap.slice(0, gap.indexOf("\n\n")), /cascade-vocabulary\/issues\/828/);
});
