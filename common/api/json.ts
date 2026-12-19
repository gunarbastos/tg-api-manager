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
