#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
# The development web image copies this asset from its Rust stage.
if [[ "${TGAM_XSD_PREBUILT:-}" = 1 ]]; then
  test -s apps/web/public/xsd.wasm
  exit
fi
crate=common/engine/browser
RUSTFLAGS="-C link-arg=--max-memory=134217728" cargo build --locked --manifest-path "$crate/Cargo.toml" --target wasm32-unknown-unknown --release
mkdir -p apps/web/public
cp "${CARGO_TARGET_DIR:-$crate/target}/wasm32-unknown-unknown/release/tgam_xsd.wasm" apps/web/public/xsd.wasm
