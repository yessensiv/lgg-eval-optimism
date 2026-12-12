import test from "node:test";
import assert from "node:assert/strict";
import {register} from "node:module";
import {createElement as h} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import manifest from "../public/study/model-parameters.json" with {type:"json"};
import {checkedTrace,descriptions,layout,shapeText,speeds,stageTitles,stepState,trace} from "../lib/architecture-trace.mjs";
import {architectureMessages} from "../lib/architecture-messages.mjs";
import {translate} from "../lib/locale.mjs";

register("./jsx-loader.mjs",import.meta.url);
const {LanguageProvider}=await import("../app/language.jsx");
const {ArchitecturePlayer}=await import("../app/architecture-player.jsx");

test("all three forward passes own every parameter once and link real tensor sources",()=>{
  assert.deepEqual(trace.input,[1,3,256,256]);
  assert.deepEqual(Object.keys(trace.models),["unet","attention_unet","resnet_unet"]);
  for(const [model,row] of Object.entries(trace.models)){
    const lookup=new Map(row.stages.map(s=>[s.id,s]));
    assert.equal(row.stages.reduce((n,s)=>n+s.parameters,0),manifest.models[model].expectedTotal);
    assert.deepEqual(lookup.get("I").output,trace.input.slice(1));
    assert.deepEqual(lookup.get("O").output,[1,256,256]);
    assert.equal(row.skips.length,model==="resnet_unet"?5:4);
    assert.equal(row.skips.at(-1).source,model==="resnet_unet"?"I":"E1");
    for(const {source,skip,gate,target} of row.skips) {
      const d=lookup.get(target);
      const up=lookup.get(d.inputs[0].source);
      assert.equal(up.role,"upsample");
      assert.equal(lookup.get(skip).inputs[0].source,source);
      assert.equal(Boolean(gate),model==="attention_unet");
      if(gate)assert.deepEqual(lookup.get(gate).inputs.map(i=>i.source),[skip,up.id]);
      assert.equal(d.inputs[1].source,gate||skip);
      assert.equal(d.blockParameters,d.parameters+up.parameters+(gate?lookup.get(gate).parameters:0));
      assert.equal(d.merged[0],d.inputs.reduce((n,i)=>n+i.shape[0],0));
    }
  }
});

test("asset guard rejects incorrect provenance, shapes, parameters and skips",()=>{
  const reject=change=>{
    const data=structuredClone(trace);
    change(data,data.models.attention_unet);
    assert.throws(()=>checkedTrace(data),/does not match/);
  };
  reject(d=>d.reportSha256="changed");
  reject(d=>d.state="synthetic");
  reject((d,r)=>r.seed++);
  reject((d,r)=>r.stages[1].parameters++);
  reject((d,r)=>r.stages[1].inputs[0].shape[1]++);
  reject((d,r)=>r.skips.pop());
  reject((d,r)=>r.skips[0].gate=null);
});

test("compact and desktop SVGs draw each dependency and keep every stage within the viewBox",()=>{
  for(const row of Object.values(trace.models))for(const compact of [false,true]){
    const {nodes,edges,width,height}=layout(row,compact);
    assert.deepEqual(edges.map(e=>[e.source,e.target]),row.stages.flatMap(s=>s.inputs
      .filter(i=>i.source!=="MRI").map(i=>[i.source,s.id])));
    assert.equal(Object.keys(nodes).length,row.stages.length);
    for(const [key,a] of Object.entries(nodes)){
      assert.ok(a.x>=a.w/2 && a.y>=a.h/2 && a.x+a.w/2<=width && a.y+a.h/2<=height);
      for(const [id,b] of Object.entries(nodes))if(key!==id){
        assert.ok(Math.abs(a.x-b.x)>(a.w+b.w)/2||Math.abs(a.y-b.y)>(a.h+b.h)/2,key+" overlaps "+id);
      }
    }
  }
});

test("playback stops at the mask, replay restarts, and manual selection cancels pending ticks",()=>{
  assert.deepEqual(speeds,[.5,1,2]);
  for(const {stages} of Object.values(trace.models)){
    const length=stages.length;
    let state={index:0,playing:false};
    const move=action=>state=stepState(state,action,length);
    assert.equal(move("previous").index,0);
    move("play");
    for(let i=1;i<length;i++)assert.deepEqual(move("tick"),{index:i,playing:i<length-1});
    assert.equal(move("next").index,length-1);
    assert.deepEqual(move("play"),{index:0,playing:true});
    move("pause");
    assert.equal(move("tick").index,0);
    move("play");
    move(2);
    assert.deepEqual(move("tick"),{index:2,playing:false});
    assert.equal(move("previous").index,1);
  }
});

test("localized SVG and inspector render without WebGL, scoped to the verified report even when detached",()=>{
  const row=trace.models.unet;
  for(const language of ["kk","ru","en"]){
    const t=(key,values)=>translate(language,key,values);
    for(const key of [...Object.values(stageTitles),...Object.values(descriptions),...architectureMessages.map(r=>r[0])]){
      const text=t(key,{source:"E1"});
      assert.doesNotMatch(text,/\{\w+\}/);
      if(language!=="en")assert.notEqual(text,key);
    }
    for(const digest of [trace.reportSha256,undefined]){
      const markup=renderToStaticMarkup(h(LanguageProvider,{initialLanguage:language},h(ArchitecturePlayer,{digest})));
      assert.equal(markup.match(/class="at-node"/g).length,row.stages.length);
      assert.ok(markup.includes(t(digest?"Architecture trace":"Saved architecture trace")));
      assert.ok(markup.includes(t("Draft")) && markup.includes("seed "+row.seed));
      assert.ok(markup.includes(shapeText(row.stages[0].output)));
      assert.match(markup,/class="at-play" disabled/);
      assert.match(markup,/class="at-inspector"/);
      assert.doesNotMatch(markup,/<canvas|\bmm\b|\{\w+\}/i);
    }
  }
});
