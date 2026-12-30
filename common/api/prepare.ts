import {
  field,
  messageFields,
  type MessageSecurity,
  signed,
  type SignedMode,
  type Field,
  type Definition,
  type Entry,
  type Item,
  type Method,
} from "./rest.js";

import { vaultKey } from "./vault-references.js";
function decode(s: string) {
  try {
    return decodeURIComponent(s.replaceAll("+", " "));
  } catch {
    return s;
  }
}
function parts(raw: string) {
  const i = raw.indexOf("=");
  return {
    key: decode(i < 0 ? raw : raw.slice(0, i)),
    value: i < 0 ? "" : decode(raw.slice(i + 1)),
    bare: i < 0,
  };
}
export function encoded(row: Field) {
  if (row.raw !== undefined) {
    const p = parts(row.raw);
    if (row.key === p.key && row.value === p.value && row.bare === p.bare)
      return row.raw;
  }
  const escape = (s: string) =>
    encodeURIComponent(s.toWellFormed()).replace(
      /%7B%7B(.*?)%7D%7D/gi,
      (_, key: string) => "{{" + decode(key) + "}}",
    );
  return (
    escape(row.key) + (row.bare && !row.value ? "" : "=" + escape(row.value))
  );
}
export function urlText(d: Definition) {
  const params = d.params
    .filter((p) => p.enabled && (p.key || p.value || p.raw !== undefined))
    .map(encoded);
  return d.base + (params.length ? "?" + params.join("&") : "") + d.fragment;
}
// Keep the original spelling of untouched pairs and metadata for duplicate keys.
const pathPattern = /(?<!\{)\{([^{}\/?#]+)\}(?!\})/g;
export function pathRows(base: string, previous: Field[] = []) {
  const names = new Set(
    Array.from(base.matchAll(pathPattern), (m) => m[1] ?? ""),
  );
  return Array.from(
    names,
    (key) =>
      previous.find((f) => f.key === key) ?? { ...field(key), unset: true },
  );
}
export function resolveBase(d: Definition, resolve: (s: string) => string) {
  const rows = pathRows(d.base, d.paths);
  let start = 0,
    base = "";
  for (const match of d.base.matchAll(pathPattern)) {
    const name = match[1],
      f = rows.find((r) => r.key === name);
    if (!f || f.unset)
      throw new PreparationError("Missing path parameter: " + String(name));
    const v = resolve(f.value);
    base +=
      resolve(d.base.slice(start, match.index)) +
      (f.literal ? v : encodeURIComponent(v.toWellFormed()));
    start = match.index + match[0].length;
  }
  return base + resolve(d.base.slice(start));
}
export function editUrl(d: Definition, url: string): Definition {
  const hash = url.indexOf("#");
  const fragment = hash < 0 ? "" : url.slice(hash);
  const address = hash < 0 ? url : url.slice(0, hash);
  const split = address.indexOf("?");
  const base = split < 0 ? address : address.slice(0, split);
  const previous = d.params.filter((p) => p.enabled);
  const params: Field[] = (
    split < 0 ? [] : address.slice(split + 1).split("&")
  ).map((raw) => {
    const p = parts(raw);
    let index = previous.findIndex((row) => encoded(row) === raw);
    if (index < 0) index = previous.findIndex((row) => p.key === row.key);
    const prior = index < 0 ? undefined : previous.splice(index, 1)[0];
    return { ...field(), ...p, description: prior?.description ?? "", raw };
  });
  d.params.forEach((row, i) => {
    if (!row.enabled) params.splice(i, 0, row);
  });
  return { ...d, base, fragment, params, paths: pathRows(base, d.paths) };
}
export function effective(chain: (Entry | Item)[]) {
  let headers: { row: Field; source: string }[] = [];
  let auth: { config: Item["settings"]["auth"]; source: string } | undefined;
  for (const item of chain) {
    const source = item.name || "Untitled";
    const enabled = item.settings.headers.filter((h) => h.enabled && h.key);
    const replaced = new Set(enabled.map((h) => h.key.toLowerCase()));
    headers = headers.filter((h) => !replaced.has(h.row.key.toLowerCase()));
    headers.push(
      ...enabled.filter((h) => !h.suppress).map((row) => ({ source, row })),
    );
    if (item.settings.auth.mode !== "Inherit")
      auth = { source, config: item.settings.auth };
  }
  return { headers, auth };
}
export function soapHeaders(
  d: Definition,
  overridden: (key: string) => boolean,
  resolve = (s: string) => s,
) {
  const generated: [string, string][] = [];
  if (d.mode !== "SOAP" || !d.soap) return generated;
  const { version, action } = d.soap;
  if (!overridden("content-type")) {
    const value = version === "1.2" ? resolve(action) : "";
    generated.push([
      "Content-Type",
      version === "1.1"
        ? "text/xml; charset=utf-8"
        : "application/soap+xml; charset=utf-8" +
          (value ? '; action="' + quote(value) + '"' : ""),
    ]);
  }
  if (version === "1.1" && !overridden("soapaction"))
    generated.push(["SOAPAction", '"' + quote(resolve(action)) + '"']);
  return generated;
}
export class PreparationError extends Error {}
import { buildPayload, quote } from "./payload.js";
interface Signing {
  mode: SignedMode;
  options: Record<string, unknown>;
}
export interface Prepared {
  transport?: Definition["transport"] & {
    origins?: string[];
    forwardCredentials?: boolean;
    forwardFiles?: boolean;
    capture?: boolean;
    previewKiB?: number;
    wire?: boolean;
    omit?: string[];
    timeout?: number;
  };
  messageSecurity?: MessageSecurity;
  messageAction?: string;
  soapAuto?: boolean;
  fileAuth?: {
    mode: "aws" | "digest" | "hawk" | "edgegrid";
    algorithm: string;
    payload: string;
    signature: string;
    message: string;
    canonical?: string;
    key?: string;
    content?: string;
    limit?: number;
  };
  signing?: Signing;
  negotiate?: Signing;
  oauthOverride?: { placement?: "query" | "header"; prefix?: string };
  payload?: ReturnType<typeof buildPayload>;
  address: string;
  method: Method;
  body: string;
  headers: [string, string][];
}
import { activeJson } from "./json.js";
export function prepare(
  item: Item,
  parents: Entry[],
  variables: Field[],
  personal: Field[],
  literal = false,
  used?: (key: string, value: string) => void,
  credentialUsed?: (v: string) => void,
  windowsSession = false,
  temporary: Field[] = [],
): Prepared {
  const d = item.request;
  const transport = d.transport;
  if (transport?.literal)
    return {
      address: d.base,
      method: d.method,
      body: "",
      headers: [],
      transport,
    };
  const values = new Map<string, string>();
  const definitions = new Map<string, Field>();
  for (const f of [
    ...parents.flatMap((p) => p.settings.variables),
    ...item.settings.variables,
    ...variables,
  ])
    if (f.enabled && f.key) {
      values.set(f.key, f.value);
      definitions.set(f.key, f);
    }
  for (const f of personal)
    if (f.enabled && f.key) {
      values.set(f.key, f.value);
      if (f.secure) definitions.set(f.key, f);
    }
  // Script-local overrides participate in ordinary lookup only.
  const local = new Map(
    temporary.filter((f) => f.enabled).map((f) => [f.key, f.value]),
  );
  // Bound expansion while replacing. A small template can repeat a large value.
  let remaining = 2097152;
  function charge(size: number) {
    remaining -= size;
    if (remaining < 0)
      throw new PreparationError("Prepared request exceeds the size limit.");
  }
  const substitute = (s: string, escape = false) => {
    charge(s.length);
    if (transport?.verbatim) return s;
    return s.replace(/\{\{([^{}]+)\}\}/g, (_: string, name: string) => {
      function resolve(ref: string): string {
        const key = vaultKey(ref, definitions);
        if (key === undefined)
          throw new PreparationError("Unresolved Vault reference.");
        const value = ref.startsWith("vault#")
          ? definitions.get(key)?.value
          : ((key === ref ? local.get(key) : undefined) ?? values.get(key));
        if (
          value === undefined &&
          transport?.missing &&
          !ref.startsWith("vault")
        )
          return _;
        if (value === undefined)
          throw new PreparationError("Missing variable: " + ref);
        used?.(key, value);
        return value;
      }
      const ref = name.trim();
      const original = resolve(ref);
      const v =
        (definitions.get(ref)?.secure && !local.has(ref)) ||
        ref.startsWith("vault:") ||
        ref.startsWith("vault#")
          ? original
          : original.replace(
              /\{\{(vault(?:\??:|#)[^{}]+)\}\}/g,
              (_, key: string) => {
                const replacement = resolve(key.trim());
                charge(replacement.length);
                return replacement;
              },
            );
      const value = escape ? encodeURIComponent(v.toWellFormed()) : v;
      charge(Math.max(0, value.length - _.length));
      return value;
    });
  };
  const params = d.params
    .filter((p) => p.enabled && (p.key || p.value || p.raw !== undefined))
    .map((p) => substitute(encoded(p), true));
  const { headers, auth } = effective([...parents, item]);
  const pairs: [string, string][] = headers.map(({ row }) => [
    substitute(row.key),
    substitute(row.value),
  ]);
  if (
    d.mode === "GraphQL" &&
    !pairs.some(([key]) => key.toLowerCase() === "content-type") &&
    ![...parents, item].some((e) =>
      e.settings.headers.some(
        (h) =>
          h.enabled && h.suppress && h.key.toLowerCase() === "content-type",
      ),
    )
  )
    pairs.push(["Content-Type", "application/json"]);
  const beforeSoap = pairs.length;
  pairs.push(
    ...soapHeaders(
      d,
      (key) =>
        pairs.some(([name]) => name.toLowerCase() === key) ||
        [...parents, item].some((e) =>
          e.settings.headers.some(
            (h) => h.enabled && h.suppress && h.key.toLowerCase() === key,
          ),
        ),
      substitute,
    ),
  );
  const a =
    transport?.collision === "manual" &&
    pairs.some(([k]) => k.toLowerCase() === "authorization") &&
    auth?.config.mode !== "API key"
      ? undefined
      : auth?.config;
  const omit = [...parents, item]
    .flatMap((x) => x.settings.headers)
    .filter(
      (h) =>
        h.enabled &&
        h.suppress &&
        !pairs.some(([k]) => k.toLowerCase() === h.key.toLowerCase()),
    )
    .map((h) => h.key.toLowerCase())
    .filter((k) =>
      [
        "host",
        "content-length",
        "accept-encoding",
        "connection",
        "user-agent",
        "transfer-encoding",
      ].includes(k),
    );
  const extra: Pick<Prepared, "signing" | "transport"> =
    transport || omit.length ? { transport: { ...transport, omit } } : {};
  if (a && signed(a.mode)) {
    let options: unknown;
    try {
      options =
        a.mode === "NTLM" && windowsSession
          ? { current: true }
          : (JSON.parse(a.value, (_key: string, value: unknown) =>
              typeof value === "string" ? substitute(value) : value,
            ) as unknown);
    } catch (e) {
      if (e instanceof PreparationError) throw e;
      throw new PreparationError("Invalid authentication settings.");
    }
    if (!options || typeof options !== "object" || Array.isArray(options))
      throw new PreparationError("Invalid authentication settings.");
    extra.signing = {
      mode: a.mode,
      options: options as Record<string, unknown>,
    };
  }
  if (a?.mode === "OAuth 2.0" || extra.signing) {
    for (let i = pairs.length - 1; i >= 0; i--)
      if (pairs[i]?.[0].toLowerCase() === "authorization") pairs.splice(i, 1);
  } else if (a && a.mode !== "No Auth" && a.mode !== "Inherit") {
    const value = substitute(a.value);
    const key = a.mode === "API key" ? substitute(a.key) : "Authorization";
    if (!key || !value)
      throw new PreparationError("Complete the authorization fields.");
    credentialUsed?.(value);
    if (a.mode === "API key" && a.query) {
      const keep = params.filter(
        (p) => transport?.collision === "both" || parts(p).key !== key,
      );
      if (transport?.collision !== "manual" || keep.length === params.length)
        params.splice(
          0,
          params.length,
          ...keep,
          encodeURIComponent(key.toWellFormed()) +
            "=" +
            encodeURIComponent(value.toWellFormed()),
        );
    } else {
      const manual = pairs.some(([k]) => k.toLowerCase() === key.toLowerCase());
      if (!transport?.collision || transport.collision === "generated")
        for (let i = pairs.length - 1; i >= 0; i--)
          if (pairs[i]?.[0].toLowerCase() === key.toLowerCase())
            pairs.splice(i, 1);
      let credential = value;
      if (a.mode === "Basic") {
        const bytes = new TextEncoder().encode(substitute(a.key) + ":" + value);
        credential =
          "Basic " +
          btoa(Array.from(bytes, (c) => String.fromCharCode(c)).join(""));
      }
      if (a.mode === "Bearer token") credential = "Bearer " + value;
      credentialUsed?.(credential);
      if (!manual || transport?.collision !== "manual")
        pairs.push([key, credential]);
    }
  }
  let address =
    resolveBase(d, substitute) + (params.length ? "?" + params.join("&") : "");
  const parsed = URL.parse(address);
  if (parsed && (parsed.username || parsed.password)) {
    if (
      (!a || a.mode === "No Auth" || a.mode === "Inherit") &&
      !pairs.some(([key]) => key.toLowerCase() === "authorization")
    ) {
      const secret = decode(parsed.password.replaceAll("+", "%2B"));
      const bytes = new TextEncoder().encode(
        decode(parsed.username.replaceAll("+", "%2B")) + ":" + secret,
      );
      const value =
        "Basic " +
        btoa(Array.from(bytes, (c) => String.fromCharCode(c)).join(""));
      if (secret) credentialUsed?.(secret);
      credentialUsed?.(value);
      pairs.push(["Authorization", value]);
    }
    address = address.replace(/^(https?:\/\/)[^/?#]*@/i, "$1");
  }
  let body = "";
  if (d.mode === "Multipart" || d.mode === "Binary") {
    const suppress = [...parents, item].some((x) =>
      x.settings.headers.some(
        (h) =>
          h.enabled && h.suppress && h.key.toLowerCase() === "content-type",
      ),
    );
    try {
      return {
        ...extra,
        address,
        method: d.method,
        headers: pairs,
        body,
        payload: buildPayload(d, pairs, suppress, (s) =>
          literal ? s : substitute(s),
        ),
      };
    } catch (e) {
      throw new PreparationError(
        e instanceof Error ? e.message : "Invalid payload.",
      );
    }
  }
  if (d.mode === "Form") {
    const data = new URLSearchParams();
    for (const f of d.form)
      if (f.enabled && f.key)
        data.append(
          literal ? f.key : substitute(f.key),
          literal ? f.value : substitute(f.value),
        );
    body = data.toString();
  } else if (d.mode !== "None") {
    let text = d.body;
    if (d.mode === "JSON" && d.stripComments && !literal) {
      try {
        text = activeJson(text);
      } catch {
        throw new PreparationError("Unclosed JSON block comment.");
      }
    }
    body = literal ? text : substitute(text);
  }
  const result: Prepared = {
    ...extra,
    address,
    method: d.method,
    headers: pairs,
    body,
  };
  if (d.mode === "SOAP") {
    if (d.soap?.attachments?.length)
      result.soapAuto = pairs
        .slice(beforeSoap)
        .some(([k]) => k === "Content-Type");
    if (d.soap?.addressing) result.messageAction = substitute(d.soap.action);
    const policy = [...parents, item].findLast(
      (x) => x.settings.messageSecurity,
    )?.settings.messageSecurity;
    if (policy?.mode === "Enabled" && !transport?.skipSecurity) {
      const resolved = { ...policy };
      for (const field of messageFields) {
        const template = policy[field];
        if (template) {
          const value = substitute(template);
          resolved[field] = value;
          if (field !== "username") credentialUsed?.(value);
        }
      }
      result.messageSecurity = resolved;
    }
  }
  return result;
}

// Only values referenced by the active template belong in the preparation call.
// In particular an unrelated desktop session variable must never leave the device.
export function referencedTemporary(
  item: Item,
  parents: Entry[],
  literal: boolean,
  rows: Field[],
) {
  const keys = new Set<string>();
  function scan(s: string) {
    for (const match of s.matchAll(/\{\{([^{}]+)\}\}/g))
      if (match[1]) keys.add(match[1].trim());
  }
  const d = item.request;
  scan(d.base);
  if (d.mode === "SOAP") {
    if (d.soap?.addressing) scan(d.soap.action);
    const policy = [...parents, item].findLast(
      (x) => x.settings.messageSecurity,
    )?.settings.messageSecurity;
    if (policy?.mode === "Enabled")
      for (const field of messageFields) scan(policy[field] ?? "");
  }
  for (const [, value] of soapHeaders(d, (key) =>
    [...parents, item].some((x) =>
      x.settings.headers.some((h) => h.enabled && h.key.toLowerCase() === key),
    ),
  ))
    scan(value);
  for (const path of d.paths ?? []) scan(path.value);
  for (const row of d.params) if (row.enabled) scan(encoded(row));
  const { headers, auth } = effective([...parents, item]);
  for (const { row } of headers) {
    scan(row.key);
    scan(row.value);
  }
  const a =
    d.transport?.collision === "manual" &&
    headers.some(({ row }) => row.key.toLowerCase() === "authorization") &&
    auth?.config.mode !== "API key"
      ? undefined
      : auth?.config;
  if (a && signed(a.mode)) scan(a.value);
  if (a && ["Basic", "API key", "Bearer token"].includes(a.mode)) {
    if (a.mode !== "Bearer token") scan(a.key);
    scan(a.value);
  }
  if (!literal && d.mode !== "None") {
    if (d.mode === "Form") {
      for (const row of d.form)
        if (row.enabled && row.key) {
          scan(row.key);
          scan(row.value);
        }
    } else if (d.mode === "Multipart" && d.payload) {
      if (d.payload.custom) scan(d.payload.boundary);
      for (const p of d.payload.parts)
        if (p.enabled) {
          if (!p.override) {
            scan(p.key);
            if (p.filename === "Custom") scan(p.name);
            if (p.media === "Explicit") scan(p.mime);
          }
          if (p.kind === "Text") scan(p.value);
          for (const h of p.headers)
            if (h.enabled) {
              scan(h.key);
              scan(h.value);
            }
        }
    } else if (d.mode !== "Binary")
      scan(d.mode === "JSON" && d.stripComments ? activeJson(d.body) : d.body);
  }
  return rows.filter((row) => keys.has(row.key));
}
