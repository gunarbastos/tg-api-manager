import {
  requiredPackages,
  type BundleIndex,
} from "../../../common/api/packages";
import type { Program } from "../../../common/api/scripts";
import type { Client } from "./client";
import { desktop, local, platform, RequestError } from "./platform";

let budget = 64;
export function packageBudget() {
  return budget;
}
export async function trimPackages() {
  if (!desktop) return 0;
  budget = (await local<number | null>("package-budget")) ?? 64;
  return local<number>("package-trim");
}
export async function setPackageBudget(value: number) {
  if (!Number.isInteger(value) || value < 0 || value > 1024)
    throw Error("Expected a package budget between 0 and 1024 MiB.");
  const bytes = await local<number>("package-trim", value);
  budget = value;
  return bytes;
}
async function verify(source: unknown, hash: string) {
  if (typeof source !== "string") return false;
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(source),
  );
  return (
    Array.from(new Uint8Array(digest), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("") === hash
  );
}
export async function syncPackages(
  c: Client,
  program: Program,
  signal: AbortSignal,
) {
  const names = requiredPackages(program);
  if (!names?.length && names !== null) return {};
  // Retry only read-only artifact operations. Target traffic starts once this resolves.
  async function request<T>(body: object) {
    try {
      return await c.call<T>("/packages", body, "POST", signal);
    } catch (e) {
      signal.throwIfAborted();
      if (e instanceof RequestError && e.status > 0 && e.status < 500) throw e;
      return c.call<T>("/packages", body, "POST", signal);
    }
  }
  const { revision, bundles } = await request<{
    revision: string;
    bundles: BundleIndex;
  }>({ action: "pin", names });
  const total = Object.values(bundles).reduce((n, b) => n + b.bytes, 0);
  if (total > 10 * 1048576)
    throw new RequestError(
      400,
      "Required packages exceed the 10 MiB Send budget.",
    );
  const resolved = new Map<string, string>();
  const entries: [string, string][] = [];
  for (const [name, { hash, bytes }] of Object.entries(bundles)) {
    signal.throwIfAborted();
    const cached = resolved.get(hash);
    if (cached !== undefined) {
      entries.push([name, cached]);
      continue;
    }
    const use = desktop && platform.access;
    let source = use
      ? await local<string | null>("package-read", null, "", hash).catch(
          () => null,
        )
      : null;
    if (source === null || !(await verify(source, hash))) {
      source = (
        await request<{ source: string }>({ action: "bundle", revision, name })
      ).source;
      if (!(await verify(source, hash)))
        throw new RequestError(400, "Package integrity check failed: " + name);
      if (use && bytes <= packageBudget() * 1048576)
        await local("package-write", source, "", hash).catch(() => undefined);
    }
    resolved.set(hash, source);
    entries.push([name, source]);
  }
  return Object.fromEntries(entries);
}
