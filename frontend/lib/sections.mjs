export const SECTIONS = [
  ["evaluation", "Model Evaluation"], ["data", "Data Prep & EDA"], ["architectures", "Model Architectures"],
  ["rationale", "Why These 3 Models"], ["code", "Code Explorer"], ["report", "Report & Export"],
];

export function sectionFromHash(hash) {
  const key = hash.replace(/^#/, "").split("?")[0];
  return SECTIONS.some(([id]) => id === key) ? key : "evaluation";
}
