import { classify, modelsForSlice, outcomes, size } from "../lib/error-pixels.mjs";
import { PAGES_BASE } from "../lib/publication.mjs";

function canvas(side) {
  const out = document.createElement("canvas");
  out.width = out.height = side;
  return out;
}

async function decode(file, expectedHash, signal, isMask = true) {
  const res = await fetch(PAGES_BASE + "/atlas/" + file, {signal});
  if (!res.ok) throw Error(file + " HTTP " + res.status);
  const bytes = await res.arrayBuffer();
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  if (Array.from(new Uint8Array(hash), b=>b.toString(16).padStart(2,"0")).join("") !== expectedHash)
    throw Error(file + " SHA-256");
  const bitmap = await createImageBitmap(new Blob([bytes],{type:"image/png"}), {colorSpaceConversion:"none"});
  const img = canvas(size);
  const ctx = img.getContext("2d");
  try {
    if (bitmap.width !== size || bitmap.height !== size) throw Error(file + " dimensions");
    ctx.drawImage(bitmap, 0, 0);
  } finally { bitmap.close(); }
  if (!isMask) return img;
  const {data} = ctx.getImageData(0,0,size,size);
  const binary = new Uint8Array(size*size);
  for (let i=0;i<binary.length;i++) {
    const j=i*4, v=data[j];
    if (data[j+3] !== 255 || v!==data[j+1] || v!==data[j+2] || (v!==0 && v!==255))
      throw Error(file + " invalid binary mask");
    binary[i] = v===255 ? 1 : 0;
  }
  return binary;
}

export async function loadExample(sample, signal) {
  const rows = modelsForSlice(sample);
  if (!rows.length || rows.length !== Object.keys(sample.models).length) throw Error("Slice identity");
  const [scan,truth,...predictions] = await Promise.all([
    decode(sample.original, rows[0].originalSha256, signal, false),
    decode(sample.reference, rows[0].referenceSha256, signal),
    ...rows.map(row=>decode(sample.models[row.model].mask,row.predictionSha256,signal))
  ]);
  const maps = Object.fromEntries(rows.map((row,i)=>[row.model,classify(truth,predictions[i],row)]));
  return {scan, truth, maps};
}

// Paint only the outside edges of the native reference pixels, including holes.
function boundary(ctx, mask) {
  ctx.beginPath();
  const edge = (x,y,toX,toY) => {ctx.moveTo(x,y);ctx.lineTo(toX,toY);};
  for (let i=0;i<mask.length;i++) if (mask[i]) {
    const x=i%size, y=Math.floor(i/size);
    if (!x || !mask[i-1]) edge(x,y,x,y+1);
    if (x===size-1 || !mask[i+1]) edge(x+1,y,x+1,y+1);
    if (!y || !mask[i-size]) edge(x,y,x+1,y);
    if (y===size-1 || !mask[i+size]) edge(x,y+1,x+1,y+1);
  }
  ctx.lineCap="square";
  ctx.lineWidth=1.25; ctx.strokeStyle="#08090b"; ctx.stroke();
  ctx.lineWidth=.75; ctx.strokeStyle="#fff"; ctx.stroke();
}

// Supersampling is for the outline and hatch strokes only. Neither bitmap is interpolated.
const scale=4;
export function paintMap(images, map, layers, opacity) {
  const plane=canvas(size*scale);
  const ctx=plane.getContext("2d");
  ctx.imageSmoothingEnabled=false;
  ctx.scale(scale,scale);
  ctx.drawImage(images.scan,0,0);
  ctx.globalAlpha=opacity/100;
  outcomes.forEach(({key,color},idx)=>{
    if (!layers[key]) return;
    ctx.save();
    ctx.beginPath();
    for (let i=0;i<map.pixels.length;i++) {
      if (map.pixels[i]===idx+1) ctx.rect(i%size,Math.floor(i/size),1,1);
    }
    ctx.clip();
    ctx.fillStyle=color;
    ctx.fillRect(0,0,size,size);
    ctx.beginPath();
    for (let x=-size;x<size*2;x+=4) {
      ctx.moveTo(x,0);
      ctx.lineTo(key==="tp" ? x-size : key==="fp" ? x+size : x, size);
    }
    ctx.lineWidth=.85;
    ctx.strokeStyle="rgba(0,0,0,.78)";
    ctx.stroke();
    ctx.restore();
  });
  if (layers.outline) boundary(ctx,images.truth);
  return plane;
}

export const loupeSide=156;
export function paintLoupe(out, plane, point) {
  const ctx=out.getContext("2d");
  const cell=12, half=Math.floor(loupeSide/cell/2);
  ctx.imageSmoothingEnabled=false;
  ctx.fillStyle="#16191e";
  ctx.fillRect(0,0,loupeSide,loupeSide);
  ctx.drawImage(plane,(point.x-half)*scale,(point.y-half)*scale,loupeSide/cell*scale,loupeSide/cell*scale,
    0,0,loupeSide,loupeSide);
  ctx.fillStyle="rgba(255,255,255,.23)";
  for (let k=0;k<loupeSide;k+=cell) {
    ctx.fillRect(0,k,loupeSide,1);
    ctx.fillRect(k,0,1,loupeSide);
  }
  ctx.lineWidth=3; ctx.strokeStyle="#050505";
  ctx.strokeRect(half*cell+.5,half*cell+.5,cell,cell);
  ctx.lineWidth=1; ctx.strokeStyle="#fff";
  ctx.strokeRect(half*cell+.5,half*cell+.5,cell,cell);
}
