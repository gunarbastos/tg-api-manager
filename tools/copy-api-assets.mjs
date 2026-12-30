import { cp, mkdir, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const source = fileURLToPath(
  new URL("../apps/api/migrations", import.meta.url),
);
const destination = fileURLToPath(
  new URL("../dist/api/apps/api/migrations", import.meta.url),
);

await rm(destination, { recursive: true, force: true });
await mkdir(destination, { recursive: true });
await cp(source, destination, { recursive: true });
await cp("common/api/validators.js", "dist/api/common/api/validators.js");
