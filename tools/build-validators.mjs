// Only compile pinned OpenAPI dialects. User fragments are always input data.
import Ajv from "ajv/dist/2020.js";
import standalone from "ajv/dist/standalone/index.js";
import { readFile, writeFile } from "node:fs/promises";
const ajv = new Ajv({
  strict: false,
  validateFormats: false,
  code: { source: true, esm: true },
});
const schemas = {};
for (const [version, date] of [
  ["3.1", "2024-11-10"],
  ["3.2", "2026-02-26"],
]) {
  for (const kind of ["meta", "dialect"]) {
    const id =
      "https://spec.openapis.org/oas/" + version + "/" + kind + "/" + date;
    const schema = JSON.parse(
      await readFile("tools/schemas/" + version + "-" + kind + ".json", "utf8"),
    );
    if (schema.$id !== id) throw Error("Unexpected OpenAPI schema version");
    ajv.addSchema(schema);
    if (kind === "dialect") schemas["dialect" + version.replace(".", "")] = id;
  }
}
// Standalone emits one CommonJS runtime helper. Use the shared JSON comparator.
const code = standalone
  .default(ajv, schemas)
  .replaceAll('require("ajv/dist/runtime/equal").default', "equal");
if (code.includes("require(")) throw Error("Unexpected Ajv runtime dependency");
await writeFile(
  "common/api/validators.js",
  'import {equal} from "./interchange.js";\n' + code,
);
