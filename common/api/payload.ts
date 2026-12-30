import { field, type Definition, type Field } from "./rest.js";

type HeaderMode = "Automatic" | "Explicit" | "Omit";
export interface Part extends Field {
  id: string;
  kind: "Text" | "File";
  filename: "Selected" | "Custom" | "Omit";
  name: string;
  media: HeaderMode;
  mime: string;
  override: boolean;
  headers: Field[];
}
export interface Payload {
  parts: Part[];
  source: "File" | "Hex";
  hex: string;
  content: HeaderMode;
  boundary: string;
  custom: boolean;
}
export const emptyPayload = (): Payload => ({
  parts: [],
  source: "File",
  hex: "",
  content: "Automatic",
  boundary: "",
  custom: false,
});
export function part(
  kind: Part["kind"] = "Text",
  key = "",
  id = crypto.randomUUID() as string,
): Part {
  return {
    ...field(key),
    id,
    kind,
    filename: kind === "File" ? "Selected" : "Omit",
    name: "",
    media: "Automatic",
    mime: "",
    override: false,
    headers: [],
  };
}
export type Segment =
  { text: string } | { file: string } | { filename: string } | { hex: string };
export function slots(d: Definition, all = false) {
  if (d.mode === "Binary" && d.payload?.source === "File") return ["binary"];
  return d.mode === "Multipart"
    ? (d.payload?.parts
        .filter((p) => (all || p.enabled) && p.kind === "File")
        .map((p) => p.id) ?? [])
    : [];
}
export function validPayload(d: Definition, rows: (r: Field[]) => boolean) {
  const p = d.payload;
  if (!p) return d.mode !== "Binary" && d.mode !== "Multipart";
  const base = emptyPayload(),
    sample = part("Text", "", "sample");
  const shape = (v: object, model: object) =>
    Object.keys(v).every((k) => Object.hasOwn(model, k)) &&
    Object.entries(model).every(
      ([k, x]) => typeof (v as Record<string, unknown>)[k] === typeof x,
    );
  const header = (s: string) => ["Automatic", "Explicit", "Omit"].includes(s);
  return (
    shape(p, base) &&
    header(p.content) &&
    ["File", "Hex"].includes(p.source) &&
    p.hex.length <= 1048576 &&
    p.boundary.length <= 1024 &&
    Array.isArray(p.parts) &&
    p.parts.length <= 500 &&
    p.parts.every(
      (r) =>
        !Object.is(r, null) &&
        shape(r, sample) &&
        /^[a-z0-9_-]{1,80}$/i.test(r.id) &&
        !["__proto__", "constructor", "prototype"].includes(r.id) &&
        ["Text", "File"].includes(r.kind) &&
        ["Selected", "Custom", "Omit"].includes(r.filename) &&
        header(r.media) &&
        Array.isArray(r.headers) &&
        rows(r.headers),
    ) &&
    new Set(p.parts.map((r) => r.id)).size === p.parts.length
  );
}
export function compactHex(input: string) {
  const s = input.replace(/\s/g, "");
  if (s.length % 2 || /[^0-9a-f]/i.test(s))
    throw Error("Enter complete hexadecimal byte pairs.");
  return s;
}
export function quote(s: string) {
  return s.replace(/["\\]/g, "\\$&");
}
export function generated(p: Part) {
  const rows = [
    field(
      "Content-Disposition",
      'form-data; name="' +
        quote(p.key) +
        '"' +
        (p.filename === "Custom"
          ? '; filename="' + quote(p.name) + '"'
          : p.filename === "Selected" && p.kind === "File"
            ? '; filename="{{selectedFilename}}"'
            : ""),
    ),
  ];
  if (p.media === "Explicit" || (p.media === "Automatic" && p.kind === "File"))
    rows.push(
      field(
        "Content-Type",
        p.media === "Automatic" ? "application/octet-stream" : p.mime,
      ),
    );
  return rows;
}
export const delimiter = /^[a-zA-Z0-9'()+_,.\/:=? -]{1,70}$/;
export function buildPayload(
  d: Definition,
  headers: [string, string][],
  suppressed: boolean,
  resolve: (s: string) => string,
  automaticBoundary = () => "TGAM-" + crypto.randomUUID(),
) {
  const p = d.payload;
  if (!p) throw Error("Missing payload settings.");
  const segments: Segment[] = [];
  const warnings: string[] = [];
  function text(value: string) {
    segments.push({ text: value });
  }
  const ct = () => headers.filter(([k]) => k.toLowerCase() === "content-type");
  if (p.content === "Omit")
    for (let i = headers.length - 1; i >= 0; i--)
      if (headers[i]?.[0].toLowerCase() === "content-type")
        headers.splice(i, 1);
  const declared = ct()[0]?.[1] ?? "";
  const supplied = /^multipart\/form-data\s*;/i.test(declared)
    ? /;\s*boundary\s*=\s*(?:"([^"]*)"|([^;\s]+))/i.exec(declared)
    : null;
  const explicit = supplied?.[1] ?? supplied?.[2];
  function clean(value: string) {
    if (/[\r\n\0]/.test(value))
      throw Error(
        "Line breaks and NUL are forbidden in multipart headers and boundaries.",
      );
    return value;
  }
  const boundary =
    d.mode === "Multipart"
      ? clean(
          p.custom
            ? resolve(p.boundary)
            : explicit && delimiter.test(explicit) && !explicit.endsWith(" ")
              ? explicit
              : automaticBoundary(),
        )
      : "";
  const auto = p.content === "Automatic" && !ct().length && !suppressed;
  if (auto)
    headers.push([
      "Content-Type",
      d.mode === "Binary"
        ? "application/octet-stream"
        : 'multipart/form-data; boundary="' + quote(boundary) + '"',
    ]);
  if (d.mode === "Binary") {
    segments.push(
      p.source === "Hex" ? { hex: compactHex(p.hex) } : { file: "binary" },
    );
  } else {
    if (!auto && (explicit !== boundary || ct().length !== 1))
      warnings.push("Content-Type and body boundary may disagree.");
    if (!delimiter.test(boundary) || boundary.endsWith(" "))
      warnings.push("Nonstandard multipart boundary.");
    for (const r of p.parts) {
      if (!r.enabled) continue;
      text("--" + boundary + "\r\n");
      const rows = r.override
        ? r.headers
        : [
            ...generated({
              ...r,
              key: resolve(r.key),
              name: r.filename === "Custom" ? resolve(r.name) : "",
              mime: r.media === "Explicit" ? resolve(r.mime) : "",
            }),
            ...r.headers,
          ];
      for (const h of rows) {
        if (!h.enabled) continue;
        const generatedRow = !r.override && !r.headers.includes(h);
        const key = clean(generatedRow ? h.key : resolve(h.key));
        if (!/^[!#$%&'*+.^_`|~0-9a-z-]+$/i.test(key))
          throw Error("Invalid multipart header name.");
        const selected =
          r.kind === "File" &&
          key.toLowerCase() === "content-disposition" &&
          (generatedRow
            ? r.filename === "Selected"
            : h.value.includes("{{selectedFilename}}"));
        const chunks = selected
          ? h.value.split("{{selectedFilename}}")
          : [h.value];
        if (generatedRow && selected)
          chunks.splice(
            0,
            chunks.length - 1,
            chunks.slice(0, -1).join("{{selectedFilename}}"),
          );
        text(key + ": ");
        chunks.forEach((s, i) => {
          if (i) segments.push({ filename: r.id });
          text(clean(generatedRow ? s : resolve(s)));
        });
        text("\r\n");
      }
      text("\r\n");
      if (r.kind === "Text") text(resolve(r.value));
      else segments.push({ file: r.id });
      text("\r\n");
    }
    text("--" + boundary + "--\r\n");
  }
  return { segments, boundary, warnings };
}
