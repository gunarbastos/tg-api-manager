import {
  validTree,
  type Book,
  type Parameter,
  type Example,
} from "./interchange.js";
import { field } from "./rest.js";

type Row = Record<string, unknown>;
function row(value: unknown): Row {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("Expected a Swagger object.");
  return value as Row;
}
function requireType(ok: boolean, name: string) {
  if (!ok) throw Error("Invalid Swagger field: " + name);
}
function parameters(existing: Parameter[], value: unknown) {
  if (!Array.isArray(value))
    throw Error("Supply an array of parameter changes.");
  const result = [...existing];
  for (const change of value) {
    const edit = row(change);
    const { name, in: location } = edit;
    if (
      typeof name !== "string" ||
      !name.trim() ||
      (location !== "header" &&
        location !== "path" &&
        location !== "query" &&
        location !== "cookie")
    )
      throw Error(
        "Each Swagger parameter needs name and in (path, query, header or cookie).",
      );
    const index = result.findIndex(
      (p) =>
        p.location === location &&
        (location === "header"
          ? p.key.toLowerCase() === name.toLowerCase()
          : p.key === name),
    );
    if (edit.remove === true) {
      if (index < 0) throw Error("No local parameter to remove.");
      result.splice(index, 1);
      continue;
    }
    const next: Parameter = {
      ...(result[index] ?? {
        ...field(name),
        type: "string",
        required: location === "path",
        location,
      }),
    };
    for (const [k, v] of Object.entries(edit)) {
      if (k === "name" || k === "in") continue;
      if (k === "schema") {
        if (v === null) delete next.schema;
        else next.schema = JSON.stringify(v);
      } else if (
        (k === "enabled" || k === "required") &&
        typeof v === "boolean"
      )
        next[k] = v;
      else if ((k === "description" || k === "type") && typeof v === "string")
        next[k] = v;
      else throw Error("Invalid parameter field: " + k);
    }
    if (index < 0) result.push(next);
    else result[index] = next;
  }
  return result;
}

export function exampleModes(e: Example): Example["publication"][] {
  const options: Example["publication"][] = ["None"];
  if (e.input) options.push("Request Only");
  if (e.output) options.push("Response Only");
  if (e.input && e.output) options.push("Full");
  return options;
}

// Accept native JSON values. Convert only the targeted fields to TGAM's source text.
export function editSwagger(existing: Book | undefined, value: unknown): Book {
  const book = { ...existing };
  const pub = { ...book.publish };
  for (const [k, v] of Object.entries(row(value))) {
    if (k === "schemas") {
      const models = [...(book.schemas ?? [])];
      for (const [name, schema] of Object.entries(row(v))) {
        const index = models.findIndex((m) => m.name === name);
        if (schema === null) {
          if (index < 0) throw Error("No local schema to remove.");
          models.splice(index, 1);
        } else {
          const model = {
            name,
            id: models[index]?.id ?? crypto.randomUUID(),
            source: JSON.stringify(schema),
          };
          if (index < 0) models.push(model);
          else models[index] = model;
        }
      }
      book.schemas = models;
      continue;
    }
    if (k === "examples") {
      const examples = [...(book.examples ?? [])];
      for (const [id, mode] of Object.entries(row(v))) {
        const index = examples.findIndex((e) => e.id === id);
        const example = examples[index];
        const publication =
          example && exampleModes(example).find((m) => m === mode);
        if (!example || !publication)
          throw Error("Check the example ID and available sides.");
        examples[index] = { ...example, publication };
      }
      book.examples = examples;
      continue;
    }
    if (k === "parameters") pub.params = parameters(pub.params ?? [], v);
    else if (k === "schemes" || k === "responses") {
      if (v === null) Reflect.deleteProperty(pub, k);
      else {
        const original = pub[k]?.trim();
        const entries = original ? row(JSON.parse(original)) : {};
        if (!validTree(entries))
          throw Error("Review the existing Swagger definition.");
        for (const [key, entry] of Object.entries(row(v))) {
          if (entry === null && k === "schemes")
            Reflect.deleteProperty(entries, key);
          else entries[key] = entry;
        }
        pub[k] = JSON.stringify(entries);
      }
    } else if (
      k === "servers" ||
      k === "security" ||
      k === "tagDefinitions" ||
      k === "body"
    ) {
      if (v === null) Reflect.deleteProperty(pub, k);
      else {
        requireType(
          k === "body"
            ? typeof v === "object" && !Array.isArray(v)
            : Array.isArray(v),
          k,
        );
        pub[k] = JSON.stringify(v);
      }
    } else if (
      [
        "summary",
        "description",
        "operationId",
        "path",
        "title",
        "version",
        "prefix",
        "tags",
        "included",
        "deprecated",
        "tryIt",
      ].includes(k)
    ) {
      if (v === null) Reflect.deleteProperty(pub, k);
      else {
        requireType(
          typeof v ===
            (["included", "deprecated", "tryIt"].includes(k)
              ? "boolean"
              : "string"),
          k,
        );
        Object.assign(pub, { [k]: v });
      }
    } else throw Error("Unknown Swagger field: " + k);
  }
  if (book.publish || Object.keys(pub).length) book.publish = pub;
  return book;
}
