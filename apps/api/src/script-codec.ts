import * as z from "node:zlib";
export function codec(input: unknown) {
  const { format, data, level, decode, limit } = input as {
    format: string;
    data: string;
    level?: number;
    decode: boolean;
    limit: number;
  };
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 10 * 1048576 ||
    typeof data !== "string"
  )
    throw Error("Invalid codec budget or input");
  const bytes = Buffer.from(data, "base64");
  const options = {
    maxOutputLength: limit,
    ...(level === undefined ? {} : { level }),
  };
  let out: Buffer;
  switch (format) {
    case "gzip":
      out = decode ? z.gunzipSync(bytes, options) : z.gzipSync(bytes, options);
      break;
    case "deflate":
    case "zlib":
      out = decode
        ? z.inflateSync(bytes, options)
        : z.deflateSync(bytes, options);
      break;
    case "raw":
      out = decode
        ? z.inflateRawSync(bytes, options)
        : z.deflateRawSync(bytes, options);
      break;
    case "br":
      out = decode
        ? z.brotliDecompressSync(bytes, options)
        : z.brotliCompressSync(bytes, {
            ...options,
            params: { [z.constants.BROTLI_PARAM_QUALITY]: level ?? 5 },
          });
      break;
    case "zstd":
      out = decode
        ? z.zstdDecompressSync(bytes, options)
        : z.zstdCompressSync(bytes, {
            ...options,
            params: { [z.constants.ZSTD_c_compressionLevel]: level ?? 3 },
          });
      break;
    default:
      throw Error("Unsupported compression format");
  }
  return out.toString("base64");
}

export function decodePreview(
  result: import("../../../common/api/rest.js").Result,
) {
  const codings = result.headers
    .filter(([name]) => name.toLowerCase() === "content-encoding")
    .flatMap(([, value]) => value.toLowerCase().split(","))
    .map((s) => s.trim())
    .filter((s) => s !== "identity");
  if (!codings.length) return;
  result.decoding = "failed";
  if (!result.raw || result.truncated || result.incomplete) return;
  try {
    let data = result.raw;
    for (const format of codings.reverse())
      data = codec({ format, data, limit: 2097152, decode: true });
    result.body = Buffer.from(data, "base64").toString("utf8");
    result.decoding = "decoded";
  } catch {
    /* Keep the original wire preview on failure. */
  }
}
