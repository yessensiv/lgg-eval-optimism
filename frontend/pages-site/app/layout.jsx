import "../../app/globals.css";
import "../../app/research.css";
import "../../app/sections.css";
import "../../app/dashboard.css";
import "../../app/type.css";
import "../../app/instrument.css";
import "../../app/index-shell.css";
import "../../app/overview.css";
import "../../app/protocol-scale.css";
import "../../app/chapters.css";
import "../../app/lab.css";
import "../../app/study-design.css";
import { ThemeHead } from "../../app/theme-head";
import path from "node:path";
import { LanguageProvider } from "../../app/language";
import { DashboardRecordsProvider } from "../../app/study-ui";
import { readDashboardRecords } from "../../lib/dashboard-records.mjs";
import { PAGE_DESCRIPTION } from "../../lib/locale.mjs";

export const metadata = { title: "LGG Evaluation Study", description: PAGE_DESCRIPTION };

export default async function Layout({ children }) {
  const { audits } = await readDashboardRecords(path.resolve(process.cwd(), "../../results"));
  return <html lang="en" data-theme="dark" suppressHydrationWarning><ThemeHead/><body><LanguageProvider initialLanguage="en" detectInBrowser>
    <DashboardRecordsProvider records={{ folds: {}, audits }}>{children}</DashboardRecordsProvider>
  </LanguageProvider></body></html>;
}
