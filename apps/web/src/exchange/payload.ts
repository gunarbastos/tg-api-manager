import { emptyPayload, part } from "../../../../common/api/payload";
import type { Definition } from "../../../../common/api/rest";
import { obj, str, text, list, type Obj } from "./data";

// The original has already had path components removed. Never turn src into a binding.
export function promote(source: string, d: Definition): Definition | null {
  let data: unknown;
  try {
    data = JSON.parse(source) as unknown;
  } catch {
    return null;
  }
  const b = obj(data),
    payload = emptyPayload();
  if (b.disabled === true) return null;
  if (b.mode === "file" && b.file && obj(b.file).content === undefined)
    return { ...d, mode: "Binary", body: "", payload };
  const input = Array.isArray(data)
    ? data
    : b.mode === "formdata"
      ? b.formdata
      : null;
  if (!Array.isArray(input) || input.length > 500) return null;
  for (const x of input) {
    const row = obj(x);
    if (
      typeof row.key !== "string" ||
      (row.type !== undefined &&
        !["file", "text"].includes(str(row.type).toLowerCase()))
    )
      return null;
    const file = str(row.type).toLowerCase() === "file";
    if (!file && row.value !== undefined && typeof row.value !== "string")
      return null;
    const count = file ? Math.max(1, list(row.src).length) : 1;
    if (count + payload.parts.length > 500) return null;
    for (let i = 0; i < count; i++) {
      const r = part(
        file ? "File" : "Text",
        row.key,
        "vendor-" + String(payload.parts.length),
      );
      r.enabled =
        row.disabled !== true &&
        row.isEnabled !== false &&
        row.enabled !== false;
      r.value = file ? "" : str(row.value);
      r.description = text(row.description);
      if (row.contentType) {
        r.media = "Explicit";
        r.mime = str(row.contentType);
      }
      payload.parts.push(r);
    }
  }
  return { ...d, mode: "Multipart", body: "", payload };
}
export function external(d: Definition, rq: boolean) {
  const p = d.payload;
  if (d.mode === "Binary" && p) {
    if (p.source === "Hex" || rq)
      throw Error(
        "Binary source cannot be represented here. Use TGAM Native JSON or exclude it.",
      );
    return { mode: "file", file: { src: null } };
  }
  if (d.mode !== "Multipart" || !p) return;
  if (
    p.custom ||
    p.content === "Omit" ||
    p.parts.some(
      (r) =>
        r.override ||
        r.headers.length ||
        r.filename === "Custom" ||
        (r.kind === "File" && r.filename === "Omit") ||
        r.media === "Omit",
    )
  )
    throw Error(
      "Multipart settings cannot be represented. Use TGAM Native JSON or exclude this item.",
    );
  const formdata = p.parts.map((r, i) => ({
    key: r.key,
    type: r.kind.toLowerCase(),
    description: r.description,
    ...(rq ? { id: i, isEnabled: r.enabled } : { disabled: !r.enabled }),
    ...(r.kind === "File"
      ? rq
        ? { value: null }
        : { src: null }
      : { value: r.value }),
    ...(r.media === "Explicit" ? { contentType: r.mime } : {}),
  }));
  return rq ? formdata : { mode: "formdata", formdata };
}
export function specPayload(type: string, m: Obj, d: Definition) {
  const schema = obj(m.schema),
    payload = emptyPayload();
  if (
    type === "application/octet-stream" ||
    schema.format === "binary" ||
    /^(image|audio|video)\/|^application\/(pdf|zip)$/.test(type)
  )
    return { ...d, mode: "Binary" as const, payload, body: "" };
  if (!type.startsWith("multipart/form-data")) return;
  if (Array.isArray(schema.prefixItems) && Array.isArray(m.prefixEncoding)) {
    const names = m.prefixEncoding;
    for (const [i, shape] of schema.prefixItems.entries()) {
      const e = obj(names[i]);
      const raw = str(
        obj(obj(obj(e.headers)["Content-Disposition"]).schema).const,
      );
      if (!raw.startsWith("form-data; name=")) return;
      let key: unknown;
      try {
        key = JSON.parse(raw.slice("form-data; name=".length)) as unknown;
      } catch {
        return;
      }
      if (typeof key !== "string") return;
      const r = part(
        obj(shape).format === "binary" ? "File" : "Text",
        key,
        "schema-" + String(i),
      );
      if (typeof e.contentType === "string") {
        r.media = "Explicit";
        r.mime = e.contentType;
      }
      payload.parts.push(r);
    }
    return { ...d, mode: "Multipart" as const, payload, body: "" };
  }
  const encoding = obj(m.encoding);
  for (const [key, value] of Object.entries(obj(schema.properties))) {
    const property = obj(value);
    const shape = property.type === "array" ? obj(property.items) : property;
    const file = shape.format === "binary" || !!shape.contentMediaType;
    const r = part(
      file ? "File" : "Text",
      key,
      "schema-" + String(payload.parts.length),
    );
    const mime = str(
      obj(encoding[key]).contentType,
      str(shape.contentMediaType),
    );
    if (mime) {
      r.mime = mime;
      r.media = "Explicit";
    }
    r.value = file ? "" : str(obj(m.example)[key], str(shape.example));
    payload.parts.push(r);
  }
  if (!payload.parts.length) return;
  return { ...d, mode: "Multipart" as const, payload, body: "" };
}
export function schemaFor(d: Definition, version: string): Obj {
  if (d.mode === "Binary")
    return {
      content: {
        "application/octet-stream": {
          schema: { type: "string", format: "binary" },
        },
      },
    };
  const parts = d.payload?.parts.filter((r) => r.enabled) ?? [];
  const properties: Obj = Object.create(null) as Obj,
    encoding: Obj = Object.create(null) as Obj;
  const sequence: Obj[] = [];
  for (const r of parts) {
    const item =
      r.kind === "Text"
        ? { type: "string" }
        : { type: "string", format: "binary" };
    if (Object.hasOwn(properties, r.key))
      properties[r.key] = {
        type: "array",
        items: obj(properties[r.key]).items ?? properties[r.key],
      };
    else properties[r.key] = item;
    if (r.media === "Explicit") encoding[r.key] = { contentType: r.mime };
    sequence.push(item);
  }
  const ordered =
    new Set(parts.map((r) => r.key)).size < parts.length &&
    version.startsWith("3.2");
  return {
    content: {
      "multipart/form-data": ordered
        ? {
            schema: { type: "array", prefixItems: sequence },
            prefixEncoding: parts.map((r) => ({
              ...(r.media === "Explicit" ? { contentType: r.mime } : {}),
              headers: {
                "Content-Disposition": {
                  schema: {
                    type: "string",
                    const: "form-data; name=" + JSON.stringify(r.key),
                  },
                },
              },
            })),
          }
        : { schema: { type: "object", properties }, encoding },
    },
  };
}
