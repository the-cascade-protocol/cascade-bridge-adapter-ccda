#!/bin/sh
# Builds the adapter for JavaScript into dist/: the module, its JavaScript and its type
# declarations. wasm-bindgen is the version of the wasm-bindgen crate in Cargo.lock: WASM_BINDGEN
# where set, else one installed under the target directory the first time. wasm-opt is WASM_OPT
# or the one on PATH. --fast leaves out link-time optimisation and wasm-opt, for a module the
# tests run and nobody ships.
set -eu
case "${1-}" in
  "") profile=wasm ;;
  --fast) profile=wasm-fast ;;
  *) echo "usage: sh crates/wasm/build.sh [--fast]" >&2; exit 2 ;;
esac
cd "$(dirname "$0")/../.."
target="${CARGO_TARGET_DIR:-target}"
locked="${LOCKED---locked}"
opt="${WASM_OPT:-wasm-opt}"
if [ "$profile" = wasm ]; then
  command -v "$opt" >/dev/null || { echo "build: no $opt" >&2; exit 1; }
fi

cargo build --profile "$profile" $locked -p cascade-adapter-ccda-wasm --target wasm32-unknown-unknown

bindgen="${WASM_BINDGEN-}"
if [ -z "$bindgen" ]; then
  version=$(sed -n '/^name = "wasm-bindgen"$/{n;s/^version = "\(.*\)"$/\1/p;}' Cargo.lock)
  root="$target/wasm-bindgen-$version"
  [ -x "$root/bin/wasm-bindgen" ] || [ -x "$root/bin/wasm-bindgen.exe" ] ||
    cargo install --locked wasm-bindgen-cli --version "=$version" --root "$root"
  bindgen="$root/bin/wasm-bindgen"
fi
dist=dist
mkdir -p "$dist"
"$bindgen" --target web --out-name adapter --out-dir "$dist" \
  "$target/wasm32-unknown-unknown/$profile/cascade_adapter_ccda_wasm.wasm"
[ "$profile" = wasm ] || exit 0
"$opt" -O3 --strip-debug --strip-producers \
  --enable-bulk-memory --enable-nontrapping-float-to-int --enable-sign-ext --enable-mutable-globals \
  --enable-reference-types --enable-multivalue \
  "$dist/adapter_bg.wasm" -o "$dist/adapter_bg.wasm"
