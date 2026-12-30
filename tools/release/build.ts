import { execFileSync } from "node:child_process";
import {
  cpSync as copy,
  existsSync as exists,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync as write,
  rmSync,
  renameSync,
} from "node:fs";
import { resolve, dirname, basename } from "node:path";
import { zipSync } from "fflate";
import { version, hash, source, files } from "./policy.ts";
const path = (p: string) => resolve(p);
const read = (p: string) => readFileSync(p, "utf8");
const mkdir = (p: string) => {
  mkdirSync(p, { recursive: true });
};
const cp = (src: string, dst: string) => {
  mkdir(dirname(dst));
  copy(src, dst, { recursive: true });
};
const json = (p: string, v: unknown) => {
  write(p, JSON.stringify(v, null, 2) + "\n");
};
function run(
  cmd: string,
  args: string[],
  cwd = process.cwd(),
  env: NodeJS.ProcessEnv = {},
) {
  execFileSync(cmd, args, {
    cwd,
    stdio: "inherit",
    env: { ...process.env, ...env },
  });
}
function get(cmd: string, args: string[], cwd = process.cwd()) {
  return execFileSync(cmd, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: cmd === "objdump" ? 128000000 : 32000000,
  }).trim();
}
const docker = (...args: string[]) => {
  run("docker", args);
};
const flags = process.argv.slice(2);
if (flags.length && (flags.length !== 2 || flags[0] !== "--version"))
  throw Error("Use --version X.Y.Z[-dev.N]");
const v = version(
  flags[0] === "--version"
    ? (flags[1] ?? "")
    : (JSON.parse(read("package.json")) as { version: string }).version,
);
const root = path(".tgam-private"),
  src = root + "/release-stage",
  work = root + "/assembly",
  out = work + "/out",
  dest = path("release/" + v);
if (exists(dest)) throw Error("Release exists. Move it aside explicitly.");
if (
  !/^ID=nobara$/m.test(read("/etc/os-release")) ||
  !/^VERSION_ID=44$/m.test(read("/etc/os-release"))
)
  throw Error(
    "The complete four-artifact build requires the Nobara 44 release host.",
  );
mkdir(root);
const lock = root + "/build.lock";
mkdirSync(lock);
process.on("exit", () => {
  rmSync(lock, { recursive: true, force: true });
});
const snapshot = source(),
  id = snapshot.digest.slice(0, 12),
  tag = "tgam-local-" + id;
const winEnv: NodeJS.ProcessEnv = {};
for (const key of [
  "PATH",
  "RUSTUP_HOME",
  "RUSTUP_TOOLCHAIN",
  "XWIN_CACHE_DIR",
]) {
  const value = process.env["TGAM_WINDOWS_" + key];
  if (value) winEnv[key] = value;
}
if (
  !execFileSync("cargo", ["xwin", "--version"], {
    encoding: "utf8",
    env: { ...process.env, ...winEnv },
  }).includes("0.25.0")
)
  throw Error("Expected cargo-xwin 0.25.0");
if (!winEnv.XWIN_CACHE_DIR && !process.env.XWIN_CACHE_DIR)
  throw Error("Provide XWIN_CACHE_DIR with the licensed SDK cache.");
for (const folder of [work, src])
  rmSync(folder, { recursive: true, force: true });
mkdir(out);
mkdir(root + "/linux-cache");
mkdir("release");
for (const f of snapshot.paths) cp(f, src + "/" + f);
function set(p: string, original: string, replacement: string) {
  const file = src + "/" + p,
    s = read(file);
  if (!s.includes(original)) throw Error("Version drift in " + p);
  write(file, s.replace(original, replacement));
}
const base = (JSON.parse(read("package.json")) as { version: string }).version;
for (const p of [
  "package.json",
  "package-lock.json",
  "package-lock.json",
  "apps/desktop/src-tauri/tauri.conf.json",
])
  set(p, '"version": "' + base + '"', '"version": "' + v + '"');
