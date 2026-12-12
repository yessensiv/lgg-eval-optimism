import { classify, modelsForSlice, outcomes, size } from "../lib/error-pixels.mjs";
import { windowValue } from "../lib/workstation.mjs";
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
  return {scan, truth, maps, predictions:Object.fromEntries(rows.map((r,i)=>[r.model,predictions[i]]))};
}

// Walk directed pixel edges into contiguous paths, including holes and isolated regions.
export function perimeter(mask, width = size, height = size) {
  const next=new Map(),stride=width+1;
  function edge(x,y,dx,dy) {
    const start=y*stride+x;
    if(!next.has(start))next.set(start,[]);
    next.get(start).push(start+dy*stride+dx);
  }
  for(let i=0;i<mask.length;i++)if(mask[i]){
    const x=i%width,y=Math.floor(i/width);
    if(!y||!mask[i-width])edge(x,y,1,0);
    if(x===width-1||!mask[i+1])edge(x+1,y,0,1);
    if(y===height-1||!mask[i+width])edge(x+1,y+1,-1,0);
    if(!x||!mask[i-1])edge(x,y+1,0,-1);
  }
  const segments=[];
  for(let start of next.keys()) {
    while(next.get(start)?.length) {
      const end=next.get(start).pop();
      segments.push([start%stride,Math.floor(start/stride),end%stride,Math.floor(end/stride)]);
      start=end;
    }
  }
  return segments;
}

function stroke(ctx,{edges,color,alpha},fraction) {
  ctx.save();
  ctx.globalAlpha=alpha;
  ctx.beginPath();
  for(let i=0;i<Math.floor(edges.length*fraction);i++) {
    const [x,y,u,v]=edges[i];
    ctx.moveTo(x,y);ctx.lineTo(u,v);
  }
  ctx.lineCap="square";
  ctx.lineWidth=1.25;ctx.strokeStyle="#08090b";ctx.stroke();
  ctx.lineWidth=.75;ctx.strokeStyle=color;ctx.stroke();
  ctx.restore();
}

const traces=new WeakMap();
function boundary(ctx,mask,color="#fff",width=size,height=size,traceScale=scale,animateTrace=true) {
  const plane=ctx.canvas;
  const outline={edges:perimeter(mask,width,height),color,alpha:ctx.globalAlpha};
  const reduced=typeof window==="undefined" || window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  if(animateTrace && !reduced) {
    if(!traces.has(plane)) {
      const under=canvas(plane.width);
      under.getContext("2d").drawImage(plane,0,0);
      traces.set(plane,{under,lines:[],scale:traceScale});
    }
    traces.get(plane).lines.push(outline);
  }
  stroke(ctx,outline,1);
}

// Draw on the exact edges of the validated masks. No animated scan over the MRI.
export function traceFrame(plane,fraction) {
  const trace=traces.get(plane);
  if(!trace||fraction>=1) return plane;
  trace.frame??=canvas(plane.width);
  const ctx=trace.frame.getContext("2d");
  ctx.drawImage(trace.under,0,0);
  ctx.save();ctx.scale(trace.scale,trace.scale);
  for(const line of trace.lines)stroke(ctx,line,fraction);
  ctx.restore();
  return trace.frame;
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

export function adjustScan(source,levels) {
  if (levels.width===255 && levels.level===127.5) return source;
  const img=canvas(source.width);
  const ctx=img.getContext("2d");
  ctx.drawImage(source,0,0);
  const frame=ctx.getImageData(0,0,img.width,img.height);
  const lut=Array.from({length:256},(_,i)=>windowValue(i,levels));
  for(let i=0;i<frame.data.length;i+=4) {
    for(let k=0;k<3;k++) frame.data[i+k]=lut[frame.data[i+k]];
  }
  ctx.putImageData(frame,0,0);
  return img;
}

export function paintSlice(images,model,view,layers,opacity,color) {
  const plane=canvas(size*scale);
  const ctx=plane.getContext("2d");
  ctx.imageSmoothingEnabled=false;
  ctx.scale(scale,scale);
  const mask=images.predictions[model];
  const binary=view==="mask";
  if(binary) {
    ctx.fillStyle="#000";
    ctx.fillRect(0,0,size,size);
  } else ctx.drawImage(images.scan,0,0,size,size);
  if(view==="original") return plane;
  if(binary || (view!=="reference" && layers.prediction)) {
    ctx.fillStyle=binary?"#fff":color;
    ctx.globalAlpha=binary?1:opacity/100;
    for(let i=0;i<mask.length;i++) if(mask[i]) ctx.fillRect(i%size,Math.floor(i/size),1,1);
    if(!binary) boundary(ctx,mask,color);
    ctx.globalAlpha=1;
  }
  if(!binary && (view==="reference" || layers.outline)) boundary(ctx,images.truth);
  return plane;
}

export function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Image decode failed"));
    img.src = src;
  });
}

