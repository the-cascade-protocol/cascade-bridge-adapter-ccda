#!/bin/sh
# Builds the adapter for JavaScript into dist/, as every adapter does: the module, its JavaScript and its
# type declarations. wasm-bindgen must be the version of the wasm-bindgen crate in Cargo.lock;
# it and wasm-opt are taken from PATH, or from WASM_BINDGEN and WASM_OPT. --fast leaves out
# link-time optimisation and wasm-opt, for a module the tests run and nobody ships.
set -eu
case "${1-}" in
  "") profile=wasm ;;
  --fast) profile=wasm-fast ;;
  *) echo "usage: sh crates/wasm/build.sh [--fast]" >&2; exit 2 ;;
esac
cd "$(dirname "$0")/../.."
target="${CARGO_TARGET_DIR:-target}"
bindgen="${WASM_BINDGEN:-wasm-bindgen}"
opt="${WASM_OPT:-wasm-opt}"
for tool in "$bindgen" "$opt"; do
  command -v "$tool" >/dev/null || { echo "build: no $tool" >&2; exit 1; }
done

cargo build --profile "$profile" --locked -p cascade-adapter-ccda-wasm --target wasm32-unknown-unknown
dist=dist
mkdir -p "$dist"
"$bindgen" --target web --out-name adapter --out-dir "$dist" \
  "$target/wasm32-unknown-unknown/$profile/cascade_adapter_ccda_wasm.wasm"
[ "$profile" = wasm ] || exit 0
"$opt" -O3 --strip-debug --strip-producers \
  --enable-bulk-memory --enable-nontrapping-float-to-int --enable-sign-ext --enable-mutable-globals \
  --enable-reference-types --enable-multivalue \
  "$dist/adapter_bg.wasm" -o "$dist/adapter_bg.wasm"
