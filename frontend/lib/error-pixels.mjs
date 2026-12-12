import verified from "./error-rows.json" with { type: "json" };

// Fixed archive, independent of the report selected elsewhere in the dashboard.
export const archiveState = verified.state;
export const outcomes = [
  { key:"tp", label:"Overlap", short:"Overlap", color:"#009E73" },
  { key:"fp", label:"False positive", short:"Extra pixels", color:"#D55E00" },
  { key:"fn", label:"False negative", short:"Missed pixels", color:"#56B4E9" },
];
export const size = 256;
export const fields = ["patient","site","slice","fold","protocol","seed","preset"];

export function modelsForSlice(sample, rows = verified.rows) {
  if (!sample) return [];
  const records = rows.filter(row => row.role === "test" &&
    fields.every(k => sample[k] === row[k]) && sample.models[row.model] &&
    row.width === size && row.height === size && row.dice === sample.models[row.model].dice);
  if (!records.length || new Set(records.map(r=>r.model)).size !== records.length ||
      records.some(r=>r.referenceSha256 !== records[0].referenceSha256 ||
        r.originalSha256 !== records[0].originalSha256)) return [];
  return records;
}

export function classify(truth, prediction, row) {
  if (truth.length !== size*size || prediction.length !== truth.length) throw Error("Mask dimensions");
  const pixels = new Uint8Array(truth.length);
  const counts = {tp:0,fp:0,fn:0};
  for (let pos=0;pos<truth.length;pos++) {
    const a=truth[pos], b=prediction[pos];
    if ((a!==0 && a!==1) || (b!==0 && b!==1)) throw Error("Mask is not binary");
    if (a || b) {
      const id = a ? (b ? 1 : 3) : 2;
      pixels[pos] = id;
      counts[outcomes[id-1].key]++;
    }
  }
  for (const {key} of outcomes) {
    if (counts[key] !== row[key]) throw Error([row.patient,row.slice,row.model,row.fold,key,"PNG",counts[key],"CSV",row[key]].join(" "));
  }
  return { pixels, counts, model:row.model };
}

export function clampPixel(v) {
  return Math.max(0, Math.min(size-1, Math.floor(v)));
}

export function fromPointer(x, y, bounds) {
  return {x:clampPixel((x-bounds.left)*size/bounds.width), y:clampPixel((y-bounds.top)*size/bounds.height)};
}

export function stepPixel(point, key, step=1) {
  const delta = {ArrowLeft:[-1,0], ArrowRight:[1,0], ArrowUp:[0,-1], ArrowDown:[0,1]}[key];
  if (!delta) return null;
  return {x:clampPixel(point.x+step*delta[0]), y:clampPixel(point.y+step*delta[1])};
}

// Start on the labelled region, preferably at a point of disagreement.
export function initialPoint(pixels) {
  let total=0, sx=0, sy=0, nearest=-1, distance=Infinity;
  for (let i=0;i<pixels.length;i++) if (pixels[i]) {
    total++; sx+=i%size; sy+=Math.floor(i/size);
  }
  if (!total) return {x:size/2,y:size/2};
  for (let i=0;i<pixels.length;i++) if (pixels[i]) {
    const d = (i%size-sx/total)**2 + (Math.floor(i/size)-sy/total)**2 + (pixels[i]===1 ? size*size*2 : 0);
    if (d<distance) {distance=d; nearest=i;}
  }
  return {x:nearest%size, y:Math.floor(nearest/size)};
}
