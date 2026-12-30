import { applyLanguages, optionText, tr, useLanguages } from "./i18n";
import { useRef, useState } from "react";
import {
  languageChoices,
  type LanguagePreferences,
} from "../../../common/api/languages";
import { account } from "./account-preferences";
import { api, errorMessage } from "./api";
import { Icon } from "./icons";
import { problem } from "./feedback";

export function LanguagePicker({
  signedIn = false,
  locked = false,
}: {
  signedIn?: boolean;
  locked?: boolean;
}) {
  const { configured } = useLanguages();
  const menu = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  async function select(
    applicationLanguage: LanguagePreferences["applicationLanguage"],
  ) {
    if (locked || busy) return;
    setBusy(true);
    try {
      if (signedIn) {
        await api("/settings", { preferences: { applicationLanguage } });
        Object.assign(account, { applicationLanguage });
        applyLanguages(account);
      } else applyLanguages({ ...configured, applicationLanguage });
      menu.current?.hidePopover();
    } catch (e) {
      problem(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        type="button"
        className={"icon language-toggle" + (signedIn ? "" : " guest")}
        aria-label={tr("Language")}
        title={tr("Language")}
        popoverTarget="languages"
        disabled={locked}
      >
        <Icon name="languages" />
      </button>
      <div
        ref={menu}
        popover="auto"
        className="menu"
        id="languages"
        aria-label={tr("Language")}
        role="group"
      >
        {languageChoices.applicationLanguage.map((value) => (
          <button
            type="button"
            key={value}
            lang={value === "system" ? undefined : value}
            disabled={busy || locked}
            aria-pressed={configured.applicationLanguage === value}
            onClick={() => {
              void select(value);
            }}
          >
            {optionText(value)}{" "}
            {configured.applicationLanguage === value && <Icon name="check" />}
          </button>
        ))}
      </div>
    </>
  );
}
