#!/usr/bin/env bash
# Run only in the staged release source. The SDK stays outside the distribution.
set -euo pipefail
work=$1
version=$2
if [[ -n ${TGAM_MACOS_TOOLS:-} ]]; then
  export PATH="$TGAM_MACOS_TOOLS/tools/bin:$PATH:/usr/lib64/rocm/llvm/bin"
  export RUSTUP_HOME="$TGAM_MACOS_TOOLS/rustup" RUSTUP_TOOLCHAIN=stable-x86_64-unknown-linux-gnu
  export LD_LIBRARY_PATH="$TGAM_MACOS_TOOLS/tools/lib64${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
  export SDKROOT="$TGAM_MACOS_TOOLS/MacOSX.sdk"
fi
[[ -f ${SDKROOT:?Provide SDKROOT or TGAM_MACOS_TOOLS}/usr/lib/libSystem.tbd && ! -e .env ]]
for tool in clang ld64.lld llvm-lipo llvm-ar llvm-objdump rcodesign; do command -v "$tool" >/dev/null; done
export MACOSX_DEPLOYMENT_TARGET=13.0 TGAM_DESKTOP_BUILD=1
# Public self-hosted archives have no associated domains or signing identity.
unset TGAM_MACOS_AUTOFILL_URL APPLE_SIGNING_IDENTITY APPLE_CERTIFICATE APPLE_CERTIFICATE_PASSWORD
export CC_aarch64_apple_darwin=clang CC_x86_64_apple_darwin=clang
export AR_aarch64_apple_darwin=llvm-ar AR_x86_64_apple_darwin=llvm-ar
export CARGO_TARGET_AARCH64_APPLE_DARWIN_LINKER=clang CARGO_TARGET_X86_64_APPLE_DARWIN_LINKER=clang
export CARGO_TARGET_AARCH64_APPLE_DARWIN_RUSTFLAGS="-C link-arg=--target=arm64-apple-macos13.0 -C link-arg=-fuse-ld=lld"
export CARGO_TARGET_X86_64_APPLE_DARWIN_RUSTFLAGS="-C link-arg=--target=x86_64-apple-macos13.0 -C link-arg=-fuse-ld=lld"
app="$work/macos-universal/tgam/TG API Manager.app"
bin="$app/Contents/MacOS"
mkdir -p "$bin" "$app/Contents/Resources"
cp apps/desktop/src-tauri/icons/icon.icns "$app/Contents/Resources/"
# Use the numeric part for Apple's bundle version. Both executables and
# the version string below retain the complete TGAM prerelease identifier.
sed -e "s/@VERSION@/$version/g" -e "s/@CORE@/${version%%-*}/g" \
  packaging/Info.plist > "$app/Contents/Info.plist"
universal() {
  llvm-lipo -create "$CARGO_TARGET_DIR"/{aarch64,x86_64}-apple-darwin/release/"$1" -output "$bin/$1"
  chmod 755 "$bin/$1"
}
sign() {
  rcodesign sign -C /dev/null --timestamp-url none "$1"
}
cargo build --manifest-path apps/desktop/src-tauri/Cargo.toml --locked --release --bin tgam-mcp \
  --target aarch64-apple-darwin --target x86_64-apple-darwin
universal tgam-mcp
# rcodesign rewrites the linker signature on the first pass. Normalize it
# before binding both clients to the exact bytes shipped in the signed app.
sign "$bin/tgam-mcp"
sign "$bin/tgam-mcp"
TGAM_MCP_SHA256=$(sha256sum "$bin/tgam-mcp" | cut -d' ' -f1)
export TGAM_MCP_SHA256
for arch in aarch64 x86_64; do
  (cd apps/desktop && node ../../node_modules/@tauri-apps/cli/tauri.js build \
    --no-bundle --ci --target "$arch-apple-darwin" \
    --config '{"bundle":{"macOS":{"minimumSystemVersion":"13.0"}}}' -- --locked)
done
universal tgam
sign "$app"
echo "$TGAM_MCP_SHA256  $bin/tgam-mcp" | sha256sum -c -
for name in tgam tgam-mcp; do
  file="$bin/$name"
  llvm-lipo "$file" -verify_arch arm64 x86_64
  test -x "$file"
  rcodesign print-signature-info -C /dev/null "$file" > "$work/$name-signature.txt"
  [[ $(grep -c 'flags: CodeSignatureFlags(ADHOC)' "$work/$name-signature.txt") == 2 ]]
  for arch in arm64 x86_64; do
    llvm-objdump --macho --arch="$arch" --dylibs-used "$file" | tail -n +2 > "$work/out/SBOM/macos-$arch-$name.libs"
  done
done
