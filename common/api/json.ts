// Formatting must retain duplicate keys, original number spellings and escape
// sequences. Parsing and serializing the object would silently change them.
export function formatJson(value: string) {
  try {
    JSON.parse(value);
  } catch {
    return null;
  }
  let result = "",
    indent = "",
    last = "";
  for (const [token] of value.matchAll(
    /"(?:[^"\\]|\\.)*"|[{}[\],:]|[^\s{}[\],:"]+/g,
  )) {
    const closing = token === "}" || token === "]";
    const opening = last === "{" || last === "[";
    if (closing) indent = indent.slice(2);
    if ((opening && !closing) || last === "," || (closing && !opening))
      result += "\n" + indent;
    result += token === ":" ? ": " : token;
    if (token === "{" || token === "[") indent += "  ";
    // Fall back to source for deeply nested or excessively expanded JSON.
    if (indent.length > 256 || result.length > 4194304) return value;
    last = token;
  }
  return result;
}

/** Scan the template before substitution. Never join tokens on opposite sides
 * of a comment or let a URL inside a JSON string start a comment. */
export function jsonComments(source: string) {
  const ranges: { from: number; to: number }[] = [];
  let unfinished = false,
    cursor = 0,
    active = "";
  for (let i = 0; i < source.length; i++) {
    if (source[i] === '"') {
      while (++i < source.length && source[i] !== '"')
        if (source[i] === "\\") i++;
      continue;
    }
    if (source[i] === "{" && source[i + 1] === "{") {
      const match = /^\{\{[^{}]+\}\}/.exec(source.slice(i));
      if (match) {
        i += match[0].length - 1;
        continue;
      }
    }
    if (source[i] !== "/" || (source[i + 1] !== "/" && source[i + 1] !== "*"))
      continue;
    const from = i;
    if (source[i + 1] === "/") {
      i += 2;
      while (i < source.length && source[i] !== "\r" && source[i] !== "\n") i++;
    } else {
      const end = source.indexOf("*/", i + 2);
      if (end === -1) {
        unfinished = true;
        i = source.length;
      } else i = end + 2;
    }
    active +=
      source.slice(cursor, from) +
      source.slice(from, i).replace(/[^\r\n]+/g, " ");
    ranges.push({ from, to: i });
    cursor = i;
    i--;
  }
  return { active: active + source.slice(cursor), ranges, unfinished };
}
export function activeJson(source: string) {
  const parsed = jsonComments(source);
  if (parsed.unfinished)
    throw Error(
      "Unclosed block comment. Close it or explicitly send the original source.",
    );
  return parsed.active;
}
