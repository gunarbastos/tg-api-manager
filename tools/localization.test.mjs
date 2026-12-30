import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import ts from "typescript";
import { messages } from "../apps/web/src/messages.ts";
import {
  languages,
  languageDefaults,
  resolveLanguages,
} from "../common/api/languages.ts";
import {
  tools,
  controls,
  defaults,
  validateArgs,
} from "../dist/api/common/api/mcp.js";

test("system locale mapping, fallback and separate account overrides", () => {
  for (const [system, expected] of [
    ["pt-PT", "pt-BR"],
    ["PT-br", "pt-BR"],
    ["ja", "ja-JP"],
    ["en-GB", "en-US"],
    ["fr", "en-US"],
  ]) {
    const state = resolveLanguages(languageDefaults, system);
    assert.deepEqual(state.effective, {
      applicationLanguage: expected,
      scriptingLanguage: expected,
    });
    assert.equal(state.preferredContentLanguage, expected);
  }
  for (const applicationLanguage of languages)
    for (const scriptingLanguage of languages) {
      const configured = { applicationLanguage, scriptingLanguage };
      const state = resolveLanguages(configured, "ja");
      assert.deepEqual(state.effective, configured);
      assert.equal(state.preferredContentLanguage, applicationLanguage);
    }
});
test("all UI messages have translations with the same parameters", () => {
  const parameters = (s) => (s.match(/\{\w+\}|\$(?= |$)/g) ?? []).sort();
  for (const [key, translations] of Object.entries(messages)) {
    assert.equal(translations.length, languages.length - 1, key);
    for (const value of translations) {
      assert.ok(value.trim() && !value.includes("??"), key);
      assert.deepEqual(parameters(value), parameters(key), key);
    }
  }
});
test("MCP language changes are partial and all tool labels are translated", () => {
  const access = { ...defaults(), enabled: true };
  const get = "get_language_preferences",
    set = "set_language_preferences";
  validateArgs({ ...access, mode: "Observer" }, get, {});
  assert.throws(
    () =>
      validateArgs({ ...access, mode: "Observer" }, set, {
        applicationLanguage: "ja-JP",
      }),
    /not authorized/,
  );
  assert.throws(
    () => validateArgs({ ...access, methods: [set] }, get, {}),
    /not authorized/,
  );
  for (const key of [
    ...Object.values(controls),
    ...tools.flatMap((t) => [t.description, t.group]),
  ])
    assert.ok(Object.hasOwn(messages, key), key);
  for (const args of [
    { applicationLanguage: "system" },
    { scriptingLanguage: "en-US" },
    { applicationLanguage: "ja-JP", scriptingLanguage: "application" },
  ])
    validateArgs(access, "set_language_preferences", args);
  for (const args of [
    {},
    { applicationLanguage: "application" },
    { scriptingLanguage: "system" },
    { scriptingLanguage: "pt" },
    { language: "ja-JP" },
  ])
    assert.throws(() => validateArgs(access, "set_language_preferences", args));
});
test("UI copy and accessibility labels use the catalog", () => {
  const dir = "apps/web/src/";
  const raw = new Set();
  for (const file of readdirSync(dir, { recursive: true }).filter((f) =>
    f.endsWith(".tsx"),
  )) {
    const root = ts.createSourceFile(
      file,
      readFileSync(dir + file, "utf8"),
      ts.ScriptTarget.Latest,
      true,
    );
    function visit(node) {
      if (ts.isJsxText(node) && /[a-z]/i.test(node.text))
        raw.add(node.text.trim());
      if (
        ts.isJsxAttribute(node) &&
        ["aria-label", "title", "placeholder", "alt"].includes(
          node.name.getText(root),
        ) &&
        node.initializer &&
        ts.isStringLiteral(node.initializer) &&
        /[a-z]/i.test(node.initializer.text)
      )
        raw.add(node.initializer.text);
      ts.forEachChild(node, visit);
    }
    visit(root);
  }
  // Literal protocol identifiers, examples, font sample and units.
  for (const literal of [
    "/api/auth/oidc/",
    "/callback",
    "/products/{id}",
    "B",
    "Content-Type",
    "HTTP",
    "MCP",
    "URL",
    "const total = items.length; 0O 1Il =&gt;",
    "docs.example.org",
    "https://api.example.com",
    "https://dev.example.com",
    "https://tgam.example.com",
    "ms",
    "tgam.session",
    "tracker.example.org",
    "{{token}}",
  ])
    raw.delete(literal);
  assert.deepEqual([...raw].sort(), []);
});
test("offline translations keep sections, examples, and technical identifiers", () => {
  const read = (path) => readFileSync(path, "utf8");
  const structure = (md) => Array.from(md.matchAll(/^(#+) /gm), (m) => m[1]);
  const samples = (md) => md.match(/```[^]*?```/g) ?? [];
  for (const name of [
    "scripting",
    "desktop",
    "installation",
    "maintenance",
    "release",
    "mcp",
  ]) {
    const original = read(
      name === "release"
        ? "CHANGELOG.md"
        : "docs/" + name + (name === "scripting" ? "-en-US" : "") + ".md",
    );
    for (const language of languages.slice(1)) {
      const file = "docs/" + name + "-" + language + ".md";
      const translated = read(file);
      assert.deepEqual(structure(translated), structure(original), file);
      const localizedExamples = name === "scripting" && language === "pt-BR";
      if (localizedExamples)
        assert.equal(
          samples(translated).length,
          samples(original).length,
          file,
        );
      else assert.deepEqual(samples(translated), samples(original), file);
      const prose = original.replace(/```[^]*?```/g, "");
      for (const id of prose.match(/\bTGAM_[A-Z_]+\b|`[^`\n]+`/g) ?? []) {
        if (localizedExamples && id.includes("{{")) continue;
        assert.ok(translated.includes(id), file + " " + id);
      }
    }
  }
});
