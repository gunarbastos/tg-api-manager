import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { verifyWindowsImports, windowsEnv } from "./release/windows-openssl.ts";

test("Windows builds reject a mismatched Cargo archive before extracting it", (t) => {
  const root = mkdtempSync(join(tmpdir(), "tgam-openssl-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const desktop = join(root, "apps/desktop/src-tauri");
  const cache = join(root, "registry/cache/example");
  mkdirSync(desktop, { recursive: true });
  mkdirSync(cache, { recursive: true });
  writeFileSync(
    join(desktop, "Cargo.lock"),
    `[[package]]
name = "openssl-src"
version = "400.1.0+4.1.0"
checksum = "${"0".repeat(64)}"
`,
  );
  writeFileSync(join(cache, "openssl-src-400.1.0+4.1.0.crate"), "changed");
  assert.throws(
    () =>
      windowsEnv(root, { CARGO_HOME: root, TGAM_WINDOWS_XWIN_CACHE_DIR: root }),
    /Cargo.lock checksum mismatch/,
  );
});

test("Windows executables must have readable imports without OpenSSL DLLs", () => {
  const imports = "Import {\n  Name: CRYPT32.dll\n}\n";
  verifyWindowsImports("tgam.exe", imports);
  assert.throws(
    () => verifyWindowsImports("tgam.exe", ""),
    /Missing DLL import table/,
  );
  for (const dll of [
    "libcrypto-4-x64.dll",
    "LIBSSL-3-X64.DLL",
    "ssleay32.dll",
    "libeay32.dll",
  ]) {
    assert.throws(
      () =>
        verifyWindowsImports(
          "tgam-mcp.exe",
          imports + "Import {\n  Name: " + dll + "\n}",
        ),
      /tgam-mcp.exe dynamically imports OpenSSL/,
    );
  }
});
