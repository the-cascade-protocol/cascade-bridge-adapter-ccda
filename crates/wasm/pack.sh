#!/bin/sh
# Packs the built adapter as a runtime takes it: the module in dist/ and the files it reads, in
# one folder, adapter/. usage: sh crates/wasm/pack.sh <adapter.tgz>
set -eu
out="${1:?usage: sh crates/wasm/pack.sh <adapter.tgz>}"
cd "$(dirname "$0")/../.."
for made in dist/adapter.js dist/adapter_bg.wasm; do
  [ -f "$made" ] || { echo "pack: no $made; run sh crates/wasm/build.sh" >&2; exit 1; }
done
tar -czf "$out" --transform 's,^,adapter/,'   dist/adapter.js dist/adapter_bg.wasm dist/adapter.d.ts tables vocab schema LICENSE SOURCES.md
