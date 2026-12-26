import { utf8 } from "./script-utf8.js";

function validate(id: string) {
  return (
    typeof id === "string" &&
    /^(?:[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/i.test(
      id,
    )
  );
}

function parse(id: string) {
  if (!validate(id)) throw Error("Invalid UUID");
  return Uint8Array.from(id.replace(/-/g, "").match(/../g) ?? [], (hex) =>
    parseInt(hex, 16),
  );
}

function stringify(bytes: Uint8Array) {
  if (!(bytes instanceof Uint8Array) || bytes.length !== 16)
    throw Error("Expected 16 UUID bytes");
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(
    "",
  );
  const id = [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
  if (!validate(id)) throw Error("Invalid UUID");
  return id;
}

function version(id: string) {
  if (!validate(id)) throw Error("Invalid UUID");
  return parseInt(id.charAt(14), 16);
}

function rotate(word: number, bits: number) {
  return (word << bits) | (word >>> (32 - bits));
}

// RFC 9562 name-based UUIDs use the first 128 bits of MD5 (v3) or
// SHA-1 (v5) of the binary namespace followed by the UTF-8 name.
function named(namespace: string, name: string, md5: boolean) {
  const prefix = parse(namespace);
  const text = utf8.encode(name);
  const size = 16 + text.length;
  const padded = new Uint8Array(Math.ceil((size + 9) / 64) * 64);
  padded.set(prefix);
  padded.set(text, 16);
  padded[size] = 128;
  const data = new DataView(padded.buffer);
  data.setBigUint64(padded.length - 8, BigInt(size) * 8n, md5);
  const state = new Uint32Array([
    0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0,
  ]);
  const shifts = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
  const words = new Uint32Array(80);
  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let i = 0; i < 16; i++) words[i] = data.getUint32(offset + i * 4, md5);
    let [a = 0, b = 0, c = 0, d = 0, e = 0] = state;
    if (md5) {
      for (let i = 0; i < 64; i++) {
        const f =
          i < 16
            ? (b & c) | (~b & d)
            : i < 32
              ? (b & d) | (c & ~d)
              : i < 48
                ? b ^ c ^ d
                : c ^ (b | ~d);
        const index =
          i < 16 ? i : i < 32 ? 5 * i + 1 : i < 48 ? 3 * i + 5 : 7 * i;
        const constant = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000);
        const next =
          b +
          rotate(
            a + f + constant + (words[index % 16] ?? 0),
            shifts[(i >> 4) * 4 + (i % 4)] ?? 0,
          );
        a = d;
        d = c;
        c = b;
        b = next | 0;
      }
    } else {
      for (let i = 0; i < 80; i++) {
        if (i >= 16)
          words[i] = rotate(
            (words[i - 3] ?? 0) ^
              (words[i - 8] ?? 0) ^
              (words[i - 14] ?? 0) ^
              (words[i - 16] ?? 0),
            1,
          );
        const f =
          i < 20
            ? (b & c) | (~b & d)
            : i >= 40 && i < 60
              ? (b & c) | (b & d) | (c & d)
              : b ^ c ^ d;
        const k =
          i < 20
            ? 0x5a827999
            : i < 40
              ? 0x6ed9eba1
              : i < 60
                ? 0x8f1bbcdc
                : 0xca62c1d6;
        const next = rotate(a, 5) + f + e + k + (words[i] ?? 0);
        e = d;
        d = c;
        c = rotate(b, 30);
        b = a;
        a = next | 0;
      }
    }
    [a, b, c, d, e].forEach((word, i) => {
      state[i] = (state[i] ?? 0) + word;
    });
  }
  const result = new DataView(new ArrayBuffer(16));
  for (let i = 0; i < 4; i++) result.setUint32(i * 4, state[i] ?? 0, md5);
  return new Uint8Array(result.buffer);
}

export function generators(entropy: () => ArrayBuffer, tick: () => bigint) {
  let last = 0n;
  function uuid(v = 4, namespace = "", name = "") {
    if (![1, 3, 4, 5, 6, 7].includes(v))
      throw Error("Unsupported UUID version");
    if ((v === 3 || v === 5) && arguments.length !== 3)
      throw Error("Expected namespace and name");
    const bytes =
      v === 3 || v === 5
        ? named(namespace, name, v === 3)
        : new Uint8Array(entropy());
    const view = new DataView(bytes.buffer);
    if (v === 1 || v === 6) {
      const now = BigInt(Date.now()) * 10000n + 0x01b21dd213814000n;
      last = now > last ? now : last + 1n;
      if (v === 1) {
        view.setUint32(0, Number(last & 0xffffffffn));
        view.setUint16(4, Number((last >> 32n) & 65535n));
        view.setUint16(6, Number(last >> 48n));
      } else {
        view.setUint32(0, Number(last >> 28n));
        view.setUint16(4, Number((last >> 12n) & 65535n));
        view.setUint16(6, Number(last & 4095n));
      }
      bytes[10] = (bytes[10] ?? 0) | 1;
    } else if (v === 7) {
      const now = Date.now();
      view.setUint32(0, Math.floor(now / 65536));
      view.setUint16(4, now % 65536);
    }
    bytes[6] = ((bytes[6] ?? 0) & 15) | (v << 4);
    bytes[8] = ((bytes[8] ?? 0) & 63) | 128;
    return stringify(bytes);
  }
  function snowflake({
    node = 0,
    epoch = 1288834974657,
  }: { node?: number; epoch?: number } = {}) {
    if (!Number.isInteger(node) || node < 0 || node > 1023)
      throw Error("Expected node ID from 0 to 1023");
    if (!Number.isSafeInteger(epoch)) throw Error("Invalid Snowflake epoch");
    const value = tick();
    const timestamp = (value >> 12n) - BigInt(epoch);
    if (timestamp < 0n || timestamp >= 1n << 41n)
      throw Error("Snowflake timestamp outside 41-bit range");
    return String((timestamp << 22n) | (BigInt(node) << 12n) | (value & 4095n));
  }
  return {
    uuid: Object.assign(uuid, { validate, version, parse, stringify }),
    snowflake,
  };
}
