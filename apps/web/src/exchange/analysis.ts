import { equal } from "../../../../common/api/interchange";
import {
  reconcile,
  type Decisions,
  type PreviewRow,
} from "../../../../common/api/merge";
import type { Batch } from "./data";

export function refreshAnalysis(
  original: Batch,
  current: Batch,
  fresh: Batch,
  choices: Decisions,
) {
  const previous = new Map(original.items.map((i) => [i.id, i]));
  const edited = new Map(current.items.map((i) => [i.id, i]));
  const pending = new Set(current.mismatches.map((m) => m.id));
  const prior = new Map(original.mismatches.map((m) => [m.id, m]));
  const resolved = new Set<string>();
  const retained: Decisions = {};
  if (original.complete && fresh.complete && original.source === fresh.source) {
    for (const [id, decision] of Object.entries(choices))
      if (!previous.has(id) && decision.mode === "delete")
        retained[id] = decision;
  }
  for (const m of fresh.mismatches) {
    if (!pending.has(m.id) && equal(prior.get(m.id), m)) resolved.add(m.id);
  }
  const items = fresh.items.map((item) => {
    const base = previous.get(item.id),
      local = edited.get(item.id);
    if (!base || !local || base.kind !== item.kind) return item;
    const decision = choices[item.id];
    if (decision) {
      retained[item.id] = { ...decision };
      if (!equal(base, item)) delete retained[item.id]?.fields;
    }
    // Keep manual edits on untouched fields. Refreshed input wins where the
    // selected import options changed the same field.
    if (base === local) return item;
    const merged = reconcile(base, item, local) as typeof item;
    // Changing the URL policy takes precedence over an earlier per-item choice.
    if (prior.has(item.id) && !resolved.has(item.id) && !pending.has(item.id))
      return {
        ...merged,
        request: { ...merged.request, params: item.request.params },
      };
    return merged;
  });
  // A URL decision may have selected the already displayed qryParams.
  // Preserve it only when both candidates still match.
  const batch = {
    ...fresh,
    items,
    mismatches: fresh.mismatches.filter((m) => !resolved.has(m.id)),
  };
  return { batch, choices: retained };
}

export function reviewList(
  rows: PreviewRow[],
  batch: Batch | undefined,
  choices: Decisions,
  dirty: Set<string>,
  path: (id: string | null) => string,
) {
  const urls = new Map(
    batch?.mismatches
      .filter((m) => !["skip", "keep"].includes(choices[m.id]?.mode ?? ""))
      .map((m) => [m.id, m]),
  );
  const warnings = Map.groupBy(batch?.scriptIssues ?? [], (w) => w.id);
  const counts = new Map(
    [
      "Needs review",
      "Script warnings",
      "All items",
      "New",
      "Updated",
      "Unchanged",
      "Skipped",
    ].map((k) => [k, 0]),
  );
  const children = new Map<string, number>();
  for (const i of batch?.items ?? [])
    if (i.parent) children.set(i.parent, (children.get(i.parent) ?? 0) + 1);
  const entries = rows.map((row, index) => {
    const id = row.uid,
      name =
        (row.item.kind === "environment"
          ? path((row.result ?? row.local ?? row.item).parent) + " / "
          : "") + (choices[id]?.name ?? row.item.name);
    const url = urls.get(id);
    const issues = warnings.get(id) ?? [];
    const draft = dirty.has(row.item.id);
    const blocked = !!(row.blocked || url || draft);
    const status = blocked
      ? "Needs review"
      : row.status === "Conflict"
        ? row.result
          ? "Updated"
          : "Unchanged"
        : row.status;
    counts.set(status, (counts.get(status) ?? 0) + 1);
    if (issues.length)
      counts.set("Script warnings", (counts.get("Script warnings") ?? 0) + 1);
    const count = children.get(id) ?? 0;
    const description =
      row.item.kind === "folder" || row.item.kind === "collection"
        ? row.item.kind +
          " · " +
          String(count) +
          " " +
          (count === 1 ? "item" : "items")
        : "";
    return {
      row,
      index,
      id,
      name,
      status,
      issues,
      blocked,
      url,
      draft,
      description,
    };
  });
  counts.set("All items", entries.length);
  return { entries, counts, unresolved: counts.get("Needs review") ?? 0 };
}
