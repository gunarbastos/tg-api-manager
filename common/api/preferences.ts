import { languageChoices, languageDefaults } from "./languages.js";
export const nativeFormat = "TGAM Native JSON";
export const formats = [
  nativeFormat,
  "Postman Collection 2.1",
  "Postman Environment",
  "Postman Globals",
  "Requestly Collection 1.1.0",
  "Requestly 1.1.0 Environment",
  "Requestly Globals",
  "Requestly Collection 1.0.0",
  "Requestly Environment",
  "OpenAPI 3.2.0",
  "OpenAPI 3.1.0",
  "Swagger UI ZIP",
  "WSDL",
  "WSDL Web ZIP",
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
  warnTranslation: true,
  warnCancel: true,
  warnAuthorization: true,
  warnFileChange: true,
  warnDestination: true,
  warnExample: true,
  warnPublish: true,
  warnPlaintext: true,
  warnSharedAuth: true,
  warnDiscard: true,
};
export type WarningKey = keyof typeof warningDefaults;
export type AccountPreferences = typeof warningDefaults & {
  timeout: number;
  showSecrets: boolean;
  originalConsole: boolean;
  originalHistory: boolean;
  reviewImport: boolean;
  reviewExport: boolean;
  scriptTranslation: Record<string, boolean>;
} & { [K in keyof typeof choices]: (typeof choices)[K][number] };
export const accountDefaults: AccountPreferences = {
  ...languageDefaults,
  ...warningDefaults,
  timeout: 30,
  showSecrets: false,
  originalConsole: false,
  originalHistory: false,
  reviewImport: false,
  reviewExport: false,
  scriptTranslation: {},
  getTab: "Params",
  otherTab: "Body",
  containerTab: "Headers",
  response: "Raw",
  format: nativeFormat,
  grouping: "Tags",
};
export function validPreferences(
  value: unknown,
): value is Partial<AccountPreferences> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return Object.entries(value).every(([key, v]: [string, unknown]) => {
    if (key === "scriptTranslation")
      return (
        !!v &&
        typeof v === "object" &&
        !Array.isArray(v) &&
        Object.entries(v).every(
          ([id, enabled]) =>
            /^(Postman|Requestly):[\w-]+:[\w-]+$/.test(id) &&
            typeof enabled === "boolean",
        )
      );
    if (key === "timeout")
      return (
        typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 3600
      );
    if (
      key === "showSecrets" ||
      key === "originalConsole" ||
      key === "originalHistory" ||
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
