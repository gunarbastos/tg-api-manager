import type { Unit } from "./interchange.js";

// A collection imported through Exchange groups operations in port folders.

export function operations(items: Unit[], root: string) {
  const children = new Map<string, Unit[]>();
  for (const item of items)
    if (item.parent) {
      const group = children.get(item.parent) ?? [];
      group.push(item);
      children.set(item.parent, group);
    }
  const ids = new Set([root]),
    found: Unit[] = [];
  for (const id of ids)
    for (const item of children.get(id) ?? []) {
      if (item.kind === "folder") ids.add(item.id);
      if (item.kind === "request" && item.request.soap?.contract)
        found.push(item);
    }
  return found;
}
