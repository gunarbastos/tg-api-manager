import { execFileSync } from "node:child_process";
import {
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  rmSync,
} from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import { unzipSync } from "fflate";
import {
  decision,
  files,
  hash,
  source,
  version,
  requiredForVersion,
  type Result,
} from "./policy.ts";
import { macExecutables } from "./macos.ts";
import { install } from "./acceptance.ts";

const read = (f: string) => readFileSync(f, "utf8");
const [action, ...args] = process.argv.slice(2);
if (
  !action ||
  !["all", "test", "verify", "qa"].includes(action) ||
  args.some(
    (x, i) => i % 2 === 0 && !["--version", "--previous"].includes(x),
  ) ||
  args.length % 2
)
  throw Error("Supply --version X.Y.Z[-dev.N] and --previous earlier.version");
const option = (flag: string) =>
  args.includes(flag) ? version(args[args.indexOf(flag) + 1] ?? "") : undefined;
const v =
  option("--version") ??
  version((JSON.parse(read("package.json")) as { version: string }).version);
const checks = requiredForVersion(v);
const previous = option("--previous");
const dir = resolve("release/" + v),
  report = dir + "/VERIFICATION-REPORT.json";
const cmd = (command: string, args: string[]) =>
  execFileSync(command, args, { encoding: "utf8", maxBuffer: 64000000 });
const log = (command: string, args: string[]) =>
  execFileSync(command, args, { stdio: "inherit" });
