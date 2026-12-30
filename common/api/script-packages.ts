// The native bridge starts a separate runtime with no tgam, browser, WASI or
// file access. Resolve members there, never pass JS object references across.
export type PackageBinding = (slot: number, input: string) => string;
type Reply = {
  kind: "object" | "function" | "value";
  value?: unknown;
  error?: string;
};

export function packageLibrary(
  bundles: Record<string, string> | undefined,
  invoke: PackageBinding,
) {
  const loaded = new Map<string, unknown>();
  for (const [name, code] of Object.entries(bundles ?? {})) {
    const index = loaded.size;
    function member(path: string[], args?: unknown[]): unknown {
      const result = JSON.parse(
        invoke(
          index,
          JSON.stringify({ path, args }, (k, v: unknown) => {
            if (k === "args" && v === undefined && args === undefined)
              return undefined;
            if (
              v === undefined ||
              typeof v === "function" ||
              typeof v === "symbol" ||
              (typeof v === "number" && !Number.isFinite(v))
            )
              throw Error("Expected JSON package arguments");
            return v;
          }),
        ),
      ) as Reply;
      if (result.error) throw Error(name + " — " + result.error);
      if (result.kind === "value") return result.value;
      const target =
        result.kind === "function"
          ? (...values: unknown[]) => member(path, values)
          : (Object.create(null) as object);
      return new Proxy(target, {
        get: (_, key) =>
          typeof key === "string" && key !== "then"
            ? member([...path, key])
            : undefined,
      });
    }
    try {
      invoke(
        index,
        "(()=>{\n" +
          code +
          '\nreturn (raw)=>{try{const {path,args}=JSON.parse(raw);let parent,value=TGAM_PACKAGE;for(const key of path){parent=value;value=value[key]}if(args){value=Reflect.apply(value,parent,args);if(value && typeof value.then==="function")throw Error("Asynchronous package exports are not supported");return JSON.stringify({kind:"value",value})}return JSON.stringify(typeof value==="function"?{kind:"function"}:value&&typeof value==="object"&&!Array.isArray(value)?{kind:"object"}:{kind:"value",value})}catch(e){return JSON.stringify({error:String(e)})}}})()',
      );
      loaded.set(name, member([]));
    } catch (error) {
      throw Error("Package " + name + " — " + String(error));
    }
  }
  return (name: string) => {
    if (!loaded.has(name))
      throw Error(
        "Package not prepared: " + name + ". Use a literal package name.",
      );
    return loaded.get(name);
  };
}
