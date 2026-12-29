export interface Registry {
  scope: string;
  url: string;
  token?: string;
}
export interface RegistryList {
  sources: Registry[];
  global: boolean;
  workspace: boolean;
}
import { parse } from "acorn";
import { scriptChain, type Program } from "./scripts.js";

export interface PackageSpec {
  version: string;
  locked: boolean;
}
export type PackageManifest = Record<string, PackageSpec>;
export interface LockedPackage {
  integrity: string;
  dependencies: Record<string, string>;
  bytes: number;
}
export type PackageLock = Record<string, LockedPackage>;
export interface PackageFile {
  manifest: PackageManifest;
  lock: PackageLock;
}
export interface BundleDescriptor {
  hash: string;
  bytes: number;
}
export type BundleIndex = Record<string, BundleDescriptor>;
export interface PackageInfo extends PackageFile {
  bundles: BundleIndex;
}
export interface PackageState extends PackageInfo {
  revision: string;
  revisions: string[];
  usedBy: Record<string, string[]>;
}
export interface PackagePreview extends PackageInfo {
  token: string;
}
export interface RegistryMatch {
  name: string;
  version: string;
}
export interface PackageVersions {
  versions: string[];
  latest: string;
}
export type PackageRequest =
  | {
      action: "registries";
      source?: Registry;
      global?: boolean;
      remove?: boolean;
    }
  | { action: "search"; query: string }
  | { action: "versions"; name: string }
  | { action: "list" }
  | { action: "pin"; names: string[] | null }
  | { action: "bundle"; revision: string; name: string }
  | {
      action: "preview";
      revision: string;
      manifest: PackageManifest;
      lock?: PackageLock;
    }
  | { action: "activate"; revision: string; token: string }
  | { action: "restore"; revision: string; source: string };

export function validPackageName(name: unknown): name is string {
  return (
    typeof name === "string" &&
    name.length <= 214 &&
    /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(name)
  );
}

interface Call {
  name: string | null;
  library: boolean;
  scope?: string;
}
function literal(expression: unknown): string | null {
  if (!expression || typeof expression !== "object") return null;
  if ("value" in expression && typeof expression.value === "string")
    return expression.value;
  if (
    "quasis" in expression &&
    Array.isArray(expression.quasis) &&
    expression.quasis.length === 1
  ) {
    const head = expression.quasis[0] as { value: { cooked: string | null } };
    return head.value.cooked;
  }
  return null;
}
// Parse without executing the source. Only static calls can be narrowed to
// individual packages. A dynamic package selector requires the entire manifest.
export function packageCalls(code: string) {
  const calls: Call[] = [];
  const walk = (value: unknown) => {
    if (!value || typeof value !== "object") return;
    const node = value as Record<string, unknown>;
    if (node.type === "CallExpression" && Array.isArray(node.arguments)) {
      const target = node.callee as {
        type: string;
        object?: { name?: string };
        property?: { name?: string };
        computed?: boolean;
      };
      if (
        target.type === "MemberExpression" &&
        target.object?.name === "tgam"
      ) {
        const method = target.computed
          ? literal(target.property)
          : target.property?.name;
        if (method === "package" || method === "library") {
          const scope = literal(node.arguments[1]);
          calls.push({
            name: literal(node.arguments[0]),
            library: method === "library",
            ...(scope ? { scope } : {}),
          });
        }
      }
    }
    for (const child of Object.values(node)) walk(child);
  };
  if (!code.includes("tgam")) return calls;
  try {
    walk(
      parse(code, {
        ecmaVersion: "latest",
        allowReturnOutsideFunction: true,
        allowAwaitOutsideFunction: true,
      }),
    );
  } catch {
    /* The script editor and guest handle syntax errors. */
  }
  return calls;
}
export function requiredPackages(p: Program) {
  const chain = [...p.parents, p.item];
  const names = new Set<string>();
  const visited = new Set<string>();
  let dynamic = false;
  const pending = (["pre", "post"] as const).flatMap((phase) =>
    scriptChain(chain, phase)
      .filter((s) => s.active)
      .map((s) => s.code),
  );
  for (const source of pending) {
    if (visited.has(source)) continue;
    visited.add(source);
    for (const call of packageCalls(source)) {
      if (!call.library) {
        if (call.name === null) dynamic = true;
        else names.add(call.name);
      } else
        for (const scope of p.parents.slice().reverse()) {
          if (
            call.scope &&
            call.scope !== scope.id &&
            call.scope !== scope.kind
          )
            continue;
          const matches =
            scope.settings.libraries?.filter(
              (lib) => !call.name || lib.name === call.name,
            ) ?? [];
          for (const lib of matches) pending.push(lib.code);
          if (matches.length && call.name) break;
        }
    }
  }
  return dynamic ? null : [...names];
}
