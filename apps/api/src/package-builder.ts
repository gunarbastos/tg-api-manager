import { get } from "node:https";
import { lookup } from "node:dns/promises";
import { allowed, policy, type Policy } from "./execute.js";
import type { Registry } from "../../../common/api/packages.js";
function registry(name: string, registries: Registry[] = []) {
  return registries.find(
    (r) => name === r.scope || name.startsWith(r.scope + "/"),
  );
}
// Registry data and archives are inert inputs. This process has no TGAM
// credentials, database access, writable directory or lifecycle script runner.
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { posix } from "node:path";
import { extract } from "tar-stream";
import { maxSatisfying, valid, satisfies } from "semver";
import { rolldown } from "rolldown";
import {
  validPackageName,
  type PackageManifest,
  type PackageLock,
  type PackageInfo,
  type PackageVersions,
  type RegistryMatch,
} from "../../../common/api/packages.js";

const mib = 1048576;
interface Metadata {
  "dist-tags": { latest: string };
  versions: Record<
    string,
    { dist: { integrity?: string; shasum?: string; tarball: string } }
  >;
}
interface Descriptor {
  main?: string;
  module?: string;
  browser?: string | Record<string, string | boolean>;
  exports?: unknown;
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
}
interface Module {
  descriptor: Descriptor;
  files: Map<string, string>;
  deps: Map<string, string>;
}

