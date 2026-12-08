#!/bin/sh
# The adapter's whole check. CONVERTER, where set, is a checkout of cascade-bridge-rs's
# crates/convert, to build on in place of the commit Cargo.toml names. Nothing is left behind:
# the next run without it builds on the named commit again.
set -eu
cd "$(dirname "$0")"
LOCKED=--locked
set --
if [ -n "${CONVERTER-}" ]; then
  LOCKED=
  set -- --config "patch.'https://github.com/the-cascade-protocol/cascade-bridge-rs'.cascade-convert.path='$CONVERTER'"
fi
export LOCKED

cargo fmt --all --check
cargo clippy "$@" $LOCKED --all-targets -- -D warnings
cargo test "$@" $LOCKED
sh crates/wasm/build.sh --fast
(cd tests && npm ci --ignore-scripts --no-audit --no-fund)
node --test tests/*.test.mjs
