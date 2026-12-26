import type { validate } from "./script-schema.js";
import type { xml } from "./script-xml.js";
import type { Program } from "./scripts.js";
import { utf8 } from "./script-utf8.js";
interface Resolution {
  external?: boolean;
  files?: Record<string, string>;
  maxResources?: number;
  maxBytes?: number;
}
type Send = (url: string) => Promise<{
  ok: boolean;
  truncated?: boolean;
  incomplete?: boolean;
  body: string;
}>;
export function references(
  p: Program,
  send: Send,
  file: (slot: string) => { size: number; text: () => string },
  schema: () => typeof validate,
  parser: () => typeof xml,
) {
  function budget(options: Resolution) {
    let remaining = options.maxBytes ?? 1048576;
    let requests = options.maxResources ?? 8;
    if (
      !Number.isSafeInteger(remaining) ||
      remaining <= 0 ||
      !Number.isSafeInteger(requests) ||
      requests < 0
    )
      throw Error("Invalid resource limit");
    function consume(value: string) {
      remaining -= utf8.encode(value).length;
      if (remaining < 0) throw Error("Resource byte limit exceeded");
      return value;
    }
    async function load(uri: string) {
      if (!options.external) throw Error("External resolution is disabled");
      if (p.location !== "desktop")
        throw Error(
          "External references require Desktop or the Local Connector",
        );
      if (--requests < 0) throw Error("External resource limit exceeded");
      if (options.files && Object.hasOwn(options.files, uri)) {
        const binding = file(options.files[uri] ?? "");
        if (binding.size > remaining)
          throw Error("Resource byte limit exceeded");
        return consume(binding.text());
      }
      if (!/^https?:\/\//i.test(uri))
        throw Error("Use an HTTP URL or a selected attachment");
      const result = await send(uri);
      if (!result.ok || result.truncated || result.incomplete)
        throw Error("External reference unavailable or incomplete");
      return consume(result.body);
    }
    return { consume, load };
  }
  async function validateAsync(
    value: unknown,
    input: Parameters<typeof validate>[1],
    options: Resolution & Parameters<typeof validate>[2] = {},
  ) {
    const refs = { ...options.references };
    try {
      const resources = budget(options);
      for (;;) {
        const result = schema()(value, input, { ...options, references: refs });
        if (
          result.kind !== "reference" ||
          !("missing" in result) ||
          typeof result.missing !== "string" ||
          Object.hasOwn(refs, result.missing) ||
          !options.external
        )
          return result;
        const raw = await resources.load(result.missing);
        Object.defineProperty(refs, result.missing, {
          value: JSON.parse(raw) as unknown,
          enumerable: true,
        });
      }
    } catch (err) {
      return {
        valid: false,
        kind: "reference",
        errors: [
          {
            keyword: "$ref",
            message: String(err),
            instancePath: "",
            schemaPath: "",
          },
        ],
      };
    }
  }
  async function parseAsync(source: string, options: Resolution = {}) {
    const resources = budget(options);
    const entities = new Map<string, string>();
    const pattern =
      /<!ENTITY\s+([a-zA-Z_:][\w.:\-]*)\s+(SYSTEM\s+)?(["'])(.*?)\3\s*>/gs;
    for (const match of source.matchAll(pattern)) {
      const name = match[1] ?? "",
        value = match[4] ?? "";
      if (entities.has(name)) throw Error("Duplicate entity " + name);
      const text = match[2]
        ? await resources.load(value)
        : resources.consume(value);
      if (/<!ENTITY|<!DOCTYPE|%[\w.:-]+;/.test(text))
        throw Error("Nested declarations are unsupported");
      entities.set(name, text);
    }
    const resolve = (s: string, path: string[]): string =>
      s.replace(/&([\w.:-]+);/g, (raw: string, key: string) => {
        const value = entities.get(key);
        if (value === undefined) return raw;
        if (path.includes(key) || path.length >= 24)
          throw Error("Entity expansion depth exceeded");
        resources.consume(value);
        return resolve(value, [...path, key]);
      });
    const expanded = resolve(source.replace(pattern, ""), []);
    if (/<!DOCTYPE\s+[^>]*?\s(?:SYSTEM|PUBLIC)\s/i.test(expanded))
      throw Error("External DTDs are unsupported");
    return parser().parse(expanded);
  }
  return { validateAsync, parseAsync };
}
