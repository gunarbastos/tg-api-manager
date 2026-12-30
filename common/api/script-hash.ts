import { md5, sha1 } from "@noble/hashes/legacy.js";
import {
  sha224,
  sha256,
  sha384,
  sha512,
  sha512_224,
  sha512_256,
} from "@noble/hashes/sha2.js";
import { sha3_224, sha3_256, sha3_384, sha3_512 } from "@noble/hashes/sha3.js";
import { hmac } from "@noble/hashes/hmac.js";

const hashes = new Map(
  Object.entries({
    md5,
    sha1,
    sha224,
    sha256,
    sha384,
    sha512,
    sha512224: sha512_224,
    sha512256: sha512_256,
    sha3224: sha3_224,
    sha3256: sha3_256,
    sha3384: sha3_384,
    sha3512: sha3_512,
  }),
);
export function digest(name: string, key?: Uint8Array) {
  const hash = hashes.get(name.toLowerCase().replace(/[-_/]/g, ""));
  if (!hash) throw Error("Unknown digest: " + name);
  return key === undefined ? hash.create() : hmac.create(hash, key);
}
