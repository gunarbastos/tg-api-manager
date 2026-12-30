import {
  blankOAuth,
  browserGrant,
  credentialReference,
  credentialKeysFor,
  grants,
  oauthDefaults,
  validParameterName,
  type OAuth,
  type Registration,
} from "../../../../common/api/oauth";
import { field, type Field } from "../../../../common/api/rest";
import type { Unit } from "../../../../common/api/interchange";
import { append, unit, str, obj, list, type Obj, type Batch } from "./data";

export function attachOAuth(u: Unit, b: Batch, c: OAuth) {
  const previous = b.items.find((x) => x.id === c.id);
  if (!previous) {
    const names = new Set(
      b.items.filter((x) => x.oauth).map((x) => x.name.toLowerCase()),
    );
    const base = c.name.trim().slice(0, 140) || "OAuth";
    c.name = base;
    for (let i = 2; names.has(c.name.toLowerCase()); i++)
      c.name = base + " " + String(i);
    const cfg = append(b, unit("oauth", c.name, null, c.id));
    cfg.oauth = c;
  }
  u.settings.auth.mode = "OAuth 2.0";
  u.settings.auth.key = c.id;
}

const grantNames: Record<string, OAuth["grant"]> = {
  authorization_code_with_pkce: grants[0],
  authorization_code_pkce: grants[0],
  client_credentials: grants[1],
  device_code: grants[2],
  device_authorization: grants[2],
  "urn:ietf:params:oauth:grant-type:device_code": grants[2],
  manual: grants[3],
  authorization_code: grants[4],
  implicit: grants[5],
  password: grants[6],
};

