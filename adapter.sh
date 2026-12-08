#!/bin/sh
# Runs one of the converter's scripts for an adapter on this one:
#
#   sh adapter.sh check                 the whole check
#   sh adapter.sh build [--fast]        the module for JavaScript, into dist/
#   sh adapter.sh pack <adapter.tgz>    the built adapter as a runtime takes it
#
# The scripts are cascade-bridge-rs's adapter/*.sh, at the commit Cargo.toml names, or in
# CONVERTER where it is set to a checkout of that repository.
set -eu
cd "$(dirname "$0")"
script="${1:?usage: sh adapter.sh check | build [--fast] | pack <adapter.tgz>}"
shift
converter="${CONVERTER-}"
if [ -z "$converter" ]; then
  manifest=$(cargo metadata --locked --format-version 1 |
    grep -o '"manifest_path":"[^"]*cascade-bridge-rs-[^"]*Cargo.toml"' | head -n 1 | tr -s '\\' /)
  converter=$(dirname "${manifest#\"manifest_path\":\"}")
fi
exec sh "$converter/adapter/$script.sh" "$@"
