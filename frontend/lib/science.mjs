import { PROTOCOLS } from "./study.mjs";
import { matchesReport } from "./cohort.mjs";

export const protocols=PROTOCOLS.map(p=>p.key);
export const models=["unet","attention_unet","resnet_unet"];
export const lowDice=0.1;

export async function decodeCharts(bytes) {
  const hash=new Uint8Array(await crypto.subtle.digest("SHA-256",bytes));
  const digest=Array.from(hash,b=>b.toString(16).padStart(2,"0")).join("");
  if (digest!=="101222c4d7e7305b4455b27cfffe500cf5146f88cce4619d04a99e9696b194dc")
    throw Error("Chart export SHA-256 mismatch");
  return JSON.parse(new TextDecoder().decode(bytes));
}

export function sameStudy(data, report, digest) {
  if(!matchesReport({...data,models},report,digest)) return false;
  return data.series.every(s=>report.metrics.some(r=>r.model===s.model&&r.protocol===s.protocol&&
    r.mean_patient_dice===s.mean_patient_dice)) && report.contrasts?.length===data.contrasts.length &&
    data.contrasts.every(row=>report.contrasts.some(c=>Object.keys(row).every(k=>row[k]===c[k])));
}

export function quartiles(values) {
  const sorted=[...values].sort((a,b)=>a-b);
  if(!sorted.length||sorted.some(v=>!Number.isFinite(v)||v<0||v>1)) throw Error("Invalid Dice");
  // Linear sample quantiles (type 7). Jitter never changes the score coordinate.
  return [.25,.5,.75].map(p=>{
    const i=(sorted.length-1)*p, k=Math.floor(i);
    return sorted[k]+(sorted[Math.ceil(i)]-sorted[k])*(i-k);
  });
}

export function patientsFor(data,model,protocol) {
  const row=data.series.find(r=>r.model===model&&r.protocol===protocol);
  return data.people.map((p,i)=>({...p,index:i,dice:row.dice[i]}));
}

// Deterministic beeswarm. Stack nearby scores in separate lanes inside the row.
export function swarm(values,width,half) {
  const lanes=[[]];
  const result=[];
  for(const {v,i} of values.map((v,i)=>({v,i})).sort((a,b)=>a.v-b.v)) {
    let k=lanes.findIndex(l=>!l.length || (v-l.at(-1))*width>=7);
    if(k<0){k=lanes.length;lanes.push([]);}
    lanes[k].push(v);
    result[i]=(k%2?-1:1)*Math.ceil(k/2);
  }
  const gap=Math.min(7,half/Math.max(1,Math.floor(lanes.length/2)));
  return result.map(n=>n*gap);
}

export function pointScale(min,max,steps=5) {
  const raw=(max-min)/steps || 1;
  const mag=10**Math.floor(Math.log10(raw));
  const step=mag*[1,2,2.5,5,10].find(k=>k*mag>=raw);
  const start=Math.floor(min/step), end=Math.ceil(max/step);
  return Array.from({length:end-start+1},(_,i)=>Number(((start+i)*step).toPrecision(10)));
}

// Pick the higher-contrast foreground from black and white using sRGB luminance.
export function heatColor(value) {
  const rgb=[240-177*value,236-204*value,255-137*value].map(Math.round);
  const [r,g,b]=rgb.map(n=>n/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
  const lum=.2126*r+.7152*g+.0722*b;
  const white=1.05/(lum+.05),black=(lum+.05)/.05;
  return {color:"rgb("+rgb.join(",")+")",textColor:white>black?"#fff":"#000",contrast:Math.max(white,black)};
}