function params(value: unknown): unknown[] {
  if (typeof value === "string") {
    try {
      return list(JSON.parse(value));
    } catch {
      return [];
    }
  }
  return list(value);
}
export function readOAuth(
  u: Unit,
  b: Batch,
  raw: Obj,
  registration: string,
  id: string,
) {
  const r = { ...raw, ...obj(raw.config) };
  const g = str(r.grant_type ?? r.grantType)
    .trim()
    .toLowerCase();
  const grant = Object.hasOwn(grantNames, g)
    ? grantNames[g]
    : !g && typeof r.accessToken === "string"
      ? grants[3]
      : undefined;
  const method = str(
    r.challengeMethod ?? r.challengeAlgorithm,
    "S256",
  ).toLowerCase();
  const target = str(r.addTokenTo, "header").toLowerCase();
  const queryToken = ["query", "queryparams", "url"].includes(target);
  const warn = (msg: string) => b.issues.push(u.name + " · " + msg);
  if (
    !grant ||
    (grant === grants[0] && !["s256", "sha-256", "plain"].includes(method)) ||
    (target !== "header" && !queryToken)
  ) {
    u.settings.auth.mode = "No Auth";
    warn(
      "Unsupported OAuth grant, challenge or placement. Imported as No Auth.",
    );
    return;
  }
  const c = blankOAuth();
  c.name = str(r.tokenName) || u.name + " OAuth";
  c.grant = grant;
  c.id = id;
  c.placement = queryToken ? "query" : "header";
  if (grant === grants[0] && method === "plain") c.challengeMethod = "plain";
  function privateReference(key: string, v: string) {
    const name = "oauth_" + id.replace(/[^a-zA-Z0-9_]/g, "_") + "_" + key;
    if (!b.overrides?.some((o) => o.key === name)) {
      (b.overrides ??= []).push({ key: name, value: v, environment: null });
      u.settings.variables.push({ ...field(name, ""), secure: true });
    }
    return "{{" + name + "}}";
  }
  for (const k of credentialKeysFor(grant)) {
    const ref = credentialReference(
      k === "manualToken" ? (r.accessToken ?? r.token) : r[k],
    );
    if (ref) c.credentialRefs[k] = ref;
    else {
      const value = str(
        k === "manualToken" ? (r.accessToken ?? r.token) : r[k],
      );
      if (value) c.credentialRefs[k] = privateReference(k, value);
    }
  }
  if (Object.keys(c.credentialRefs).length)
    warn(
      "OAuth credentials use variables. Check the selected environment before getting a token.",
    );
  if (browserGrant(grant)) {
    c.state = str(r.state);
    warn(
      "Register the TGAM callback. TGAM uses the system browser or a browser tab.",
    );
    if (r.codeVerifier && !c.credentialRefs.codeVerifier)
      warn(
        "Set the supplied code verifier in Personal credentials or leave it blank to generate a new one.",
      );
  }
  if (
    grant === grants[6] &&
    !(c.credentialRefs.username && c.credentialRefs.password)
  )
    warn("Enter username and password in Personal credentials.");
  c.headerPrefix = str(r.headerPrefix, "Bearer");
  if (grant === grants[3]) {
    if (!c.credentialRefs.manualToken)
      warn("Paste the access token privately in Authorization.");
  } else {
    c.tokenSelection = ["id", "id_token", "idtoken"].includes(
      str(r.tokenSelection ?? r.useTokenType).toLowerCase(),
    )
      ? "id"
      : "access";
    c.authorization = str(r.authUrl ?? r.authorizationUrl);
    c.device = str(r.deviceAuthorizationUrl);
    c.token = str(r.accessTokenUrl ?? r.tokenUrl);
    c.scope = str(r.scope);
    c.refreshUrl = str(r.refreshTokenUrl ?? r.refreshUrl);
    const auth = str(r.client_authentication ?? r.clientAuthentication);
    const confidential =
      grant !== grants[5] &&
      (grant === grants[1] ||
        (auth !== "none" && !!r.clientSecret) ||
        [
          "header",
          "body",
          "client_secret_basic",
          "client_secret_post",
        ].includes(auth));
    for (const k of ["web", "desktop"] as const) {
      if (["Both", k === "web" ? "Web" : "Desktop"].includes(registration))
        c[k].client = str(r.clientId);
      c[k].auth = !confidential
        ? "none"
        : auth === "body" || auth === "client_secret_post"
          ? "client_secret_post"
          : "client_secret_basic";
    }
    if (confidential && !c.credentialRefs.clientSecret)
      warn("Check client authentication and set the client secret privately.");
    for (const phase of ["auth", "token", "refresh"] as const) {
      const input =
        phase === "auth"
          ? (r.customAuthParams ?? r.authRequestParams)
          : phase === "token"
            ? (r.customTokenParams ?? r.tokenRequestParams)
            : (r.customRefreshParams ?? r.refreshRequestParams);
      const rows = params(input);
      if (input && !rows.length && !Array.isArray(input) && input !== "[]")
        warn("Review unrecognized OAuth parameters.");
      for (const entry of rows) {
        const row = obj(entry),
          key = str(row.key),
          value = str(row.value);
        const location = str(
          row.addTo ?? row.in ?? row.location,
          phase === "auth" ? "query" : "body",
        ).toLowerCase();
        const query = ["url", "query", "queryparams", "params"].includes(
          location,
        );
        const header = ["header", "headers"].includes(location);
        const group =
          phase === "auth"
            ? "authorizationParams"
            : phase === "refresh"
              ? query
                ? "refreshQuery"
                : header
                  ? "refreshHeaders"
                  : "refreshParams"
              : query
                ? "tokenQuery"
                : header
                  ? "exchangeHeaders"
                  : "tokenParams";
        if (
          (phase === "auth" && !query) ||
          (!header && !query && !["body", "form"].includes(location)) ||
          !validParameterName(group, key) ||
          (grant === grants[6] &&
            group === "tokenParams" &&
            /^username$/i.test(key)) ||
          typeof row.value !== "string"
        ) {
          warn(
            "An unsupported, private or managed OAuth parameter was omitted. Review " +
              phase +
              " settings.",
          );
          continue;
        }
        c[group].push({
          ...field(
            key,
            value &&
              !credentialReference(value) &&
              /secret|password|credential|token|verifier|assertion|api[-_]?key|authorization|cookie/i.test(
                key,
              )
              ? privateReference(group + "_" + String(c[group].length), value)
              : value,
          ),
          enabled:
            row.disabled !== true &&
            row.isEnabled !== false &&
            row.enabled !== false,
        });
      }
    }
    if (str(r.audience)) c.tokenParams.push(field("audience", str(r.audience)));
    c.resources = str(r.resource);
    for (const key of ["accessToken", "refreshToken", "idToken"] as const) {
      const value = str(r[key]);
      if (value)
        c.credentialRefs[key] =
          credentialReference(value) || privateReference(key, value);
    }
    if (r.expiresIn || r.expiresAt)
      warn("Check the cached token expiry in Authorization.");
  }
  attachOAuth(u, b, c);
}

