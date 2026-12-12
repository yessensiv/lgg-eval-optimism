"use client";

import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { LANGUAGES, LANGUAGE_COOKIE, PAGE_DESCRIPTION, preferredLanguage, serviceMessage, translate } from "../lib/locale.mjs";
import { studyFormats } from "../lib/study.mjs";

const LanguageContext = createContext(null);

export function LanguageProvider({ initialLanguage, detectInBrowser = false, children }) {
  const [language, setLanguage] = useState(initialLanguage);
  useEffect(() => {
    if (!detectInBrowser) return;
    let saved;
    try { saved = document.cookie.split("; ").find((part) => part.startsWith(LANGUAGE_COOKIE + "="))?.split("=")[1]; }
    catch { /* Browser preferences still work when cookies are disabled. */ }
    const next = preferredLanguage(saved, (navigator.languages || [navigator.language]).join(","));
    setLanguage(next);
    document.documentElement.lang = next;
    document.querySelector('meta[name="description"]')?.setAttribute("content", translate(next, PAGE_DESCRIPTION));
  }, [detectInBrowser]);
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
  return <div className="language-segments" role="group" aria-label={t("Interface language")}>
    {Object.entries(LANGUAGES).map(([code,name]) => <button type="button" key={code} lang={code}
      title={name} aria-label={name} aria-pressed={language === code} onClick={()=>changeLanguage(code)}>
      {code === "kk" ? "KZ" : code.toUpperCase()}
    </button>)}
  </div>;
}
