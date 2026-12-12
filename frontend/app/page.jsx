import { readReport } from "../lib/report-reader.mjs";
import StudyDashboard from "./study-dashboard";

export const dynamic = "force-dynamic";

export default async function Page() {
  let initialResource;
  try {
    initialResource = { bundle: await readReport({ dataset: "real" }) };
  } catch {
    initialResource = { error: true, errorStatus: 422 };
  }
  return <StudyDashboard initialResource={initialResource}/>;
}
