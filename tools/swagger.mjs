import { createHash } from "node:crypto";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
const cache = ".tgam-private/swagger.tgz",
  target = "apps/web/public/swagger";
const hash = "685a2b38b5d6eab2dbc096a8596db11cc7409cdb671d2e3bec8f9b017d0d566b";
await mkdir(".tgam-private", { recursive: true });
await mkdir(target, { recursive: true });
let archive = await readFile(cache).catch(() => null);
if (!archive) {
  const response = await fetch(
    "https://registry.npmjs.org/swagger-ui-dist/-/swagger-ui-dist-5.36.0.tgz",
  );
  if (!response.ok) throw Error("Cannot fetch Swagger UI");
  archive = Buffer.from(await response.arrayBuffer());
}
if (createHash("sha256").update(archive).digest("hex") !== hash)
  throw Error("Unexpected Swagger UI archive");
await writeFile(cache, archive);
execFileSync("tar", [
  "xzf",
  cache,
  "--strip-components=1",
  "-C",
  target,
  ...[
    "LICENSE",
    "NOTICE",
    "swagger-ui-bundle.js",
    "swagger-ui-bundle.js.LICENSE.txt",
    "swagger-ui.css",
  ].map((n) => "package/" + n),
]);
const { stripTypeScriptTypes } = await import("node:module");
const code = stripTypeScriptTypes(
  await readFile("apps/web/src/exchange/swagger.ts", "utf8"),
);
await writeFile(target + "/start.js", code);
// A sandboxed WebKit frame cannot fetch sibling files on the Tauri protocol.
// Embed only the two reviewed scripts, pin their exact bytes in the frame CSP.
const js =
  (await readFile(target + "/swagger-ui-bundle.js", "utf8")).replaceAll(
    "\r\n",
    "\n",
  ) +
  "\n;" +
  code;
const css =
  (await readFile(target + "/swagger-ui.css", "utf8")) +
  (await readFile("apps/web/src/exchange/preview.css", "utf8"));
if (/<\/script/i.test(js) || /<\/style/i.test(css))
  throw Error("Unsafe Swagger UI archive");
const integrity = createHash("sha256").update(js).digest("base64");
await writeFile(
  target + "/preview.html",
  `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${integrity}'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'"><style>${css}</style><div id="api"></div><script>${js}</script>`,
);
