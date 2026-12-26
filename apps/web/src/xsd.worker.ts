interface Validator {
  memory: WebAssembly.Memory;
  allocate: (length: number) => number;
  validate: () => number;
  output: () => number;
}
// Only the bundled validator executes. XML and XSD are UTF-8 data, and the
// module receives only the random bytes used to seed its hash tables.
self.onmessage = (
  event: MessageEvent<{ asset: string; documents: string[] }>,
) => {
  void check(event.data).then(
    (result) => {
      self.postMessage({ result });
    },
    () => {
      self.postMessage({ error: true });
    },
  );
};
async function check({
  asset,
  documents,
}: {
  asset: string;
  documents: string[];
}) {
  const response = await fetch(asset, {
    credentials: "omit",
    redirect: "error",
  });
  const module = await WebAssembly.compile(await response.arrayBuffer());
  return documents
    .map((source) => {
      const imports: WebAssembly.Imports = {};
      // Bind only the getrandom import in the locked wasm-bindgen ABI.
      // Descriptor exports are never called. Fail closed on any other call.
      for (const { module: ns, name } of WebAssembly.Module.imports(module)) {
        const table = (imports[ns] ??= {});
        table[name] = name.startsWith("__wbg_getRandomValues_")
          ? (ptr: number, n: number) => {
              crypto.getRandomValues(
                new Uint8Array(wasm.memory.buffer, ptr, n),
              );
            }
          : () => {
              throw Error("Unexpected schema worker import.");
            };
      }
      const wasm = new WebAssembly.Instance(module, imports)
        .exports as unknown as Validator;
      const data = new TextEncoder().encode(source);
      const start = wasm.allocate(data.length);
      new Uint8Array(wasm.memory.buffer, start, data.length).set(data);
      const size = wasm.validate();
      return new TextDecoder().decode(
        new Uint8Array(wasm.memory.buffer, wasm.output(), size),
      );
    })
    .filter(Boolean)
    .join("\n");
}
export {};
