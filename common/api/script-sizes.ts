import type { Definition, Field, Result, TransferSizes } from "./rest.js";
import type { Program } from "./scripts.js";
import { buildPayload } from "./payload.js";
import { urlText } from "./prepare.js";
import { utf8 } from "./script-utf8.js";

const bytes = (s: string) => utf8.encode(s).length;
function measure(n: number | null, estimated = false) {
  return {
    bytes: n,
    accuracy: n === null ? "unavailable" : estimated ? "estimated" : "exact",
  };
}
function sizes(
  headers: number | null,
  body: number | null,
  estimateHeaders: boolean,
  estimateBody = false,
) {
  return {
    headers: measure(headers, estimateHeaders),
    body: measure(body, estimateBody),
    total: measure(
      headers === null || body === null ? null : headers + body,
      estimateHeaders || estimateBody,
    ),
  };
}
function hop(transfers: TransferSizes[] | undefined, index?: number) {
  if (index === undefined) return transfers?.at(-1);
  const entry = transfers?.[index];
  if (!Number.isInteger(index) || !entry) throw Error("Unknown redirect index");
  return entry;
}
export function receivedSizes(result: Result, index?: number) {
  const row = hop(result.transfers, index);
  const header = (name: string) =>
    result.headers.find(([k]) => k.toLowerCase() === name)?.[1];
  const length = Number(header("content-length") ?? NaN);
  const declared = row
    ? row.declared
    : Number.isSafeInteger(length) && length >= 0
      ? length
      : null;
  const encoded =
    row?.encoded ??
    !/^identity$/i.test(header("content-encoding") ?? "identity");
  const body = row?.receivedBody ?? result.bytes;
  return {
    ...sizes(
      row?.receivedHeaders ?? null,
      body,
      row?.estimatedHeaders ?? false,
    ),
    declared,
    incomplete: row?.incomplete ?? !!result.incomplete,
    decoded: measure(encoded ? null : body),
    ratio: encoded || body === 0 ? null : 1,
  };
}
export function sentSizes(result: Result | null, index?: number) {
  const row = hop(result?.transfers, index);
  return row
    ? sizes(
        row.sentHeaders,
        row.sentBody,
        row.estimatedHeaders,
        row.estimatedUpload,
      )
    : sizes(null, null, false);
}

function formEncode(value: string) {
  return encodeURIComponent(value.toWellFormed())
    .replace(/%20/g, "+")
    .replace(
      /[!'()~]/g,
      (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase(),
    );
}
// Pre-send estimates use only the visible template. Never resolve a private
// placeholder, read an attachment or consume entropy to compute a size.
export function estimate(
  d: Definition,
  rows: Field[],
  files: Program["files"],
) {
  const headers = rows
    .filter((r) => r.enabled)
    .map((r): [string, string] => [r.key, r.value]);
  function bodySize() {
    if (d.mode === "None") return 0;
    if (d.mode === "Form")
      return bytes(
        d.form
          .filter((f) => f.enabled && f.key)
          .map((f) => formEncode(f.key) + "=" + formEncode(f.value))
          .join("&"),
      );
    if (d.mode !== "Multipart" && d.mode !== "Binary") return bytes(d.body);
    const payload = d.payload;
    if (!payload) return null;
    const { segments } = buildPayload(
      d,
      headers,
      false,
      (v) => v,
      () => "TGAM-" + "0".repeat(36),
    );
    let n = 0;
    for (const s of segments) {
      if ("text" in s) n += bytes(s.text);
      else if ("hex" in s) n += s.hex.length / 2;
      else if ("file" in s && files?.[s.file]?.available)
        n += files[s.file]?.size ?? 0;
      else return null;
    }
    return n;
  }
  const body = bodySize();
  const url = urlText(d).split("#")[0] ?? "";
  const authority = /^https?:\/\/([^/?]+)/i.exec(url)?.[0] ?? "";
  const path = url.slice(authority.length);
  const target = path.startsWith("/") ? path : "/" + path;
  if (!headers.some(([key]) => key.toLowerCase() === "accept-encoding"))
    headers.push(["Accept-Encoding", "identity"]);
  headers.push(
    ["Host", authority.slice(authority.indexOf("//") + 2)],
    ["Connection", "close"],
  );
  if (
    body !== null &&
    (body > 0 || ["PATCH", "POST", "PUT", "QUERY"].includes(d.method))
  )
    headers.push(["Content-Length", String(body)]);
  return sizes(
    bytes(d.method + " " + target + " HTTP/1.1\r\n\r\n") +
      headers.reduce((n, [k, v]) => n + bytes(k) + bytes(v) + 4, 0),
    body,
    true,
    true,
  );
}