async function fetchBytes(
  path: string,
  max: number,
  source?: Registry,
  network: Policy = policy(),
) {
  const base = new URL(
    (source?.url ?? "https://registry.npmjs.org").replace(/\/*$/, "/"),
  );
  const url = new URL(path.startsWith("/") ? "." + path : path, base);
  if (
    url.origin !== base.origin ||
    !url.pathname.startsWith(base.pathname) ||
    url.username ||
    url.password
  )
    throw Error("Unexpected registry artifact URL.");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = await lookup(host, { all: true });
  const ip = addresses[0];
  if (
    !ip ||
    addresses.some(
      (a) =>
        !allowed(a.address, url.hostname + ":" + (url.port || "443"), network),
    )
  )
    throw Error("Registry blocked by outbound policy.");
  const res = await new Promise<import("node:http").IncomingMessage>(
    (resolve, reject) => {
      get(
        url,
        {
          agent: false,
          family: ip.family,
          lookup: (_h, _opts, done) => {
            done(null, ip.address, ip.family);
          },
          signal: AbortSignal.timeout(12000),
          headers: {
            Accept:
              "application/vnd.npm.install-v1+json, application/json;q=0.8",
            ...(source?.token
              ? { Authorization: "Bearer " + source.token }
              : {}),
          },
        },
        resolve,
      ).on("error", reject);
    },
  );
  if (res.statusCode !== 200) {
    res.destroy();
    throw Error("Registry HTTP " + String(res.statusCode));
  }
  let n = 0;
  const buffers: Buffer[] = [];
  for await (const chunk of res as AsyncIterable<Buffer>) {
    n += chunk.length;
    if (n > max)
      throw Error("Registry response exceeds the preparation limit.");
    buffers.push(chunk);
  }
  return Buffer.concat(buffers);
}
async function metadata(
  name: string,
  source?: Registry,
  network?: Policy,
): Promise<Metadata> {
  if (!validPackageName(name)) throw Error("Invalid npm package name.");
  return JSON.parse(
    (
      await fetchBytes(
        "/" + encodeURIComponent(name),
        16 * mib,
        source,
        network,
      )
    ).toString(),
  ) as Metadata;
}

export async function search(
  query: string,
  registries?: Registry[],
): Promise<RegistryMatch[]> {
  if (typeof query !== "string" || !query.trim() || query.length > 214)
    throw Error("Enter a package name.");
  const bytes = await fetchBytes(
    "/-/v1/search?size=20&text=" + encodeURIComponent(query),
    mib,
    registry(query, registries),
  );
  const data = JSON.parse(bytes.toString()) as {
    objects: { package: RegistryMatch }[];
  };
  return data.objects
    .map(({ package: { name, version } }) => ({ name, version }))
    .filter((r) => validPackageName(r.name));
}
export async function versions(
  name: string,
  registries?: Registry[],
): Promise<PackageVersions> {
  const data = await metadata(name, registry(name, registries));
  return {
    latest: data["dist-tags"].latest,
    versions: Object.keys(data.versions).reverse(),
  };
}

export async function unpack(data: Buffer) {
  const bytes = gunzipSync(data, { maxOutputLength: 32 * mib });
  const files = new Map<string, string>();
  const reader = extract();
  reader.end(bytes);
  for await (const entry of reader) {
    const { type, name } = entry.header;
    if (type !== "file" && type !== "directory")
      throw Error("Unsupported npm archive entry.");
    if (type === "directory") continue;
    if (
      !name.startsWith("package/") ||
      name.includes("\\") ||
      name.includes("\0") ||
      posix.normalize(name) !== name
    )
      throw Error("Invalid npm archive path.");
    const path = name.slice(8);
    if (files.has(path)) throw Error("Duplicate archive path.");
    const chunks: Buffer[] = [];
    for await (const chunk of entry) {
      if (!Buffer.isBuffer(chunk)) throw Error("Unexpected archive data.");
      chunks.push(chunk);
    }
    if (/\.(?:mjs|js|cjs|json)$/.test(path))
      files.set(path, Buffer.concat(chunks).toString("utf8"));
  }
  const descriptor = JSON.parse(files.get("package.json") ?? "") as Descriptor;
  return { descriptor, files, size: bytes.length };
}

function entryPath(v: unknown): string | undefined {
  if (typeof v === "string") return v;
  if (v && typeof v === "object") {
    const options = v as Record<string, unknown>;
    for (const key of ["browser", "import", "default", "require"]) {
      const selected = entryPath(options[key]);
      if (selected) return selected;
    }
  }
  return undefined;
}

export async function bundle(name: string, modules: Map<string, Module>) {
  const sources = new Map<
    string,
    { key: string; path: string; source: string }
  >();
  const build = await rolldown({
    input: "entry",
    platform: "browser",
    treeshake: true,
    transform: { define: { "process.env.NODE_ENV": '"production"' } },
    plugins: [
      {
        name: "registry-only",
        resolveId(specifier, from) {
          const source = from ? sources.get(from) : undefined;
          let key = name,
            path = "";
          if (from && !source) throw Error("Unknown importer");
          if (source && specifier.startsWith(".")) {
            key = source.key;
            path = posix.join(posix.dirname(source.path), specifier);
          } else if (source) {
            const base = specifier
              .split("/")
              .slice(0, specifier.startsWith("@") ? 2 : 1)
              .join("/");
            const dep = modules.get(source.key)?.deps.get(base);
            if (!dep)
              throw Error(
                "Unavailable module " + specifier + " in " + source.key,
              );
            key = dep;
            path = specifier.slice(base.length + 1);
          }
          const current = modules.get(key);
          if (!current) throw Error("Unknown npm dependency " + key);
          const d = current.descriptor;
          if (!path) {
            const exports = d.exports as Record<string, unknown> | undefined;
            path =
              entryPath(exports?.["."] ?? exports) ??
              (typeof d.browser === "string"
                ? d.browser
                : (d.module ?? d.main ?? "index.js"));
          }
          path = posix.normalize(path);
          const file = [
            path,
            path + ".js",
            path + ".mjs",
            path + ".cjs",
            path + ".json",
            posix.join(path, "index.js"),
          ].find((candidate) => current.files.has(candidate));
          if (!file)
            throw Error(
              "No compatible browser entry " +
                path +
                " in " +
                key +
                ". Native add-ons and host modules are unsupported.",
            );
          const id = "\0npm/" + key + "/" + file;
          sources.set(id, {
            key,
            path: file,
            source: current.files.get(file) ?? "",
          });
          return id;
        },
        load(id) {
          const file = sources.get(id);
          if (!file) throw Error("Only registry modules are allowed.");
          return {
            code: file.source,
            moduleType: file.path.endsWith(".json") ? "json" : "js",
          };
        },
      },
    ],
    onLog(_level, log) {
      if (log.code === "UNRESOLVED_IMPORT") throw Error(log.message);
    },
  });
  try {
    const built = await build.generate({
      format: "iife",
      name: "TGAM_PACKAGE",
      codeSplitting: false,
      minify: true,
    });
    const out = built.output[0];
    if (out.imports.length || built.output.length !== 1 || !out.exports.length)
      throw Error(
        "Expected one JavaScript bundle with named or default exports.",
      );
    if (Buffer.byteLength(out.code) > 4 * mib)
      throw Error("Package bundle exceeds 4 MiB.");
    return out.code;
  } finally {
    await build.close();
  }
}
export interface BuildInput {
  registries?: Registry[];
  network?: Policy;
  manifest: PackageManifest;
  lock?: PackageLock;
  importing: boolean;
}
export interface Prepared extends PackageInfo {
  artifacts: Record<string, string>;
}
export async function prepare(input: BuildInput): Promise<Prepared> {
  const { manifest, lock: prior, importing } = input;
  if (
    importing &&
    (!prior || typeof prior !== "object" || Array.isArray(prior))
  )
    throw Error("Expected a package lockfile.");
  if (
    Object.is(manifest, null) ||
    typeof manifest !== "object" ||
    Array.isArray(manifest) ||
    Object.keys(manifest).length > 64
  )
    throw Error("Expected up to 64 package names.");
  const lock: PackageLock = {};
  const modules = new Map<string, Module>();
  const cache = new Map<string, Metadata>();
  let expanded = 0;
  let total = 0;
  async function resolve(name: string, range: string, preferred?: string) {
    if (
      !validPackageName(name) ||
      typeof range !== "string" ||
      range.length > 512
    )
      throw Error("Invalid registry dependency.");
    const source = registry(name, input.registries);
    const info =
      cache.get(name) ?? (await metadata(name, source, input.network));
    cache.set(name, info);
    const pinned = preferred?.startsWith(name + "@")
      ? preferred.slice(name.length + 1)
      : null;
    const version =
      pinned && satisfies(pinned, range)
        ? pinned
        : maxSatisfying(Object.keys(info.versions), range);
    const key = name + "@" + String(version);
    if (!version || !Object.hasOwn(info.versions, version))
      throw Error("Unavailable package " + name + "@" + range);
    if (modules.has(key)) return key;
    if (modules.size >= 256) throw Error("More than 256 dependencies.");
    const dist = info.versions[version]?.dist;
    if (!dist) throw Error("Missing registry artifact " + key);
    const bytes = await fetchBytes(
      dist.tarball,
      16 * mib,
      source,
      input.network,
    );
    const integrity =
      "sha512-" + createHash("sha512").update(bytes).digest("base64");
    const previous = prior?.[key];
    if (
      (dist.integrity
        ? dist.integrity !== integrity
        : dist.shasum !== createHash("sha1").update(bytes).digest("hex")) ||
      (previous && previous.integrity !== integrity) ||
      (importing && !previous)
    )
      throw Error("Lockfile or registry integrity mismatch for " + key);
    const { descriptor: d, files, size } = await unpack(bytes);
    expanded += size;
    if (expanded > 96 * mib)
      throw Error("Expanded dependencies exceed 96 MiB.");
    const deps = new Map<string, string>();
    modules.set(key, { descriptor: d, files, deps });
    for (const [dep, required] of Object.entries({
      ...d.peerDependencies,
      ...d.dependencies,
    })) {
      if (d.optionalDependencies && Object.hasOwn(d.optionalDependencies, dep))
        continue;
      const picked = await resolve(dep, required, previous?.dependencies[dep]);
      if (importing && picked !== previous?.dependencies[dep])
        throw Error("Missing locked dependency " + dep);
      deps.set(dep, picked);
    }
    if (
      importing &&
      (previous?.bytes !== bytes.length ||
        Object.keys(previous.dependencies).length !== deps.size)
    )
      throw Error("Lockfile contents do not match " + key);
    lock[key] = {
      integrity,
      dependencies: Object.fromEntries(deps),
      bytes: bytes.length,
    };
    return key;
  }
  const prepared: Prepared = { manifest: {}, lock, bundles: {}, artifacts: {} };
  for (const [name, spec] of Object.entries(manifest)) {
    if (
      !validPackageName(name) ||
      Object.is(spec, null) ||
      typeof spec.version !== "string" ||
      valid(spec.version) !== spec.version ||
      typeof spec.locked !== "boolean"
    )
      throw Error("A package requires a name, exact version and lock setting.");
    const key = await resolve(name, spec.version, name + "@" + spec.version);
    const source = await bundle(key, modules);
    total += Buffer.byteLength(source);
    if (total > 16 * mib) throw Error("Workspace bundles exceed 16 MiB.");
    const hash = createHash("sha256").update(source).digest("hex");
    prepared.manifest[name] = { version: spec.version, locked: spec.locked };
    prepared.bundles[name] = { hash, bytes: Buffer.byteLength(source) };
    prepared.artifacts[hash] = source;
  }
  if (importing && Object.keys(prior ?? {}).length !== modules.size)
    throw Error("Lockfile contains unrelated packages.");
  return prepared;
}