export function squareRasterFromImage(img, maxSide = 2048) {
  const width = img.naturalWidth || img.width;
  const height = img.naturalHeight || img.height;
  const side = Math.max(width, height, 1);
  const dim = Math.min(side, maxSide);
  const ratio = dim / side;
  const out = canvas(dim);
  const ctx = out.getContext("2d");
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = "black";
  ctx.fillRect(0, 0, dim, dim);
  ctx.drawImage(
    img,
    (side - width) * ratio / 2,
    (side - height) * ratio / 2,
    width * ratio,
    height * ratio
  );
  return { canvas: out, dim, width, height, native: width === size && height === size };
}

export function extractBinaryMask(maskCanvas) {
  const dim = maskCanvas.width;
  const { data } = maskCanvas.getContext("2d").getImageData(0, 0, dim, dim);
  const binary = new Uint8Array(dim * dim);
  for (let i = 0; i < binary.length; i++) {
    const j = i * 4;
    binary[i] = data[j] >= 128 || data[j + 1] >= 128 || data[j + 2] >= 128 ? 1 : 0;
  }
  return binary;
}

function tintMask(binary, dim, color) {
  const layer = canvas(dim);
  const ctx = layer.getContext("2d");
  const frame = ctx.createImageData(dim, dim);
  for (let i = 0; i < binary.length; i++) {
    if (!binary[i]) continue;
    const j = i * 4;
    frame.data[j] = 255;
    frame.data[j + 1] = 255;
    frame.data[j + 2] = 255;
    frame.data[j + 3] = 255;
  }
  ctx.putImageData(frame, 0, 0);
  if (color && color !== "#fff" && color !== "#ffffff") {
    ctx.globalCompositeOperation = "source-in";
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, dim, dim);
    ctx.globalCompositeOperation = "source-over";
  }
  return layer;
}

function innerBoundaryBinary(binary, dim) {
  const edge = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    if (!binary[i]) continue;
    const x = i % dim;
    const y = Math.floor(i / dim);
    if (x === 0 || x === dim - 1 || y === 0 || y === dim - 1
        || !binary[i - 1] || !binary[i + 1] || !binary[i - dim] || !binary[i + dim]) {
      edge[i] = 1;
    }
  }
  return edge;
}

export function paintUploadedSlice({
  scanCanvas,
  maskData,
  view,
  showPrediction = true,
  opacity = 85,
  color = "#38BDF8",
  levels = { width: 255, level: 127.5 },
  baseCanvas = null,
  animateTrace = true,
}) {
  const dim = scanCanvas?.width || maskData?.dim || size;
  const drawScale = Math.max(1, Math.min(4, Math.floor(1024 / dim)));
  if (view === "original") {
    return baseCanvas || (scanCanvas ? adjustScan(scanCanvas, levels) : null);
  }
  if (view === "mask" || !scanCanvas) {
    if (!maskData?.binary) return null;
    const plane = canvas(dim * drawScale);
    const ctx = plane.getContext("2d");
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, plane.width, plane.height);
    ctx.drawImage(tintMask(maskData.binary, maskData.dim, "#fff"), 0, 0, plane.width, plane.height);
    return plane;
  }
  const plane = canvas(dim * drawScale);
  const ctx = plane.getContext("2d");
  ctx.imageSmoothingEnabled = false;
  ctx.scale(drawScale, drawScale);
  ctx.drawImage(baseCanvas || adjustScan(scanCanvas, levels), 0, 0, dim, dim);
  if (showPrediction && maskData?.binary && opacity > 0) {
    ctx.globalAlpha = opacity / 100;
    const maskDim = maskData.dim;
    ctx.drawImage(tintMask(maskData.binary, maskDim, color), 0, 0, dim, dim);
    if (maskDim === dim) {
      if (dim <= 512) {
        boundary(ctx, maskData.binary, color, dim, dim, drawScale, animateTrace);
      } else {
        ctx.drawImage(tintMask(innerBoundaryBinary(maskData.binary, dim), dim, color), 0, 0, dim, dim);
      }
    }
    ctx.globalAlpha = 1;
  }
  return plane;
}
