import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { archiveCases } from "../lib/archive-cases.mjs";
import { modelsForSlice, size } from "../lib/error-pixels.mjs";
import { translate } from "../lib/locale.mjs";
import { studyFormats } from "../lib/study.mjs";
import { messages } from "../lib/messages.mjs";
import { perimeter } from "../app/error-raster.mjs";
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
  for(const file of ["app/slice-viewer.jsx","app/viewport.jsx","lib/workstation.mjs"]) {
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
