import { useSyncExternalStore } from "react";
import {
  resolveLanguages,
  languageDefaults,
  type Language,
  type LanguagePreferences,
} from "../../../common/api/languages";
import { messages } from "./messages";

export const languageNames: Record<Language, string> = {
  "en-US": "English (US)",
  "pt-BR": "Português (Brasil)",
  "ja-JP": "日本語",
};
const systemLanguage = () => navigator.language;
let current = resolveLanguages(languageDefaults, systemLanguage());
const listeners = new Set<() => void>();
export function applyLanguages(preferences: LanguagePreferences) {
  current = resolveLanguages(preferences, systemLanguage());
  if (typeof document !== "undefined")
    document.documentElement.lang = current.effective.applicationLanguage;
  for (const notify of listeners) notify();
}
function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
}
export function languageState() {
  return current;
}
export function useLanguages() {
  return useSyncExternalStore(subscribe, languageState);
}
export function locale() {
  return current.effective.applicationLanguage;
}
export function scriptLocale() {
  return current.effective.scriptingLanguage;
}
export type Message = keyof typeof messages;
export function tr(key: Message, language = locale()): string {
  return language === "en-US"
    ? key
    : messages[key][language === "pt-BR" ? 0 : 1];
}
// For TGAM labels selected dynamically (e.g. enum values). Never pass request
// content, user-supplied names or protocol data through the catalog.
export function labelText(key: string, language = locale()): string {
  return Object.hasOwn(messages, key) ? tr(key as Message, language) : key;
}
export function optionText(value: string) {
  if (value === "system") return tr("Follow system");
  if (value === "application") return tr("Follow application language");
  if (Object.hasOwn(languageNames, value))
    return languageNames[value as Language];
  return labelText(value);
}

// Translate TGAM diagnostics only at presentation time. The same messages can
// also be consumed by scripts, MCP, and validation code in their original form.
const prefixes = [
  "Missing shared OAuth variable:",
  "Missing variable:",
  "Missing path parameter:",
  "Missing or invalid destination for",
  "Private variable:",
  "Duplicate key",
  "Unknown OAuth configuration:",
  "Unsupported HTTP method:",
  "OAuth endpoint returned HTTP",
  "Could not restore local data.",
  "Invalid argument:",
  "Permission required:",
  "OAuth provider:",
] satisfies Message[];
export function notice(text: string): string {
  if (locale() === "en-US") return text;
  if (Object.hasOwn(messages, text)) return labelText(text);
  const prompt = /^(.+) — send OAuth token to (.+)\?$/.exec(text);
  if (prompt?.[1] && prompt[2])
    return (
      prompt[1]
        .split(" · ")
        .map((reason) => labelText(reason))
        .join(" · ") +
      " — " +
      formatMessage("Send OAuth token to {origin}?", { origin: prompt[2] })
    );
  const prefix = prefixes.find((key) => text.startsWith(key + " "));
  if (prefix) return labelText(prefix) + text.slice(prefix.length);
  // Export reports prepend a user-defined name to one or more TGAM notes.
  return text
    .split("\n")
    .map((line) => {
      const [first, ...details] = line.split(" · ");
      if (!details.length) return labelText(line);
      return [
        first,
        ...details.map((part) => {
          const note = "· " + part;
          return Object.hasOwn(messages, note)
            ? labelText(note).slice(2)
            : labelText(part);
        }),
      ].join(" · ");
    })
    .join("\n");
}
export function editorPhrases() {
  const phrases: Message[] = [
    "Find",
    "Replace",
    "Go to line",
    "go",
    "next",
    "previous",
    "all",
    "match case",
    "regexp",
    "by word",
    "replace",
    "replace all",
    "close",
    "Completions",
    "Diagnostics",
    "No diagnostics",
    "Control character",
    "current match",
    "on line",
    "Fold line",
    "Unfold line",
    "Folded lines",
    "Unfolded lines",
    "folded code",
    "unfold",
    "to",
    "replaced $ matches",
    "replaced match on line $",
  ];
  return Object.fromEntries(phrases.map((key) => [key, tr(key)]));
}

type ParametersOf<S> = S extends `${string}{${infer Key}}${infer Rest}`
  ? Key | ParametersOf<Rest>
  : never;
type Template = Extract<Message, `${string}{${string}}${string}`>;
export function formatNumber(value: number, decimals?: number) {
  return value.toLocaleString(
    locale(),
    decimals === undefined
      ? {}
      : { minimumFractionDigits: decimals, maximumFractionDigits: decimals },
  );
}
export function formatMessage<K extends Template>(
  key: K,
  fields: Record<ParametersOf<K>, number | string>,
) {
  const values: Record<string, string | number> = fields;
  return tr(key).replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = values[name];
    return typeof value === "number" ? formatNumber(value) : (value ?? "");
  });
}

const counts = {
  items: ["{count} item", "{count} items"],
  deleted: [
    "{count} item will also be deleted",
    "{count} items will also be deleted",
  ],
  suggestions: ["{count} suggestion", "{count} suggestions"],
  changes: ["{count} change selected", "{count} changes selected"],
  credentials: ["{count} possible credential", "{count} possible credentials"],
  occurrences: ["{count} occurrence", "{count} occurrences"],
  bytes: ["{count} byte", "{count} bytes"],
} as const;
export function quantity(kind: keyof typeof counts, count: number) {
  return formatMessage(
    counts[kind][
      new Intl.PluralRules(locale()).select(count) === "one" ? 0 : 1
    ],
    { count },
  );
}
