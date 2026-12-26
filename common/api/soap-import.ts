import type { Unit } from "./interchange.js";
import type { Definition, SoapContract } from "./rest.js";
import { editUrl, urlText } from "./prepare.js";

// A collection imported through Exchange groups operations in port folders.
// The same comparison is used at any level of the tree.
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

export function compareOperation(previous: Definition, contract: SoapContract) {
  const baseline = previous.soap?.contract?.baseline;
  const current = {
    body: previous.body,
    version: previous.soap?.version,
    action: previous.soap?.action,
    address: urlText(previous),
  };
  const fresh = contract.baseline;
  const keys = ["address", "action", "version", "body"] as const;
  const edited = keys.filter((k) => baseline && current[k] !== baseline[k]);
  const conflicts = edited.filter(
    (k) => fresh[k] !== baseline?.[k] && current[k] !== fresh[k],
  );
  const next: Definition = {
    ...previous,
    method: baseline ? previous.method : "POST",
    mode: "SOAP",
    body: edited.includes("body") ? current.body : fresh.body,
    soap: {
      ...previous.soap,
      contract,
      version:
        edited.includes("version") && current.version
          ? current.version
          : fresh.version,
      action: edited.includes("action") ? (current.action ?? "") : fresh.action,
    },
  };
  return {
    edited,
    conflicts,
    request: edited.includes("address") ? next : editUrl(next, fresh.address),
  };
}
