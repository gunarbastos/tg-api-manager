#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
root="$PWD"
cache="$root/.tgam-private/engine"
out="$root/dist/scripts"
mkdir -p "$cache" "$out"
fetch() {
  local name=$1 url=$2 checksum=$3
  if [[ ! -f "$name.tgz" ]]; then
    curl --retry 3 -fsSL "$url" -o "$name.tmp"
    mv "$name.tmp" "$name.tgz"
  fi
  echo "$checksum  $name.tgz" | sha256sum -c -
  mkdir -p "$name"
  tar xzf "$name.tgz" --strip-components=1 -C "$name"
}
if [[ ! -s "$out/engine.wasm" || common/engine/bridge.c -nt "$out/engine.wasm" || $0 -nt "$out/engine.wasm" ]]; then
  cd "$cache"
  fetch js https://codeload.github.com/quickjs-ng/quickjs/tar.gz/refs/tags/v0.18.0 28bcd89aa3683fd2a946537e5ce3f11cc46b5cbf3383c7561aaef3df5ff9f1dd
  fetch sdk https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-35/wasi-sdk-35.0-x86_64-linux.tar.gz 92848e3c1e3ba924d88489232ab916af7e7ff143ae9dd5f0e437ee0ba4e88d72
  sdk/bin/clang -O2 -D_GNU_SOURCE -D_WASI_EMULATED_PROCESS_CLOCKS -D_WASI_EMULATED_SIGNAL \
    -mexec-model=reactor -Ijs js/{dtoa,libregexp,libunicode,quickjs}.c "$root/common/engine/bridge.c" \
    -Wl,-z,stack-size=2097152 -Wl,--max-memory=67108864 -Wl,--strip-all -Wl,--export=malloc \
    -lwasi-emulated-process-clocks -lwasi-emulated-signal -o "$out/engine.wasm"
  cd "$root"
fi
