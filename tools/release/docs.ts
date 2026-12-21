import { mkdir, readFile, writeFile, copyFile } from "node:fs/promises";
import { Marked } from "marked";
import hl from "highlight.js/lib/core";
import js from "highlight.js/lib/languages/javascript";
import { build } from "../../common/api/version.ts";
hl.registerLanguage("js", js);
const out = "apps/web/public/docs/";
const keys = [
  "start",
  "execution",
  "request",
  "headers",
  "body",
  "auth",
  "variables",
  "response",
  "retry",
  "tests",
  "payload",
  "editor",
];
const escape = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
async function page(
  file: string,
  path: string,
  language = "en-US",
  script = false,
) {
  const pt = language === "pt-BR",
    other = pt ? "en-US" : "pt-BR",
    base = script ? "../" : "./";
  let index = 0,
    title = "";
  const nav: string[] = [];
  const md = new Marked({
    renderer: {
      html({ text }) {
        return escape(text);
      },
      heading({ depth, text }) {
        if (depth === 1) title = text;
        const id = depth === 1 ? "top" : (keys[index++] ?? "s" + String(index));
        if (depth !== 1)
          nav.push('<a href="#' + id + '">' + escape(text) + "</a>");
        const h = "h" + String(depth);
        return "<" + h + ' id="' + id + '">' + escape(text) + "</" + h + ">";
      },
      code({ text, lang }) {
        return (
          '<pre><button type="button">' +
          (pt ? "Copiar" : "Copy") +
          "</button><code>" +
          (lang === "js"
            ? hl.highlight(text, { language: "js" }).value
            : escape(text)) +
          "</code></pre>"
        );
      },
      link({ text, href }) {
        if (href.startsWith("scripting-")) return escape(text);
        return /^https?:/.test(href)
          ? '<a target="_blank" rel="noreferrer" href="' +
              escape(href) +
              '">' +
              escape(text) +
              "</a>"
          : escape(text);
      },
    },
  });
  const source = (await readFile(file, "utf8")).replace(
    /^\[(Português|English)\].*$/m,
    "",
  );
  const content = md.parse(source, { async: false });
  if (script && keys.length !== index)
    throw Error("Update bilingual section keys");
  await writeFile(
    out + path,
    `<!doctype html><html lang="${language}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)} · TGAM</title><link rel="stylesheet" href="${base}guide.css"><script defer src="${base}guide.js"></script><body><aside><b>TGAM · ${escape(build.version)}</b><a href="${base}index.html">${pt ? "Guias" : "Guides"}</a>${script ? '<a id="language" href="../' + other + '/scripting.html">' + (pt ? "English" : "Português") + "</a>" : ""}<input type="search" aria-label="Search" placeholder="${pt ? "Pesquisar" : "Search"}"><output></output><nav>${nav.join("")}</nav></aside><main>${content}</main></body></html>`,
  );
}
await mkdir(out, { recursive: true });
for (const lang of ["en-US", "pt-BR"]) {
  await mkdir(out + lang, { recursive: true });
  await page(
    "docs/scripting-" + lang + ".md",
    lang + "/scripting.html",
    lang,
    true,
  );
}
await copyFile("tools/release/guide.css", out + "guide.css");
const { stripTypeScriptTypes } = await import("node:module");
await writeFile(
  out + "guide.js",
  stripTypeScriptTypes(await readFile("tools/release/guide.ts", "utf8")),
);
await page("CHANGELOG.md", "release.html");
await page("docs/installation.md", "installation.html");
await page("docs/maintenance.md", "maintenance.html");
await page("docs/desktop.md", "desktop.html");
await writeFile(
  out + "licenses.html",
  '<meta charset="utf-8"><title>Licenses</title><pre>' +
    escape(
      (
        await Promise.all(
          [
            "LICENSE",
            "common/engine/NOTICES.txt",
            "apps/web/public/editor-licenses.txt",
            "apps/web/public/swagger/LICENSE",
            "apps/web/public/swagger/NOTICE",
          ].map((f) => readFile(f, "utf8")),
        )
      ).join("\n"),
    ) +
    "</pre>",
);
await writeFile(
  out + "index.html",
  `<!doctype html><html lang="en"><meta charset="utf-8"><title>TGAM guides</title><link rel="stylesheet" href="guide.css"><main><h1>TG API Manager · ${escape(build.version)}</h1>${[
    ["en-US/scripting", "Scripting reference"],
    ["pt-BR/scripting", "Referência de scripts"],
    ["installation", "Server installation"],
    ["maintenance", "Maintenance and recovery"],
    ["desktop", "Desktop and MCP"],
    ["release", "Release notes"],
    ["licenses", "Licenses"],
  ]
    .map(
      ([p, t]) =>
        '<p><a href="' + String(p) + '.html">' + String(t) + "</a></p>",
    )
    .join("")}</main></html>`,
);
