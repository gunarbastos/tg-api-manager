import type { Program } from "./scripts.js";

type Target = "environment" | "all";
export interface PersonalChange {
  key: string;
  environment: string | null;
  revision: number;
  value: string | null;
}
export function personalOverrides(p: Program) {
  const changes = new Map<string, PersonalChange>();
  const saved = p.overrides ?? [];
  const base =
    p.privateKeys ?? p.personal.filter((k) => !saved.some((s) => s.key === k));
  function locate(key: string, scope: Target) {
    if (
      typeof key !== "string" ||
      !key ||
      key.trim() !== key ||
      key.length > 256
    )
      throw Error("Invalid personal key");
    if (!["environment", "all"].includes(scope))
      throw Error("Choose environment or all explicitly");
    const environment =
      scope === "all" ? null : (p.selectedEnvironment ?? p.environment?.id);
    if (environment === undefined) throw Error("Select an environment first");
    const id = JSON.stringify([key, environment]);
    const revision =
      saved.find((row) => row.key === key && row.environment === environment)
        ?.revision ?? 0;
    return { id, environment, revision };
  }
  function has(key: string, scope: Target) {
    const { id, revision } = locate(key, scope);
    return changes.has(id) ? changes.get(id)?.value !== null : revision > 0;
  }
  function write(key: string, value: string | null, scope: Target) {
    const { id, revision, environment } = locate(key, scope);
    if (value === null && !revision) changes.delete(id);
    else changes.set(id, { key, environment, revision, value });
    p.personal = p.personal.filter((k) => k !== key);
    if (
      base.includes(key) ||
      has(key, "all") ||
      ((p.selectedEnvironment ?? p.environment?.id) && has(key, "environment"))
    )
      p.personal.push(key);
  }
  function apply(rows: PersonalChange[] = [], initial: PersonalChange[] = []) {
    for (const row of rows) {
      const scope = row.environment === null ? "all" : "environment";
      const { id, environment, revision } = locate(row.key, scope);
      if (environment !== row.environment || row.revision !== revision)
        throw Error("Nested personal scope changed");
      const current = changes.get(id);
      const before = initial.find(
        (c) => c.key === row.key && c.environment === row.environment,
      );
      if (before?.value === row.value) continue;
      if (current?.value !== before?.value && current?.value !== row.value)
        throw Error("Conflicting personal overrides");
      write(row.key, row.value, scope);
    }
  }
  apply(p.stagedOverrides);
  const api = {
    has,
    set(key: string, value: string, scope: Target) {
      if (typeof value !== "string" || value.length > 65536)
        throw Error("Expected a personal value up to 65536 characters");
      write(key, value, scope);
    },
    delete(key: string, scope: Target) {
      const present = has(key, scope);
      write(key, null, scope);
      return present;
    },
  };
  return {
    api,
    apply,
    output: () =>
      changes.size ? { personalChanges: [...changes.values()] } : {},
  };
}
