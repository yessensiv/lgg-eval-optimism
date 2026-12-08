import "../../app/globals.css";
import "../../app/research.css";
import "../../app/sections.css";
import "../../app/dashboard.css";
import path from "node:path";
import { LanguageProvider } from "../../app/language";
import { DashboardRecordsProvider } from "../../app/study-ui";
import { readDashboardRecords } from "../../lib/dashboard-records.mjs";
import { PAGE_DESCRIPTION } from "../../lib/locale.mjs";

export const metadata = { title: "LGG Evaluation Study", description: PAGE_DESCRIPTION };

export default async function Layout({ children }) {
  const { audits } = await readDashboardRecords(path.resolve(process.cwd(), "../../results"));
  return <html lang="en"><body><LanguageProvider initialLanguage="en" detectInBrowser>
    <DashboardRecordsProvider records={{ folds: {}, audits }}>{children}</DashboardRecordsProvider>
  </LanguageProvider></body></html>;
}
