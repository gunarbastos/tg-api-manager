import type { Authorization } from "./rest.js";
import { utf8 } from "./script-utf8.js";

type Exchange = (op: string, payload: unknown) => unknown;
type Options = Record<string, unknown>;
type Binary = string | Uint8Array;
type Input = Binary | { personal: string };
type Format = "bytes" | "hex" | "base64" | "base64url" | "text";
type Bytes = Uint8Array & { toBase64(): string; toHex(): string };
const array = Uint8Array as typeof Uint8Array & {
  fromBase64(s: string): Bytes;
  fromHex(s: string): Bytes;
};
function bytes(value: Binary): Bytes {
  if (typeof value === "string") return utf8.encode(value) as Bytes;
  if (value instanceof Uint8Array) return value as Bytes;
  throw Error("Expected text or Uint8Array");
}
function format(data: Uint8Array, encoding: Format = "hex") {
  const v = bytes(data);
  switch (encoding) {
    case "hex":
      return v.toHex();
    case "bytes":
      return v;
    case "base64":
      return v.toBase64();
    case "base64url":
      return v
        .toBase64()
        .replaceAll("+", "-")
        .replaceAll("/", "_")
        .replace(/=+$/, "");
    case "text":
      return utf8.decode(v);
    default:
      throw Error("Unsupported output encoding");
  }
}
function raw(value: Binary, encoding?: string) {
  if (typeof value === "string") {
    if (encoding === "hex") return array.fromHex(value);
    if (encoding === "base64") return array.fromBase64(value);
    if (encoding === "base64url")
      return array.fromBase64(value.replaceAll("-", "+").replaceAll("_", "/"));
  }
  return bytes(value);
}
function isReference(value: unknown): value is { personal: string } {
  return (
    !!value &&
    typeof value === "object" &&
    "personal" in value &&
    typeof value.personal === "string" &&
    !!value.personal
  );
}
export function scriptUtilities(
  exchange: Exchange,
  hashes: () => typeof import("./script-hash.js"),
) {
  function digest(name: string, key?: Binary) {
    const hash = hashes().digest(
      name,
      key === undefined ? undefined : bytes(key),
    );
    return {
      update(data: Binary) {
        hash.update(bytes(data));
        return this;
      },
      finish(encoding?: Format) {
        return format(hash.digest(), encoding);
      },
    };
  }
  function call(
    action: string,
    options: Options,
    data: Binary,
    signature?: Binary,
  ) {
    const {
      encoding = "base64",
      key,
      keyEncoding,
      iv,
      aad,
      tag,
      ...config
    } = options;
    const ref = isReference(key);
    const b64 = (s: unknown) => bytes(s as Binary).toBase64();
    const result = exchange(ref ? "personalCrypto" : "crypto", {
      ...config,
      action,
      data: b64(data),
      ...(ref
        ? { personal: key.personal }
        : { key: raw(key as Binary, keyEncoding as string).toBase64() }),
      ...(iv === undefined ? {} : { iv: b64(iv) }),
      ...(aad === undefined ? {} : { aad: b64(aad) }),
      ...(tag === undefined ? {} : { tag: b64(tag) }),
      ...(signature === undefined
        ? {}
        : { signature: raw(signature, encoding as string).toBase64() }),
    }) as { data: string; tag?: string; iv?: string } | boolean;
    if (typeof result === "boolean") return result;
    const value = format(array.fromBase64(result.data), encoding as Format);
    if (action !== "encrypt" || !result.iv) return value;
    return {
      data: value,
      iv: array.fromBase64(result.iv),
      ...(result.tag ? { tag: array.fromBase64(result.tag) } : {}),
    };
  }
  return {
    crypto: {
      digest,
      hash: (algorithm: string, data: Binary, encoding?: Format) =>
        digest(algorithm).update(data).finish(encoding),
      hmac: (
        algorithm: string,
        key: Input,
        data: Binary,
        encoding: Format = "hex",
      ) =>
        isReference(key)
          ? call("hmac", { algorithm, key, encoding }, data)
          : digest(algorithm, key).update(data).finish(encoding),
      sign: (options: Options, data: Binary) => call("sign", options, data),
      verify: (options: Options, data: Binary, signature: Binary) =>
        call("verify", options, data, signature),
      encrypt: (options: Options, data: Binary) =>
        call("encrypt", options, data),
      decrypt: (options: Options, data: Binary) =>
        call(
          "decrypt",
          { encoding: "bytes", ...options },
          raw(
            data,
            typeof options.input === "string" ? options.input : "base64",
          ),
        ),
    },
    jwt(options: Options) {
      const {
        key,
        algorithm = "HS256",
        claims = {},
        header = {},
        timestamps = true,
        expiresIn,
      } = options;
      if (
        typeof algorithm !== "string" ||
        !/^(?:none|EdDSA|(?:HS|RS|PS|ES)(?:256|384|512))$/.test(algorithm)
      )
        throw Error("Unsupported JWT algorithm");
      const now = Math.floor(Date.now() / 1000);
      function part(value: unknown) {
        return format(bytes(JSON.stringify(value)), "base64url") as string;
      }
      const input =
        part({ typ: "JWT", ...(header as Options), alg: algorithm }) +
        "." +
        part({
          ...(timestamps ? { iat: now } : {}),
          ...(typeof expiresIn === "number" ? { exp: now + expiresIn } : {}),
          ...(claims as Options),
        });
      return (
        input +
        "." +
        (algorithm === "none"
          ? ""
          : (call(
              "sign",
              {
                algorithm,
                key,
                keyEncoding: options.keyEncoding,
                encoding: "base64url",
                signatureFormat: "ieee-p1363",
              },
              input,
            ) as string))
      );
    },
    presign: (options: Options) =>
      exchange("personalCrypto", { ...options, action: "presign" }),
  };
}
export function scriptAuth(
  exchange: Exchange,
  current: () => Authorization,
  select: (
    mode: Authorization["mode"],
    value?: string,
    key?: string,
    query?: boolean,
  ) => void,
  configs: { name: string; id: string }[],
) {
  function oauthAction(op: string) {
    const auth = current();
    if (auth.mode !== "OAuth 2.0") throw Error("Select an OAuth configuration");
    const status = exchange("oauth", { id: auth.key, op }) as Options;
    if (!auth.value) return status;
    const overrides = JSON.parse(auth.value) as Options;
    return {
      ...status,
      ...(typeof overrides.prefix === "string"
        ? { prefix: overrides.prefix }
        : {}),
      ...(typeof overrides.placement === "string"
        ? { placement: overrides.placement }
        : {}),
    };
  }
  const method = (mode: Authorization["mode"]) => (options: Options) => {
    if (
      (options as unknown) === null ||
      typeof options !== "object" ||
      Array.isArray(options)
    )
      throw Error("Expected authentication options");
    const selected = current();
    const saved =
      selected.mode === mode && selected.value
        ? (JSON.parse(selected.value) as Options)
        : {};
    const merged = { ...saved, ...options };
    if (mode === "JWT") {
      for (const name of ["header", "claims"]) {
        const previous = saved[name],
          next = options[name];
        if (
          previous &&
          typeof previous === "object" &&
          next &&
          typeof next === "object" &&
          !Array.isArray(next)
        ) {
          merged[name] = { ...previous, ...next };
        }
      }
      if (merged.algorithm === "none") delete merged.key;
    }
    if (mode === "NTLM" && merged.current === true) {
      delete merged.username;
      delete merged.password;
    }
    select(mode, JSON.stringify(merged));
  };
  return {
    oauth(
      name: string,
      options?: { placement?: "header" | "query"; prefix?: string },
    ) {
      const c = configs.find((row) => row.name === name || row.id === name);
      if (!c) throw Error("Unknown OAuth configuration: " + name);
      select("OAuth 2.0", options ? JSON.stringify(options) : "", c.id);
    },
    status: () =>
      current().mode === "OAuth 2.0"
        ? oauthAction("status")
        : { mode: current().mode, query: current().query },
    refresh: () => oauthAction("refresh"),
    jwt: method("JWT"),
    aws: method("AWS Signature v4"),
    digest: method("Digest"),
    oauth1: method("OAuth 1.0a"),
    hawk: method("Hawk"),
    ntlm: method("NTLM"),
    negotiate: method("Negotiate"),
    edgegrid: method("Akamai EdgeGrid"),
  };
}
