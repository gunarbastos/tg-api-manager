import { Ajv, type AnySchema, type Options } from "ajv";
import { Ajv2019 } from "ajv/dist/2019.js";
import { Ajv2020 } from "ajv/dist/2020.js";
import Draft04 from "ajv-draft-04";
import formats from "ajv-formats";
import draft06 from "ajv/dist/refs/json-schema-draft-06.json" with { type: "json" };
type Config = {
  draft?: string;
  references?: Record<string, AnySchema>;
  maxErrors?: number;
};
export function validate(
  value: unknown,
  schema: AnySchema,
  options: Config = {},
) {
  const config: Options = {
    allErrors: true,
    logger: false,
    strictSchema: true,
    strictTypes: false,
    strictTuples: false,
    strictRequired: false,
    validateFormats: true,
    ownProperties: true,
  };
  const fail = (kind: string, message: string) => ({
    valid: false,
    kind,
    errors: [{ message, keyword: "", instancePath: "", schemaPath: "" }],
  });
  if (
    Object.is(schema, null) ||
    Array.isArray(schema) ||
    !["boolean", "object"].includes(typeof schema)
  )
    return fail("schema", "Expected a boolean or object schema");
  const dialect =
    options.draft ??
    (typeof schema === "object" ? schema.$schema : undefined) ??
    "07";
  if (typeof dialect !== "string")
    return fail("schema", "Expected a schema dialect");
  const d = dialect
    .replace(/^https?:\/\/json-schema.org\/draft[-/]/, "")
    .replace(/\/schema#?$/, "");
  try {
    const legacyModule: unknown = Draft04;
    const Legacy = legacyModule as typeof Ajv;
    const ajv =
      d === "04"
        ? new Legacy(config)
        : d === "06" || d === "07"
          ? new Ajv(config)
          : d === "2019-09"
            ? new Ajv2019(config)
            : d === "2020-12"
              ? new Ajv2020(config)
              : null;
    if (!ajv)
      return fail("unsupported", "Unsupported schema dialect " + dialect);
    if (d === "06" || d === "07") ajv.addMetaSchema(draft06);
    (formats as unknown as (a: unknown) => void)(ajv);
    for (const [key, ref] of Object.entries(options.references ?? {}))
      ajv.addSchema(ref, key);
    const check = ajv.compile(schema);
    if ("$async" in check)
      return fail("unsupported", "Async schema keywords are unsupported");
    if (check(value)) return { valid: true, kind: "valid", errors: [] };
    return {
      valid: false,
      kind: "data",
      errors: (check.errors ?? []).slice(
        0,
        Math.max(1, options.maxErrors ?? 100),
      ),
    };
  } catch (e) {
    const message = String(e);
    if (e && typeof e === "object" && "missingSchema" in e)
      return { ...fail("reference", message), missing: e.missingSchema };
    return fail(
      /resolve reference|no schema with key/i.test(message)
        ? "reference"
        : /unknown (keyword|format)/i.test(message)
          ? "unsupported"
          : "schema",
      message,
    );
  }
}