for (const [p, n] of [
  ["Cargo.toml", 'name = "tgam"'],
  ["Cargo.lock", 'name = "tgam"'],
] as const)
  set(
    "apps/desktop/src-tauri/" + p,
    n + '\nversion = "' + base + '"',
    n + '\nversion = "' + v + '"',
  );
function stamp(variant: string) {
  write(
    src + "/common/api/version.ts",
    "export const build=" +
      JSON.stringify({ version: v, revision: snapshot.revision, variant }) +
      ";\n",
  );
}
for (const f of ["engine/sdk.tgz", "engine/js.tgz", "swagger.tgz"])
  if (exists(root + "/" + f)) cp(root + "/" + f, src + "/.tgam-private/" + f);
run("npm", ["ci", "--no-audit", "--no-fund"], src);
stamp("server");
run("npm", ["run", "scripts:bundle"], src);
run("npm", ["run", "build:api"], src);
// The installation chooses its prefix at runtime. Workers resolve against
// the entry module, independently of the document's <base> element.
run("npm", ["run", "build:web"], src, { TGAM_WEB_PREFIX: "./" });
const licenses = work + "/licenses";
mkdir(licenses);
mkdir(out + "/SBOM");
for (const f of [
  "LICENSE",
  "common/engine/NOTICES.txt",
  "tools/schemas/LICENSE",
  "apps/web/public/editor-licenses.txt",
  "apps/web/public/swagger/LICENSE",
  "apps/web/public/swagger/NOTICE",
  "apps/web/public/swagger/wsdl-LICENSE.txt",
  "apps/web/public/swagger/swagger-ui-bundle.js.LICENSE.txt",
])
  cp(src + "/" + f, licenses + "/" + f);
const npm = (
  JSON.parse(read("package-lock.json")) as {
    packages: Record<
      string,
      { version: string; license: string; dev?: boolean; integrity?: string }
    >;
  }
).packages;
json(
  out + "/SBOM/npm.json",
  Object.entries(npm)
    .filter(([p, a]) => p && !a.dev)
    .map(([p, a]) => ({
      path: p,
      version: a.version,
      license: a.license,
      integrity: a.integrity,
    })),
);
for (const [p, a] of Object.entries(npm)) {
  if (!p || a.dev) continue;
  if (!exists(src + "/" + p)) throw Error("Missing runtime dependency " + p);
  for (const f of readdirSync(src + "/" + p).filter((f) =>
    /^(licen[sc]e|notice|copying|copyright)/i.test(f),
  ))
    cp(src + "/" + p + "/" + f, licenses + "/" + p + "/" + f);
}
for (const [n, p] of [
  ["desktop", "apps/desktop/src-tauri"],
  ["engine", "common/engine"],
] as const)
  cp(src + "/" + p + "/Cargo.lock", out + "/SBOM/" + n + ".lock");
const builder = tag + "-builder";
docker("build", "-t", builder, "-f", "packaging/linux.Dockerfile", "packaging");
function linux(cmd: string) {
  docker(
    "run",
    "--rm",
    "--user",
    get("id", ["-u"]) + ":" + get("id", ["-g"]),
    "-v",
    root + "/linux-cache:/cache:Z",
    "-v",
    src + ":/src:Z",
    "-e",
    "HOME=/cache",
    "-e",
    "CARGO_HOME=/cache/cargo",
    "-e",
    "CARGO_BUILD_JOBS=12",
    builder,
    "sh",
    "-ec",
    cmd,
  );
}
linux(
  "CARGO_TARGET_DIR=/cache/worker cargo build --locked --release --manifest-path common/engine/Cargo.toml",
);
const context = work + "/image";
mkdir(context);
for (const f of [
  "package.json",
  "package-lock.json",
  ".npmrc",
  "dist/api",
  "dist/web",
])
  cp(src + "/" + f, context + "/" + f);
const api = context + "/dist/api/apps/api/src/";
for (const name of readdirSync(api))
  if (
    /^(tests|seed\.|fixture\.|server\.|desktop-echo\.|echo\.|oauth-fixture\.|[a-z]+-lab\.)/.test(
      name,
    )
  )
    rmSync(api + name, { recursive: true });
