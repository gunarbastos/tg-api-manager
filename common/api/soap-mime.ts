import type { Result } from "./rest.js";
import { utf8 } from "./script-utf8.js";
// Preserve original octets for binary SwA and XOP parts. Never dereference
// Content-Location or cid links. Split only at complete MIME delimiter lines.
function binary(bytes: Uint8Array) {
  let value = "";
  for (let i = 0; i < bytes.length; i += 4096)
    value += String.fromCharCode(...bytes.subarray(i, i + 4096));
  return value;
}
function decode(text: string) {
  const factory = Uint8Array as typeof Uint8Array & {
    fromBase64?: (value: string) => Uint8Array;
  };
  return (
    factory.fromBase64?.(text) ??
    Uint8Array.from(atob(text), (c) => c.charCodeAt(0))
  );
}
function encode(bytes: Uint8Array) {
  return (
    (bytes as Uint8Array & { toBase64?: () => string }).toBase64?.() ??
    btoa(binary(bytes))
  );
}
export function soapParts(result: Pick<Result, "headers" | "body" | "raw">) {
  // In a script, the response already carries decoded parts and exposes
  // a headers API instead of wire tuples.
  if (!Array.isArray(result.headers)) {
    const { attachments } = result as typeof result & {
      attachments?: { id: string; type: string; size: number; data: string }[];
    };
    return attachments ? { body: result.body, attachments } : undefined;
  }
  const type =
    result.headers.find(([k]) => k.toLowerCase() === "content-type")?.[1] ?? "";
  if (!/^multipart\/related\b/i.test(type)) return;
  const parameter = (name: string) => {
    for (const pair of type.matchAll(
      /;\s*([\w-]+)\s*=\s*(?:"([^"]*)"|([^;\s]+))/g,
    ))
      if (pair[1]?.toLowerCase() === name) return pair[2] ?? pair[3] ?? "";
    return "";
  };
  const boundary = parameter("boundary"),
    start = parameter("start");
  if (!boundary || boundary.length > 70 || /[\r\n]/.test(boundary)) return;
  const data = binary(
    result.raw ? decode(result.raw) : utf8.encode(result.body),
  );
  const sections = data.split("\r\n--" + boundary);
  const first = sections.shift();
  if (first?.startsWith("--" + boundary + "\r\n"))
    sections.unshift(first.slice(2 + boundary.length));
  if (sections.length > 130 || !sections.at(-1)?.startsWith("--")) return;
  sections.pop();
  const parts = sections.map((section) => {
    const split = section.indexOf("\r\n\r\n");
    if (!section.startsWith("\r\n") || split < 0 || split > 65536)
      throw Error("Malformed MIME part.");
    const headers = new Map<string, string>();
    for (const row of section
      .slice(2, split)
      .replace(/\r\n[ \t]+/g, " ")
      .split("\r\n")) {
      const colon = row.indexOf(":");
      if (colon > 0)
        headers.set(
          row.slice(0, colon).toLowerCase(),
          row.slice(colon + 1).trim(),
        );
    }
    const value = section.slice(split + 4);
    const bytes =
      headers.get("content-transfer-encoding")?.toLowerCase() === "base64"
        ? decode(value)
        : Uint8Array.from(value, (c) => c.charCodeAt(0));
    return {
      id: headers.get("content-id") ?? "",
      type: headers.get("content-type") ?? "",
      bytes,
    };
  });
  const root = start ? parts.find((p) => p.id === start) : parts[0];
  if (!root) return;
  return {
    body: utf8.decode(root.bytes),
    attachments: parts
      .filter((p) => p !== root)
      .map((p) => ({
        id: p.id,
        type: p.type,
        size: p.bytes.length,
        data: encode(p.bytes),
      })),
  };
}
export function inspectParts(result: Pick<Result, "headers" | "body" | "raw">) {
  try {
    return soapParts(result);
  } catch {
    return undefined;
  }
}
