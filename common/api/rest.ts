export const methods = [
  "GET",
  "QUERY",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
] as const;
export const bodyModes = [
  "None",
  "JSON",
  "Text",
  "XML",
  "Form",
  "Multipart",
  "Binary",
] as const;
export const authModes = [
  "Inherit",
  "No Auth",
  "Bearer token",
  "Basic",
  "API key",
  "OAuth 2.0",
] as const;
export type Method = (typeof methods)[number];
export type Kind =
  "collection" | "folder" | "request" | "environment" | "workspace";
export interface Field {
  secure?: boolean;
  secureId?: string;
  /** Present only on a redacted variable. */
  hasValue?: boolean;
  key: string;
  value: string;
  enabled: boolean;
  description: string;
  bare?: boolean;
  suppress?: boolean;
  raw?: string;
  unset?: boolean;
  literal?: boolean;
  valueType?: string;
}
export function field(key = "", value = ""): Field {
  return { key, value, enabled: true, description: "" };
}
export interface Authorization {
  mode: (typeof authModes)[number];
  key: string;
  value: string;
  query: boolean;
}
export type Phase = "pre" | "post";
export interface Hook {
  code: string;
  enabled: boolean;
  inheritance: Record<string, boolean>;
}
export interface Settings {
  book?: import("./interchange.js").Book;
  scripts?: Partial<Record<Phase, Hook>>;
  familiar?: string[];
  variables: Field[];
  headers: Field[];
  auth: Authorization;
}
export interface Definition {
  stripComments?: boolean;
  method: Method;
  base: string;
  paths?: Field[];
  fragment: string;
  params: Field[];
  mode: (typeof bodyModes)[number];
  body: string;
  form: Field[];
  payload?: import("./payload.js").Payload;
}
export interface Item {
  personal?: true;
  id: string;
  parent: string | null;
  kind: Kind;
  name: string;
  description: string;
  revision: number;
  settings: Settings;
  request: Definition;
}
export type Entry = Omit<Item, "request"> & {
  oauthBound?: boolean;
  method: Method;
  exampleNames?: {
    id: string;
    name: string;
    status?: number;
    hasInput?: boolean;
  }[];
};
export interface Library {
  personalStamp?: string;
  unassigned?: import("./environments.js").UnassignedEnvironment[];
  workspaceName?: string;
  oauth?: import("./oauth.js").OAuth[];
  entries: Entry[];
  version: number;
  personal: {
    id: string;
    key: string;
    environment: string | null;
    revision: number;
  }[];
}
export interface Move {
  parent: string | null;
  before: string | null;
  version: number;
}
export interface TlsSettings {
  scriptTimeout?: number;
  verify: boolean;
  overrides: Record<string, boolean>;
}
export function tlsPolicy(
  settings: TlsSettings,
  parents: Entry[],
  override?: boolean,
) {
  if (override !== undefined)
    return { verify: override, source: "Request tab" };
  for (const parent of [...parents].reverse()) {
    const value = settings.overrides[parent.id];
    if (typeof value === "boolean")
      return { verify: value, source: parent.name };
  }
  return { verify: settings.verify, source: "User settings" };
}
export interface Execution {
  personalRevision?: number;
  transfer?: {
    id: string;
    origin?: string;
    files: Record<string, { name: string; size: number; token?: string }>;
  };
  script?: {
    id: string;
    hooks: boolean;
    version: number;
    shared: Field[];
    temporary: Field[];
    literal: boolean;
  };
  confirmed?: string;
  verify?: boolean;
  item: Item;
  environment: string | null;
  timeout: number;
}
export interface Trace {
  method: string;
  url: string;
  headers: [string, string][];
  bytes: number;
  status: number;
  preview: string;
  warnings: string[];
}
export interface Result {
  raw?: string;
  truncated?: boolean;
  incomplete?: boolean;
  download?: string;
  trace?: Trace[];
  status: number;
  statusText?: string;
  url?: string;
  elapsed: number;
  bytes: number;
  headers: [string, string][];
  body: string;
}
export function newItem(
  kind: Kind,
  parent: string | null = null,
  name = "",
): Item {
  return {
    kind,
    parent,
    name,
    description: "",
    id: "",
    revision: 0,
    settings: {
      variables: [],
      headers: [],
      auth: {
        mode: kind === "collection" ? "No Auth" : "Inherit",
        key: "",
        value: "",
        query: false,
      },
    },
    request: {
      method: "GET",
      base: "",
      fragment: "",
      params: [],
      mode: "None",
      body: "",
      form: [],
    },
  };
}
export function lineage(entries: Entry[], parent: string | null) {
  const chain: Entry[] = [];
  while (parent) {
    const next = entries.find((e) => e.id === parent);
    if (
      !next ||
      !["folder", "collection"].includes(next.kind) ||
      chain.includes(next)
    )
      throw new Error("Destination unavailable.");
    chain.unshift(next);
    parent = next.parent;
  }
  return chain;
}

export interface SecureChange {
  action:
    | "create_secure_variable"
    | "secure_variable"
    | "set_secure_variable"
    | "undo_secure_variable";
  id: string;
  revision: number;
  key: string;
  value?: string;
  receipt?: string;
}
export interface SecureResult {
  id: string;
  revision: number;
  receipt?: string;
}
