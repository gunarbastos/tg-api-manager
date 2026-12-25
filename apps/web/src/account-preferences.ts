import {
  accountDefaults,
  validPreferences,
  type AccountPreferences,
} from "../../../common/api/preferences";

export const account = { ...accountDefaults };
export function accountValues(raw: unknown): AccountPreferences {
  return { ...accountDefaults, ...(validPreferences(raw) ? raw : {}) };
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