function parameters(rows: Field[], addTo?: string) {
  return rows.map(({ key, value, enabled }) => ({
    key,
    value,
    isEnabled: enabled,
    ...(addTo ? { addTo, disabled: !enabled } : {}),
  }));
}
export function writeOAuth(
  input: OAuth,
  registration: string,
  rq: boolean,
  warn: (message: string) => void,
): Obj {
  const c = oauthDefaults(input);
  const desktop = registration === "Desktop";
  if (
    !registration &&
    (JSON.stringify(c.web) !== JSON.stringify(c.desktop) ||
      (c.desktopAuthorization && c.desktopAuthorization !== c.authorization))
  )
    throw Error("Choose Web or Desktop registration.");
  const reg: Registration = desktop ? c.desktop : c.web;
  const authUrl =
    desktop && c.desktopAuthorization
      ? c.desktopAuthorization
      : c.authorization;
  const code = c.grant === grants[0],
    manual = c.grant === grants[3],
    device = c.grant === grants[2];
  const browser = browserGrant(c.grant),
    implicit = c.grant === grants[5],
    password = c.grant === grants[6];
  const refs = c.credentialRefs;
  const login = password
    ? { username: refs.username ?? "", password: refs.password ?? "" }
    : {};
  const addTokenTo = c.placement === "query" ? "queryParams" : "header";
  if (browser) warn("Register a callback for the receiving client.");
  if (
    (manual && !refs.manualToken) ||
    (password && (!refs.username || !refs.password)) ||
    (!implicit && reg.auth !== "none" && !refs.clientSecret)
  )
    warn("Supply private credentials in the receiving client.");
  if (device)
    warn("Device authorization requires support in the receiving client.");
  if (c.issuer || c.revoke || c.resources || c.deviceParams.length || c.port)
    warn(
      "Issuer, revocation, resources, device parameters and loopback port require Native for exact preservation.",
    );
  const grant = code
    ? rq
      ? "authorization_code_pkce"
      : "authorization_code_with_pkce"
    : manual
      ? "manual"
      : device
        ? "device_authorization"
        : c.grant === grants[4]
          ? "authorization_code"
          : implicit
            ? "implicit"
            : password
              ? "password"
              : "client_credentials";
  if (rq) {
    if (refs.codeVerifier)
      warn(
        "Requestly generates the PKCE verifier. A custom verifier requires Native or Postman.",
      );
    if (c.placement === "query")
      warn(
        "Requestly uses an authorization header. Query token placement requires Native or Postman.",
      );
    if (
      c.refreshUrl ||
      c.tokenHeaders.length ||
      c.exchangeHeaders.length ||
      c.refreshHeaders.length ||
      c.tokenQuery.length ||
      c.refreshQuery.length
    )
      warn(
        "Requestly cannot represent separate refresh URLs, OAuth query rows or custom headers.",
      );
    if (reg.auth !== "none") warn("Check client authentication in Requestly.");
    return {
      config: {
        grantType: grant,
        ...(manual
          ? { token: refs.manualToken ?? "" }
          : {
              clientId: reg.client,
              ...login,
              ...(implicit ? {} : { tokenUrl: c.token }),
              scope: c.scope,
              ...(!implicit && reg.auth !== "none"
                ? { clientSecret: refs.clientSecret ?? "" }
                : {}),
              ...(browser
                ? {
                    authUrl,
                    callbackUrl: "",
                    mode: "hosted",
                    state: c.state,
                    ...(code ? { challengeMethod: c.challengeMethod } : {}),
                  }
                : {}),
              ...(device ? { deviceAuthorizationUrl: c.device } : {}),
            }),
      },
      headerPrefix: c.headerPrefix,
      tokenSelection: c.tokenSelection,
      customAuthParams: parameters(c.authorizationParams),
      customTokenParams: parameters(c.tokenParams),
      customRefreshParams: parameters(c.refreshParams),
    };
  }
  if (manual)
    return {
      accessToken: refs.manualToken ?? "",
      headerPrefix: c.headerPrefix,
      addTokenTo,
    };
  return {
    tokenName: c.name,
    grant_type: grant,
    clientId: reg.client,
    ...(implicit || reg.auth === "none"
      ? {}
      : {
          clientSecret: refs.clientSecret ?? "",
          client_authentication:
            reg.auth === "client_secret_post" ? "body" : "header",
        }),
    ...login,
    ...(browser ? { authUrl, state: c.state } : {}),
    ...(code
      ? {
          challengeAlgorithm: c.challengeMethod,
          ...(refs.codeVerifier ? { codeVerifier: refs.codeVerifier } : {}),
        }
      : {}),
    ...(implicit ? {} : { accessTokenUrl: c.token }),
    ...(device ? { deviceAuthorizationUrl: c.device } : {}),
    scope: c.scope,
    refreshTokenUrl: c.refreshUrl,
    headerPrefix: c.headerPrefix,
    addTokenTo,
    useTokenType: c.tokenSelection === "id" ? "idToken" : "accessToken",
    authRequestParams: parameters(c.authorizationParams, "queryParams"),
    tokenRequestParams: [
      ...parameters(c.tokenParams, "body"),
      ...parameters(c.tokenQuery, "queryParams"),
      ...parameters([...c.tokenHeaders, ...c.exchangeHeaders], "header"),
    ],
    refreshRequestParams: [
      ...parameters(c.refreshParams, "body"),
      ...parameters(c.refreshQuery, "queryParams"),
      ...parameters([...c.tokenHeaders, ...c.refreshHeaders], "header"),
    ],
  };
}

