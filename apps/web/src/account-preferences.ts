import {
  accountDefaults,
  validPreferences,
  type AccountPreferences,
} from "../../../common/api/preferences";

export const account = { ...accountDefaults };
export function accountValues(raw: unknown): AccountPreferences {
  if (!validPreferences(raw)) return { ...accountDefaults };
  // Older versions kept original values except for sensitive header names.
  return {
    ...accountDefaults,
    ...(raw.originalHistory
      ? {
          historyBody: "Original" as const,
          historyHeaders: "Filtered" as const,
        }
      : {}),
    ...raw,
  };
}
export function preferenceChanges(
  original: AccountPreferences,
  draft: AccountPreferences,
) {
  return Object.fromEntries(
    Object.entries(draft).filter(
      ([k, v]) => v !== original[k as keyof AccountPreferences],
    ),
  );
}
