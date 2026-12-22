import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { resolve } from "node:path";
import {
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  existsSync,
  cpSync,
} from "node:fs";
import { hash } from "./policy.ts";
export function notices({
  root,
  out,
  src,
  licenses,
  app,
  postgres,
  v,
}: Record<
  "root" | "out" | "src" | "licenses" | "app" | "postgres" | "v",
  string
>) {
  const data = root + "/assembly/sources";
  mkdirSync(data + "/rust", { recursive: true });
  const read = (p: string) => readFileSync(p, "utf8");
  const checksums = new Map<string, string>();
  for (const file of ["desktop", "engine"]) {
    for (const entry of read(out + "/SBOM/" + file + ".lock").split(
      "[[package]]",
    )) {
      const field = (s: string) =>
        entry.match(new RegExp("^" + s + ' = "([^"]+)"', "m"))?.[1] ?? "";
      if (field("checksum"))
        checksums.set(
          field("name") + "-" + field("version"),
          field("checksum"),
        );
    }
  }
  const cargo = process.env.CARGO_HOME ?? homedir() + "/.cargo";
  const crates = new Map<string, string>();
  for (const target of [
    "x86_64-unknown-linux-gnu",
    "x86_64-pc-windows-msvc",
    "aarch64-apple-darwin",
    "x86_64-apple-darwin",
  ]) {
    const list = execFileSync(
      "cargo",
      [
        "tree",
        "--locked",
        "--manifest-path",
        src + "/apps/desktop/src-tauri/Cargo.toml",
        "--target",
        target,
        "--prefix",
        "none",
        "--format",
        "{p}|{l}",
      ],
      { encoding: "utf8" },
    );
    for (const line of list.split("\n")) {
      const item = /^([\w-]+) v([^ ]+?)\|(.+?)(?: \(\*\))?$/.exec(line);
      if (!item) continue;
      const id = String(item[1]) + "-" + String(item[2]);
      if (crates.has(id)) continue;
      const dir =
        cargo + "/registry/src/index.crates.io-1949cf8c6b5b557f/" + id;
      const archive =
        dir.replace("/registry/src/", "/registry/cache/") + ".crate";
      if (hash(archive) !== checksums.get(id))
        throw Error("Unverified crate " + id);
      cpSync(archive, data + "/rust/" + id + ".crate");
      mkdirSync(licenses + "/rust/" + id, { recursive: true });
      for (const f of readdirSync(dir))
        if (/^(license|licence|notice|copying|copyright|Cargo.toml$)/i.test(f))
          cpSync(dir + "/" + f, licenses + "/rust/" + id + "/" + f, {
            recursive: true,
          });
      crates.set(id, String(item[3]));
    }
  }
  // Some packages include their terms in README or in the parent repository.
  const mit = read(src + "/LICENSE").slice(
    read(src + "/LICENSE").indexOf("Permission is hereby granted"),
  );
  function includeMIT(folder: string, attribution: string) {
    mkdirSync(licenses + "/" + folder, { recursive: true });
    writeFileSync(
      licenses + "/" + folder + "/LICENSE-MIT",
      "MIT License\n\n" + attribution + "\n\n" + mit,
    );
  }
  for (const name of ["pg-types", "pgpass"]) {
    const dir = "/node_modules/" + name;
    const text = read(src + dir + "/README.md")
      .split(/^## license\s*$/im)[1]
      ?.trim();
    if (!text?.includes("Permission is hereby granted"))
      throw Error("Review license for " + name);
    mkdirSync(licenses + dir, { recursive: true });
    writeFileSync(licenses + dir + "/LICENSE", text + "\n");
  }
  includeMIT(
    "node_modules/abstract-logging",
    "Copyright © 2026 James Sumners <james.sumners@gmail.com>\nhttps://jsumners.mit-license.org/",
  );
  const qr = read(src + "/node_modules/qrcode-generator/dist/qrcode.js")
    .split("\n")
    .slice(0, 14)
    .join("\n");
  if (!qr.includes("Copyright (c) 2009 Kazuhiko Arase"))
    throw Error("Review QR generator notice");
  includeMIT("node_modules/qrcode-generator", qr);
  for (const { path } of JSON.parse(read(out + "/SBOM/npm.json")) as {
    path: string;
  }[]) {
    if (
      !readdirSync(licenses + "/" + path).some((f) =>
        /^(licen[sc]e|notice|copying|copyright)/i.test(f),
      )
    )
      throw Error("Missing npm notice " + path);
  }
  // Upstream revisions from the locked crates' .cargo_vcs_info.json.
  // OpenByteDev/dlopen2 cc80e4a0a90d499b677fdf7743699b4b3a43a989
  includeMIT(
    "rust/dlopen2-0.8.2",
    "Copyright (c) 2017 Szymon Wieloch\nCopyright (C) 2019 Ahmed Masud <ahmed.masud@saf.ai>\nCopyright (C) 2022 OpenByte <development.openbyte@gmail.com>",
  );
  // madsmtm/objc2 LICENSE.md is in the repository root, outside these crates.
  // All four pinned upstream revisions include the same MIT licensing notice.
  for (const id of [
    "block2-0.6.2",
    "objc2-0.6.5",
    "objc2-encode-4.1.0",
    "objc2-foundation-0.3.2",
  ]) {
    if (!crates.has(id)) throw Error("Review macOS licenses for " + id);
    includeMIT(
      "rust/" + id,
      "Mads Marquart and the objc2 contributors\nhttps://github.com/madsmtm/objc2/blob/d7d2fa23ceaa5e6096c923b081040e5d81b3b9df/LICENSE.md",
    );
  }
  // wravery/webview2-rs edc2caf886175ccaebe86078c9cfe1ae2a187328
  for (const name of ["webview2-com", "webview2-com-sys"])
    includeMIT("rust/" + name + "-0.39.1", "Copyright (c) 2021 Bill Avery");
  const rust = licenses + "/rust/";
  cpSync(
    rust + "alloc-no-stdlib-3.0.0/LICENSE",
    rust + "alloc-stdlib-0.3.0/LICENSE",
  );
  cpSync(rust + "cssparser-0.38.0/LICENSE", rust + "selectors-0.41.0/LICENSE");
  for (const [id, license] of crates) {
    if (readdirSync(rust + id).length > 1) continue;
    if (!license.includes("Apache-2.0"))
      throw Error("Missing crate notice " + id);
    cpSync(
      rust + "aes-gcm-0.11.1/LICENSE-APACHE",
      rust + id + "/LICENSE-APACHE",
    );
  }
  if (crates.size < 200) throw Error("Incomplete Rust inventory");
  writeFileSync(
    licenses + "/rust.json",
    JSON.stringify(Object.fromEntries([...crates].sort()), null, 2) + "\n",
  );
  cpSync(licenses + "/rust.json", out + "/SBOM/rust.json");
  for (const [folder, manifest, image] of [
    ["sources", "debian", app],
    ["pgsources", "postgres", postgres],
  ] as const) {
    const cache = root + "/" + folder;
    mkdirSync(cache, { recursive: true });
    const file = resolve("packaging/" + manifest + ".sha256");
    if (!existsSync(cache + "/SHA256SUMS")) {
      execFileSync(
        "docker",
        [
          "run",
          "--rm",
          "-u",
          "0",
          "-v",
          cache + ":/out:Z",
          "-v",
          out + "/SBOM:/input:ro,Z",
          "-v",
          resolve("tools/release/sources.sh") + ":/sources:ro,Z",
          image,
          "sh",
          "/sources",
          manifest,
        ],
        { stdio: "inherit" },
      );
    }
    execFileSync("sha256sum", ["--strict", "-c", file], { cwd: cache });
    for (const line of read(file).trim().split("\n")) {
      const name = line.slice(66);
      cpSync(cache + "/" + name, data + "/" + manifest + "/" + name);
    }
    cpSync(file, data + "/" + manifest + "/SHA256SUMS");
  }
  cpSync(src + "/.tgam-private/engine/js.tgz", data + "/quickjs-ng.tgz");
  cpSync("packaging/NOTICES.txt", licenses + "/NOTICES.txt");
  cpSync("packaging/NOTICES.txt", data + "/NOTICES.txt");
  execFileSync("tar", [
    "--sort=name",
    "--mtime=@0",
    "--owner=0",
    "--group=0",
    "--numeric-owner",
    "-cf",
    out + "/tgam-sources-" + v + ".tar",
    "-C",
    root + "/assembly",
    "sources",
  ]);
}