export function openApiOAuth(
  scheme: Obj,
  required: unknown,
  name: string,
  version: string,
) {
  if (
    scheme.type !== "oauth2" ||
    !Array.isArray(required) ||
    !required.every((x) => typeof x === "string")
  )
    return;
  const flows =
    version === "2.0" ? { [str(scheme.flow)]: scheme } : obj(scheme.flows);
  const keys = Object.keys(flows).filter((k) => !k.startsWith("x-"));
  if (keys.length !== 1) return;
  const key = keys[0] ?? "",
    f = obj(flows[key]);
  const c = blankOAuth();
  if (
    key === "authorizationCode" ||
    key === "accessCode" ||
    key === "implicit"
  ) {
    if (key === "implicit") c.grant = grants[5];
    c.authorization = str(f.authorizationUrl);
    if (!c.authorization) return;
  } else if (key === "password") {
    c.grant = grants[6];
  } else if (key === "clientCredentials" || key === "application") {
    c.grant = grants[1];
    c.web.auth = c.desktop.auth = "client_secret_basic";
  } else if (key === "deviceAuthorization" && version.startsWith("3.2.")) {
    c.grant = grants[2];
    c.device = str(f.deviceAuthorizationUrl);
    if (!c.device) return;
  } else return;
  c.token = str(f.tokenUrl);
  if (!c.token && c.grant !== grants[5]) return;
  c.name = name + " OAuth";
  c.refreshUrl = str(f.refreshUrl);
  c.scope = [...new Set(required)].sort().join(" ");
  return c;
}

// Prepare an editable publication draft. Only explicitly public endpoint
// fields and scope names can cross from execution into a security scheme.
export function publicOAuth(input: OAuth) {
  const c = oauthDefaults(input);
  if (c.grant === grants[3]) return;
  const names = c.scope.trim().split(/\s+/).filter(Boolean);
  const flow: Obj = {
    tokenUrl: c.token,
    scopes: Object.fromEntries(names.map((s) => [s, ""])),
  };
  if (c.refreshUrl) flow.refreshUrl = c.refreshUrl;
  let key = "clientCredentials";
  if (c.grant === grants[6]) key = "password";
  if (browserGrant(c.grant)) {
    key = c.grant === grants[5] ? "implicit" : "authorizationCode";
    if (key === "implicit") delete flow.tokenUrl;
    flow.authorizationUrl = c.authorization;
  }
  if (c.grant === grants[2]) {
    key = "deviceAuthorization";
    flow.deviceAuthorizationUrl = c.device;
  }
  return { scheme: { type: "oauth2", flows: { [key]: flow } }, scopes: names };
}
