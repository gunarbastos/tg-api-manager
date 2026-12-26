import { Job } from "./transfers.js";
import type { Execution } from "../../../common/api/rest.js";
import {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  sign,
} from "node:crypto";
import type { Prepared } from "../../../common/api/prepare.js";
import { validPrefix } from "../../../common/api/oauth.js";
import { Problem } from "./library.js";
import { cryptoOperation, object, text } from "./script-crypto.js";

type Options = Record<string, unknown>;
const escape = (s: string) =>
  encodeURIComponent(s).replace(
    /[!'()*]/g,
    (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase(),
  );
const quote = (s: string) => '"' + s.replace(/["\\]/g, (c) => "\\" + c) + '"';
const hash = (data: string | Buffer, algorithm = "sha256") =>
  createHash(algorithm).update(data).digest("hex");
const mac = (key: string | Buffer, s: string, algorithm = "sha256") =>
  createHmac(algorithm, key).update(s).digest();
function requireText(p: Options, k: string) {
  const v = text(p[k]);
  if (!v) throw new Problem("Missing authentication field: " + k);
  return v;
}
function ordered(entries: [string, string][]) {
  return entries
    .map(([k, v]) => [escape(k), escape(v)] as const)
    .sort(([a, x], [b, y]) =>
      a < b ? -1 : a > b ? 1 : x < y ? -1 : x > y ? 1 : 0,
    )
    .map(([k, v]) => k + "=" + v)
    .join("&");
}
function append(req: Prepared, fields: [string, string][]) {
  req.address +=
    (req.address.includes("?") ? "&" : "?") +
    fields.map(([k, v]) => escape(k) + "=" + escape(v)).join("&");
}
function set(req: Prepared, key: string, value: string) {
  req.headers = req.headers.filter(
    ([name]) => name.toLowerCase() !== key.toLowerCase(),
  );
  req.headers.push([key, value]);
}
function headers(req: Prepared) {
  const values = new Map<string, string>();
  for (const [k, v] of req.headers) {
    const name = k.toLowerCase(),
      old = values.get(name);
    values.set(
      name,
      (old !== undefined ? old + "," : "") + v.trim().replace(/[ \t]+/g, " "),
    );
  }
  return values;
}
const preparedBodies = new WeakMap<NonNullable<Prepared["payload"]>, Buffer>();
function localFile(req: Prepared) {
  return (
    !!req.payload &&
    !preparedBodies.has(req.payload) &&
    req.payload.segments.some((segment) => "file" in segment)
  );
}
function body(req: Prepared) {
  if (!req.payload) return Buffer.from(req.body);
  const generated = preparedBodies.get(req.payload);
  if (generated) return generated;
  return Buffer.concat(
    req.payload.segments.map((part) => {
      if ("hex" in part) return Buffer.from(part.hex, "hex");
      if ("text" in part) return Buffer.from(part.text);
      throw new Problem(
        "Signing a selected file requires an explicit payload hash.",
      );
    }),
  );
}
function unix(value: unknown) {
  if (typeof value === "number") return String(value);
  return text(value) || String(Math.floor(Date.now() / 1000));
}
function timestamp(value: unknown) {
  const date =
    value === undefined || value === ""
      ? new Date()
      : new Date(typeof value === "number" ? value : text(value));
  if (Number.isNaN(date.getTime()))
    throw new Problem("Invalid signing timestamp.");
  return date.toISOString().slice(0, 19);
}
function jwt(req: Prepared, p: Options) {
  const alg = text(p.algorithm, "HS256");
  if (!/^(?:none|EdDSA|(?:HS|RS|PS|ES)(?:256|384|512))$/.test(alg))
    throw new Problem("Unsupported JWT algorithm.");
  const part = (data: unknown) =>
    Buffer.from(JSON.stringify(data)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const claims = {
    ...(p.timestamps !== false ? { iat: now } : {}),
    ...(typeof p.expiresIn === "number" ? { exp: now + p.expiresIn } : {}),
    ...object(p.claims ?? {}),
  };
  const input =
    part({ typ: "JWT", ...object(p.header ?? {}), alg }) + "." + part(claims);
  const signature =
    alg === "none"
      ? { data: "" }
      : cryptoOperation({
          action: "sign",
          algorithm: alg,
          key: Buffer.from(
            requireText(p, "key"),
            p.keyEncoding === "base64" ? "base64" : "utf8",
          ).toString("base64"),
          data: Buffer.from(input).toString("base64"),
          signatureFormat: "ieee-p1363",
        });
  if (typeof signature === "boolean") throw new Problem("JWT signing failed.");
  const token =
    input + "." + Buffer.from(signature.data, "base64").toString("base64url");
  const prefix = text(p.prefix, "Bearer");
  if (p.placement === "query")
    append(req, [[text(p.name, "access_token"), token]]);
  else
    set(
      req,
      text(p.name, "Authorization"),
      prefix ? prefix + " " + token : token,
    );
  return token;
}

export function aws(req: Prepared, p: Options) {
  const url = new URL(req.address);
  const access = requireText(p, "accessKey"),
    secret = requireText(p, "secretKey");
  const region = requireText(p, "region"),
    service = requireText(p, "service");
  const session = text(p.sessionToken),
    query = p.placement === "query";
  const iso =
    typeof p.timestamp === "string" && /^\d{8}T\d{6}Z$/.test(p.timestamp)
      ? p.timestamp
      : timestamp(p.timestamp).replace(/[-:]/g, "") + "Z";
  const day = iso.slice(0, 8),
    scope = [day, region, service, "aws4_request"].join("/");
  const marker = localFile(req) ? randomUUID() : "";
  const payload =
    text(p.payloadHash) ||
    (p.unsigned === true || (query && service === "s3" && p.unsigned !== false)
      ? "UNSIGNED-PAYLOAD"
      : marker || hash(body(req)));
  if (!query) {
    set(req, "X-Amz-Date", iso);
    if (session) set(req, "X-Amz-Security-Token", session);
    if (service === "s3" || p.contentHash === true)
      set(req, "X-Amz-Content-Sha256", payload);
  }
  const signed = headers(req);
  signed.set("host", url.host);
  for (const name of [
    "authorization",
    "connection",
    "expect",
    "transfer-encoding",
    "user-agent",
    "x-amzn-trace-id",
  ])
    signed.delete(name);
  const names = [...signed.keys()].sort(),
    list = names.join(";");
  const lines = names
    .map((k) => k + ":" + (signed.get(k) ?? "") + "\n")
    .join("");
  if (query) {
    const expires = Number(p.expires ?? 900);
    if (!Number.isInteger(expires) || expires < 1 || expires > 604800)
      throw new Problem("Use an expiration between 1 and 604800 seconds.");
    append(req, [
      ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
      ["X-Amz-Credential", access + "/" + scope],
      ["X-Amz-Date", iso],
      ["X-Amz-Expires", String(expires)],
      ["X-Amz-SignedHeaders", list],
    ]);
    if (session) append(req, [["X-Amz-Security-Token", session]]);
  }
  const path =
    service === "s3"
      ? url.pathname
      : url.pathname.split("/").map(escape).join("/");
  const params = ordered([...new URL(req.address).searchParams]);
  const canonical = [req.method, path, params, lines, list, payload].join("\n");
  const message = ["AWS4-HMAC-SHA256", iso, scope, hash(canonical)].join("\n");
  const key = mac(
    mac(mac(mac("AWS4" + secret, day), region), service),
    "aws4_request",
  );
  const signature =
    payload === marker ? randomUUID() : mac(key, message).toString("hex");
  if (payload === marker)
    req.fileAuth = {
      mode: "aws",
      algorithm: "sha256",
      key: key.toString("base64"),
      payload,
      signature,
      canonical,
      message: ["AWS4-HMAC-SHA256", iso, scope].join("\n") + "\n",
    };
  if (query) append(req, [["X-Amz-Signature", signature]]);
  else
    set(
      req,
      "Authorization",
      "AWS4-HMAC-SHA256 Credential=" +
        access +
        "/" +
        scope +
        ", SignedHeaders=" +
        list +
        ", Signature=" +
        signature,
    );
  return signature;
}

export function digest(req: Prepared, p: Options, challenge?: string) {
  const fields: Record<string, string> = {};
  if (challenge) {
    const directive = /\bDigest\s+(.+)/i.exec(challenge)?.[1];
    if (!directive) throw new Problem("Missing Digest challenge.");
    for (const part of directive.matchAll(
      /([\w-]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^,\s]+))/g,
    )) {
      if (part[1])
        fields[part[1].toLowerCase()] = (part[2] ?? part[3] ?? "").replace(
          /\\(.)/g,
          "$1",
        );
    }
  }
  const username = requireText(p, "username"),
    password = text(p.password),
    realm = fields.realm ?? text(p.realm),
    nonce = fields.nonce ?? requireText(p, "nonce");
  const algorithm = challenge
    ? (fields.algorithm ?? "MD5")
    : text(p.algorithm, "MD5");
  const digestName = algorithm.toLowerCase().replace(/-sess$/, "");
  const method = {
    md5: "md5",
    "sha-256": "sha256",
    "sha-512-256": "sha512-256",
    "sha-512/256": "sha512-256",
  }[digestName];
  if (!method) throw new Problem("Unsupported Digest algorithm.");
  const H = (value: string | Buffer) => hash(value, method);
  const supported = fields.qop?.split(",").map((s) => s.trim());
  const qop =
    challenge && !fields.qop
      ? ""
      : text(p.qop) ||
        ((supported ?? ["auth"]).includes("auth") ? "auth" : "auth-int");
  if (
    qop &&
    (!["auth", "auth-int"].includes(qop) ||
      (supported && !supported.includes(qop)))
  )
    throw new Problem("Unsupported Digest quality of protection.");
  const nc =
    typeof p.nc === "number"
      ? p.nc.toString(16).padStart(8, "0")
      : text(p.nc, "00000001");
  const cnonce = text(p.cnonce) || randomBytes(16).toString("hex");
  const url = new URL(req.address),
    uri = url.pathname + url.search;
  const session = /-sess$/i.test(algorithm);
  let ha1 = H([username, realm, password].join(":"));
  if (session) ha1 = H([ha1, nonce, cnonce].join(":"));
  const local = qop === "auth-int" && localFile(req);
  const payload = local ? randomUUID() : "";
  const canonical =
    req.method +
    ":" +
    uri +
    (qop === "auth-int" ? ":" + (payload || H(body(req))) : "");
  const message = [ha1, nonce, ...(qop ? [nc, cnonce, qop] : []), ""].join(":");
  const response = local ? randomUUID() : H(message + H(canonical));
  if (local)
    req.fileAuth = {
      mode: "digest",
      algorithm: method,
      payload,
      signature: response,
      canonical,
      message,
    };
  const opaque = fields.opaque ?? text(p.opaque);
  const params = [
    "username=" + quote(username),
    "realm=" + quote(realm),
    "nonce=" + quote(nonce),
    "uri=" + quote(uri),
    "algorithm=" + algorithm,
    "response=" + quote(response),
  ];
  if (opaque) params.push("opaque=" + quote(opaque));
  if (qop) params.push("qop=" + qop, "nc=" + nc);
  if (qop || session) params.push("cnonce=" + quote(cnonce));
  set(req, "Authorization", "Digest " + params.join(", "));
}

export function oauth1(req: Prepared, p: Options) {
  const method = text(p.signatureMethod, "HMAC-SHA1");
  const url = new URL(req.address);
  const form =
    headers(req).get("content-type")?.split(";")[0]?.trim().toLowerCase() ===
    "application/x-www-form-urlencoded";
  const fields: [string, string][] = [
    ["oauth_consumer_key", requireText(p, "consumerKey")],
    ["oauth_signature_method", method],
    ["oauth_timestamp", unix(p.timestamp)],
    ["oauth_nonce", text(p.nonce) || randomUUID()],
  ];
  if (p.version !== false) fields.push(["oauth_version", "1.0"]);
  for (const [name, field] of [
    ["token", "oauth_token"],
    ["callback", "oauth_callback"],
    ["verifier", "oauth_verifier"],
  ] as const)
    if (p[name]) fields.push([field, text(p[name])]);
  const params = ordered([
    ...url.searchParams,
    ...(form ? [...new URLSearchParams(req.body)] : []),
    ...fields,
  ]);
  const base = [req.method, url.origin + url.pathname, params]
    .map(escape)
    .join("&");
  const secret = requireText(p, "consumerSecret"),
    key = escape(secret) + "&" + escape(text(p.tokenSecret));
  if (!/^(?:PLAINTEXT|RSA-SHA1|HMAC-SHA(?:1|256|512))$/.test(method))
    throw new Problem("Unsupported OAuth 1.0a signature method.");
  const signature =
    method === "PLAINTEXT"
      ? key
      : method === "RSA-SHA1"
        ? sign("sha1", Buffer.from(base), secret).toString("base64")
        : mac(key, base, method.slice(5)).toString("base64");
  fields.push(["oauth_signature", signature]);
  if (p.placement === "query") append(req, fields);
  else if (p.placement === "form") {
    if (!form || req.payload)
      throw new Problem(
        "Use a URL-encoded form to place OAuth parameters in the body.",
      );
    req.body += (req.body ? "&" : "") + ordered(fields);
  } else
    set(
      req,
      "Authorization",
      "OAuth " +
        (p.realm ? "realm=" + quote(escape(text(p.realm))) + ", " : "") +
        fields.map(([k, v]) => k + "=" + quote(escape(v))).join(", "),
    );
  return signature;
}

function hawk(req: Prepared, p: Options) {
  const algorithm = text(p.algorithm, "sha256").toLowerCase().replace("-", "");
  if (!["sha1", "sha256"].includes(algorithm))
    throw new Problem("Unsupported Hawk algorithm.");
  const id = requireText(p, "id"),
    key = requireText(p, "key"),
    ts = unix(p.timestamp),
    nonce = text(p.nonce) || randomBytes(8).toString("hex");
  const url = new URL(req.address),
    ext = text(p.ext),
    app = text(p.app),
    dlg = text(p.dlg);
  const content =
    headers(req).get("content-type")?.split(";")[0]?.trim().toLowerCase() ?? "";
  const local = p.payloadHash === true && localFile(req);
  const payload = local
    ? randomUUID()
    : p.payloadHash === true
      ? createHash(algorithm)
          .update("hawk.1.payload\n" + content + "\n")
          .update(body(req))
          .update("\n")
          .digest("base64")
      : "";
  const normalized = [
    "hawk.1.header",
    ts,
    nonce,
    req.method,
    url.pathname + url.search,
    url.hostname,
    url.port || (url.protocol === "https:" ? "443" : "80"),
    payload,
    ext.replaceAll("\\", "\\\\").replaceAll("\n", "\\n"),
    ...(app ? [app, dlg] : []),
    "",
  ].join("\n");
  const values = {
    id,
    ts,
    nonce,
    hash: payload,
    ext,
    mac: local
      ? randomUUID()
      : mac(key, normalized, algorithm).toString("base64"),
    app,
    dlg,
  };
  if (local)
    req.fileAuth = {
      mode: "hawk",
      algorithm,
      key: Buffer.from(key).toString("base64"),
      payload,
      signature: values.mac,
      content,
      message: normalized,
    };
  set(
    req,
    "Authorization",
    "Hawk " +
      Object.entries(values)
        .filter(([, v]) => v)
        .map(([k, v]) => k + "=" + quote(v))
        .join(", "),
  );
}
function edgegrid(req: Prepared, p: Options) {
  const url = new URL(req.address);
  const stamp =
    text(p.timestamp) || timestamp(undefined).replaceAll("-", "") + "+0000";
  const auth =
    "EG1-HMAC-SHA256 client_token=" +
    requireText(p, "clientToken") +
    ";access_token=" +
    requireText(p, "accessToken") +
    ";timestamp=" +
    stamp +
    ";nonce=" +
    (text(p.nonce) || randomUUID()) +
    ";";
  const values = headers(req);
  const names = Array.isArray(p.headers)
    ? p.headers.map((v: unknown) => text(v).toLowerCase())
    : [];
  const lines = names
    .filter((n) => values.has(n))
    .map((n) => n + ":" + (values.get(n) ?? ""))
    .join("\t");
  const limit = Number(p.maxBody ?? 131072);
  if (!Number.isSafeInteger(limit) || limit < 0)
    throw new Problem("Invalid EdgeGrid body length.");
  const local = req.method === "POST" && localFile(req);
  const data =
    req.method === "POST" && !local
      ? body(req).subarray(0, limit)
      : Buffer.alloc(0);
  const payload = local
    ? randomUUID()
    : data.length
      ? createHash("sha256").update(data).digest("base64")
      : "";
  const message = [
    req.method,
    url.protocol.slice(0, -1),
    url.host,
    url.pathname + url.search,
    lines,
    payload,
    auth,
  ].join("\t");
  const key = mac(requireText(p, "clientSecret"), stamp).toString("base64");
  const signature = local ? randomUUID() : mac(key, message).toString("base64");
  if (local)
    req.fileAuth = {
      mode: "edgegrid",
      algorithm: "sha256",
      payload,
      signature,
      key: Buffer.from(key).toString("base64"),
      message,
      limit,
    };
  set(req, "Authorization", auth + "signature=" + signature);
}

export function signPrepared(
  req: Prepared,
  native: boolean,
  secrets: Set<string>,
  transfer?: Execution["transfer"],
) {
  const signing = req.signing;
  if (!signing) return;
  const { mode, options: p } = signing;
  if (!native && req.payload && localFile(req)) {
    if (!transfer) throw new Problem("Missing attachment metadata.");
    const job = new Job();
    try {
      const plan = job.plan(req, transfer);
      preparedBodies.set(req.payload, Buffer.concat([...plan.read()]));
    } finally {
      job.close();
    }
  }
  delete req.signing;
  for (const name of [
    "password",
    "key",
    "secretKey",
    "sessionToken",
    "token",
    "consumerSecret",
    "tokenSecret",
    "accessToken",
    "clientToken",
    "clientSecret",
  ])
    if (typeof p[name] === "string" && p[name]) secrets.add(p[name]);
  try {
    switch (mode) {
      case "JWT":
        secrets.add(jwt(req, p));
        break;
      case "AWS Signature v4":
        secrets.add(aws(req, p));
        break;
      case "OAuth 1.0a":
        secrets.add(oauth1(req, p));
        break;
      case "Hawk":
        hawk(req, p);
        break;
      case "Akamai EdgeGrid":
        edgegrid(req, p);
        break;
      case "Digest":
        if (p.automatic === false) {
          if (p.nonce) digest(req, p);
        } else req.negotiate = { mode, options: p };
        break;
      case "NTLM":
      case "Negotiate":
        if (!native && (mode === "Negotiate" || p.current === true))
          throw new Problem(
            "Integrated authentication requires Desktop or the Local Connector.",
          );
        if (mode === "NTLM" && p.current !== true) requireText(p, "username");
        req.negotiate = { mode, options: p };
        break;
    }
  } catch (e) {
    if (e instanceof Problem) throw e;
    throw new Problem(
      "Could not sign the request. Check credentials and signing parameters.",
    );
  }
}

export function oauthOverride(
  input: string,
): NonNullable<Prepared["oauthOverride"]> {
  const o = object(JSON.parse(input));
  const { placement, prefix } = o;
  if (
    (placement !== undefined &&
      placement !== "header" &&
      placement !== "query") ||
    (prefix !== undefined &&
      (typeof prefix !== "string" || !validPrefix(prefix)))
  )
    throw new Problem("Invalid OAuth placement or prefix.");
  return {
    ...(placement === undefined ? {} : { placement }),
    ...(prefix === undefined ? {} : { prefix }),
  };
}

import * as ntlm from "@node-ntlm/core";
export function ntlmHeader(req: Prepared, challenge?: string) {
  const options = req.negotiate?.options;
  if (!options || options.current === true)
    throw new Problem("A personal Windows session requires Windows Desktop.");
  const workstation = text(options.workstation),
    domain = text(options.domain);
  if (!challenge) return ntlm.createType1Message({ workstation, domain });
  const token = /\bNTLM\s+([a-z0-9+/=]+)/i.exec(challenge)?.[1];
  if (!token) throw new Problem("Missing NTLM challenge.");
  try {
    const decoded = ntlm.parseType2Message("NTLM " + token);
    if (
      decoded.signature.toString("ascii") !== "NTLMSSP\0" ||
      decoded.serverChallenge.length !== 8
    )
      throw new Problem("Invalid NTLM challenge.");
    if (options.version === 1) delete decoded.targetInfo;
    else if (!(decoded.negotiateFlags & 0x80000) || !decoded.targetInfo?.length)
      throw new Problem("This challenge does not offer NTLMv2.");
    return ntlm.createType3Message(decoded, {
      username: requireText(options, "username"),
      password: text(options.password),
      workstation,
      domain,
    });
  } catch (e) {
    if (e instanceof Problem) throw e;
    throw new Problem("Invalid NTLM challenge or credentials.");
  }
}
