export function scriptJar(exchange: (op: string, payload: unknown) => unknown) {
  return {
    list: (url: string) => exchange("jar", { op: "list", url }),
    get: (url: string, name: string, path?: string) =>
      exchange("jar", { op: "get", url, name, path }),
    set: (url: string, line: string) =>
      exchange("jar", { op: "set", url, line }),
    delete: (url: string, name: string, path?: string) =>
      exchange("jar", { op: "delete", url, name, path }),
    clear: (url: string) => exchange("jar", { op: "clear", url }),
  };
}
