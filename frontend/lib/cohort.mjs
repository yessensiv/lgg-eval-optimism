import { PROTOCOLS } from "./study.mjs";
import { trainingSeeds, validSeed } from "./overview-data.mjs";

export const roles = [
  { code: "T", name: "Training", key: "train" },
  { code: "V", name: "Validation", key: "val" },
  { code: "X", name: "Test", key: "test" },
];
const keys = PROTOCOLS.map(p => p.key);
const digestPattern = /^[a-f0-9]{64}$/;
function check(ok, message) {
  if (!ok) throw new Error(message);
}

// Pin the exact verified exporter output. A plausible but different permutation
// can satisfy every partition invariant without matching the recorded runs.
export async function decodeMembership(bytes) {
  const sha = await crypto.subtle.digest("SHA-256", bytes);
  const hex = Array.from(new Uint8Array(sha), n => n.toString(16).padStart(2, "0")).join("");
  check(hex === "441204b98494e654ff41d4d0e8e060ab02947e6cac2e3d2392153258b0c65533", "Unexpected split export SHA-256");
  return validateMembership(JSON.parse(new TextDecoder().decode(bytes)));
}

function summarize(people, fold, protocol) {
  const { roles: assignment, matchingSite, lowN } = fold;
  const counts = roles.map(role => ({ ...role, patients: 0, slices: 0 }));
  let leakage = 0, trainTest = 0;
  const patients = people.map(person => {
    const parts = { T: [], V: [], X: [] };
    for (const { pos, number } of person.slices) parts[assignment[pos]].push(number);
    for (const item of counts) {
      const n = parts[item.code].length;
      if (n) item.patients++;
      item.slices += n;
    }
    const leaked = Boolean(parts.T.length && (parts.V.length || parts.X.length));
    if (leaked) leakage++;
    if (parts.T.length && parts.X.length) trainTest++;
    if (protocol !== "A") check(Object.values(parts).filter(a => a.length).length === 1, "Patient split across roles in " + protocol);
    if (protocol === "C") check(Boolean(parts.X.length) === (person.site === matchingSite), "Incomplete or mixed TSS holdout");
    return { ...person, parts, leaked };
  });
  check(counts.every(c => c.slices > 0 && c.patients > 0), "Empty split role");
  check(protocol === "A" ? leakage > 0 && trainTest > 0 : leakage === 0, "Unexpected patient leakage");
  return { protocol, fold: fold.fold, patients, counts, leakage, trainTest, matchingSite, lowN };
}

// Mirror the data-bearing checks in export_split_membership.py. The exporter
// verifies run logs and predictions. The UI never reads those directories.
export function validateMembership(asset) {
  const { patients, slices, roleCodes, plans, models, replay, cohortSha256, reportSha256 } = asset;
  check(asset.schemaVersion === 1 && /^draft_[\w-]+$|^report_final$/.test(asset.report)
    && digestPattern.test(cohortSha256) && digestPattern.test(reportSha256)
    && digestPattern.test(replay?.splitSourceSha256), "Missing export provenance");
  const { k_folds: k, min_patients_per_site: minN } = replay.config;
  check(patients.length === 110 && slices.length === 3929 && k === 5 && minN > 0, "Unexpected cohort or fold count");
  check(roles.every(r => roleCodes[r.key] === r.code), "Unknown role encoding");
  const sites = new Map();
  const ids = new Set();
  const people = patients.map(([id,site], index) => {
    check(/^TCGA_([A-Z0-9]{2})_[A-Z0-9]{4}$/.exec(id)?.[1] === site && site && !ids.has(id), "Invalid patient or TSS");
    ids.add(id);
    sites.set(site, (sites.get(site) || 0) + 1);
    return { id, site, index, slices: [] };
  });
  check(sites.size === 5 && sites.get("EZ") < minN, "Unexpected TSS groups");
  const seen = new Set();
  slices.forEach(([i, number], pos) => {
    const key = i + "/" + number;
    check(Number.isInteger(i) && people[i] && Number.isSafeInteger(number) && number >= 0 && !seen.has(key), "Invalid or duplicate slice");
    seen.add(key);
    people[i].slices.push({ pos, number });
  });
  check(people.every(p => p.slices.length), "Patient without slices");
  for (const person of people) person.slices.sort((a,b) => a.number - b.number);
  // This publication records one evaluated seed, shared by all three models.
  const [plan] = plans;
  check(plans.length === 1 && validSeed(plan.seed) && models.length === 3 && new Set(models).size === models.length
    && plan.models.length === models.length && models.every(m => plan.models.includes(m))
    && Object.keys(plan.protocols).length === keys.length, "Incomplete model, protocol or seed coverage");
  check(asset.verifiedFiles === models.length * keys.length * k
    && asset.verifiedTestRows === models.length * keys.length * slices.length, "Verified export totals disagree");
  const protocols = {};
  for (const key of keys) {
    const folds = plan.protocols[key];
    check(folds?.length === k, "Wrong fold count for " + key);
    const tested = new Uint8Array(slices.length);
    protocols[key] = folds.map((fold,i) => {
      check(fold.fold === i && fold.roles.length === slices.length && /^[TVX]+$/.test(fold.roles), "Incomplete role assignments in " + key);
      if (key === "B_matched" || key === "C") {
        check(sites.has(fold.matchingSite) && fold.lowN === (sites.get(fold.matchingSite) < minN), "Invalid TSS size flag");
      } else check(fold.matchingSite === null && !fold.lowN, "Unexpected site label");
      for (let j=0; j<tested.length; j++) if (fold.roles[j] === "X") tested[j]++;
      return summarize(people, fold, key);
    });
    check(tested.every(x => x === 1), "Test coverage must be exactly once per slice in " + key);
  }
  const pseudo = [];
  protocols.B_matched.forEach((split,i) => {
    const c = protocols.C[i];
    check(split.matchingSite === c.matchingSite && split.counts.every((r,j) => r.patients === c.counts[j].patients),
      "B_matched patient counts do not match C");
    for (const p of split.patients) if (p.parts.X.length) pseudo[p.index] = split.matchingSite;
  });
  return { protocols, sites, pseudo, minN, models, seed: plan.seed, reportSha256, cohortSha256,
    state: asset.report.startsWith("draft_") ? "draft" : "published",
    nPatients: patients.length, nSlices: slices.length, maxSlices: Math.max(...people.map(p => p.slices.length)) };
}

export function matchesReport(data, report, digest) {
  if (!report || report.dataset !== "real" || !digest || digest !== data.reportSha256 ||
      report.meta?.verification?.current_dataset_sha256 !== data.cohortSha256 ||
      report.index?.n_patients !== data.nPatients || report.index?.n_slices !== data.nSlices ||
      !Array.isArray(report.metrics) || !Array.isArray(report.models) || report.models.length !== data.models.length) return false;
  return data.models.every(model => {
    const seeds = trainingSeeds(report, model);
    return report.models.includes(model) && seeds.length === 1 && seeds[0] === data.seed &&
      keys.every(key => {
        const rows = report.metrics.filter(r => r?.model === model && r.protocol === key);
        const dice = rows[0]?.mean_patient_dice;
        return rows.length === 1 && Number.isFinite(dice) && dice >= 0 && dice <= 1;
      });
  });
}
