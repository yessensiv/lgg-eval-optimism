"use client";

import { createContext, useContext, useMemo, useState } from "react";
import { LANGUAGES, LANGUAGE_COOKIE, PAGE_DESCRIPTION, serviceMessage, translate } from "../lib/locale.mjs";
import { studyFormats } from "../lib/study.mjs";
import Icon from "./ui-icon";

const LanguageContext = createContext(null);

export function LanguageProvider({ initialLanguage, children }) {
  const [language, setLanguage] = useState(initialLanguage);
  const context = useMemo(() => ({
    language,
    t: (source, values) => translate(language, source, values),
    diagnostic: (source) => serviceMessage(language, source),
    ...studyFormats(language),
    changeLanguage(next) {
      if (!Object.hasOwn(LANGUAGES, next)) return;
      document.documentElement.lang = next;
      document.querySelector('meta[name="description"]')?.setAttribute("content", translate(next, PAGE_DESCRIPTION));
      setLanguage(next);
      try {
        document.cookie = `${LANGUAGE_COOKIE}=${next}; Path=/; Max-Age=31536000; SameSite=Lax`;
      } catch {
        // In a browser that blocks cookies the choice still applies to this page.
      }
    },
  }), [language]);
  return <LanguageContext.Provider value={context}>{children}</LanguageContext.Provider>;
}

export function useLanguage() {
  return useContext(LanguageContext);
}

export function LanguageSelect() {
  const { language, changeLanguage, t } = useLanguage();
  return <label className="cohort-selector language-selector">
    <span className="sr-only">{t("Interface language")}</span>
    <Icon name="globe" size={15}/>
    <select value={language} onChange={(event) => changeLanguage(event.target.value)}>
      {Object.entries(LANGUAGES).map(([code, name]) => <option key={code} value={code} lang={code}>{name}</option>)}
    </select>
  </label>;
}
