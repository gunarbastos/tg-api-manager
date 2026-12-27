import type { Definition, Field, Item, Kind, Phase } from "./rest.js";
import type { OAuth } from "./oauth.js";

export interface Example {
  protectedOutput?: boolean;
  id: string;
  name: string;
  description: string;
  publication: "None" | "Full" | "Request Only" | "Response Only";
  input?: { request: Definition; headers: Field[] };
  output?: {
    status: number;
    reason: string;
    headers: Field[];
    bytes?: number;
    hex?: string;
    body: string;
  };
  publicInput?: Example["input"];
  publicOutput?: Example["output"];
}
export interface Parameter extends Field {
  location: "path" | "query" | "header" | "cookie";
  required: boolean;
  type: string;
  schema?: string;
}
export interface Model {
  id: string;
  name: string;
  source: string;
}
export interface Publication {
  included?: boolean;
  summary?: string;
  description?: string;
  operationId?: string;
  path?: string;
  deprecated?: boolean;
  title?: string;
  version?: string;
  tryIt?: boolean;
  servers?: string;
  prefix?: string;
  tags?: string;
  params?: Parameter[];
  // OpenAPI fragments are source text so partial edits survive Save.
  responses?: string;
  body?: string;
  security?: string;
  schemes?: string;
  tagDefinitions?: string;
}
export interface WsdlPublication {
  included?: boolean;
  tryIt?: boolean;
  service?: string;
  namespace?: string;
  description?: string;
  port?: string;
  binding?: string;
  endpoint?: string;
  version?: string;
  operation?: string;
  action?: string;
  authentication?: string;
  input?: string;
  output?: string;
  faults?: string;
  schemas?: string;
}
export interface Book {
  wsdl?: WsdlPublication;
  assets?: Record<string, import("./images.js").Picture>;
  docs?: string;
  examples?: Example[];
  schemas?: Model[];
  publish?: Publication;
  foreign?: Partial<
    Record<
      Phase,
      {
        source: string;
        format: string;
        converted: string;
        events?: { code: string; enabled: boolean }[];
      }
    >
  >;
  originalBody?: string;
  unsupportedBody?: string;
  unsupportedAuth?: string;
  media?: string;
}
export type Unit = Omit<Item, "kind"> & {
  kind: Kind | "oauth";
  position: number;
  oauth?: OAuth;
};
export interface PortableOverride {
  environment: string | null;
  key: string;
  value: string;
}
export interface ExchangeRequest {
  version: number;
  ids: string[];
  secure: boolean;
  overrides: boolean;
}
export interface ExportValues {
  variables: { id: string; rows: Field[] }[];
  overrides: PortableOverride[];
}
export interface Packet {
  overrides?: PortableOverride[];
  format: "TGAM";
  version: "1.0" | "1.1" | "1.2" | "1.3";
  source: string;
  complete: boolean;
  items: Unit[];
}
export interface Link {
  id: string;
  uid: string;
  source: string;
  base: Unit | null;
}
export interface Snapshot {
  owner?: boolean;
  overrides?: PortableOverride[];
  dismissed?: string[];
  version: number;
  items: Unit[];
  links: Link[];
}
export interface ImportPlan {
  variableEdits?: {
    id: string;
    key: string;
    secure: boolean;
    value?: string;
  }[];
  overrides?: (PortableOverride & { revision: number })[];
  privateEnvironments?: Unit[];
  version: number;
  label: string;
  changes: Unit[];
  remove: string[];
  links: Link[];
}
export interface ImportRecord {
  id: string;
  label: string;
  created: string;
  version: number;
  undone: boolean;
}
export function equal(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (
    !a ||
    !b ||
    typeof a !== "object" ||
    typeof b !== "object" ||
    Array.isArray(a) !== Array.isArray(b)
  )
    return false;
  const x = a as Record<string, unknown>,
    y = b as Record<string, unknown>;
  return (
    Object.keys(x).length === Object.keys(y).length &&
    Object.keys(x).every((k) => Object.hasOwn(y, k) && equal(x[k], y[k]))
  );
}
export function validTree(value: unknown) {
  const stack: [unknown, number][] = [[value, 0]];
  let count = 0;
  while (stack.length) {
    const next = stack.pop();
    if (!next) break;
    const [x, n] = next;
    if (n > 100 || ++count > 1500000) return false;
    if (typeof x === "string" && (x.includes("\0") || !x.isWellFormed()))
      return false;
    if (x && typeof x === "object")
      for (const [k, v] of Object.entries(x)) {
        if (
          ["__proto__", "prototype", "constructor"].includes(k) ||
          k.includes("\0")
        )
          return false;
        stack.push([v, n + 1]);
      }
  }
  return true;
}
