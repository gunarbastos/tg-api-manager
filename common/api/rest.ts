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
  "GraphQL",
  "Text",
  "XML",
  "SOAP",
  "Form",
  "Multipart",
  "Binary",
] as const;
export const signedModes = [
  "JWT",
  "AWS Signature v4",
  "Digest",
  "OAuth 1.0a",
  "Hawk",
  "NTLM",
  "Negotiate",
  "Akamai EdgeGrid",
] as const;
export type SignedMode = (typeof signedModes)[number];
export function signed(mode: string): mode is SignedMode {
  return (signedModes as readonly string[]).includes(mode);
}
export const authModes = [
  "Inherit",
  "No Auth",
  "Bearer token",
  "Basic",
  "API key",
  "OAuth 2.0",
  ...signedModes,
] as const;
export type Method = string;
export function validMethod(s: unknown): s is string {
  return typeof s === "string" && /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,128}$/.test(s);
}
export function knownMethod(s: string) {
  return methods.some((x) => x === s);
}
export type Kind =
  "collection" | "folder" | "request" | "environment" | "workspace";
export interface DestinationPolicy {
  familiar?: string[];
  destinationList?: string;
}
export interface DestinationList {
  id: string;
  name: string;
  origins: string[];
  revision: number;
}
export interface DestinationWarning {
  unfamiliar: true;
  destinationStamp?: string;
  confirm: string;
  stamp: string;
}
export interface Field extends DestinationPolicy {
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
  vaultSource?: { type: "local" | "cloud"; secretId: string; vaultId?: string };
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
export type Phase = "pre" | "post" | "transmit";
export interface Hook {
  code: string;
  enabled: boolean;
  inheritance: Record<string, boolean>;
}
export interface ScriptDataset {
  name: string;
  json: string;
}
export interface ScriptLibrary {
  name: string;
  code: string;
}
export function isSoap(item: { settings: Settings; request?: Definition }) {
  return item.settings.protocol === "SOAP" || item.request?.mode === "SOAP";
}
export const messageFields = [
  "username",
  "password",
  "token",
  "sign",
  "verify",
  "encrypt",
  "decrypt",
] as const;
export type MessageSecurity = Partial<
  Record<(typeof messageFields)[number], string>
> & { mode: "None" | "Enabled"; digest?: boolean; timestamp?: boolean };
export interface Settings extends DestinationPolicy {
  model?: boolean;
  messageSecurity?: MessageSecurity;
  protocol?: "SOAP";
  soapVersion?: "1.1" | "1.2";
  disableCookies?: boolean;
  decompress?: boolean;
  routing?: { proxy?: string; certificate?: string };
  libraries?: ScriptLibrary[];
  datasets?: ScriptDataset[];
  book?: import("./interchange.js").Book;
  scripts?: Partial<Record<Phase, Hook>>;
  variables: Field[];
  headers: Field[];
  auth: Authorization;
}
export interface SoapContract {
  operation: string;
  service: string;
  port: string;
  binding: string;
  style: string;
  documentation: string;
  policies: string[];
  schemas: string[];
}
export interface SoapSettings {
  contract?: SoapContract;
  addressing?: boolean;
  attachments?: { id: string; type: string; data: string }[];
  mtom?: boolean;
  version: "1.1" | "1.2";
  action: string;
}
export interface Transport {
  follow?: boolean;
  hops?: number;
  crossOrigin?: boolean;
  manual?: boolean;
  literal?: boolean;
  message?: string;
  missing?: boolean;
  verbatim?: boolean;
  collision?: "generated" | "manual" | "both";
  skipSecurity?: boolean;
}
export function validTransport(t: unknown) {
  return (
    t === undefined ||
    (!!t &&
      typeof t === "object" &&
      !Array.isArray(t) &&
      Object.entries(t).every(([k, v]: [string, unknown]) =>
        k === "hops"
          ? typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 100
          : k === "collision"
            ? typeof v === "string" &&
              ["manual", "generated", "both"].includes(v)
            : k === "message"
              ? typeof v === "string" &&
                v.length <= 1048576 &&
                !v.includes("\0") &&
                v.isWellFormed()
              : [
                  "follow",
                  "crossOrigin",
                  "manual",
                  "literal",
                  "missing",
                  "verbatim",
                  "skipSecurity",
                ].includes(k) && typeof v === "boolean",
      ))
  );
}
export interface Definition {
  transport?: Transport;
  soap?: SoapSettings;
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
  access?: {
    role: import("./workspaces.js").WorkspaceRole;
    secure: import("./workspaces.js").Operation[];
  };
  destinations?: DestinationList[];
  connections?: import("./connections.js").Profile[];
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
  scriptMemory?: number;
  scriptConcurrency?: number;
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
  previewKiB?: number;
  controls?: Partial<typeof import("./preferences.js").controlDefaults>;
  cookieRules?: { legacy: boolean; insecure: boolean };
  cookieJar?: import("tough-cookie").SerializedCookie[];
  localCookies?: string[];
  personalRevision?: number;
  transfer?: {
    connections?: import("./connections.js").Profile[];
    request?: string;
    id: string;
    origin?: string;
    files: Record<
      string,
      {
        name: string;
        size: number;
        token?: string;
        source?: string;
        generated?: string;
      }
    >;
  };
  script?: {
    personalChanges?: import("./script-personal.js").PersonalChange[];
    id: string;
    seconds?: number;
    hooks: boolean;
    transmit?: boolean;
    nested?: "inline" | "saved";
    version: number;
    shared: Field[];
    temporary: Field[];
    literal: boolean;
  };
  showSecrets?: boolean;
  inspectSecrets?: boolean;
  confirmed?: string;
  destinationChoice?: { stamp: string; remember: boolean };
  verify?: boolean;
  item: Item;
  environment: string | null;
  timeout: number;
}
export interface Trace {
  wire?: { sent: string; received: string; truncated: boolean; source: string };
  method: string;
  url: string;
  headers: [string, string][];
  bytes: number;
  status: number;
  preview: string;
  warnings: string[];
}
export interface ResponseIdentity {
  parentId?: string;
  id: string;
  sendId: string;
  requestId: string | null;
  attempt: number;
  redirect: number;
  status: number;
}
// Numeric transfer metadata only. A script never needs the sent headers
// themselves (which can include private credentials) to measure a request.
export interface TransferSizes {
  status: number;
  sentHeaders: number;
  sentBody: number;
  estimatedUpload: boolean;
  receivedHeaders: number;
  estimatedHeaders: boolean;
  receivedBody: number;
  declared: number | null;
  encoded: boolean;
  incomplete: boolean;
}
export interface Result {
  retained?: { request?: string; response?: string };
  soapRequest?: boolean;
  soapDiagnostics?: string[];
  presentation?: Pick<Result, "body" | "headers">;
  inspection?: Pick<
    Result,
    "body" | "headers" | "statusText" | "trace" | "raw"
  >;
  protectedResponse?: boolean;
  unmasked?: boolean;
  routing?: {
    proxy?: { name: string; type: string; used: boolean; bypassed: boolean };
    certificate?: {
      name: string;
      subject: string;
      issuer: string;
      fingerprint: string;
      expires: string;
      presented: boolean;
    };
  };
  cookieUpdates?: import("./target-cookies.js").CookieUpdate[];
  authentication?: string;
  decoding?: "decoded" | "failed";
  transfers?: TransferSizes[];
  responses?: ResponseIdentity[];
  redirectStatuses?: number[];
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
