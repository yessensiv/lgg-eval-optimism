import { archiveState, clampPixel, modelsForSlice, size } from "./error-pixels.mjs";
import { sourceLabel, seedScope } from "./overview-data.mjs";
import { MODELS, studyNumberLocale } from "./study.mjs";

export const disclaimer="Research/educational prototype. Not a medical device. Not for diagnosis.";
export const homeView={zoom:1, x:size/2, y:size/2};
export const neutral={width:255,level:127.5};

export function camera(zoom,x,y) {
  const z=Math.max(1,Math.min(16,zoom));
  const half=size/(2*z);
  const center=n=>Math.max(half,Math.min(size-half,n));
  return {zoom:z,x:center(x),y:center(y)};
}

export function moveView(view,dx,dy,side) {
  const scale=size/view.zoom/side;
  return camera(view.zoom,view.x-dx*scale,view.y-dy*scale);
}

export function imagePoint(view,rect,x,y) {
  const span=size/view.zoom;
  return {x:clampPixel(view.x+span*((x-rect.left)/rect.width-.5)),
    y:clampPixel(view.y+span*((y-rect.top)/rect.height-.5))};
}

// Endpoints denote pixel centres, never the corner of a pixel or a CSS coordinate.
export function project(view,p,side) {
  return {x:side*(.5+(p.x+.5-view.x)*view.zoom/size), y:side*(.5+(p.y+.5-view.y)*view.zoom/size)};
}

export function distance(a,b) {
  return Math.hypot(b.x-a.x,b.y-a.y);
}

export function measureLabel(pair,language) {
  if(pair.length!==2) return "";
  return distance(...pair).toLocaleString(studyNumberLocale(language),{maximumFractionDigits:2})+" px";
}

export function windowValue(v,{width,level}) {
  return Math.min(255,Math.max(0,Math.round((v-level)*255/width+127.5)));
}

export function viewsFor(sample,keys) {
  const rows=modelsForSlice(sample);
  if(!rows.length || rows.length!==Object.keys(sample.models).length ||
      !keys.length || keys.length>4 || new Set(keys).size!==keys.length ||
      !keys.every(id=>id==="original"||rows.some(row=>row.model===id))) return [];
  return keys;
}

export function toggleView(keys,id) {
  if(keys.includes(id)) return keys.length===1 ? keys : keys.filter(k=>k!==id);
  return ["original","unet","attention_unet","resnet_unet"].filter(k=>keys.includes(k)||k===id);
}

export function screenState(state,action) {
  if(action==="enter") return "native";
  if(action==="fallback") return "dialog";
  if(action==="exit"||action==="Escape") return "inline";
  return state;
}

export function selectionNote(t) {
  return t("Example selection is not random.")+" "+t("In each fold, the first test slice with a nonempty reference mask and the first with an empty reference mask are saved in test-loader order.");
}

export function describe(sample,model,counts,{t,score,integer}) {
  const row=modelsForSlice(sample).find(r=>r.model===model);
  if(!row || !counts || !["tp","fp","fn"].every(k=>counts[k]===row[k])) throw Error("Unverified slice");
  const {tp,fp,fn}=counts;
  const numbers=Object.fromEntries(Object.entries({tp,fp,fn,reference:tp+fn,predicted:tp+fp})
    .map(([key,v])=>[key,integer.format(v)]));
  return [
    [sourceLabel(archiveState,t),seedScope([row.seed],t),t("Protocol")+" "+row.protocol,
      t("Fold {fold}",row),row.patient,t("Slice {number}",{number:row.slice})].join(" · "),
    t("Tissue source site (TSS) {site} was held out for this fold.",row),
    t("{model} has a slice-level Dice of {dice}. The reference covers {reference} px and the prediction covers {predicted} px.",
      {...numbers,model:MODELS[model],dice:score(row.dice)}),
    t("The masks overlap on {tp} px (TP). Only the prediction includes {fp} px (FP). Only the reference includes {fn} px (FN).",numbers),
    selectionNote(t),
    t(disclaimer),
  ];
}

// Viewport canvases already contain the crop, layers, curtain and ruler.
// Copy them losslessly, without exporting any HTML, filenames or hidden views.
export function composePng(canvas,frames,heading,footer,note="") {
  if(!frames.length || frames.length>4 || !frames.every(f=>f.width===frames[0].width && f.width===f.height && f.width>0))
    throw Error("Missing viewport");
  const cols=Math.min(2,frames.length), side=frames[0].width, slot=side+64;
  canvas.width=cols*side;
  const ctx=canvas.getContext("2d");
  const notes=[];
  if(note) {
    ctx.font="22px Arial";
    let line="";
    for(const word of note.split(" ")) {
      const text=(line+" "+word).trim();
      if(line && ctx.measureText(text).width>canvas.width-48) {
        notes.push(line);
        line=word;
      } else line=text;
    }
    notes.push(line);
  }
  canvas.height=128+Math.ceil(frames.length/cols)*slot+notes.length*28;
  ctx.imageSmoothingEnabled=false;
  ctx.fillStyle="#090A0D";
  ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.fillStyle="#FAFAFC";ctx.font="24px Arial";
  ctx.fillText(heading,24,42,canvas.width-48);
  frames.forEach((frame,i)=>{
    const x=i%cols*side,y=64+Math.floor(i/cols)*slot;
    ctx.fillText(frame.dataset.label,x+24,y+42,side-48);
    ctx.drawImage(frame,x,y+64);
  });
  ctx.font="22px Arial";
  notes.forEach((line,i)=>ctx.fillText(line,24,canvas.height-30-(notes.length-i)*28,canvas.width-48));
  ctx.font="21px Arial";
  ctx.fillText(footer,24,canvas.height-22,canvas.width-48);
  return canvas;
}
