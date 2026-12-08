#!/bin/sh
# The adapter's whole check. CONVERTER, where set, is a checkout of cascade-bridge-rs's
# crates/convert, to build on in place of the commit Cargo.lock names.
set -eu
cd "$(dirname "$0")"
LOCKED=--locked
if [ -n "${CONVERTER-}" ]; then
  LOCKED=
  mkdir -p .cargo
  printf '[patch."https://github.com/the-cascade-protocol/cascade-bridge-rs"]\ncascade-convert = { path = "%s" }\n' \
    "$CONVERTER" > .cargo/config.toml
fi
export LOCKED

cargo fmt --all --check
cargo clippy $LOCKED --all-targets -- -D warnings
cargo test $LOCKED
sh crates/wasm/build.sh --fast
(cd tests && npm ci --ignore-scripts --no-audit --no-fund)
node --test
