import { build } from "vite";
import { readFile, writeFile } from "node:fs/promises";

await build({
  configFile: false,
  build: {
    target: "es2023",
    outDir: "dist/scripts",
    emptyOutDir: false,
    minify: false,
    lib: {
      entry: "common/api/guest.ts",
      formats: ["iife"],
      name: "TGAM",
      fileName: () => "guest.js",
    },
  },
});
const guest = "dist/scripts/guest.js";
await writeFile(
  guest,
  "(()=>{\n" + (await readFile(guest, "utf8")) + "\nreturn TGAM;})()",
);
