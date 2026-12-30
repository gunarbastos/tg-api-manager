import { obj, type Obj } from "../../../../common/api/publication";
export { obj, type Obj };
import { validPayload } from "../../../../common/api/payload";
import { field, newItem, type Field } from "../../../../common/api/rest";
import type { Unit } from "../../../../common/api/interchange";
export const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
export const str = (v: unknown, alt = ""): string =>
  typeof v === "string" ? v : alt;
export const val = (v: unknown): string =>
  typeof v === "string"
    ? v
    : v === undefined || v === null
      ? ""
      : JSON.stringify(v);
export const text = (v: unknown) => str(v, str(obj(v).content));
export const uid = () => crypto.randomUUID();
export function definition(v: unknown): v is Unit {
  const u = obj(v),
    settings = obj(u.settings);
  return (
    !!str(u.id) &&
    typeof u.name === "string" &&
    !Object.hasOwn(Object.prototype, str(u.id)) &&
    typeof obj(settings.auth).mode === "string" &&
    Array.isArray(settings.variables) &&
    Array.isArray(settings.headers) &&
    typeof obj(u.request).base === "string" &&
    validPayload((v as Unit).request, (rows) =>
      rows.every(
        (h) => typeof obj(h).key === "string" && typeof h.value === "string",
      ),
    )
  );
}
export function unit(
  kind: Unit["kind"],
  name: string,
  parent: string | null,
  id: string = uid(),
): Unit {
  return {
    ...newItem(kind === "oauth" ? "environment" : kind, parent, name),
    id,
    kind,
    position: 0,
  };
}
export const json = (x: unknown) => JSON.stringify(x, null, 2);
export function rows(v: unknown): Field[] {
  return list(v)
    .map(obj)
    .map((r) => ({
      ...field(str(r.key), val(r.value)),
      enabled:
        r.disabled !== true && r.isEnabled !== false && r.enabled !== false,
      description: text(r.description),
      ...(r.value === null || r.bare === true ? { bare: true } : {}),
      ...(r.type ? { valueType: str(r.type) } : {}),
    }));
}
export const reserved =
  /^(?:connection|keep-alive|proxy-.*|upgrade|expect|te|trailer|transfer-encoding|host|content-length)$/i;
export interface Options {
  analysisSeconds: number;
  fileMiB: number;
  totalMiB: number;
  fileCount: number;
  definitionCount: number;
  implicit: boolean;
  media: boolean;
  serverEnvironments: boolean;
  group: "Tags" | "Paths" | "Flat";
  registration: string;
  url: "Ask" | "Raw" | "Structured";
  mergeSpec: boolean;
}
export const defaults: Options = {
  analysisSeconds: 30,
  fileMiB: 32,
  totalMiB: 128,
  fileCount: 1000,
  definitionCount: 10000,
  implicit: true,
  media: true,
  serverEnvironments: false,
  group: "Tags",
  registration: "Both",
  url: "Ask",
  mergeSpec: false,
};
export interface Mismatch {
  id: string;
  raw: string;
  structured: string;
  rawRows: Field[];
  rows: Field[];
}
export interface ScriptIssue {
  id: string;
  phase: "pre" | "post";
  expression: string;
  message: string;
}
export interface Batch {
  specItems?: string[];
  noMerge?: string[];
  mergeSpec?: boolean;
  overrides?: import("../../../../common/api/interchange").PortableOverride[];
  items: Unit[];
  issues: string[];
  scriptIssues: ScriptIssue[];
  mismatches: Mismatch[];
  source: string;
  complete: boolean;
  remote: string[];
}
export function append(b: Batch, u: Unit) {
  u.position = b.items.filter((x) => x.parent === u.parent).length;
  b.items.push(u);
  return u;
}
