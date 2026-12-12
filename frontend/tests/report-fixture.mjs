import { assembleReport, PROTOCOL_KEYS } from "../lib/report.mjs";

export const fixtureManifest = {
  dataset: "real", models: ["unet"], patients: 2, presets: ["example"], config: { seeds: [14, 15, 16] }, seed: 14,
  files: ["tables/metrics_comparison.csv", "tables/protocol_contrasts.csv", "tables/site_c_intervals.csv",
    "tables/site_c.csv", "tables/patient_seed.csv"],
  cohort_verification: { manifest_verified: 4, legacy_signature_verified: 0, legacy_counts_only: 0,
    current_dataset_sha256: "a".repeat(64) },
};

export function fixtureTables(value = 0.75) {
  return {
    "tables/metrics_comparison.csv": ["dataset,model,protocol,n_patients,n_seeds,n_slices,n_positive_slices,n_empty_slices,mean_patient_dice",
      ...PROTOCOL_KEYS.map((p) => `real,unet,${p},2,1,5,2,3,${p==="A"?value:0.25}`)].join("\n"),
    "tables/protocol_contrasts.csv": ["dataset,model,protocol_left,protocol_right,n_matched,alternative,mean_difference,ci_low,ci_high,confidence_level,p_value,p_holm",
      ...PROTOCOL_KEYS.slice(1).map((p,i)=>`real,unet,${PROTOCOL_KEYS[i]},${p},2,two-sided,0.2,-0.1,0.3,0.95,0.000001,0.000002`)].join("\n"),
    "tables/site_c_intervals.csv": "dataset,model,protocol,site,n_patients,low_n,mean_patient_dice,ci_low,ci_high,confidence_level\nreal,unet,C,01,2,True,0.25,,,0.95",
    "tables/site_c.csv": "dataset,model,protocol,site,n_patients,low_n,n_slices,n_positive_slices,n_empty_slices\nreal,unet,C,01,2,True,5,2,3",
    "tables/patient_seed.csv": ["dataset,model,protocol,patient,seed", ...PROTOCOL_KEYS.flatMap(p=>["p1","p2"].map(id=>`real,unet,${p},${id},14`))].join("\n"),
  };
}
export function fixtureReport(value) { return assembleReport(fixtureManifest, fixtureTables(value)); }
