import { field, type Definition } from "../../../../common/api/rest";
import { pathRows } from "../../../../common/api/prepare";
import {
  hierarchy,
  publication,
  publicPath,
} from "../../../../common/api/publication";
import type { Parameter, Unit } from "../../../../common/api/interchange";

// Only synchronize template paths, never copy a host, credential or example value.
export function pathChange(request: Definition, path: string) {
  const host = /^(?:(?:https?:)?\/\/[^/?#]+|\{\{[^{}]+\}\})?(?=\/|$)/i.exec(
    request.base,
  )?.[0];
  if (
    host === undefined ||
    !path.startsWith("/") ||
    /^\/\/|[?#\\\s]|\{\{/.test(path)
  )
    return;
  const base = host + path;
  return { ...request, base, paths: pathRows(base, request.paths) };
}
export function compareRequest(items: Unit[], unit: Unit) {
  const { p, params } = publication(hierarchy(items, unit));
  const request = unit.request,
    prefix = p.prefix ?? "";
  const documented = params.filter((f) => f.location === "query");
  const expected = publicPath(request.base, prefix);
  const missing = (a: { key: string }[], b: { key: string }[]) => [
    ...new Set(
      a
        .map((f) => f.key)
        .filter(
          (k) => k.trim() && !k.includes("{{") && !b.some((f) => f.key === k),
        ),
    ),
  ];
  const inRequest = missing(documented, request.params);
  const inDocs = missing(
    request.params.filter((f) => f.enabled),
    documented,
  );
  return {
    expected,
    request: p.path ? pathChange(request, prefix + p.path) : undefined,
    inRequest,
    inDocs,
  };
}
export function parameter(key: string, location: "path" | "query"): Parameter {
  return {
    ...field(key),
    location,
    type: "string",
    required: location === "path",
  };
}
