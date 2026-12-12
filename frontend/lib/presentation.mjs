import { orientedContrast, CONTRASTS, PROTOCOLS } from "./study.mjs";
import { trainingSeeds, seedScope, reportSeedScope, sourceLabel, hasFamily } from "./overview-data.mjs";
import { encoderInitialization, parameterCount } from "./architecture.mjs";
import { matchesReport } from "./cohort.mjs";
import parameters from "../public/study/model-parameters.json" with {type:"json"};

export const scenes=["Research question","Study cohort","Leakage experiment","Model comparison","Results","Limitations","Conclusions"];
export function navigate(scene,key) {
  if(key==="Escape")return null;
  const step=key==="ArrowRight"?1:key==="ArrowLeft"?-1:0;
  return Math.max(0,Math.min(scenes.length-1,scene+step));
}

export function statusLabel({report,view,busy},t) {
  if(!report)return busy?t("Loading report"):sourceLabel(view.state,t);
  const scope=reportSeedScope(report,t) || t("Training seeds not recorded");
  const detail=report.models.length && scope===t("Training seeds vary by model")
    ? seedScope(trainingSeeds(report,view.model),t) : null;
  return [sourceLabel(view.state,t),scope,detail].filter(Boolean).join(" · ");
}

export function intervalDecision(row) {
  if(!row || row.confidence_level!==.95 ||
    ![row.ci_low,row.ci_high,row.mean_difference].every(v=>Number.isFinite(v)&&Math.abs(v)<=1) ||
    row.ci_low>row.ci_high) return null;
  if(row.ci_low<=0 && row.ci_high>=0)return "Difference not established";
  return row.ci_low>0?"Higher Dice for {protocol}":"Lower Dice for {protocol}";
}

export function pairedResults(report,model) {
  return CONTRASTS.map(([left,right,label])=>{
    const row=orientedContrast(report?.contrasts,model,left,right);
    const decision=intervalDecision(row);
    if(!decision)return {left,right,label};
    const {mean_difference,ci_low,ci_high,p_holm,holm_family_size,confidence_level}=row;
    const adjusted=Number.isFinite(p_holm)&&p_holm>=0&&p_holm<=1&&hasFamily(holm_family_size);
    return {left,right,label,decision,level:confidence_level,points:100*mean_difference,low:100*ci_low,
      high:100*ci_high,p:adjusted?p_holm:null,family:adjusted?holm_family_size:null};
  });
}

// Never format a small nonzero bound as zero beside a directional conclusion.
export function formatPoint(v,{points,decimal}) {
  if(!Number.isFinite(v))return "—";
  if(!v||Math.abs(v)>=.005)return points(v);
  return (v<0?"−":"+")+Math.abs(v).toExponential(2).replace(".",decimal.format(1.1)[1]);
}

export function verifiedModels(report,digest) {
  if(report?.dataset!=="real"||digest!==parameters.reportSha256)return [];
  const rows=[];
  for(const id of ["unet","attention_unet","resnet_unet"]){
    const m=parameters.models[id],seeds=trainingSeeds(report,id);
    const width=report.config?.training?.base_channels;
    if(!report.models.includes(id)||!m?.matchesExpected||m.total!==m.expectedTotal||
      m.trainable!==parameterCount(id,m.baseChannels)||!Number.isSafeInteger(m.trainable)||
      width!=null && width!==m.baseChannels || !(m.verifiedRunLogs>0) ||
      !seeds.length||seeds.length!==m.seeds.length||!seeds.every(seed=>m.seeds.includes(seed)))return [];
    rows.push({id,count:m.trainable,initial:encoderInitialization(id,digest)});
  }
  return rows;
}

export function cohortSummary(report,digest,asset) {
  if(!report)return null;
  const index=report.index;
  const match=asset && matchesReport(asset,report,digest);
  const count=n=>Number.isSafeInteger(n)&&n>0?n:null;
  const patients=count(index?.n_patients), slices=count(index?.n_slices);
  const listed=index?.sites;
  const valid=Array.isArray(listed)&&listed.length&&listed.every(r=>r.site&&count(r.n_patients))
    && new Set(listed.map(r=>r.site)).size===listed.length && listed.reduce((n,s)=>n+s.n_patients,0)===patients;
  const sites=match?Array.from(asset.sites,([site,n])=>({site,n_patients:n,low_n:n<asset.minN})):
    valid?[...listed]:[];
  sites.sort((a,b)=>b.n_patients-a.n_patients);
  return {patients,slices,sites,plans:match?asset.protocols:null};
}

export function splitRows(plans,fold) {
  if(!plans)return [];
  return PROTOCOLS.map(({key,label})=>({...plans[key][fold],label}));
}

export function auditScope(report) {
  const records=report?.meta?.verification?.training_code_equivalence;
  if(!Array.isArray(records)||report.dataset!=="real")return [];
  return records.flatMap(r=>{
    const fold=/^equivalence verified byte-for-byte on fold (\d+) only\b/i.exec(r.scope)?.[1];
    if(!fold||r.protocol!=="A"||!["unet","resnet_unet"].includes(r.model)||
       !report.models.includes(r.model)||!trainingSeeds(report,r.model).includes(r.seed))return [];
    return [{path:r.protocol+"/"+r.model,fold,seed:r.seed}];
  });
}

export function authorText(notes,language,digest) {
  if(!/^[a-f0-9]{64}$/.test(digest)||notes?.reportSha256!==digest)return "";
  return typeof notes[language]==="string"?notes[language].trim():"";
}