const archive = (n: string) => "tgam-server-" + n + "-linux-x86_64.tar.gz";
function inventory(n: string) {
  const d = resolve("release/" + n);
  const expected = read(d + "/SHA256SUMS");
  assert.ok(expected.includes("  " + archive(n) + "\n"));
  const actual = files(d)
    .filter((p) => !["VERIFICATION-REPORT.json", "SHA256SUMS"].includes(p))
    .map((p) => hash(d + "/" + p) + "  " + p + "\n")
    .join("");
  if (expected !== actual)
    throw Error("Incomplete, unexpected or corrupted release assets for " + n);
  return hash(d + "/SHA256SUMS");
}
function artifacts() {
  const digest = inventory(v);
  const snap = source();
  const manifest = JSON.parse(read(dir + "/BUILD-MANIFEST.json")) as {
    version: string;
    revision: string;
    source: string;
  };
  assert.equal(manifest.version, v);
  assert.equal(manifest.revision, snap.revision);
  assert.equal(manifest.source, snap.digest);
  const challenge = Buffer.from(v);
  for (const variant of [
    "macos-universal",
    "windows-x86_64",
    "linux-x86_64",
    "linux-nobara44-x86_64",
    "server",
  ]) {
    const win = variant.startsWith("windows"),
      mac = variant === "macos-universal",
      server = variant === "server";
    const file =
      dir +
      "/" +
      (server
        ? archive(v)
        : "tgam-desktop-" +
          v +
          "-" +
          variant +
          (win || mac ? ".zip" : ".tar.gz"));
    const zip = win || mac ? unzipSync(readFileSync(file)) : null;
    const root = server ? "tgam-server/" : "tgam/";
    const names = zip
      ? Object.keys(zip)
      : cmd("tar", ["-tzf", file]).trim().split("\n");
    assert.ok(
      names.every(
        (p) =>
          p.startsWith(root) && !p.includes("../") && !/(^|\/)\.env$/.test(p),
      ),
    );
    const get = (p: string) =>
      zip
        ? Buffer.from(zip[root + p] ?? [])
        : execFileSync("tar", ["-xOzf", file, root + p], {
            maxBuffer: 64000000,
          });
    for (const lang of ["en-US", "pt-BR", "ja-JP"]) {
      for (const name of [
        "index",
        "installation",
        "maintenance",
        "desktop",
        "mcp",
        "release",
        "licenses",
      ])
        assert.ok(
          get("docs/" + lang + "/" + name + ".html")
            .toString()
            .includes('lang="' + lang + '"'),
        );
      const html = get("docs/" + lang + "/scripting.html").toString();
      assert.ok(
        html.includes('lang="' + lang + '"') &&
          html.includes("guide.js") &&
          html.includes(v) &&
          html.includes('id="language"') &&
          html.includes("hljs-"),
      );
    }
    for (const p of [
      "docs/guide.js",
      "docs/guide.css",
      "licenses/LICENSE",
      "licenses/rust.json",
    ])
      assert.ok(names.includes(root + p), p);
    if (server) {
      assert.equal(get("VERSION").toString().trim(), v);
      for (const p of [
        "images/images.tar",
        "tgam",
        "compose.yaml",
        "database.sh",
      ])
        assert.ok(names.includes(root + p));
    } else {
      const app = "TG API Manager.app/Contents/";
      const ext = win ? ".exe" : "",
        prefix = mac ? app + "MacOS/" : "",
        bin = get(prefix + "tgam" + ext),
        mcp = get(prefix + "tgam-mcp" + ext);
      if (mac) {
        assert.ok(
          get(app + "Info.plist").includes("TG API Manager " + v + "</string>"),
        );
        assert.ok(get(app + "Resources/icon.icns").length);
        assert.ok(
          get(app + "_CodeSignature/CodeResources").includes("MacOS/tgam-mcp"),
        );
      }
      const digest = createHash("sha256").update(mcp).digest("hex");
      for (const executable of mac ? macExecutables(bin) : [bin]) {
        assert.ok(executable.includes(digest), "Unbound companion");
        assert.ok(executable.includes(challenge));
      }
      for (const companion of mac ? macExecutables(mcp) : [mcp])
        assert.ok(companion.includes(challenge));
      if (win)
        for (const bytes of [bin, mcp])
          assert.ok(bytes.includes(Buffer.from(v, "utf16le")));
    }
  }
  const tar = dir + "/tgam-sources-" + v + ".tar";
  assert.ok(existsSync(tar));
  const entries = new Set(cmd("tar", ["-tf", tar]).split("\n"));
  for (const folder of ["debian", "postgres"]) {
    for (const line of read("packaging/" + folder + ".sha256")
      .trim()
      .split("\n"))
      assert.ok(
        entries.has(
          "sources/" + folder + "/" + line.slice(66).replace(/^\.\//, ""),
        ),
      );
  }
  const crates = Object.keys(
    JSON.parse(read(dir + "/SBOM/rust.json")) as Record<string, string>,
  );
  assert.ok(
    crates.length > 200 &&
      crates.every((c) => entries.has("sources/rust/" + c + ".crate")),
  );
  return digest;
}
import { createHash } from "node:crypto";
const lock = resolve(".tgam-private/verify.lock");
mkdirSync(".tgam-private", { recursive: true });
mkdirSync(lock);
process.on("exit", () => {
  rmSync(lock, { recursive: true, force: true });
});
if (action === "all") log("node", ["tools/release/build.ts", "--version", v]);
if (action === "qa") {
  inventory(v);
  console.log(await install(v, undefined, true));
} else if (action === "verify") {
  const result = JSON.parse(read(report)) as {
    results: Record<string, Result>;
    inventory: string;
    version: string;
    previous?: string;
    baseline: string;
  };
  assert.equal(result.version, v);
  assert.equal(result.inventory, artifacts());
  assert.ok(result.previous);
  assert.equal(inventory(result.previous), result.baseline);
  assert.equal(decision(result.results, checks), "manual-review");
  console.log("Evidence matches this local build. Owner review required.");
} else {
  const results: Record<string, Result> = {};
  const started = new Date().toISOString();
  let digest = "",
    baseline = "";
  const save = () => {
    writeFileSync(
      report,
      JSON.stringify(
        {
          started,
          updated: new Date().toISOString(),
          version: v,
          previous,
          baseline,
          inventory: digest,
          results,
          decision: decision(results, checks),
          publication: false,
        },
        null,
        2,
      ) + "\n",
    );
  };
  let current = "artifacts";
  save();
  try {
    digest = artifacts();
    results.artifacts = results.documentation = results.licensing = "success";
    if (previous) baseline = inventory(previous);
    save();
    const env = read(".env");
    assert.ok(
      /^TGAM_ENV=development$/m.test(env) &&
        /^TGAM_FIXTURE=multi-user$/m.test(env) &&
        /^COMPOSE_PROJECT_NAME=tgam-[a-z0-9-]+$/m.test(env),
    );
    for (const name of [
      "COMPOSE_PROJECT_NAME",
      "COMPOSE_FILE",
      "TGAM_TEST_ENV",
    ])
      if (process.env[name])
        throw Error("Unset " + name + " before rehearsing");
    function check(name: string, script: string, patterns: RegExp[]) {
      current = name;
      console.log("Checking", name);
      const output = cmd("npm", ["run", script]);
      writeFileSync(".tgam-private/release-" + name + ".log", output, {
        mode: 0o600,
      });
      if (
        patterns.some((pattern) => !pattern.test(output)) ||
        /ℹ (?:skipped|cancelled|todo|fail) [1-9]|[1-9]\d* ignored;/.test(output)
      )
        throw Error("Missing or incomplete test evidence for " + name);
      results[name] = "success";
      save();
    }
    check("check", "check", [/ℹ pass [1-9]/, /test result: ok\. [1-9]/]);
    current = "stack";
    log("docker", ["compose", "up", "--wait", "--build", "-d"]);
    check("stack", "test:stack", [
      /ℹ pass [1-9]/,
      /TOTP replay/,
      /migration history/,
    ]);
    check("browser", "test:browser", [
      /Draft preserved through reauthentication/,
    ]);
    current = "desktop";
    log("npm", ["run", "desktop:smoke:build"]);
    check("desktop", "desktop:smoke", [/TGAM-smoke-pass/]);
    check("mcp", "test:mcp", [
      /MCP tools/,
      /MCP Observer/,
      /MCP metadata/,
      /MCP original/,
    ]);
    if (checks.includes("windows")) {
      current = "windows";
      const { verifyWindows } = await import("./windows.ts");
      await verifyWindows(v);
      results.windows = "success";
      save();
    }
    current = "installation";
    await install(v);
    results.installation = results.oidc = results.recovery = "success";
    save();
    current = "upgrade";
    if (!previous)
      throw Error(
        "Need --previous with an earlier local server build to verify upgrades.",
      );
    await install(v, previous);
    current = "artifacts";
    assert.equal(baseline, inventory(previous));
    assert.equal(digest, artifacts());
    results.upgrade = "success";
    save();
    console.log("Verification complete. Manual owner review only.");
  } catch (error) {
    results[current] = "failed";
    save();
    throw error;
  }
}
