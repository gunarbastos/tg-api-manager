interface Dialect {
  headers?: boolean;
  separator?: string;
  quote?: string;
}
type Convert = (value: string, key: string | number, index: number) => unknown;
function dialect({ headers = true, separator = ",", quote = '"' }: Dialect) {
  if (
    typeof separator !== "string" ||
    typeof quote !== "string" ||
    typeof headers !== "boolean" ||
    separator.length !== 1 ||
    quote.length !== 1 ||
    separator === quote ||
    /[\r\n]/.test(separator + quote)
  )
    throw Error("Invalid CSV dialect");
  return { headers, separator, quote };
}

function parse(
  text: string,
  options: Dialect & { convert?: Convert } = {},
): unknown[] {
  const { headers, separator, quote } = dialect(options);
  const rows: unknown[] = [];
  let columns: string[] | undefined, width: number | undefined;
  let i = text.startsWith("\uFEFF") ? 1 : 0;
  let rowNumber = 0;
  function invalid(reason: string): never {
    throw Error("CSV row " + String(rowNumber) + ": " + reason);
  }
  function cell() {
    let result = "";
    if (text[i] === quote) {
      i++;
      for (;;) {
        const next = text.indexOf(quote, i);
        if (next < 0) invalid("Unterminated quoted field");
        result += text.slice(i, next);
        i = next + 1;
        if (text[i] !== quote) break;
        result += quote;
        i++;
      }
      if (
        i < text.length &&
        text[i] !== separator &&
        text[i] !== "\n" &&
        text[i] !== "\r"
      )
        invalid("Unexpected character after closing quote");
    } else {
      const start = i;
      while (
        i < text.length &&
        text[i] !== separator &&
        text[i] !== "\n" &&
        text[i] !== "\r"
      ) {
        if (text[i] === quote) invalid("Unexpected quote");
        i++;
      }
      result = text.slice(start, i);
    }
    return result;
  }
  while (i < text.length) {
    rowNumber++;
    const fields = [cell()];
    while (text[i] === separator) {
      i++;
      fields.push(cell());
    }
    if (text[i] === "\r") i++;
    if (text[i] === "\n") i++;
    width ??= fields.length;
    if (fields.length !== width) invalid("Unexpected field count");
    if (headers && !columns) {
      if (new Set(fields).size !== fields.length) invalid("Duplicate header");
      columns = fields;
      continue;
    }
    const values = fields.map((v, index) =>
      options.convert
        ? options.convert(v, columns?.[index] ?? index, rows.length)
        : v,
    );
    rows.push(
      columns
        ? Object.fromEntries(columns.map((key, index) => [key, values[index]]))
        : values,
    );
  }
  return rows;
}

function stringify(input: unknown[], options: Dialect = {}) {
  const { headers, separator, quote } = dialect(options);
  const lines: string[] = [];
  function line(row: unknown[]) {
    if (!row.length) throw Error("CSV requires at least one column");
    lines.push(
      row
        .map((value) => {
          if (
            value != null &&
            typeof value !== "string" &&
            typeof value !== "number" &&
            typeof value !== "boolean" &&
            typeof value !== "bigint"
          )
            throw Error("Expected a scalar CSV value");
          const text = String(value ?? "");
          return text === "" ||
            text.includes(quote) ||
            text.includes(separator) ||
            /[\r\n]/.test(text)
            ? quote + text.replaceAll(quote, () => quote + quote) + quote
            : text;
        })
        .join(separator),
    );
  }
  if (headers) {
    const columns = new Set<string>();
    for (const row of input) {
      if (!row || typeof row !== "object" || Array.isArray(row))
        throw Error("Expected CSV record objects");
      for (const key of Object.keys(row)) columns.add(key);
    }
    if (columns.size) line([...columns]);
    for (const row of input as Record<string, unknown>[])
      line(
        [...columns].map((key) =>
          Object.hasOwn(row, key) ? row[key] : undefined,
        ),
      );
  } else {
    let width: number | undefined;
    for (const [index, row] of input.entries()) {
      if (!Array.isArray(row) || (width !== undefined && width !== row.length))
        throw Error("Invalid CSV row " + String(index + 1));
      width = row.length;
      line(row);
    }
  }
  return lines.join("\r\n");
}
export const csv = { parse, stringify };
