export const SECTIONS = [
  ["evaluation", "overview", "Overview"],
  ["data", "data", "Data & EDA"],
  ["architectures", "architectures", "Architectures"],
  ["rationale", "rationale", "Model rationale"],
  ["code", "code", "Code Explorer"],
  ["report", "report", "Report & Export"],
];

export function sectionFromHash(hash) {
  const key = hash.replace(/^#/, "").split("?")[0];
  return SECTIONS.find(([id, anchor]) => id === key || anchor === key)?.[0] || "evaluation";
}
