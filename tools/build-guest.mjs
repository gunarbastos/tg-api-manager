import { fileURLToPath } from "node:url";
import { build } from "vite";
import { mkdir, writeFile } from "node:fs/promises";

// Keep large, audited libraries separate from the dispatcher. Each module
// compiles on first use inside the worker's memory and time budgets.
async function bundle(entry, minify) {
  const [result] = await build({
    configFile: false,
    resolve: {
      alias: [
        {
          find: /^(?:\.\.\/)?moment$/,
          replacement: fileURLToPath(import.meta.resolve("moment")),
        },
      ],
    },
    define: { "process.env.NODE_ENV": '"production"' },
    build: {
      target: "es2023",
      write: false,
      minify,
      lib: {
        entry: "common/api/" + entry + ".ts",
        formats: ["iife"],
        name: "TGAM",
      },
    },
  });
  const main = result.output.find(
    (file) => file.type === "chunk" && file.isEntry,
  );
  if (!main) throw Error("Missing guest bundle for " + entry);
  return "(()=>{\n" + main.code + "\nreturn TGAM;})()";
}
await mkdir("dist/scripts", { recursive: true });
const modules = ["html", "date", "xml", "schema", "hash"];
const chunks = [];
for (const name of modules) {
  const code = await bundle("script-" + name, "oxc");
  if (code.includes("\0")) throw Error("Unexpected NUL in " + name);
  chunks.push(code);
}
await writeFile("dist/scripts/modules.bin", chunks.join("\0") + "\0");
await writeFile("dist/scripts/guest.js", await bundle("guest", "oxc"));
