import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { archiveCases } from "../lib/archive-cases.mjs";
import { modelsForSlice, size } from "../lib/error-pixels.mjs";
import { translate } from "../lib/locale.mjs";
import { studyFormats } from "../lib/study.mjs";
import { messages } from "../lib/messages.mjs";
import { extractBinaryMask, paintUploadedSlice, perimeter, squareRasterFromImage } from "../app/error-raster.mjs";
import { decodeTiffRgba } from "../lib/tiff-preview.mjs";
import { homeView, neutral, camera, moveView, project, imagePoint, distance, measureLabel,
  viewsFor, toggleView, screenState, windowValue, composePng, describe, disclaimer } from "../lib/workstation.mjs";

test("ruler measures native pixel centres even with a crop, pan or different viewport sizes",()=>{
  assert.equal(distance({x:3,y:6},{x:6,y:10}),5);
  assert.equal(distance({x:0,y:0},{x:255,y:255}),Math.hypot(255,255));
  assert.equal(measureLabel([{x:0,y:0},{x:3,y:4}],"ru"),"5 px");
  assert.equal(measureLabel([],"en"),"");
  for(const width of [157,392,680,1024]) for(const zoom of [1,2,4,16]){
    const view=moveView(camera(zoom,128,128),22,-4,width);
    const r={left:10,top:44,width,height:width};
    const pos={x:Math.floor(view.x),y:Math.floor(view.y)};
    const p=project(view,pos,width);
    assert.deepEqual(imagePoint(view,r,r.left+p.x,r.top+p.y),pos);
  }
  assert.deepEqual(camera(.25,0,300),homeView);
  assert.deepEqual(camera(100,0,300),{zoom:16,x:8,y:248});
});

test("window and level preserve neutral pixels, monotonically clip and leave counts alone",()=>{
  for(let i=0;i<=255;i++)assert.equal(windowValue(i,neutral),i);
  assert.equal(windowValue(42,{width:4,level:150}),0);
  assert.equal(windowValue(120,{width:20,level:80}),255);
});

test("comparison never combines slices, and fullscreen exit preserves the view list",()=>{
  const keys=["original","unet","attention_unet","resnet_unet"];
  assert.equal(new Set(archiveCases.map(s=>s.patient)).size,archiveCases.length);
  for(const sample of archiveCases) {
    assert.deepEqual(viewsFor(sample,keys),keys);
    for(const bad of [[],["unknown"],keys.concat("original"),["unet","unet"]])
      assert.deepEqual(viewsFor(sample,bad),[]);
    for(const field of ["slice","patient","fold","site","seed","protocol","preset"]) {
      assert.deepEqual(viewsFor({...sample,[field]:null},keys),[]);
    }
  }
  assert.deepEqual(toggleView(["original"],"original"),["original"]);
  assert.deepEqual(toggleView(toggleView(keys,"unet"),"unet"),keys);
  for(const event of ["enter","fallback"]){
    const next=screenState("inline",event);
    assert.equal(next,event==="enter"?"native":"dialog");
    assert.equal(screenState(next,"Escape"),"inline");
    assert.equal(screenState(next,"exit"),"inline");
  }
});

test("PNG helper composes just the visible raster cells at original canvas resolution",()=>{
  const drawn=[],labels=[];
  const ctx={measureText:text=>({width:text.length*13}),fillRect(){},drawImage(...a){drawn.push(a);},fillText(label){labels.push(label);}};
  const canvas={getContext:()=>ctx};
  const frames=Array.from({length:4},(_,i)=>({width:1024,height:1024,dataset:{label:"frame-"+i}}));
  assert.equal(composePng(canvas,frames,"scope","notice"),canvas);
  assert.equal(canvas.width,2048);
  assert.equal(ctx.imageSmoothingEnabled,false);
  assert.deepEqual(drawn.map(a=>a[0]),frames);
  assert.deepEqual(drawn.map(a=>a[1]),[0,1024,0,1024]);
  assert.equal(drawn[2][2]-drawn[0][2],1088);
  assert.deepEqual(labels,["scope","frame-0","frame-1","frame-2","frame-3","notice"]);
  labels.length=0;
  const note="This is an example chosen in test order. ".repeat(5).trim();
  composePng(canvas,[frames[0]],"scope","notice",note);
  assert.equal(labels.slice(2,-1).join(" "),note);
  assert.equal(canvas.height,128+1088+(labels.length-3)*28);
  for(const bad of [[],[...frames,frames[0]],[{width:5,height:1}]])assert.throws(()=>composePng(canvas,bad));
});

test("the animated perimeter follows actual pixel edges including a hole and an isolated pixel",()=>{
  const mask=new Uint8Array(size*size);
  for(let y=0;y<3;y++)for(let x=0;x<3;x++)mask[y*size+x]=1;
  mask[size+1]=0;mask[mask.length-1]=1;
  const edges=perimeter(mask);
  assert.equal(edges.length,20);
  assert.equal(new Set(edges.map(e=>e.join(","))).size,edges.length);
  assert.ok(edges.every(([x,y,u,v])=>Math.abs(x-u)+Math.abs(y-v)===1));
  assert.equal(edges.filter((e,i)=>i===0 || e[0]!==edges[i-1][2] || e[1]!==edges[i-1][3]).length,3);
});

