import type { Field, Item } from "./rest.js";

export const grants = [
  "Authorization Code (PKCE)",
  "Client Credentials",
  "Device Authorization",
] as const;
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
    !(group === "tokenHeaders" ? blockedHeader : managed).test(key)
  );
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
  };
}
export type Pairs = [string, string][];
export interface Plan
  extends Registration, Record<(typeof extras)[number], Pairs> {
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
  auto?: boolean;
  verify?: boolean;
  allowHttp?: boolean;
  stamp?: string;
}
export interface OAuthStatus {
  stamp: string;
  hasSecret: boolean;
  auto: boolean;
  verify: boolean;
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
