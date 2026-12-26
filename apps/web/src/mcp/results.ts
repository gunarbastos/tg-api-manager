import { inspectParts } from "../../../../common/api/soap-mime";
import { inspectSoap } from "../../../../common/api/soap";
import { type Args, type Access } from "../../../../common/api/mcp";
import { native } from "../files";
import type { Client, Tab } from "../client";
import type { Result } from "../../../../common/api/rest";

import { safe, clean, cleanBody } from "../../../../common/api/mcp-mask";
export function view(a: Access, r: Result | null) {
  if (!r) return null;
  const {
    status,
    statusText,
    bytes,
    elapsed,
    incomplete,
    truncated,
    headers,
    trace,
    body,
  } = r;
  const metadata = {
    status,
    bytes,
    elapsed,
    incomplete,
    truncated,
    headers: headers.filter(([k]) =>
      /^(?:content-type|content-length|date|retry-after)$/i.test(k),
    ),
    attempts: trace?.map((t) => ({
      status: t.status,
      method: t.method,
      bytes: t.bytes,
    })),
  };
  if (r.unmasked && a.visibility !== "Original content")
    return { ...metadata, headers: [] };
  if (a.visibility === "Metadata only") return metadata;
  const parts = r.soapRequest ? inspectParts(r) : undefined;
  const xml = parts?.body ?? body;
  let soap;
  if (r.soapRequest)
    try {
      soap = inspectSoap(
        a.visibility === "Original content" ? xml : cleanBody(xml),
      );
    } catch {
      soap = { malformed: true };
    }
  const content = {
    ...(soap
      ? {
          soap,
          soapDiagnostics: r.soapDiagnostics,
          attachments: parts?.attachments.map((p) => ({
            id: p.id,
            type: p.type,
            size: p.size,
          })),
        }
      : {}),
    status,
    statusText,
    bytes,
    elapsed,
    incomplete,
    truncated,
    headers,
    trace,
    body: a.visibility === "Original content" ? body : xml,
  };
  return a.visibility === "Original content" ? content : safe(content);
}
export function report(a: Access, t: Tab) {
  const r = t.report;
  const metadata = a.visibility === "Metadata only";
  return {
    running: !!t.running,
    retryAfterSeconds:
      Number(t.failure.match(/HTTP rate limit\. Retry in (\d+)/)?.[1]) ||
      undefined,
    transport: t.result
      ? "received"
      : t.running
        ? "pending"
        : r?.skipped
          ? "skipped"
          : "failed",
    failure: metadata
      ? t.failure
        ? "Execution failed"
        : ""
      : clean(t.failure),
    response: view(a, t.result),
    scripts:
      r &&
      (metadata
        ? {
            phase: r.phase,
            verdict: r.verdict?.status,
            events: r.events
              .filter(
                (e) =>
                  e.kind === "pass" ||
                  e.kind === "fail" ||
                  e.kind === "skipped",
              )
              .map((e) => e.kind),
          }
        : safe(r)),
  };
}
export function base64(data: Uint8Array) {
  let s = "";
  for (let i = 0; i < data.length; i += 8192)
    s += String.fromCharCode(...data.subarray(i, i + 8192));
  return btoa(s);
}
export async function range(c: Client, t: Tab, a: Access, args: Args) {
  const r = t.result;
  if (
    !r ||
    (r.unmasked && a.visibility !== "Original content") ||
    a.visibility === "Metadata only"
  )
    throw Error("Response content unavailable.");
  const offset = Number(args.offset ?? 0),
    length = Math.min(24576, Number(args.limit ?? 8192));
  const original = a.visibility === "Original content";
  const body = original ? r.body : cleanBody(r.body);
  if (typeof args.pointer === "string") {
    let value: unknown = JSON.parse(body);
    if (args.pointer && !args.pointer.startsWith("/"))
      throw Error("Use a JSON pointer starting with /.");
    for (const key of args.pointer.split("/").slice(1)) {
      const part = key.replace(/~1/g, "/").replace(/~0/g, "~");
      if (!value || typeof value !== "object" || !Object.hasOwn(value, part))
        throw Error("Property unavailable.");
      value = (value as Args)[part];
    }
    return { value, source: "display preview" };
  }
  const raw =
    original && r.download && !r.incomplete
      ? await native<string>(c, "range", r.download, { offset, length })
      : undefined;
  const preview = new TextEncoder().encode(body);
  const data =
    raw === undefined
      ? preview.slice(offset, offset + length)
      : Uint8Array.from(atob(raw), (ch) => ch.charCodeAt(0));
  return {
    offset,
    length: data.length,
    total: raw === undefined ? preview.length : r.bytes,
    source: raw === undefined ? "display preview" : "original bytes",
    data:
      args.encoding === "hex"
        ? Array.from(data, (b) => b.toString(16).padStart(2, "0")).join("")
        : args.encoding === "base64"
          ? base64(data)
          : new TextDecoder().decode(data),
  };
}
