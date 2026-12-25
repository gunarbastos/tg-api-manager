export const languages = ["en-US", "pt-BR", "ja-JP"] as const;
export type Language = (typeof languages)[number];
export const languageChoices = {
  applicationLanguage: ["system", ...languages],
  scriptingLanguage: ["application", ...languages],
} as const;
export type LanguagePreferences = {
  [K in keyof typeof languageChoices]: (typeof languageChoices)[K][number];
};
export const languageDefaults: LanguagePreferences = {
  applicationLanguage: "system",
  scriptingLanguage: "application",
};

export function resolveLanguages(
  { applicationLanguage, scriptingLanguage }: LanguagePreferences,
  system: string,
) {
  const base = system.toLowerCase().split("-")[0] ?? "";
  const ui =
    applicationLanguage === "system"
      ? (languages.find((l) => l.startsWith(base + "-")) ?? "en-US")
      : applicationLanguage;
  return {
    supported: languages,
    configured: { applicationLanguage, scriptingLanguage },
    effective: {
      applicationLanguage: ui,
      scriptingLanguage:
        scriptingLanguage === "application" ? ui : scriptingLanguage,
    },
    preferredContentLanguage: ui,
  };
}

// An authorization callback opens in a separate browser, outside the UI.
// Bind its language to the originating attempt, independent of that browser.
export function callbackLanguage(value: unknown): Language {
  return value === "pt-BR" || value === "ja-JP" ? value : "en-US";
}
export const callbackMessages = {
  "en-US": {
    code: "Enter this one-time code only in the TGAM window where you started sign-in. Never share it.",
    expired: "Invalid or expired OAuth callback. Return to TGAM.",
    received:
      "Authorization response received. Return to TGAM. You may close this window.",
  },
  "pt-BR": {
    code: "Digite este código de uso único apenas na janela do TGAM em que você iniciou a sessão. Nunca compartilhe o código.",
    expired: "Retorno OAuth inválido ou expirado. Volte ao TGAM.",
    received:
      "Resposta de autorização recebida. Volte ao TGAM. Você pode fechar esta janela.",
  },
  "ja-JP": {
    code: "このワンタイムコードは、ログインを開始した TGAM のウィンドウにのみ入力してください。他の人には絶対に教えないでください。",
    expired:
      "OAuth コールバックが無効か、期限切れです。TGAM に戻ってください。",
    received:
      "認可レスポンスを受信しました。このウィンドウを閉じて TGAM に戻ってください。",
  },
} satisfies Record<Language, Record<"code" | "expired" | "received", string>>;
