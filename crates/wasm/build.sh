#!/bin/sh
# Builds the adapter for JavaScript into dist/: the module, its JavaScript and its type
# declarations. wasm-bindgen is the version of the wasm-bindgen crate in Cargo.lock: WASM_BINDGEN
# where set, else one installed under the target directory the first time. wasm-opt is WASM_OPT,
# else the pinned binaryen release, fetched under the target directory. --fast leaves out
# link-time optimisation and wasm-opt, for a module the tests run and nobody ships.
set -eu
case "${1-}" in
  "") profile=wasm ;;
  --fast) profile=wasm-fast ;;
  *) echo "usage: sh crates/wasm/build.sh [--fast]" >&2; exit 2 ;;
esac
cd "$(dirname "$0")/../.."
target="${CARGO_TARGET_DIR:-target}"
locked="${LOCKED---locked}"
opt="${WASM_OPT-}"
binaryen=version_133
if [ "$profile" = wasm ] && [ -z "$opt" ]; then
  exe=
  case "$(uname -s)-$(uname -m)" in
    Linux-x86_64) platform=x86_64-linux
      sha256=2dc9c7813f5375db93d96ead4b78222fcc3e2677bbb832297af4797782a37489 ;;
    Linux-aarch64) platform=aarch64-linux
      sha256=89c07ea56faf38d0fbecf36ca8ec0721756716185f265b568e133d427f299bf8 ;;
    Darwin-x86_64) platform=x86_64-macos
      sha256=13a9b90be775c6389ce3d1f879cb8627bea56708ba8c122983941d53a8199b95 ;;
    Darwin-arm64) platform=arm64-macos
      sha256=ad66da82ac13f163e424b1643f16c6dfcccc98b5966296b43e52d3cab04f84a8 ;;
    MINGW*-x86_64 | MSYS*-x86_64 | CYGWIN*-x86_64) platform=x86_64-windows exe=.exe
      sha256=17a2cbeac6b5693c5fbafab3838d3c65fd9c1eb38b05f5baec6c657e8c84995b ;;
    MINGW*-aarch64 | MSYS*-aarch64 | CYGWIN*-aarch64) platform=arm64-windows exe=.exe
      sha256=492a8e1847a0be1554bb9a7f384227981d60bc013aedc02d8ba1372c3943178c ;;
    *) echo "build: no binaryen release for $(uname -s)-$(uname -m); set WASM_OPT" >&2; exit 1 ;;
  esac
  opt="$target/binaryen-$binaryen/bin/wasm-opt$exe"
  if [ ! -x "$opt" ]; then
    mkdir -p "$target"
    tarball="$target/binaryen-$binaryen-$platform.tar.gz"
    curl -fsSL -o "$tarball"       "https://github.com/WebAssembly/binaryen/releases/download/$binaryen/binaryen-$binaryen-$platform.tar.gz"
    if command -v sha256sum >/dev/null 2>&1; then
      got=$(sha256sum "$tarball" | cut -d' ' -f1)
    else
      got=$(shasum -a 256 "$tarball" | cut -d' ' -f1)
    fi
    if [ "$got" != "$sha256" ]; then
      rm -f "$tarball"
      echo "build: binaryen-$binaryen-$platform.tar.gz has sha256 $got, not $sha256" >&2
      exit 1
    fi
    tar -xzf "$tarball" -C "$target"
    rm -f "$tarball"
  fi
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