cp(root + "/linux-cache/worker/release/tgam-script", context + "/tgam-script");
const app = tag + "-app:" + v,
  postgres = tag + "-postgres:19.0";
docker("build", "-f", "packaging/Dockerfile", "-t", app, context);
const pg =
  "postgres@sha256:6ce69b5c941d3b4216a299a612b9b823547ac47e947190e5541ea4be9ff9dab7";
try {
  get("docker", ["image", "inspect", pg]);
} catch {
  docker("pull", pg);
}
docker("tag", pg, postgres);
const imageIds = [app, postgres].map((name) => ({
  name,
  sha256: get("docker", ["image", "inspect", name, "--format", "{{.Id}}"]),
}));
for (const name of [app, postgres])
  write(
    out + "/SBOM/" + (name === app ? "app" : "postgres") + ".tsv",
    get("docker", [
      "run",
      "--rm",
      "--network",
      "none",
      name,
      "dpkg-query",
      "-W",
      "-f=\${Package}\\t\${Version}\\t\${source:Package}\\t\${source:Version}\\n",
    ]) + "\n",
  );
import { notices } from "./notices.ts";
notices({ root, out, licenses, src, app, postgres, v });
function archive(folder: string, name: string, zip = false) {
  if (zip) {
    const entries: Record<string, Uint8Array> = {};
    for (const f of files(folder))
      entries[basename(folder) + "/" + f] = readFileSync(folder + "/" + f);
    write(out + "/" + name + ".zip", zipSync(entries));
  } else
    run("tar", [
      "--sort=name",
      "--mtime=@0",
      "--owner=0",
      "--group=0",
      "--numeric-owner",
      "-czf",
      out + "/" + name + ".tar.gz",
      "-C",
      dirname(folder),
      basename(folder),
    ]);
}
const server = work + "/tgam-server";
mkdir(server + "/images");
for (const f of ["tgam", "database.sh"]) cp("packaging/" + f, server + "/" + f);
write(
  server + "/compose.yaml",
  read("packaging/compose.yaml")
    .replace("TGAM_APPLICATION_IMAGE", app)
    .replace("TGAM_POSTGRES_IMAGE", postgres),
);
write(server + "/IMAGE", app + "\n");
write(server + "/VERSION", v + "\n");
cp(src + "/dist/web/docs", server + "/docs");
cp("packaging/config.example", server + "/docs/config.example");
cp(licenses, server + "/licenses");
cp(out + "/SBOM", server + "/SBOM");
docker("save", "-o", server + "/images/images.tar", app, postgres);
write(
  server + "/images/SHA256SUMS",
  hash(server + "/images/images.tar") + "  images/images.tar\n",
);
archive(server, "tgam-server-" + v + "-linux-x86_64");
const target = "x86_64-pc-windows-msvc";
for (const variant of [
  "linux-x86_64",
  "linux-nobara44-x86_64",
  "windows-x86_64",
]) {
  stamp(variant);
  const windows = variant.startsWith("windows"),
    generic = variant === "linux-x86_64";
  const dir = generic
    ? root + "/linux-cache/desktop"
    : root + (windows ? "/win-target" : "/native-target");
  if (generic)
    linux(
      "TGAM_RELEASE=1 CARGO_TARGET_DIR=/cache/desktop node tools/tauri.mjs build --no-bundle",
    );
  else
    run(
      "node",
      [
        "tools/tauri.mjs",
        "build",
        "--no-bundle",
        ...(windows ? ["--runner", "cargo-xwin", "--target", target] : []),
      ],
      src,
      {
        ...(windows ? {} : { RUSTFLAGS: "-C target-cpu=native" }),
        TGAM_RELEASE: "1",
        CARGO_TARGET_DIR: dir,
        CARGO_BUILD_JOBS: "12",
      },
    );
  const folder = work + "/" + variant + "/tgam";
  mkdir(folder);
  for (const bin of ["tgam", "tgam-mcp"]) {
    const name = bin + (windows ? ".exe" : ""),
      file = folder + "/" + name;
    cp(
      dir +
        "/" +
        (windows ? target + "/" : "") +
        "release/" +
        name +
        (bin === "tgam-mcp" ? ".bound" : ""),
      file,
    );
    if (windows) {
      const headers = get("objdump", ["-p", file]);
      if (!headers.includes("pei-x86-64") || !headers.includes("Windows GUI"))
        throw Error("Invalid Windows executable");
      write(
        out + "/SBOM/" + name + ".imports",
        headers
          .split("\n")
          .filter((s) => s.includes("DLL Name:"))
          .join("\n") + "\n",
      );
    } else {
      const libs = get("ldd", [file]);
      if (libs.includes("not found")) throw Error(libs);
      if (get(file, ["--version"]) !== name + " " + v)
        throw Error("Incorrect version for " + name);
      if (
        generic &&
        [...get("readelf", ["-V", file]).matchAll(/GLIBC_2\.(\d+)/g)].some(
          (m) => Number(m[1]) > 36,
        )
      )
        throw Error("Incompatible glibc");
      write(
        out + "/SBOM/" + variant + "-" + name + ".libs",
        libs.replaceAll(file, name).replace(/ \(0x[0-9a-f]+\)/g, "") + "\n",
      );
    }
  }
  cp(src + "/dist/web/docs", folder + "/docs");
  cp(licenses, folder + "/licenses");
  cp("apps/desktop/src-tauri/icons/128x128.png", folder + "/tgam.png");
  write(
    folder + "/README.txt",
    "TG API Manager " +
      v +
      " • " +
      variant +
      "\nOpen docs/desktop.html for prerequisites and setup. Keep both executables together.\nConsulte docs/pt-BR/desktop.html para instalar. Mantenha os dois executáveis juntos.\nインストール手順は docs/ja-JP/desktop.html を参照してください。両方の実行ファイルを同じフォルダーに置いてください。\n",
  );
  archive(folder, "tgam-desktop-" + v + "-" + variant, windows);
}
// Use the system zip utility to preserve executable modes inside the .app.
stamp("macos-universal");
run("bash", ["tools/release/macos.sh", work, v], src, {
  CARGO_TARGET_DIR: root + "/mac-target",
});
const mac = work + "/macos-universal/tgam";
cp(src + "/dist/web/docs", mac + "/docs");
cp(licenses, mac + "/licenses");
write(
  mac + "/README.txt",
  "TG API Manager " +
    v +
    " • macOS 13+ (Apple Silicon and Intel)\nAd hoc signed, not notarized. See docs/desktop.html. Keep the .app intact.\nAssinatura ad hoc, sem notarização. Consulte docs/pt-BR/desktop.html. Mantenha o .app intacto.\nアドホック署名済み、公証なし。docs/ja-JP/desktop.html を参照してください。.app の内容を変更しないでください。\n",
);
run(
  "zip",
  ["-qr", out + "/tgam-desktop-" + v + "-macos-universal.zip", "tgam"],
  dirname(mac),
);
if (source().digest !== snapshot.digest)
  throw Error("Source changed during assembly. Rebuild.");
cp("CHANGELOG.md", out + "/RELEASE-NOTES.md");
for (const lang of ["pt-BR", "ja-JP"])
  cp("docs/release-" + lang + ".md", out + "/RELEASE-NOTES-" + lang + ".md");
json(out + "/BUILD-MANIFEST.json", {
  version: v,
  revision: snapshot.revision,
  source: snapshot.digest,
  images: imageIds,
  node: process.version,
  npm: get("npm", ["-v"]),
  rust: get("rustc", ["-V"]),
  cargo: get("cargo", ["-V"]),
  compiler: get("cc", ["--version"]).split("\n")[0],
  cpu: get("lscpu", [])
    .split("\n")
    .find((s) => s.startsWith("Model name:")),
  builder: get("docker", ["image", "inspect", builder, "--format", "{{.Id}}"]),
  dirty: !!get("git", ["status", "--porcelain"]),
});
write(
  out + "/SHA256SUMS",
  files(out)
    .map((p) => hash(out + "/" + p) + "  " + p + "\n")
    .join(""),
);
renameSync(out, dest);
console.log("Local assembly complete. Verification pending.", dest);
