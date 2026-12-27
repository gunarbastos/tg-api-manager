import { tr } from "../i18n";
import type { Book, Snapshot, Unit } from "../../../../common/api/interchange";
import { isSoap, type Item } from "../../../../common/api/rest";
import type { Client, Tab } from "../client";
import { decide } from "../feedback";

export function rootOf(c: Client, item: Pick<Item, "id" | "parent" | "kind">) {
  let id: string | null = item.kind === "collection" ? item.id : item.parent;
  const visited = new Set<string>();
  while (id && !visited.has(id)) {
    visited.add(id);
    const parent =
      c.tabs.find((t) => !t.historical && !t.example && t.item.id === id)
        ?.item ?? c.library.entries.find((e) => e.id === id);
    if (!parent) return "";
    if (parent.kind === "collection") return parent.id;
    id = parent.parent;
  }
  return "";
}

export function publicationDrafts(c: Client, id: string) {
  return c.tabs.filter(
    (t) =>
      t.modified &&
      !t.historical &&
      !t.item.personal &&
      t.item.kind !== "environment" &&
      (t.item.kind === "workspace" ||
        (t.item.kind === "collection" && !t.item.id && t.key === id) ||
        rootOf(c, t.item) === id ||
        (t.saved && rootOf(c, t.saved) === id)),
  );
}

// Publication previews and draft proposals must use the same placeholders
// as the saved exchange snapshot, even when the editor has revealed a value.
export function publicationItem(item: Item): Item {
  const variables = item.settings.variables.map((row) => {
    if (!row.secure && !row.secureId) return row;
    const copy = { ...row, value: "", hasValue: row.hasValue ?? !!row.value };
    delete copy.raw;
    return copy;
  });
  return { ...item, settings: { ...item.settings, variables } };
}

export function overlay(snapshot: Snapshot, tabs: Tab[]): Snapshot {
  const byId = new Map(snapshot.items.map((u) => [u.id, u]));
  for (const t of tabs) {
    if (t.example) continue;
    const id = t.item.id || t.key;
    const old = byId.get(id);
    byId.set(id, {
      ...publicationItem(t.item),
      id,
      position: old?.position ?? byId.size,
    });
  }
  // An independently opened example tab only contributes that example.
  for (const t of tabs) {
    if (!t.example) continue;
    const old = byId.get(t.item.id),
      ex = t.item.settings.book?.examples?.find((x) => x.id === t.example);
    const book = old?.settings.book;
    if (!old || !ex || !book?.examples) continue;
    byId.set(old.id, {
      ...old,
      settings: {
        ...old.settings,
        book: {
          ...book,
          examples: book.examples.map((x) => (x.id === t.example ? ex : x)),
        },
      },
    });
  }
  return { ...snapshot, items: [...byId.values()] };
}

export function branch(items: Unit[], id: string) {
  const groups = Map.groupBy(items, (u) => u.parent);
  const result: {
    unit: Unit;
    depth: number;
    blocked?: string;
    prefix: string;
  }[] = [];
  const seen = new Set([id]);
  const start = items.find((u) => u.id === id);
  function walk(parent: Unit, depth: number, blocked: string, prefix: string) {
    const p = parent.settings.book?.publish;
    for (const unit of groups.get(parent.id) ?? []) {
      if (
        seen.has(unit.id) ||
        !(unit.kind === "request" || unit.kind === "folder")
      )
        continue;
      seen.add(unit.id);
      const excluded =
        blocked ||
        (!(parent.settings.book?.wsdl ?? p)?.included ? parent.name : "");
      const path = unit.settings.book?.publish?.prefix ?? p?.prefix ?? prefix;
      result.push({ unit, depth, blocked: excluded, prefix: path });
      walk(unit, depth + 1, excluded, path);
    }
  }
  if (start) walk(start, 0, "", "");
  return result;
}
// Include only ancestors of selected requests. Siblings retain their own choices.
export function includeParents(items: Unit[], changes: Map<string, Book>) {
  const byId = new Map(items.map((u) => [u.id, u]));
  const seen = new Set<string>();
  for (const [id, book] of changes) {
    if (!(book.wsdl ?? book.publish)?.included) continue;
    let parent = byId.get(id)?.parent;
    while (parent && !seen.has(parent)) {
      seen.add(parent);
      const unit = byId.get(parent);
      if (!unit || !["folder", "collection"].includes(unit.kind)) break;
      const current = changes.get(parent) ?? unit.settings.book;
      const key = isSoap(unit) ? "wsdl" : "publish";
      if (!current?.[key]?.included)
        changes.set(parent, {
          ...current,
          [key]: { ...current?.[key], included: true },
        });
      parent = unit.parent;
    }
  }
}

export function cascade(items: Unit[], id: string, include: boolean) {
  const changes = new Map<string, Book>();
  const unit = items.find((u) => u.id === id);
  if (!unit) return changes;
  for (const u of [unit, ...branch(items, id).map((r) => r.unit)]) {
    const book = u.settings.book;
    const key = isSoap(u) ? "wsdl" : "publish";
    if (!include && !book?.[key]?.included) continue;
    changes.set(u.id, {
      ...book,
      [key]: { ...book?.[key], included: include },
    });
  }
  if (include) includeParents(items, changes);
  return changes;
}

export async function configure(c: Client, id: string, section?: string) {
  const tab =
    c.tabs.find(
      (t) => !t.historical && !t.example && (t.item.id || t.key) === id,
    ) ?? (await c.tabFor(id));
  c.patch(tab, {
    pane: isSoap(tab.item) ? "WSDL Web" : "Swagger UI",
    fromPublication: false,
    publicationSection:
      section ?? (tab.item.kind === "request" ? "General" : "Operations"),
  });
  c.focus(tab);
}
export function exportZip(c: Client, id: string) {
  c.run(async () => {
    const drafts = publicationDrafts(c, id);
    if (
      drafts.length &&
      !(await decide({
        title: tr("Export the saved version?"),
        message: tr("Unsaved changes won’t be in the ZIP."),
        groups: [
          {
            title: "Unsaved",
            items: drafts.map((t) => t.item.name || "Untitled"),
          },
        ],
        cancel: tr("Cancel"),
        accept: tr("Export saved"),
      }))
    )
      return;
    c.interchange("ZIP", id);
  });
}
