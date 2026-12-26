import {
  constants,
  createCipheriv,
  createDecipheriv,
  createPrivateKey,
  createPublicKey,
  createHmac,
  sign,
  verify,
  privateDecrypt,
  publicEncrypt,
  timingSafeEqual,
  randomBytes,
  type CipherGCMTypes,
} from "node:crypto";
import { Problem } from "./library.js";

export function object(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new Problem("Expected an options object.");
  return input as Record<string, unknown>;
}
export function text(value: unknown, fallback = "") {
  if (value === undefined) return fallback;
  if (typeof value !== "string") throw new Problem("Expected text.");
  return value;
}

export function cryptoOperation(payload: unknown) {
  const p = object(payload);
  const bytes = (name: string) => Buffer.from(text(p[name]), "base64");
  const result = (data: Buffer) => ({ data: data.toString("base64") });
  const key = bytes("key"),
    data = bytes("data"),
    op = p.action;
  const alg = text(p.algorithm, "AES-GCM").toUpperCase();
  const hash = text(
    p.hash,
    /^(HS|RS|PS|ES)(256|384|512)$/.test(alg) ? "sha" + alg.slice(2) : "sha256",
  );
  try {
    if (
      op === "hmac" ||
      ((op === "sign" || op === "verify") && /^HS(256|384|512)$/.test(alg))
    ) {
      const mac = createHmac(op === "hmac" ? alg : hash, key)
        .update(data)
        .digest();
      if (op === "verify") {
        const signature = bytes("signature");
        return (
          mac.length === signature.length && timingSafeEqual(mac, signature)
        );
      }
      return result(mac);
    }
    if (op === "encrypt" || op === "decrypt") {
      if (alg === "RSA-OAEP") {
        const oaep = {
          padding: constants.RSA_PKCS1_OAEP_PADDING,
          oaepHash: hash,
          oaepLabel: bytes("aad"),
        };
        return result(
          op === "encrypt"
            ? publicEncrypt({ ...oaep, key: createPublicKey(key) }, data)
            : privateDecrypt({ ...oaep, key: createPrivateKey(key) }, data),
        );
      }
      if (
        !/^AES-(GCM|CBC|CTR)$/.test(alg) ||
        ![16, 24, 32].includes(key.length)
      )
        throw Error();
      const gcm = alg === "AES-GCM",
        mode = ("aes-" +
          String(key.length * 8) +
          "-" +
          alg.slice(4).toLowerCase()) as CipherGCMTypes;
      const iv =
        p.iv === undefined && op === "encrypt"
          ? randomBytes(gcm ? 12 : 16)
          : bytes("iv");
      if (!iv.length || (!gcm && iv.length !== 16)) throw Error();
      if (op === "encrypt") {
        const cipher = createCipheriv(mode, key, iv);
        if (gcm) cipher.setAAD(bytes("aad"));
        if (alg === "AES-CBC" && p.padding === false)
          cipher.setAutoPadding(false);
        const encrypted = Buffer.concat([cipher.update(data), cipher.final()]);
        return {
          ...result(encrypted),
          iv: iv.toString("base64"),
          ...(gcm ? { tag: cipher.getAuthTag().toString("base64") } : {}),
        };
      }
      const cipher = createDecipheriv(mode, key, iv);
      if (gcm) {
        const tag = bytes("tag");
        if (tag.length !== 16) throw Error();
        cipher.setAuthTag(tag);
        cipher.setAAD(bytes("aad"));
      }
      if (alg === "AES-CBC" && p.padding === false)
        cipher.setAutoPadding(false);
      return result(Buffer.concat([cipher.update(data), cipher.final()]));
    }
    if (op === "sign" || op === "verify") {
      const pss = alg === "RSA-PSS" || /^PS(256|384|512)$/.test(alg),
        ed = alg === "EDDSA";
      const pem = op === "sign" ? createPrivateKey(key) : createPublicKey(key);
      const type = pem.asymmetricKeyType;
      if (
        ed
          ? type !== "ed25519" && type !== "ed448"
          : alg === "ECDSA" || /^ES(256|384|512)$/.test(alg)
            ? type !== "ec"
            : pss
              ? type !== "rsa-pss" && type !== "rsa"
              : !(alg === "RSA" || /^RS(256|384|512)$/.test(alg)) ||
                type !== "rsa"
      )
        throw Error();
      const options = {
        key: pem,
        dsaEncoding:
          p.signatureFormat === "ieee-p1363"
            ? ("ieee-p1363" as const)
            : ("der" as const),
        ...(pss
          ? {
              padding: constants.RSA_PKCS1_PSS_PADDING,
              saltLength:
                typeof p.saltLength === "number"
                  ? p.saltLength
                  : constants.RSA_PSS_SALTLEN_DIGEST,
            }
          : {}),
      };
      return op === "sign"
        ? result(sign(ed ? null : hash, data, options))
        : verify(ed ? null : hash, data, options, bytes("signature"));
    }
  } catch {
    throw new Problem(
      "Cryptographic operation failed. Check key, format, algorithm, IV and tag.",
    );
  }
  throw new Problem("Unsupported cryptographic operation.");
}
