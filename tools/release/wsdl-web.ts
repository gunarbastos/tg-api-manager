import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { rolldown } from "rolldown";

// The published component only accepts URLs and owns its transport. Expose the
// text loader and operation view from the reviewed distribution inside this
// isolated bundle. Fail closed on upstream changes to those private bindings.
const dest = "apps/web/public/swagger/";
const dist = "node_modules/wsdl-web/dist-lib/";
const code = await readFile(dist + "wsdl-web.mjs", "utf8");
if (
  createHash("sha256").update(code).digest("hex") !==
  "912612b74fdf4f51235e8b085bd23cdaec686ed35e0142d023b806da8157018e"
)
  throw Error("Review the WSDL Web adapter before upgrading.");
const bundle = await rolldown({
  input: "apps/web/src/exchange/wsdl-frame.tsx",
  platform: "browser",
  transform: {
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
  },
  plugins: [
    {
      name: "wsdl-web-integration",
      resolveId(id) {
        if (id === "tgam:wsdl-web")
          return fileURLToPath(import.meta.resolve("wsdl-web"));
        return null;
      },
      load(id) {
        if (id.endsWith("/wsdl-web/dist-lib/wsdl-web.mjs"))
          return (
            code
              .replace(
                "await fetch(t, {",
                "await window.wsdlSend(t, { extra: e.extra,",
              )
              .replace(
                "customHeaders: t().getResolvedCustomHeaders()",
                "extra: r.headerText",
              )
              .replace(
                "customHeaders: p()",
                "customHeaders: window.wsdlHeaders(e.headerText)",
              )
              .replace(
                '}) : /* @__PURE__ */ l("button", {\n\t\t\t\t\tonClick: () => i(t, !0),',
                '}) : !e.enabled ? null : l("button", {\n onClick: () => i(t, !0),',
              )
              .replace(
                'a["Content-Type"] = `${ie}; action="${n}"`',
                'a["Content-Type"] = n ? `${ie}; action="${n}"` : ie',
              ) + "\nexport {Y as store, Pt as OperationDetail};"
          );
        return null;
      },
    },
  ],
});
const built = await bundle.generate({ format: "iife", minify: true });
await bundle.close();
const js = built.output[0].code.replaceAll(/<\/script/gi, "<\\/script");
const css =
  (await readFile(dist + "wsdl-web.css", "utf8")) +
  "\n" +
  (await readFile("apps/web/src/exchange/wsdl-frame.css", "utf8"));
const integrity = createHash("sha256").update(js).digest("base64");
await writeFile(dest + "wsdl.js", js);
await writeFile(dest + "wsdl.css", css);
await writeFile(
  dest + "wsdl.html",
  `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${integrity}'; style-src 'unsafe-inline'; connect-src 'none'; form-action 'none'; base-uri 'none'"><style>${css}</style><div id="api"></div><script>${js}</script>`,
);
const notices = [
  "WSDL Web 0.10.1 adapted by TGAM for local documents, examples and request execution. https://github.com/wsdl-web/wsdl-web",
];
for (const file of [
  "wsdl-web",
  "@xmldom/xmldom",
  "react",
  "react-dom",
  "scheduler",
  "lucide-react",
  "prismjs",
  "zustand",
  "tailwind-merge/LICENSE.md",
  "clsx/license",
]) {
  notices.push(
    file,
    await readFile(
      "node_modules/" + file + (/license/i.test(file) ? "" : "/LICENSE"),
      "utf8",
    ),
  );
}
await writeFile(dest + "wsdl-LICENSE.txt", notices.join("\n\n"));
