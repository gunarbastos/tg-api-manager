import type { Field, Item } from "./rest.js";

export const grants = [
  "Authorization Code (PKCE)",
  "Client Credentials",
  "Device Authorization",
  "Manual token",
  "Authorization Code",
  "Implicit",
  "Password Credentials",
] as const;
export function browserGrant(grant: OAuth["grant"]) {
  return grant === grants[0] || grant === grants[4] || grant === grants[5];
}
export const pkceMethods = ["S256", "plain"] as const;
export const clientMethods = [
  "none",
  "client_secret_basic",
  "client_secret_post",
] as const;
export const extras = [
  "authorizationParams",
  "tokenParams",
  "refreshParams",
  "deviceParams",
  "tokenHeaders",
  "exchangeHeaders",
  "refreshHeaders",
  "tokenQuery",
  "refreshQuery",
] as const;
export const managed =
  /^(grant_type|response_type|response_mode|redirect_uri|state|code|code_challenge(_method)?|code_verifier|client(_id|_secret|_assertion(_type)?)|token(_type_hint)?|refresh_token|access_token|scope|resource|device_code|request(_uri)?|iss)$/i;
const blockedHeader =
  /^(authorization|cookie|proxy-.*|host|connection|content-.*|transfer-encoding|x-tgam-.*|expect|upgrade|accept-encoding|te|trailer|keep-alive)$/i;
export function validParameterName(
  group: (typeof extras)[number],
  key: string,
) {
  return (
    !!key &&
    /^[\w.!#$%&'*+^|~-]+$/.test(key) &&
    !(group.endsWith("Headers") ? blockedHeader : managed).test(key)
  );
}
export const credentialKeys = [
  "clientSecret",
  "username",
  "password",
  "codeVerifier",
  "manualToken",
  "accessToken",
  "refreshToken",
  "idToken",
] as const;
export type CredentialFields = Partial<
  Record<(typeof credentialKeys)[number], string>
>;
export function credentialKeysFor(
  grant: OAuth["grant"],
): (keyof CredentialFields)[] {
  if (grant === grants[3]) return ["manualToken"];
  if (grant === grants[5]) return [];
  if (grant === grants[6]) return ["clientSecret", "username", "password"];
  if (grant === grants[0]) return ["clientSecret", "codeVerifier"];
  return ["clientSecret"];
}
export function credentialReference(value: unknown) {
  return typeof value === "string" &&
    /^\{\{[^{}\r\n]+\}\}$/.test(value) &&
    value.slice(2, -2).trim()
    ? value
    : "";
}
export type Registration = {
  client: string;
  auth: (typeof clientMethods)[number];
};
export interface OAuth extends Record<(typeof extras)[number], Field[]> {
  id: string;
  name: string;
  revision: number;
  grant: (typeof grants)[number];
  web: Registration;
  desktop: Registration;
  port: number;
  authorization: string;
  desktopAuthorization: string;
  token: string;
  device: string;
  revoke: string;
  issuer: string;
  scope: string;
  resources: string;
  refreshUrl: string;
  headerPrefix: string;
  tokenSelection: "access" | "id";
  placement: "header" | "query";
  challengeMethod: (typeof pkceMethods)[number];
  state: string;
  credentialRefs: CredentialFields;
}
export function blankOAuth(): OAuth {
  return {
    id: "",
    name: "",
    revision: 0,
    grant: grants[0],
    web: { client: "", auth: "none" },
    desktop: { client: "", auth: "none" },
    port: 0,
    desktopAuthorization: "",
    authorization: "",
    token: "",
    device: "",
    revoke: "",
    issuer: "",
    scope: "",
    resources: "",
    authorizationParams: [],
    tokenParams: [],
    refreshParams: [],
    deviceParams: [],
    tokenHeaders: [],
    exchangeHeaders: [],
    refreshHeaders: [],
    tokenQuery: [],
    refreshQuery: [],
    refreshUrl: "",
    headerPrefix: "Bearer",
    tokenSelection: "access",
    placement: "header",
    challengeMethod: "S256",
    state: "",
    credentialRefs: {},
  };
}
export type Pairs = [string, string][];
export interface Plan
  extends
    Registration,
    Record<
      | "authorizationParams"
      | "deviceParams"
      | "tokenParams"
      | "refreshParams"
      | "tokenHeaders",
      Pairs
    > {
  refreshUrl?: string;
  exchangeHeaders?: Pairs;
  refreshHeaders?: Pairs;
  headerPrefix?: string;
  tokenSelection?: "id";
  placement?: "query";
  challengeMethod?: "plain";
  state?: string;
  credentials?: CredentialFields;
  id: string;
  environment: string | null;
  grant: OAuth["grant"];
  port: number;
  authorization: string;
  token: string;
  device: string;
  revoke: string;
  issuer: string;
  scope: string;
  resourcesList: string[];
  callback: string;
}
export interface OAuthCommand {
  withoutPersonal?: boolean;
  language?: import("./languages.js").Language;
  item: Item;
  environment: string | null;
  op:
    | "status"
    | "settings"
    | "get"
    | "poll"
    | "cancel"
    | "refresh"
    | "remove"
    | "reveal"
    | "revoke";
  attempt?: string;
  secret?: string;
  manualToken?: string;
  username?: string;
  password?: string;
  verifier?: string;
  auto?: boolean;
  verify?: boolean;
  sessionOnly?: boolean;
  tokenRules?: Record<
    string,
    { expired: "ask" | "allow" | "stop"; unverified: "ask" | "allow" | "stop" }
  >;
  endpointTimeout?: number;
  redirectOrigins?: string[];
  redirectHops?: number;
  allowHttp?: boolean;
  stamp?: string;
}
export interface OAuthStatus {
  stamp: string;
  refreshUrl?: string;
  hasSecret: boolean;
  grant: OAuth["grant"];
  hasPassword?: boolean;
  hasVerifier?: boolean;
  hasVariableToken?: boolean;
  auto: boolean;
  verify: boolean;
  sessionOnly?: boolean;
  tokenRules?: Record<
    string,
    { expired: "ask" | "allow" | "stop"; unverified: "ask" | "allow" | "stop" }
  >;
  endpointTimeout?: number;
  redirectOrigins?: string[];
  redirectHops?: number;
  allowHttp: boolean;
  changed: boolean;
  token: string;
  authorization: string;
  device: string;
  revoke: string;
  client: string;
  callback: string;
  uncertain?: boolean;
  acquired?: number;
  expires?: number | null;
  scope?: string;
  refreshable?: boolean;
  attempt?: string;
  url?: string;
  code?: string;
  access?: string;
}
export interface Confirmation {
  confirm: string;
  stamp: string;
}

// Upgrade older Native files and stored JSON definitions without changing
// the fingerprint of an existing, unmodified authorization.
const addedFields = {
  refreshUrl: "",
  headerPrefix: "Bearer",
  tokenSelection: "access",
  placement: "header",
  challengeMethod: "S256",
  state: "",
  credentialRefs: {},
  exchangeHeaders: [],
  refreshHeaders: [],
  tokenQuery: [],
  refreshQuery: [],
} satisfies Partial<OAuth>;
type PersistedOAuth = Omit<OAuth, keyof typeof addedFields> & Partial<OAuth>;
export function oauthDefaults(c: PersistedOAuth): OAuth {
  return { ...structuredClone(addedFields), ...c };
}
export function validPrefix(value: string) {
  return /^[a-zA-Z0-9!#$%&'*+.^_`|~-]{0,64}$/.test(value);
}
