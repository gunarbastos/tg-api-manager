import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, statSync, readdirSync } from "node:fs";
import { join } from "node:path";
export function version(input: string) {
  if (
    !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(?:dev|alpha|beta|rc)\.(0|[1-9]\d*))?$/.test(
      input,
    ) ||
    input.split(/[.-]/).some((x) => Number(x) > 65535)
  )
    throw Error("Use X.Y.Z or X.Y.Z-rc.N (also dev, alpha, beta).");
  return input;
}
export const hash = (file: string) =>
  execFileSync("sha256sum", ["--", file], { encoding: "utf8" }).slice(0, 64);
export function source() {
  const paths = execFileSync(
    "git",
    ["ls-files", "-co", "--exclude-standard", "-z"],
    { encoding: "utf8" },
  )
    .split("\0")
    .filter(
      (f) =>
        f &&
        /^(?:apps\/|tools\/|packaging\/|docs\/|common\/|\.github\/|(?:README|CHANGELOG|CONTRIBUTING)\.md$|LICENSE$|package(?:-lock)?\.json$|tsconfig.*\.json$|\.npmrc$|\.dockerignore$|compose.yaml$|eslint.config.js$)/.test(
          f,
        ),
    )
    .sort();
  const h = createHash("sha256");
  for (const path of paths) {
    if (
      /(^|\/)(?:\.env(?:\.|$)|[^/]+\.(?:key|pem|pfx|p12|sqlite)$)/i.test(path)
    )
      throw Error("Refusing sensitive input " + path);
    h.update(path + "\0");
    h.update(createHash("sha256").update(readFileSync(path)).digest());
  }
  return {
    paths,
    digest: h.digest("hex"),
    revision: execFileSync("git", ["rev-parse", "HEAD"], {
      encoding: "utf8",
    }).trim(),
  };
}
export function files(dir: string): string[] {
  return readdirSync(dir)
    .sort()
    .flatMap((p) =>
      statSync(join(dir, p)).isDirectory()
        ? files(join(dir, p)).map((q) => p + "/" + q)
        : [p],
    );
}
export const required = [
  "check",
  "stack",
  "browser",
  "desktop",
  "mcp",
  "artifacts",
  "installation",
  "recovery",
  "upgrade",
  "oidc",
  "documentation",
  "licensing",
];
export function requiredForVersion(v: string) {
  return version(v).includes("-rc.") ? [...required, "windows"] : required;
}
export type Result =
  "success" | "failed" | "skipped" | "cancelled" | "missing" | "inconclusive";
export function decision(results: Record<string, Result>, tests = required) {
  if (!tests.length) return Object.keys(results).length ? "blocked" : "draft";
  return tests.every((k) => results[k] === "success") &&
    Object.values(results).every((v) => v === "success")
    ? "manual-review"
    : "blocked";
}
