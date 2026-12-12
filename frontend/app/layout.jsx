import "./globals.css";
import "./research.css";
import "./sections.css";
import "./dashboard.css";
import "./type.css";
import "./instrument.css";
import "./index-shell.css";
import "./overview.css";
import "./protocol-scale.css";
import "./chapters.css";
import "./lab.css";
import "./study-design.css";
import "./cohort.css";
import "./error-analysis.css";
import "./science.css";
import "./workstation.css";
import "./presentation.css";
import "./architecture-player.css";
import { ThemeHead } from "./theme-head";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { readDashboardRecords } from "../lib/dashboard-records.mjs";
import { LANGUAGE_COOKIE, PAGE_DESCRIPTION, preferredLanguage, translate } from "../lib/locale.mjs";
import { LanguageProvider } from "./language";
import { DashboardRecordsProvider } from "./study-ui";

const requestLanguage = cache(async () => {
  const [jar, requestHeaders] = await Promise.all([cookies(), headers()]);
  return preferredLanguage(jar.get(LANGUAGE_COOKIE)?.value, requestHeaders.get("accept-language"));
});

export async function generateMetadata() {
  return { title: "LGG Evaluation Study", description: translate(await requestLanguage(), PAGE_DESCRIPTION) };
}

export default async function RootLayout({ children }) {
  const [language, records] = await Promise.all([requestLanguage(), readDashboardRecords()]);
  return (
    <html lang={language} data-theme="dark" suppressHydrationWarning><ThemeHead/>
      <body><LanguageProvider initialLanguage={language}>
        <DashboardRecordsProvider records={records}>{children}</DashboardRecordsProvider>
      </LanguageProvider></body>
    </html>
  );
}
