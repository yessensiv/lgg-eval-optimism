import raw from "../public/study/architecture-trace.json" with {type:"json"};
import manifest from "../public/study/model-parameters.json" with {type:"json"};
import {seedScope,sourceLabel} from "./overview-data.mjs";

export const stageTitles={
  input:"MRI input",encoder:"Encoder",bottleneck:"Bottleneck",upsample:"Projection and resize",
  skip:"Skip connection",gate:"Attention gate",decoder:"Decoder fusion",output:"Output mask",
};
export const descriptions={
  input:"Each slice enters as a grid of pixels with separate input channels.",
  encoder:"Extracts features and keeps a copy for the matching decoder stage.",
  bottleneck:"Encodes context on the smallest spatial grid before decoding.",
  upsample:"A pointwise convolution projects the channels. Nearest-neighbour resizing matches the skip grid.",
  skip:"Passes features directly from {source} at the same resolution, without learned weights.",
  gate:"The decoder signal weights the features arriving through the skip connection at each pixel.",
  decoder:"Joins the two inputs along the channel axis and fuses them with convolutions.",
  output:"The mask head returns one logit per pixel. A binary mask requires a separate threshold.",
};
export const speeds=[.5,1,2];
export const shapeText=dims=>dims.join(" × ");

export function checkedTrace(source,params=manifest) {
  if(source.reportSha256!==params.reportSha256 || source.report!==params.report ||
    source.state!==(params.report.startsWith("draft_")?"draft":"published") ||
    Object.keys(source.models).length!==Object.keys(params.models).length ||
    !Object.keys(params.models).every(id=>{
      const record=params.models[id], row=source.models[id];
      if(!row||!record.matchesExpected||row.total!==record.total||row.trainable!==record.trainable||
        record.seeds.length!==1||row.seed!==record.seeds[0]||row.encoderWeightsUsed!==record.encoderWeightsUsed||
        !row.stages.length||!row.skips.length||row.skips.length!==row.stages.filter(s=>s.role==="skip").length)return false;
      const seen=new Map([["MRI",source.input.slice(1)]]);
      let sum=0;
      for(const s of row.stages) {
        if(!stageTitles[s.role]||!Number.isSafeInteger(s.parameters)||s.parameters<0||seen.has(s.id)||
          s.output.length!==3||!s.output.every(n=>Number.isSafeInteger(n)&&n>0)||
          !s.inputs.every(item=>seen.get(item.source)?.join()===item.shape.join()))return false;
        seen.set(s.id,s.output);
        sum+=s.parameters;
      }
      return sum===row.total && row.skips.every(edge=>{
        const from=id=>row.stages.find(s=>s.id===id)?.inputs.map(i=>i.source);
        return from(edge.skip)?.includes(edge.source) && (!edge.gate||from(edge.gate)?.includes(edge.skip)) &&
          from(edge.target)?.includes(edge.gate||edge.skip);
      });
    }))throw Error("Architecture trace does not match model manifest");
  return source;
}

export const trace=checkedTrace(raw);
export const scopeLabel=(row,t)=>[sourceLabel(trace.state,t),seedScope([row.seed],t)].join(" · ");
export function stepState(current,action,length) {
  const end=length-1;
  if(action==="play")return {index:current.index===end?0:current.index,playing:true};
  if(action==="pause")return {...current,playing:false};
  if(action==="tick" && !current.playing)return current;
  const change=action==="previous"?-1:1;
  const index=Math.max(0,Math.min(end,typeof action==="number"?action:current.index+change));
  return {index,playing:action==="tick"&&index<end};
}

// Positions are a schematic layout. All connections are read from the actual forward graph.
export function layout(row,compact) {
  const width=compact?354:820, pitch=compact?54:70, top=compact?20:30;
  const left=compact?41:115, right=width-left;
  const nodes={};
  function add(id,x,y,w,h) {
    nodes[id]={x,y,w:w??(compact?74:202),h:h??(compact?26:38)};
  }
  const enc=row.stages.filter(s=>s.role==="input"||s.role==="encoder");
  const offset=row.skips.some(e=>e.source==="I")?1:0;
  enc.forEach((s,i)=>add(s.id,left,top+(i+offset)*pitch));
  add("O",right,top);
  const bottom=top+(enc.length+offset)*pitch;
  add("B",width/2,bottom);
  for(const edge of row.skips){
    const {y}=nodes[edge.source];
    const delta=edge.gate?(compact?38:70):0;
    add(edge.skip,width/2-delta,y,compact?46:86,compact?26:30);
    if(edge.gate)add(edge.gate,width/2+delta,y,compact?46:86,compact?26:30);
    add(edge.target,right,y);
    const up=row.stages.find(s=>s.id===edge.target).inputs[0];
    add(up.source,right,y+pitch/2,compact?50:76,compact?23:24);
  }
  const edges=[];
  for(const stage of row.stages){
    for(const {source} of stage.inputs){
      if(source==="MRI")continue;
      const a=nodes[source],b=nodes[stage.id];
      const skip=stage.role==="skip"||stage.role==="gate"||source.startsWith("G")||source.startsWith("S");
      let d="M"+a.x+" "+a.y;
      if(a.x===b.x||a.y===b.y)d+=" L"+b.x+" "+b.y;
      else if(stage.id==="B")d+=" V"+(b.y-10)+" Q"+a.x+" "+b.y+" "+(a.x+10)+" "+b.y+" H"+b.x;
      else d+=" H"+(b.x+(a.x<b.x?-9:9))+" Q"+b.x+" "+a.y+" "+b.x+" "+(a.y-9)+" V"+b.y;
      // Place arrowheads in the free span, never behind a node. The short
      // vertical links at U stages already have an arrow inside the pill.
      let arrow;
      if(a.y===b.y)arrow=[(a.x+a.w/2+b.x-b.w/2)/2,a.y,0];
      else if(a.x===b.x) {
        if(Math.abs(a.y-b.y)>(a.h+b.h)/2+14)arrow=[a.x,(a.y+b.y)/2,b.y>a.y?90:-90];
      } else if(stage.id==="B")arrow=[(a.x+b.x-b.w/2)/2,b.y,0];
      else if(a.x<b.x)arrow=[(a.x+a.w/2+b.x)/2,a.y,0];
      else arrow=[(a.x-a.w/2+b.x)/2,a.y,180];
      edges.push({source,target:stage.id,d,skip,arrow});
    }
  }
  return {nodes,edges,width,height:bottom+top};
}
