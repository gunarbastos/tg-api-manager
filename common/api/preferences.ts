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
  historyBody: ["Masked", "Original", "Omit"],
  historyHeaders: ["Masked", "Filtered", "Original", "Omit"],
  historyAttempts: ["Omit", "Masked", "Original"],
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
export const controlDefaults = {
  revealBasic: false,
  revealBearer: false,
  revealApiKey: false,
  revealOAuth: false,
  revealSecure: false,
  revealPersonal: false,
  revealCookies: false,
  forwardCredentials: false,
  forwardFiles: false,
  capturePrepared: false,
  captureWire: false,
  protectedStreams: false,
  maskScripts: false,
  skipScripts: false,
  binaryHistory: false,
  localExamples: false,
  detailedErrors: false,
  historyTemplate: true,
  historyFailure: true,
  historyCancelled: true,
};
export type AccountPreferences = typeof controlDefaults &
  typeof warningDefaults & {
    plaintext: Record<string, "allow" | "block" | "ask">;
    previewKiB: number;
    skipScopes: Record<string, boolean>;
    retries: number;
    nesting: number;
    timeout: number;
    showSecrets: boolean;
    originalConsole: boolean;
    originalHistory: boolean;
    reviewImport: boolean;
    reviewExport: boolean;
    scriptTranslation: Record<string, boolean>;
  } & { [K in keyof typeof choices]: (typeof choices)[K][number] };
export const accountDefaults: AccountPreferences = {
  ...controlDefaults,
  ...languageDefaults,
  ...warningDefaults,
  skipScopes: {},
  retries: 1,
  previewKiB: 2048,
  plaintext: {},
  nesting: 5,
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
  historyBody: "Masked",
  historyHeaders: "Masked",
  historyAttempts: "Omit",
  format: nativeFormat,
  grouping: "Tags",
};
export function validPreferences(
  value: unknown,
): value is Partial<AccountPreferences> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return Object.entries(value).every(([key, v]: [string, unknown]) => {
    if (key === "skipScopes")
      return (
        !!v &&
        typeof v === "object" &&
        !Array.isArray(v) &&
        Object.entries(v).every(
          ([k, x]) => /^[a-f0-9-]{36}$/.test(k) && typeof x === "boolean",
        )
      );
    if (key === "plaintext")
      return (
        !!v &&
        typeof v === "object" &&
        !Array.isArray(v) &&
        Object.entries(v).every(
          ([k, x]: [string, unknown]) =>
            /^[a-f0-9-]{36}$/.test(k) &&
            typeof x === "string" &&
            ["allow", "block", "ask"].includes(x),
        )
      );
    if (key === "previewKiB")
      return typeof v === "number" && Number.isInteger(v) && v > 0 && v <= 2048;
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
    if (key === "retries" || key === "nesting")
      return typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 20;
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
      Object.hasOwn(controlDefaults, key) ||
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
