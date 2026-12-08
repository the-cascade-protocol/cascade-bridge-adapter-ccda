#!/bin/sh
# Builds the adapter for JavaScript into dist/: the module, its JavaScript and its type
# declarations. wasm-bindgen is WASM_BINDGEN where set, else the release of the version of the
# wasm-bindgen crate in Cargo.lock. wasm-opt is WASM_OPT, else the pinned binaryen release. Each
# release is fetched under the target directory the first time and held to its checksum. --fast
# leaves out link-time optimisation and wasm-opt, for a module the tests run and nobody ships.
set -eu
case "${1-}" in
  "") profile=wasm ;;
  --fast) profile=wasm-fast ;;
  *) echo "usage: sh crates/wasm/build.sh [--fast]" >&2; exit 2 ;;
esac
cd "$(dirname "$0")/../.."
target="${CARGO_TARGET_DIR:-target}"
locked="${LOCKED---locked}"

# fetched <url> <sha256>: the release at the address, unpacked under the target directory.
fetched() {
  mkdir -p "$target"
  tarball="$target/${1##*/}"
  curl -fsSL -o "$tarball" "$1"
  if command -v sha256sum >/dev/null 2>&1; then
    got=$(sha256sum "$tarball" | cut -d' ' -f1)
  else
    got=$(shasum -a 256 "$tarball" | cut -d' ' -f1)
  fi
  if [ "$got" != "$2" ]; then
    rm -f "$tarball"
    echo "build: ${1##*/} has sha256 $got, not $2" >&2
    exit 1
  fi
  tar -xzf "$tarball" -C "$target"
  rm -f "$tarball"
}

exe=
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) platform=x86_64-linux triple=x86_64-unknown-linux-musl
    opt_sha256=2dc9c7813f5375db93d96ead4b78222fcc3e2677bbb832297af4797782a37489
    bindgen_sha256=b51f0208fdff83515a787bd8ab9ac5865ed84dabb66d0c709957bb59793c645f ;;
  Linux-aarch64) platform=aarch64-linux triple=aarch64-unknown-linux-musl
    opt_sha256=89c07ea56faf38d0fbecf36ca8ec0721756716185f265b568e133d427f299bf8
    bindgen_sha256=079731dd1bc7798c1efa4f08fcc45130827cbcc9ff60a0b4c6047d64fc6fd25c ;;
  Darwin-x86_64) platform=x86_64-macos triple=x86_64-apple-darwin
    opt_sha256=13a9b90be775c6389ce3d1f879cb8627bea56708ba8c122983941d53a8199b95
    bindgen_sha256=59d9af11d0a61b8019898d555de31153c3a50e7f1797e9849fb38589d16add43 ;;
  Darwin-arm64) platform=arm64-macos triple=aarch64-apple-darwin
    opt_sha256=ad66da82ac13f163e424b1643f16c6dfcccc98b5966296b43e52d3cab04f84a8
    bindgen_sha256=67ba17f260977725c0b541b516dbb5153538140f079a900329fb6077661b47ab ;;
  MINGW*-x86_64 | MSYS*-x86_64 | CYGWIN*-x86_64) platform=x86_64-windows triple=x86_64-pc-windows-msvc exe=.exe
    opt_sha256=17a2cbeac6b5693c5fbafab3838d3c65fd9c1eb38b05f5baec6c657e8c84995b
    bindgen_sha256=8fd8e2165da16b21ee3f5efd19e7f97d8d27cb7832f54edaef4b18e830283ec0 ;;
  *) platform= ;;
esac

bindgen="${WASM_BINDGEN-}"
if [ -z "$bindgen" ]; then
  [ -n "$platform" ] || { echo "build: no wasm-bindgen release for $(uname -s)-$(uname -m); set WASM_BINDGEN" >&2; exit 1; }
  # The checksums above are of this version's releases.
  version=0.2.128
  wanted=$(sed -n '/^name = "wasm-bindgen"$/{n;s/^version = "\(.*\)"$/\1/p;}' Cargo.lock)
  if [ "$wanted" != "$version" ]; then
    echo "build: Cargo.lock has wasm-bindgen $wanted and this script's checksums are of $version; update them, or set WASM_BINDGEN" >&2
    exit 1
  fi
  bindgen="$target/wasm-bindgen-$version-$triple/wasm-bindgen$exe"
  [ -x "$bindgen" ] ||
    fetched "https://github.com/wasm-bindgen/wasm-bindgen/releases/download/$version/wasm-bindgen-$version-$triple.tar.gz" "$bindgen_sha256"
fi

opt="${WASM_OPT-}"
if [ "$profile" = wasm ] && [ -z "$opt" ]; then
  [ -n "$platform" ] || { echo "build: no binaryen release for $(uname -s)-$(uname -m); set WASM_OPT" >&2; exit 1; }
  binaryen=version_133
  opt="$target/binaryen-$binaryen/bin/wasm-opt$exe"
  [ -x "$opt" ] ||
    fetched "https://github.com/WebAssembly/binaryen/releases/download/$binaryen/binaryen-$binaryen-$platform.tar.gz" "$opt_sha256"
fi

# CONVERTER, where set, is a checkout of the converter to build on, as in check.sh.
set --
if [ -n "${CONVERTER-}" ]; then
  set -- --config "patch.'https://github.com/the-cascade-protocol/cascade-bridge-rs'.cascade-convert.path='$CONVERTER'"
fi
cargo build "$@" --profile "$profile" $locked -p cascade-adapter-ccda-wasm --target wasm32-unknown-unknown

dist=dist
mkdir -p "$dist"
"$bindgen" --target web --out-name adapter --out-dir "$dist" \
  "$target/wasm32-unknown-unknown/$profile/cascade_adapter_ccda_wasm.wasm"
[ "$profile" = wasm ] || exit 0
"$opt" -O3 --strip-debug --strip-producers \
  --enable-bulk-memory --enable-nontrapping-float-to-int --enable-sign-ext --enable-mutable-globals \
  --enable-reference-types --enable-multivalue \
  "$dist/adapter_bg.wasm" -o "$dist/adapter_bg.wasm"
