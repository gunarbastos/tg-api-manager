import { utf8 } from "./script-utf8.js";
import type { Result } from "./rest.js";
type Bytes = Uint8Array & { toHex(): string; toBase64(): string };
const array = Uint8Array as typeof Uint8Array & {
  fromBase64(s: string): Bytes;
};
type Exchange = (op: string, payload: unknown) => unknown;
const maxChunk = 262144;
type Representation = "bytes" | "base64" | "hex" | "text" | "json";
function output(bytes: Uint8Array, format: Representation): unknown {
  switch (format) {
    case "bytes":
      return bytes;
    case "base64":
      return (bytes as Bytes).toBase64();
    case "hex":
      return (bytes as Bytes).toHex();
    case "text":
      return utf8.decode(bytes);
    case "json":
      return JSON.parse(utf8.decode(bytes)) as unknown;
    default:
      throw Error("Unexpected response representation");
  }
}
export function codec(exchange: Exchange, available: () => number) {
  function transform(decode: boolean) {
    return (
      format: string,
      input: string | Uint8Array | Uint8Array[],
      options: { level?: number; limit?: number } = {},
    ) => {
      let body: Uint8Array;
      if (typeof input === "string") body = utf8.encode(input);
      else if (Array.isArray(input)) {
        if (!input.every((v) => v instanceof Uint8Array))
          throw Error("Expected byte chunks");
        body = new Uint8Array(input.reduce((size, b) => size + b.length, 0));
        let offset = 0;
        for (const part of input) {
          body.set(part, offset);
          offset += part.length;
        }
      } else body = input;
      if (!(body instanceof Uint8Array)) throw Error("Expected bytes");
      const limit =
        options.limit ?? Math.min(8 * 1048576, Math.floor(available() / 5));
      if (!Number.isSafeInteger(limit) || limit <= 0 || limit > 10 * 1048576)
        throw Error("Invalid codec output limit");
      const data = exchange("codec", {
        format,
        decode,
        data: (body as Bytes).toBase64(),
        level: options.level,
        limit,
      });
      if (typeof data !== "string") throw Error("Invalid codec response");
      return array.fromBase64(data);
    };
  }
  return { compress: transform(false), decompress: transform(true) };
}
export function bodyTools(
  r: Result,
  exchange: Exchange,
  available: () => number,
  active: () => boolean,
) {
  function chunk(start: number, size: number) {
    if (
      r.raw &&
      start + size <=
        Math.floor((r.raw.length * 3) / 4) -
          (r.raw.endsWith("==") ? 2 : r.raw.endsWith("=") ? 1 : 0)
    ) {
      const left = Math.floor(start / 3);
      return array
        .fromBase64(r.raw.slice(left * 4, Math.ceil((start + size) / 3) * 4))
        .slice(start % 3, (start % 3) + size);
    }
    if (!active()) throw Error("The original download is unavailable");
    const data = exchange("range", { offset: start, length: size });
    if (typeof data !== "string") throw Error("Invalid response range");
    const bytes = array.fromBase64(data);
    if (bytes.length !== size) throw Error("Incomplete response range");
    return bytes;
  }
  function range(
    offset = 0,
    length?: number,
    format: Representation = "bytes",
  ) {
    if (!["bytes", "hex", "base64", "json", "text"].includes(format))
      throw Error("Unexpected response representation");
    const start = offset < 0 ? r.bytes + offset : offset;
    const count = length ?? r.bytes - start;
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(count) ||
      start < 0 ||
      count < 0 ||
      start + count > r.bytes
    )
      throw Error("Outside downloaded response");
    if (
      count * { json: 6, text: 3, hex: 4, base64: 3, bytes: 1 }[format] +
        Math.min(count, maxChunk) * 5 >
      available()
    )
      throw Error(
        "Script memory limit exceeded. Read smaller ranges or use chunks().",
      );
    const bytes = new Uint8Array(count);
    for (let at = 0; at < count; at += maxChunk)
      bytes.set(chunk(start + at, Math.min(count - at, maxChunk)), at);
    return output(bytes, format);
  }
  function read(format: Representation = "bytes") {
    if (r.incomplete) throw Error("Incomplete response download");
    return range(0, r.bytes, format);
  }
  function* chunks(length = 65536) {
    if (!Number.isInteger(length) || length < 1 || length > maxChunk)
      throw Error("Choose a chunk size between 1 and 262144 bytes");
    for (let pos = 0; pos < r.bytes; pos += length)
      yield chunk(pos, Math.min(length, r.bytes - pos));
    if (r.incomplete) throw Error("Incomplete response download");
  }
  const header = (key: string) =>
    r.headers
      .filter(([name]) => name.toLowerCase() === key)
      .map(([, value]) => value)
      .join(", ") || undefined;
  function encoding() {
    const signature = range(0, Math.min(4, r.bytes), "hex") as string;
    const detected = signature.startsWith("1f8b")
      ? "gzip"
      : signature === "28b52ffd"
        ? "zstd"
        : signature.startsWith("78") &&
            parseInt(signature.slice(0, 4), 16) % 31 === 0
          ? "deflate"
          : null;
    return { declared: header("content-encoding") ?? null, detected };
  }
  let decodedSize: number | undefined;
  function decoded(
    format: Representation = "bytes",
    options?: { limit?: number },
  ) {
    let content = read() as Uint8Array;
    for (const coding of (header("content-encoding") ?? "identity")
      .split(",")
      .reverse()) {
      const name = coding.trim().toLowerCase();
      if (name !== "identity")
        content = codec(exchange, available).decompress(name, content, options);
    }
    decodedSize = content.length;
    return output(content, format);
  }
  return {
    range,
    read,
    chunks,
    encoding,
    decoded,
    decodedSize: () => decodedSize,
  };
}
