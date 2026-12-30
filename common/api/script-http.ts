import { field, type Field } from "./rest.js";

// A response cookie is one header line. In particular, commas in Expires
// belong to the attribute value and never delimit records.
function pair(raw: string) {
  const at = raw.indexOf("=");
  return {
    raw,
    name: (at < 0 ? raw : raw.slice(0, at)).trim(),
    value: at < 0 ? undefined : raw.slice(at + 1).trim(),
  };
}

export function responseCookies(headers: Field[]) {
  return headers
    .filter((f) => f.enabled && f.key.toLowerCase() === "set-cookie")
    .map(({ value: raw }) => {
      const [first = "", ...rest] = raw.split(";");
      const { name, value } = pair(first);
      return { raw, name, value, attributes: rest.map(pair) };
    });
}

export function requestCookies(rows: () => Field[], edit: () => void) {
  const active = () =>
    rows().filter((f) => f.enabled && f.key.toLowerCase() === "cookie");
  function locate() {
    return active().flatMap((row) =>
      row.value
        .split(";")
        .map((raw, index) => ({ row, index, entry: pair(raw) })),
    );
  }
  function match(name: string, occurrence: number) {
    if (!Number.isInteger(occurrence) || occurrence < 0)
      throw Error("Invalid cookie occurrence");
    return locate().filter(
      ({ entry }) => entry.name === name && entry.value !== undefined,
    )[occurrence];
  }
  function serialize(name: string, value: string) {
    if (
      typeof name !== "string" ||
      !name.trim() ||
      /[;=\r\n]/.test(name) ||
      typeof value !== "string" ||
      /[;\r\n]/.test(value)
    )
      throw Error("Expected one cookie pair");
    return name + "=" + value;
  }
  function append(name: string, value: string) {
    edit();
    const text = serialize(name, value);
    const last = active().at(-1);
    if (last) last.value = last.value ? last.value + "; " + text : text;
    else rows().push(field("Cookie", text));
  }
  return {
    entries: () => locate().map(({ entry }) => entry),
    get: (name: string, occurrence = 0) => match(name, occurrence)?.entry.value,
    append,
    set(name: string, value: string, occurrence = 0) {
      edit();
      const hit = match(name, occurrence);
      if (!hit) {
        if (occurrence !== 0) throw Error("Missing cookie occurrence");
        append(name, value);
        return;
      }
      const parts = hit.row.value.split(";");
      parts[hit.index] =
        (hit.entry.raw.match(/^\s*/)?.[0] ?? "") + serialize(name, value);
      hit.row.value = parts.join(";");
    },
    delete(name: string, occurrence = 0) {
      edit();
      const hit = match(name, occurrence);
      if (!hit) return false;
      const parts = hit.row.value.split(";");
      parts.splice(hit.index, 1);
      if (parts.length) hit.row.value = parts.join(";");
      else rows().splice(rows().indexOf(hit.row), 1);
      return true;
    },
  };
}

function parameters(raw: string) {
  const parts = [];
  let quoted = false,
    start = 0;
  for (let i = 0; i < raw.length; i++) {
    if (quoted && raw[i] === "\\") i++;
    else if (raw[i] === '"') quoted = !quoted;
    else if (raw[i] === ";" && !quoted) {
      parts.push(raw.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(raw.slice(start));
  const type = parts.shift()?.trim().toLowerCase();
  const params = parts.map((part) => {
    const { name, value } = pair(part);
    return {
      raw: part,
      name,
      value:
        value?.startsWith('"') && value.endsWith('"')
          ? value.slice(1, -1).replace(/\\(.)/g, "$1")
          : value,
    };
  });
  return {
    type,
    params,
    get: (key: string) =>
      params.find((p) => p.name.toLowerCase() === key)?.value,
  };
}

function extendedName(value?: string) {
  const parts = /^(UTF-8|ISO-8859-1)'[^']*'([^\s']+)$/i.exec(value ?? "");
  if (!parts?.[2] || /%(?![\da-f]{2})/i.test(parts[2])) return;
  try {
    return parts[1]?.toLowerCase() === "utf-8"
      ? decodeURIComponent(parts[2])
      : parts[2].replace(/%([\da-f]{2})/gi, (_, hex: string) =>
          String.fromCharCode(parseInt(hex, 16)),
        );
  } catch {
    return;
  }
}

export function disposition(raw?: string, url?: string) {
  const { type, params, get } = parameters(raw ?? "");
  const filename = get("filename");
  const extended = get("filename*");
  const decoded = extendedName(extended);
  let fallback = url?.split(/[?#]/)[0]?.split("/").pop() ?? "";
  try {
    fallback = decodeURIComponent(fallback);
  } catch {
    /* literal */
  }
  return {
    raw,
    type,
    params,
    filename,
    extended,
    decoded,
    suggested: safeName(decoded || filename || fallback),
  };
}

function safeName(value: string) {
  value = (value.split(/[/\\]/).pop() ?? "")
    .replace(/[<>:"|?*\p{Cc}\p{Cf}]/gu, "_")
    .trim()
    .replace(/^\.+|[ .]+$/g, "")
    .slice(0, 128);
  if (!value || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(value))
    return "response.bin";
  return /\.(exe|bat|cmd|com|scr|sh|desktop|ps1|lnk|url|js|vbs|msi|hta)$/i.test(
    value,
  )
    ? value + ".bin"
    : value;
}
export function media(raw?: string, body = "", hex = "", complete = true) {
  const { type: mime, params, get } = parameters(raw ?? "");
  const [type, subtype] = mime?.split("/") ?? [];
  const suffix = subtype?.includes("+") ? subtype.split("+").pop() : undefined;
  const signatures = [
    ["89504e470d0a1a0a", "png"],
    ["ffd8ff", "jpg"],
    ["474946383761", "gif"],
    ["474946383961", "gif"],
    ["255044462d", "pdf"],
  ] as const;
  let format: string | undefined = signatures.find(([signature]) =>
    hex.startsWith(signature),
  )?.[1];
  if (!format && /^52494646.{8}57454250/.test(hex)) format = "webp";
  if (!format && /^\s*(?:<!doctype\s+html|<html\b)/i.test(body))
    format = "html";
  if (!format && /^\s*<(?:\?xml\b|[a-z_:][\w.:-]*(?:\s|\/?>))/i.test(body))
    format = "xml";
  if (!format && complete) {
    try {
      JSON.parse(body);
      format = "json";
    } catch {
      /* unknown */
    }
  }
  return {
    raw,
    mime,
    type,
    subtype,
    suffix,
    params,
    charset: get("charset"),
    format,
    extension:
      format ?? (suffix === "json" || suffix === "xml" ? suffix : undefined),
  };
}
