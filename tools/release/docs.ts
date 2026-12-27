import { languages, type Language } from "../../common/api/languages.ts";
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
  "scheduling",
  "inspection",
  "data",
  "libraries",
  "calls",
  "signing",
  "crypto",
  "cookie-jar",
  "packages",
  "console",
];
const escape = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const labels = {
  "en-US": {
    name: "English (US)",
    guides: "Guides",
    copy: "Copy",
    search: "Search",
    licenses: "Licenses",
  },
  "pt-BR": {
    name: "Português (Brasil)",
    guides: "Guias",
    copy: "Copiar",
    search: "Pesquisar",
    licenses: "Licenças",
  },
  "ja-JP": {
    name: "日本語",
    guides: "ガイド",
    copy: "コピー",
    search: "検索",
    licenses: "ライセンス",
  },
};
function shell(
  language: Language,
  base: string,
  name: string,
  title: string,
  content: string,
  nav = "",
) {
  const text = labels[language];
  const links = languages
    .map((lang) =>
      lang === language
        ? '<strong lang="' + lang + '">' + labels[lang].name + "</strong>"
        : '<a lang="' +
          lang +
          '" hreflang="' +
          lang +
          '" href="' +
          base +
          lang +
          "/" +
          name +
          '.html">' +
          labels[lang].name +
          "</a>",
    )
    .join(" · ");
  return `<!doctype html><html lang="${language}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)} · TGAM</title><link rel="stylesheet" href="${base}guide.css"><script defer src="${base}guide.js"></script><body><aside><b>TGAM · ${escape(build.version)}</b><a href="index.html">${text.guides}</a><div id="language">${links}</div><input type="search" aria-label="${text.search}" placeholder="${text.search}"><output></output><nav>${nav}</nav></aside><main>${content}</main></body></html>`;
}
async function page(
  file: string,
  name: string,
  language: Language,
  base: string,
) {
  const script = name === "scripting";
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
        const id =
          depth === 1 ? "top" : script ? keys[index++] : "s" + String(++index);
        if (!id) throw Error("Missing section key for " + file);
        if (depth !== 1)
          nav.push('<a href="#' + id + '">' + escape(text) + "</a>");
        const h = "h" + String(depth);
        return "<" + h + ' id="' + id + '">' + escape(text) + "</" + h + ">";
      },
      code({ text, lang }) {
        return (
          '<pre><button type="button">' +
          labels[language].copy +
          "</button><code>" +
          (lang === "js"
            ? hl.highlight(text, { language: "js" }).value
            : escape(text)) +
          "</code></pre>"
        );
      },
      link({ text, href }) {
        if (/^(desktop|maintenance|installation|mcp)\.md$/.test(href))
          return (
            '<a href="' +
            href.replace(".md", ".html") +
            '">' +
            escape(text) +
            "</a>"
          );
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
    throw Error("Update scripting section keys in " + file);
  return {
    title,
    html: shell(language, base, name, title, content, nav.join("")),
  };
}
await mkdir(out, { recursive: true });
await copyFile("tools/release/guide.css", out + "guide.css");
const { stripTypeScriptTypes } = await import("node:module");
await writeFile(
  out + "guide.js",
  stripTypeScriptTypes(await readFile("tools/release/guide.ts", "utf8")),
);

const licenses = (
  await Promise.all(
    [
      "LICENSE",
      "common/engine/NOTICES.txt",
      "apps/web/public/editor-licenses.txt",
      "apps/web/public/swagger/LICENSE",
      "apps/web/public/swagger/NOTICE",
      "apps/web/public/swagger/wsdl-LICENSE.txt",
    ].map((f) => readFile(f, "utf8")),
  )
).join("\n");
for (const language of languages) {
  // Retain existing unqualified links in installers and previous bookmarks.
  for (const base of language === "en-US" ? ["../", "./"] : ["../"]) {
    const dir = base === "./" ? out : out + language + "/";
    await mkdir(dir, { recursive: true });
    const entries: string[] = [];
    for (const name of [
      "scripting",
      "installation",
      "maintenance",
      "desktop",
      "mcp",
      "release",
      "licenses",
    ]) {
      const file =
        name === "release" && language === "en-US"
          ? "CHANGELOG.md"
          : "docs/" +
            name +
            (name === "scripting" || language !== "en-US"
              ? "-" + language
              : "") +
            ".md";
      const { title, html } =
        name === "licenses"
          ? {
              title: labels[language].licenses,
              html: shell(
                language,
                base,
                name,
                labels[language].licenses,
                "<pre>" + escape(licenses) + "</pre>",
              ),
            }
          : await page(file, name, language, base);
      entries.push(
        '<p><a href="' + name + '.html">' + escape(title) + "</a></p>",
      );
      await writeFile(dir + name + ".html", html);
    }
    const title = "TG API Manager · " + labels[language].guides;
    await writeFile(
      dir + "index.html",
      shell(
        language,
        base,
        "index",
        title,
        "<h1>" + title + "</h1>" + entries.join(""),
      ),
    );
  }
}
