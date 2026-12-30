import { field, newItem, type Library } from "../../../../common/api/rest";
import type {
  Snapshot,
  Unit,
  PortableOverride,
} from "../../../../common/api/interchange";
import { matchItems, plan, type Decisions } from "../../../../common/api/merge";
import type { Batch } from "./data";
import { references } from "./vault";

export type Edit = {
  secure?: boolean;
  value?: string;
  source?: "existing" | "incoming" | "clear";
  target?: string;
  name?: string;
  enabled?: boolean;
};
export type Edits = Map<string, Edit>;
export const idFor = (id: string, key: string) => JSON.stringify([id, key]);
export interface Need {
  key: string;
  secure: boolean;
  explicit: boolean;
  ordinary: boolean;
  uses: Set<string>;
  writers: Set<string>;
  environments: Set<string>;
  scopes: Set<string>;
}
export function variableReview(
  batch: Batch,
  s: Snapshot,
  choices: Decisions,
  edits: Edits,
  destination = "",
) {
  const units = structuredClone(batch.items);
  const byId = new Map(units.map((u) => [u.id, u]));
  const existing = new Map(s.items.map((u) => [u.id, u]));
  const { linked } = matchItems(s, batch, choices, destination);
  const local = (u: Unit) =>
    choices[u.id]?.mode === "copy" || u.personal
      ? undefined
      : existing.get(
          linked.get(u.id) ??
            (attached.has(u.id) || u.settings.model ? u.id : ""),
        );
  const tree = new Map<string, Unit[]>();
  for (const u of units) {
    const parent = choices[u.id]?.environmentParent;
    if (u.kind === "environment" && parent !== undefined) u.parent = parent;
    const chain = [u];
    let current = u;
    while (current.parent && chain.length < 34) {
      const parent = byId.get(current.parent);
      if (!parent || chain.includes(parent)) break;
      chain.push(parent);
      current = parent;
    }
    const root = chain.find((x) => x.kind === "collection");
    if (root) {
      const group = tree.get(root.id) ?? [];
      group.push(u);
      tree.set(root.id, group);
    }
  }
  const groups = [];
  const attached = new Set<string>();
  const created = new Map<string, string>();
  const suggested = new Map<string, boolean>();
  for (const [rootId, group] of tree) {
    const root = byId.get(rootId);
    if (!root) continue;
    const localRoot = local(root);
    const localModels = localRoot
      ? s.items.filter(
          (u) => u.kind === "environment" && u.parent === localRoot.id,
        )
      : [];
    const previous = localModels.find((u) => u.settings.model);
    const modelId = "model:" + rootId;
    const imported = group.find(
      (u) =>
        u.settings.model && u.kind === "environment" && u.parent === rootId,
    );
    const create = !!imported || (edits.get(modelId)?.enabled ?? true);
    const model: Unit = imported ?? {
      ...newItem("environment", rootId, previous?.name ?? "Model"),
      position: group.length,
      id: previous?.id ?? modelId,
    };
    model.settings.model = true;
    if (!imported && previous) {
      model.settings = structuredClone(previous.settings);
      model.position = previous.position;
      model.description = previous.description;
    }
    const needs = new Map<string, Need>();
    function need(key: string) {
      let n = needs.get(key);
      if (!n) {
        n = {
          key,
          secure: false,
          explicit: false,
          ordinary: false,
          uses: new Set(),
          writers: new Set(),
          environments: new Set(),
          scopes: new Set(),
        };
        needs.set(key, n);
      }
      return n;
    }
    const envs = group.filter(
      (u) => u.kind === "environment" && !u.personal && u !== model,
    );
    const localEnvs = localModels.filter(
      (e) => !e.settings.model && !envs.some((u) => local(u)?.id === e.id),
    );
    const scopes = group.filter(
      (u) =>
        u.kind === "collection" || u.kind === "folder" || u.kind === "request",
    );
    for (const u of group) {
      if (u === model || u.personal || choices[u.id]?.mode === "skip") continue;
      if (u.kind === "environment")
        for (const v of u.settings.variables) {
          const n = need(v.key);
          n.secure ||= !!v.secure;
          n.environments.add(u.name);
        }
      const chain: Unit[] = [];
      let p: Unit | undefined = u;
      while (p && chain.length < 34) {
        chain.push(p);
        p = p.parent ? byId.get(p.parent) : undefined;
      }
      // Scan executable templates only. Do not manufacture definitions from documentation.
      const execution = [
        u.request,
        u.settings.headers,
        u.settings.variables.filter((v) => !v.secure),
        u.settings.auth,
        u.settings.scripts,
        u.oauth,
      ];
      for (const match of JSON.stringify(execution).matchAll(
        /\{\{([^{}]+)\}\}/g,
      )) {
        const raw = match[1]?.trim() ?? "";
        const explicit = raw.startsWith("vault?:");
        const key = explicit ? raw.slice(7) : raw;
        if (!key || key.startsWith("$") || key.length > 256) continue;
        const defined = chain.some((p) =>
          p.settings.variables.some((v) => v.key === key && v.enabled),
        );
        if (defined && !explicit) continue;
        const n = need(key);
        n.explicit ||= explicit;
        n.ordinary ||= !explicit;
        n.secure ||= explicit;
        n.uses.add(u.name);
        for (const scope of chain) n.scopes.add(scope.id);
      }
      for (const hook of Object.values(u.settings.scripts ?? {})) {
        for (const match of hook.code.matchAll(
          /\b(?:tgam|pm|rq)\.environment\.(set|setSecure|secure)\(\s*["']([^"']+)["']/g,
        )) {
          if (!match[2]) continue;
          const n = need(match[2]);
          n.writers.add(u.name);
          n.secure ||= match[1] !== "set";
        }
      }
    }
    const rows = [];
    for (const n of needs.values()) {
      const id = idFor("need:" + modelId, n.key),
        edit = edits.get(id);
      const key = edit?.name?.trim() || n.key;
      // A prior review may have supplied the missing declaration on a saved
      // request or ancestor. Do not turn it into a deletion on repeat import.
      const priorScope =
        !n.environments.size && !n.writers.size && !edit?.target
          ? [...n.scopes]
              .map((scopeId) => byId.get(scopeId))
              .find(
                (scope) =>
                  scope &&
                  scopes.includes(scope) &&
                  linked.has(scope.id) &&
                  !scope.settings.variables.some((v) => v.key === key) &&
                  local(scope)?.settings.variables.some(
                    (v) => v.key === key && (!n.explicit || v.secure),
                  ),
              )
          : undefined;
      const prior =
        priorScope &&
        local(priorScope)?.settings.variables.find((v) => v.key === key);
      const target = edit?.target ?? priorScope?.id ?? "model";
      const secure = n.explicit || (edit?.secure ?? prior?.secure ?? n.secure);
      let to =
        target === "model"
          ? create
            ? model
            : undefined
          : [...envs, ...scopes].find((u) => u.id === target);
      const localEnv = localEnvs.find((e) => target === "existing:" + e.id);
      if (localEnv) {
        to = byId.get(localEnv.id);
        if (!to) {
          to = structuredClone(localEnv);
          to.parent = rootId;
          units.push(to);
          byId.set(to.id, to);
          attached.add(to.id);
        }
      }
      if (
        n.explicit &&
        n.ordinary &&
        key !== n.key &&
        create &&
        !model.settings.variables.some((v) => v.key === n.key)
      )
        model.settings.variables.push(field(n.key));
      if (to) suggested.set(idFor(to.id, key), secure);
      if (to && !to.settings.variables.some((v) => v.key === key)) {
        created.set(idFor(to.id, key), id);
        to.settings.variables.push({
          ...(prior ?? field(key, edit?.value ?? "")),
          ...(secure ? { secure: true } : {}),
        });
      }
      rows.push({ id, n, key, target, secure });
    }
    const mapping = new Map(rows.map((row) => [row.n.key, row]));
    for (const u of group) {
      if (u.personal) continue;
      const mapped = references(u, (name, raw) => {
        const explicit = name.startsWith("vault?:");
        const key = explicit ? name.slice(7) : name;
        const choice = mapping.get(key);
        if (!choice || choice.target === "unresolved") return raw;
        if (!explicit)
          return !choice.n.explicit && choice.key !== key
            ? "{{" + choice.key + "}}"
            : raw;
        if (choice.target.startsWith("pin:"))
          return "{{vault#" + choice.target.slice(4) + ":" + key + "}}";
        if (
          !create &&
          choice.target === "model" &&
          !envs.some((e) =>
            e.settings.variables.some((v) => v.secure && v.key === key),
          )
        )
          return raw;
        return "{{vault:" + choice.key + "}}";
      });
      Object.assign(u, mapped);
    }
    if (!imported && create && choices[rootId]?.mode !== "skip")
      units.push(model);
    groups.push({
      root,
      rows,
      scopes,
      envs,
      localModels,
      localEnvs,
      modelId,
      model,
      create,
      imported,
    });
  }
  // Environment-only imports can resolve a local Secure declaration,
  // but never bind an external definition by name.
  const grouped = new Set([...tree.values()].flat());
  for (const unit of units) {
    if (unit.kind !== "environment" || unit.personal || grouped.has(unit))
      continue;
    const secure = new Set(
      unit.settings.variables
        .filter((v) => v.secure && v.enabled)
        .map((v) => v.key),
    );
    for (const row of unit.settings.variables) {
      if (row.secure) continue;
      row.value = row.value.replace(
        /\{\{vault\?:([^{}]+)\}\}/g,
        (raw: string, key: string) =>
          secure.has(key) ? "{{vault:" + key + "}}" : raw,
      );
    }
  }
  const definitions = [];
  for (const unit of units) {
    const prior = local(unit);
    for (const row of unit.settings.variables) {
      const id = idFor(unit.id, row.key),
        edit = edits.get(id);
      const old = prior?.settings.variables.find((v) => v.key === row.key);
      const generated =
        !!unit.settings.model && !batch.items.some((u) => u.id === unit.id);
      const conflict = !!old && (!!row.secure || !!old.secure || generated);
      const creator = created.get(id);
      const secure =
        edit?.secure ??
        (creator ? edits.get(creator)?.secure : undefined) ??
        (conflict ? !!old.secure : !!row.secure);
      const source = edit?.source ?? (conflict ? "existing" : "incoming");
      const incoming = edit?.value ?? row.value;
      const value =
        source === "existing"
          ? (old?.value ?? "")
          : source === "clear"
            ? ""
            : incoming;
      definitions.push({
        id,
        unit,
        row: { ...row },
        old,
        prior,
        secure,
        source,
        incoming,
        conflict,
        createdBy: creator,
        different:
          conflict && !!old.secure !== (suggested.get(id) ?? !!row.secure),
      });
      if (secure) row.secure = true;
      else {
        delete row.secure;
        delete row.destinationList;
        delete row.familiar;
        delete row.vaultSource;
        if (row.valueType === "secret") row.valueType = "default";
      }
      delete row.secureId;
      delete row.hasValue;
      if (secure && old?.secureId) {
        row.secureId = old.secureId;
        row.hasValue = old.hasValue ?? false;
      }
      row.value = secure ? "" : value;
      if (secure) delete row.raw;
    }
  }
  return { groups, definitions, units, attached };
}

export function importPlan(
  batch: Batch,
  s: Snapshot,
  choices: Decisions,
  edits: Edits,
  assigned: Map<string, string>,
  destination: string,
  personal: Library["personal"],
  review: ReturnType<typeof variableReview>,
) {
  const shared = review.units.filter((u) => !u.personal);
  const modelChoices = { ...choices };
  for (const id of review.attached)
    modelChoices[id] = { mode: "replace", ...choices[id] };
  for (const g of review.groups)
    if (!g.imported && choices[g.root.id]?.mode === "copy")
      modelChoices[g.model.id] = { mode: "copy" };
    else if (!g.imported && g.model.settings.model && localModel(g.model)) {
      modelChoices[g.model.id] = { mode: "replace", ...choices[g.model.id] };
    }
  function localModel(m: Unit) {
    return s.items.some((u) => u.settings.model && u.id === m.id);
  }
  const result = plan(
    s,
    { ...batch, items: shared },
    modelChoices,
    assigned,
    true,
    destination,
  );
  const { output, rows } = result;
  const mapped = new Map(
    rows.filter((r) => r.status !== "Skipped").map((r) => [r.uid, r.item.id]),
  );
  for (const d of review.definitions) {
    if (d.unit.personal || (!d.secure && !d.old?.secure)) continue;
    const row = rows.find((r) => r.uid === d.unit.id);
    if (!row || row.status === "Skipped" || row.status === "Keep local")
      continue;
    const choice = choices[d.unit.id];
    if (
      choice?.mode !== "replace" &&
      choice?.fields?.[
        "settings.variables[" + JSON.stringify(d.row.key) + "]"
      ] === "local"
    )
      continue;
    if (d.source === "existing" && d.secure === !!d.old?.secure) continue;
    if (!row.result && row.local) {
      const current = s.items.find((u) => u.id === row.item.id);
      if (!current) continue;
      row.result = structuredClone(current);
      output.changes.push(row.result);
      row.status = "Updated";
    }
    if (!row.result?.settings.variables.some((v) => v.key === d.row.key))
      continue;
    (output.variableEdits ??= []).push({
      id: row.item.id,
      key: d.row.key,
      secure: d.secure,
      ...(d.source === "existing"
        ? {}
        : { value: d.source === "clear" ? "" : d.incoming }),
    });
  }
  for (const u of review.units.filter((u) => u.personal)) {
    const id = assigned.get("private:" + u.id) ?? crypto.randomUUID();
    assigned.set("private:" + u.id, id);
    mapped.set(u.id, id);
    const env = structuredClone(u);
    env.id = id;
    env.parent = u.parent ? (mapped.get(u.parent) ?? u.parent) : null;
    for (const v of env.settings.variables) {
      if (!v.secure) continue;
      const definition = review.definitions.find(
        (d) => d.unit === u && d.row.key === v.key,
      );
      v.value =
        definition?.source === "clear" ? "" : (definition?.incoming ?? "");
    }
    (output.privateEnvironments ??= []).push(env);
  }
  const overrides = [];
  for (const [index, v] of (batch.overrides ?? []).entries()) {
    const environment =
      v.environment === null ? null : mapped.get(v.environment);
    if (environment === undefined) continue;
    const old = personal.find(
      (p) => p.environment === environment && p.key === v.key,
    );
    const id = "override:" + String(index),
      edit = edits.get(id);
    const source = edit?.source ?? (old ? "existing" : "incoming");
    overrides.push({ id, v, old, source });
    if (source !== "existing" && edits.get("overrides")?.enabled !== false) {
      const value: PortableOverride = {
        environment,
        key: v.key,
        value: source === "clear" ? "" : v.value,
      };
      (output.overrides ??= []).push({
        ...value,
        revision: old?.revision ?? 0,
      });
    }
  }
  return { ...result, overrides };
}
