import { readFile } from "node:fs/promises";

export function parseEnvironment(source) {
  const values = {};

  for (const rawLine of source.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith("#")) {
      continue;
    }

    const separator = line.indexOf("=");
    if (separator < 1) {
      throw new Error(`Invalid environment line: ${rawLine}`);
    }

    const key = line.slice(0, separator).trim();
    const value = line.slice(separator + 1).trim();
    values[key] = value;
  }

  return values;
}

export async function readEnvironment(path) {
  return parseEnvironment(await readFile(path, "utf8"));
}
