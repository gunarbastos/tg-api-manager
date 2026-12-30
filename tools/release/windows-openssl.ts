import { execFileSync } from "node:child_process";
import { hash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

export const windowsTarget = "x86_64-pc-windows-msvc";

// Use OpenSSL's Unix makefiles on Linux, but emit MSVC objects against the
// same CRT and Windows SDK as cargo-xwin. No host OpenSSL headers or libraries.
const compiler = `#!/bin/sh
exec clang --target=${windowsTarget} -fms-compatibility -fms-extensions \\
  -D_MD -D_DLL -D_MT -D_CRT_SECURE_NO_WARNINGS -D_CRT_NONSTDC_NO_WARNINGS \\
  -D_WIN32_WINNT=0x0601 -Wno-ignored-attributes -Wno-deprecated-declarations \\
  -Wno-incompatible-pointer-types -Wno-macro-redefined -Wno-unused-command-line-argument \\
  -isystem "$SDK/crt/include" -isystem "$SDK/sdk/include/ucrt" \\
  -isystem "$SDK/sdk/include/um" -isystem "$SDK/sdk/include/shared" "$@"
`;
const configure = [
  "mingw64",
  "--prefix=/OpenSSL",
  "--libdir=lib",
  "no-shared",
  "no-module",
  "no-tests",
  "no-comp",
  "no-zlib",
  "no-zlib-dynamic",
  "no-ssl3",
  "no-md2",
  "no-rc5",
  "no-weak-ssl-ciphers",
  "no-camellia",
  "no-idea",
  "no-seed",
  "no-capieng",
  "no-asm",
];

function lockedSource(root: string, env: NodeJS.ProcessEnv) {
  const desktop = join(root, "apps/desktop/src-tauri");
  const lock = readFileSync(join(desktop, "Cargo.lock"), "utf8");
  const entries = lock
    .split("[[package]]")
    .filter((p) => /^name = "openssl-src"$/m.test(p));
  const entry = entries[0] ?? "";
  const version = /^version = "([\w.+-]+)"$/m.exec(entry)?.[1];
  const checksum = /^checksum = "([a-f0-9]{64})"$/m.exec(entry)?.[1];
  if (entries.length !== 1 || !version || !checksum)
    throw Error(
      "Expected one checksummed openssl-src in the desktop Cargo.lock",
    );
  const name = "openssl-src-" + version;
  const cache = join(
    env.CARGO_HOME || join(homedir(), ".cargo"),
    "registry/cache",
  );
  const find = () =>
    existsSync(cache) &&
    readdirSync(cache)
      .map((dir) => join(cache, dir, name + ".crate"))
      .find(existsSync);
  if (!find()) {
    execFileSync("cargo", ["fetch", "--locked", "--target", windowsTarget], {
      cwd: desktop,
      env,
      stdio: "inherit",
    });
  }
  const file = find();
  if (!file) throw Error("Missing Cargo archive for " + name);
  const archive = readFileSync(file);
  if (hash("sha256", archive) !== checksum)
    throw Error("Cargo.lock checksum mismatch for " + file);
  return { name, checksum, archive };
}

function build(root: string, env: NodeJS.ProcessEnv) {
  if (!env.XWIN_CACHE_DIR)
    throw Error(
      "Set TGAM_WINDOWS_XWIN_CACHE_DIR or XWIN_CACHE_DIR to the licensed xwin cache.",
    );
  const sdk = resolve(env.XWIN_CACHE_DIR, "xwin");
  const { name, checksum, archive } = lockedSource(root, env);
  const tools = ["clang", "llvm-ar", "llvm-ranlib"].map((tool) =>
    execFileSync(tool, ["--version"], { env, encoding: "utf8" }),
  );
  const flags = "-O2";
  const key = hash(
    "sha256",
    JSON.stringify([
      name,
      checksum,
      compiler,
      configure,
      flags,
      tools,
      sdk,
      readFileSync(join(sdk, "DONE"), "utf8"),
    ]),
  );
  const cache = resolve(
    root,
    env.CARGO_TARGET_DIR || ".tgam-private",
    "windows-openssl",
  );
  const dest = join(cache, key);
  if (existsSync(dest)) return dest;
  mkdirSync(cache, { recursive: true, mode: 0o700 });
  const cwd = mkdtempSync(join(cache, "build-"));
  try {
    console.log("Building static " + name + " for " + windowsTarget);
    execFileSync("tar", ["-xz", "--strip-components=2", name + "/openssl"], {
      cwd,
      env,
      input: archive,
    });
    writeFileSync(join(cwd, "tgam-clang"), compiler, { mode: 0o700 });
    const options = {
      cwd,
      stdio: "inherit" as const,
      env: {
        ...env,
        SDK: sdk,
        CC: "./tgam-clang",
        AR: "llvm-ar",
        RANLIB: "llvm-ranlib",
        CFLAGS: flags,
      },
    };
    execFileSync("perl", ["./Configure", ...configure], options);
    execFileSync(
      "make",
      ["-s", "-j" + (env.CARGO_BUILD_JOBS || "6"), "build_libs"],
      options,
    );
    const output = join(cwd, "output");
    mkdirSync(join(output, "lib"), { recursive: true });
    renameSync(join(cwd, "include"), join(output, "include"));
    for (const lib of ["libcrypto", "libssl"])
      renameSync(join(cwd, lib + ".a"), join(output, "lib", lib + ".lib"));
    // Publish only complete builds, including when two builds race.
    try {
      renameSync(output, dest);
    } catch (error) {
      if (!existsSync(dest)) throw error;
    }
    return dest;
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

export function windowsEnv(
  root: string,
  env: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  const windows = { ...env };
  for (const key of [
    "PATH",
    "RUSTUP_HOME",
    "RUSTUP_TOOLCHAIN",
    "XWIN_CACHE_DIR",
  ]) {
    const value = env["TGAM_WINDOWS_" + key];
    if (value) windows[key] = value;
  }
  const dir = build(root, windows);
  return {
    ...windows,
    X86_64_PC_WINDOWS_MSVC_OPENSSL_DIR: dir,
    X86_64_PC_WINDOWS_MSVC_OPENSSL_INCLUDE_DIR: join(dir, "include"),
    X86_64_PC_WINDOWS_MSVC_OPENSSL_LIB_DIR: join(dir, "lib"),
    X86_64_PC_WINDOWS_MSVC_OPENSSL_LIBS: "libssl:libcrypto",
    X86_64_PC_WINDOWS_MSVC_OPENSSL_STATIC: "1",
    X86_64_PC_WINDOWS_MSVC_OPENSSL_NO_VENDOR: "1",
  };
}

export function verifyWindowsImports(file: string, imports: string) {
  const dlls = Array.from(
    imports.matchAll(/^\s*Name: (\S+\.dll)\s*$/gim),
    (match) => match[1],
  );
  if (!dlls.length) throw Error("Missing DLL import table for " + file);
  const dynamic = dlls.find((dll) =>
    /^(?:(?:lib)?(?:ssl|crypto)|openssl|ssleay32|libeay32)/i.test(dll ?? ""),
  );
  if (dynamic)
    throw Error(file + " dynamically imports OpenSSL from " + dynamic);
}
