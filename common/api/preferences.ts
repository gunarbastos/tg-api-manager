import { languageChoices, languageDefaults } from "./languages.js";
export const formats = [
  "TGAM Native JSON",
  "Postman Collection 2.1",
  "Postman Environment",
  "Requestly Collection 1.0.0",
  "Requestly Environment",
  "OpenAPI 3.2.0",
  "OpenAPI 3.1.0",
  "Swagger UI ZIP",
  "TGAM Native JSON 1.2",
  "TGAM Native JSON 1.1",
  "TGAM Native JSON 1.0",
] as const;
const requestTabs = [
  "Params",
  "Body",
  "Headers",
  "Authorization",
  "Scripts",
  "Examples",
  "Docs",
  "Swagger UI",
] as const;
export const choices = {
  ...languageChoices,
  getTab: requestTabs,
  otherTab: requestTabs,
  containerTab: [
    "Headers",
    "Authorization",
    "Variables",
    "Settings",
    "Scripts",
    "Docs",
    "Swagger UI",
  ],
  response: ["Raw", "Formatted"],
  format: formats,
  grouping: ["Tags", "Paths", "Flat"],
} as const;
export const warningDefaults = {
  warnCancel: true,
  warnAuthorization: true,
  warnFileChange: true,
  warnDestination: true,
  warnExample: true,
  warnPublish: true,
  warnSharedAuth: true,
  warnDiscard: true,
};
export type WarningKey = keyof typeof warningDefaults;
export type AccountPreferences = typeof warningDefaults & {
  timeout: number;
  reviewImport: boolean;
  reviewExport: boolean;
} & { [K in keyof typeof choices]: (typeof choices)[K][number] };
export const accountDefaults: AccountPreferences = {
  ...languageDefaults,
  ...warningDefaults,
  timeout: 30,
  reviewImport: false,
  reviewExport: false,
  getTab: "Params",
  otherTab: "Body",
  containerTab: "Headers",
  response: "Raw",
  format: formats[0],
  grouping: "Tags",
};
export function validPreferences(
  value: unknown,
): value is Partial<AccountPreferences> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return Object.entries(value).every(([key, v]: [string, unknown]) => {
    if (key === "timeout")
      return (
        typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 3600
      );
    if (
      key === "reviewImport" ||
      key === "reviewExport" ||
      Object.hasOwn(warningDefaults, key)
    )
      return typeof v === "boolean";
    return (
      Object.hasOwn(choices, key) &&
      typeof v === "string" &&
      (choices[key as keyof typeof choices] as readonly string[]).includes(v)
    );
  });
}