test("explanations use the verified row and localized formats only, with a separate disclaimer",async()=>{
  const keys=new Set(messages.map(m=>m[0]));
  for(const file of ["app/upload-workspace.jsx","app/slice-viewer.jsx","app/viewport.jsx","lib/workstation.mjs"]) {
    const src=await readFile(new URL("../"+file,import.meta.url),"utf8");
    for(const [,key] of src.matchAll(/\bt\("([^"]+)"/g))assert.ok(keys.has(key),key);
  }
  for(const lang of ["kk","ru","en"]){
    const t=(key,values)=>translate(lang,key,values);
    const fmt={...studyFormats(lang),t};
    for(const s of archiveCases) for(const r of modelsForSlice(s)) {
      const text=describe(s,r.model,r,fmt);
      assert.deepEqual(text,describe(s,r.model,r,fmt));
      assert.equal(text.at(-1),t(disclaimer));
      const body=text.slice(0,-1).join(" ");
      for(const token of [s.patient,s.site,fmt.score(r.dice),...[r.tp,r.fp,r.fn,r.tp+r.fn,r.tp+r.fp].map(n=>fmt.integer.format(n))])
        assert.ok(body.includes(token));
      assert.doesNotMatch(body,/diagnos|диагноз|диагност|cancer|рак\b|treatment|лечени|емдеу|\bmm\b|\{\w+\}|NaN|undefined/iu);
      assert.throws(()=>describe(s,r.model,{...r,fp:r.fp+1},fmt));
    }
  }
});

function buildTiff({ width, height, samples = 1, bits = 8, photometric = 1, compression = 1, pixelBytes, bigEndian = false, nextIfd = 0 }) {
  const le = !bigEndian;
  const entries = [
    [256, 4, 1, width],
    [257, 4, 1, height],
    [258, 3, samples, samples === 1 ? bits : 0],
    [259, 3, 1, compression],
    [262, 3, 1, photometric],
    [273, 4, 1, 0],
    [277, 3, 1, samples],
    [278, 4, 1, height],
    [279, 4, 1, pixelBytes.length],
  ];
  const ifdOffset = 8;
  const extraOffset = ifdOffset + 2 + entries.length * 12 + 4;
  const extraBytes = samples > 1 ? samples * 2 : 0;
  const stripOffset = extraOffset + extraBytes;
  const buf = new ArrayBuffer(stripOffset + pixelBytes.length);
  const view = new DataView(buf);
  const out = new Uint8Array(buf);
  out[0] = out[1] = bigEndian ? 0x4d : 0x49;
  view.setUint16(2, 42, le);
  view.setUint32(4, ifdOffset, le);
  view.setUint16(ifdOffset, entries.length, le);
  entries.forEach(([tag, type, count, val], idx) => {
    const off = ifdOffset + 2 + idx * 12;
    view.setUint16(off, tag, le);
    view.setUint16(off + 2, type, le);
    view.setUint32(off + 4, count, le);
    const resolved = tag === 273 ? stripOffset : tag === 258 && samples > 1 ? extraOffset : val;
    if (type === 3 && count === 1) view.setUint16(off + 8, resolved, le);
    else view.setUint32(off + 8, resolved, le);
  });
  view.setUint32(ifdOffset + 2 + entries.length * 12, nextIfd, le);
  if (samples > 1) {
    for (let i = 0; i < samples; i++) view.setUint16(extraOffset + i * 2, bits, le);
  }
  out.set(pixelBytes, stripOffset);
  return out;
}

test("baseline TIFF decoder renders uncompressed and PackBits TIFFs and safely rejects unsupported ones", () => {
  const rgb = decodeTiffRgba(buildTiff({
    width: 2, height: 1, samples: 3, bits: 8, photometric: 2,
    pixelBytes: Uint8Array.from([10, 20, 30, 200, 150, 100]),
  }));
  assert.equal(rgb.width, 2);
  assert.equal(rgb.height, 1);
  assert.deepEqual([...rgb.rgba], [10, 20, 30, 255, 200, 150, 100, 255]);

  const inverted = decodeTiffRgba(buildTiff({
    width: 2, height: 1, samples: 1, bits: 8, photometric: 0, bigEndian: true,
    pixelBytes: Uint8Array.from([0, 255]),
  }));
  assert.deepEqual([...inverted.rgba], [255, 255, 255, 255, 0, 0, 0, 255]);

  const u16 = Uint8Array.from([0x00, 0x00, 0x00, 0x80, 0xff, 0xff]); // LE: 0, 32768, 65535
  const gray16 = decodeTiffRgba(buildTiff({ width: 3, height: 1, samples: 1, bits: 16, photometric: 1, pixelBytes: u16 }));
  assert.deepEqual([...gray16.rgba], [0, 0, 0, 255, 128, 128, 128, 255, 255, 255, 255, 255]);

  const packbits = decodeTiffRgba(buildTiff({
    width: 3, height: 1, samples: 1, bits: 8, photometric: 1, compression: 32773,
    pixelBytes: Uint8Array.from([0xfe, 42]), // repeat 42 three times: -( -2 ) + 1 = 3
  }));
  assert.deepEqual([...packbits.rgba], [42, 42, 42, 255, 42, 42, 42, 255, 42, 42, 42, 255]);

  assert.equal(decodeTiffRgba(buildTiff({ width: 2, height: 1, compression: 5, pixelBytes: Uint8Array.from([1, 2]) })), null);
  assert.equal(decodeTiffRgba(buildTiff({ width: 2, height: 1, nextIfd: 8, pixelBytes: Uint8Array.from([1, 2]) })), null);
  assert.equal(decodeTiffRgba(Uint8Array.from([0, 1, 2, 3])), null);
});

test("uploaded raster helper paints original, mask and overlay planes while preserving pixel dimensions", () => {
  const rectMask = new Uint8Array(4 * 3);
  rectMask[1 * 4 + 1] = 1;
  rectMask[1 * 4 + 2] = 1;
  const rectEdges = perimeter(rectMask, 4, 3);
  assert.equal(rectEdges.length, 6);

  const created = [];
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, "canvas");
      const calls = [];
      let imageData = null;
      const ctx = {
        imageSmoothingEnabled: true,
        fillStyle: "",
        globalAlpha: 1,
        globalCompositeOperation: "source-over",
        fillRect(...args) { calls.push(["fillRect", ...args]); },
        drawImage(...args) { calls.push(["drawImage", ...args]); },
        scale(...args) { calls.push(["scale", ...args]); },
        save() { calls.push(["save"]); },
        restore() { calls.push(["restore"]); },
        beginPath() {},
        moveTo() {},
        lineTo() {},
        stroke() { calls.push(["stroke", ctx.strokeStyle, ctx.globalAlpha]); },
        createImageData(w, h) { return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }; },
        putImageData(img) { imageData = img; calls.push(["putImageData"]); },
        getImageData() {
          return imageData || { data: new Uint8ClampedArray(canvas.width * canvas.height * 4) };
        },
      };
      const canvas = {
        width: 0,
        height: 0,
        calls,
        getContext: () => ctx,
      };
      created.push(canvas);
      return canvas;
    },
  };
  try {
    const scanRaster = squareRasterFromImage({ naturalWidth: 4, naturalHeight: 2 });
    assert.equal(scanRaster.dim, 4);
    assert.equal(scanRaster.native, false);
    assert.deepEqual(scanRaster.canvas.calls.find(c => c[0] === "drawImage").slice(2), [0, 1, 4, 2]);

    const maskCanvas = document.createElement("canvas");
    maskCanvas.width = maskCanvas.height = 4;
    const maskImgData = maskCanvas.getContext("2d").createImageData(4, 4);
    maskImgData.data[4] = maskImgData.data[5] = maskImgData.data[6] = 255;
    maskImgData.data[7] = 255;
    maskCanvas.getContext("2d").putImageData(maskImgData, 0, 0);
    const binary = extractBinaryMask(maskCanvas);
    assert.equal(binary[1], 1);
    assert.equal(binary[0], 0);

    const origPlane = paintUploadedSlice({ scanCanvas: scanRaster.canvas, maskData: { binary, dim: 4 }, view: "original" });
    assert.equal(origPlane, scanRaster.canvas);

    const maskPlane = paintUploadedSlice({ scanCanvas: scanRaster.canvas, maskData: { binary, dim: 4 }, view: "mask" });
    assert.equal(maskPlane.width, 16);
    assert.ok(maskPlane.calls.some(c => c[0] === "fillRect" && c[1] === 0 && c[3] === 16));

    const overlayPlane = paintUploadedSlice({
      scanCanvas: scanRaster.canvas,
      maskData: { binary, dim: 4 },
      view: "overlay",
      opacity: 60,
      color: "#38BDF8",
      animateTrace: false,
    });
    assert.equal(overlayPlane.width, 16);
    assert.ok(overlayPlane.calls.some(c => c[0] === "drawImage" && c[1] === scanRaster.canvas));
    assert.ok(overlayPlane.calls.some(c => c[0] === "stroke" && c[1] === "#38BDF8" && Math.abs(c[2] - 0.6) < 1e-9));

    const hiddenOverlay = paintUploadedSlice({
      scanCanvas: scanRaster.canvas,
      maskData: { binary, dim: 4 },
      view: "overlay",
      showPrediction: false,
      opacity: 60,
      color: "#38BDF8",
      animateTrace: false,
    });
    assert.equal(hiddenOverlay.calls.some(c => c[0] === "stroke"), false);
  } finally {
    delete globalThis.document;
  }
});
