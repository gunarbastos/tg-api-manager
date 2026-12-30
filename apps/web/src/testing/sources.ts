import { isSoap, type Entry } from "../../../../common/api/rest";
import { children, pathName } from "../client";

import type { Target, Source } from "./model";

// The preview only needs the library's public labels. Never copy request
// definitions, actual examples, script code or resolved credentials here.
export function targets(entries: Entry[], selected = entries): Target[] {
  return selected
    .filter((e) => e.kind === "request")
    .map((e) => ({
      id: e.id,
      name: e.name,
      method: isSoap(e) ? "SOAP" : e.method,
      path: pathName(entries, e.id),
    }));
}
export function sourceFor(
  entries: Entry[],
  id: string,
  example?: string,
  workspace?: string,
): Source {
  const e = entries.find((x) => x.id === id);
  const selected =
    e?.kind === "request"
      ? [e]
      : e
        ? children(entries, id)
        : id === workspace
          ? entries
              .filter((entry) => entry.kind === "collection")
              .flatMap((collection) => children(entries, collection.id))
          : [];
  const saved = e?.exampleNames?.find((x) => x.id === example);
  return {
    name: saved?.name ?? e?.name ?? "Workspace",
    targets: targets(entries, selected),
    ...(saved ? { example: saved.name } : {}),
    ...(saved?.status !== undefined ? { status: saved.status } : {}),
  };
}
