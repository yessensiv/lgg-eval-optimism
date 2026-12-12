"use client";

import {useLayoutEffect, useRef, useState} from "react";
import {ChevronsLeftRight} from "lucide-react";
import {clampPixel, size, stepPixel} from "../lib/error-pixels.mjs";
import {imagePoint, measureLabel, moveView, project} from "../lib/workstation.mjs";
import {traceFrame} from "./error-raster.mjs";
import {useLanguage} from "./language";

const side=1024;
function line(ctx,a,b) {
  ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);
  ctx.strokeStyle="#08090b";ctx.lineWidth=8;ctx.stroke();
  ctx.strokeStyle="white";ctx.lineWidth=4;ctx.stroke();
}

function drawRuler(ctx,view,pair,language) {
  const [a,b]=pair.map(p=>project(view,p,side));
  if(b) line(ctx,a,b);
  for(const p of [a,b].filter(Boolean)){
    ctx.beginPath();ctx.arc(p.x,p.y,9,0,2*Math.PI);
    ctx.fillStyle="#090A0D";ctx.fill();
    ctx.strokeStyle="#fff";ctx.lineWidth=4;ctx.stroke();
  }
  if(!b) return;
  ctx.font="bold 30px monospace";
  const text=measureLabel(pair,language);
  const w=ctx.measureText(text).width+28;
  const x=Math.max(0,Math.min(side-w,(a.x+b.x-w)/2));
  const top=Math.min(a.y,b.y),bottom=Math.max(a.y,b.y);
  if(top>side||bottom<0||Math.min(a.x,b.x)>side||Math.max(a.x,b.x)<0)return;
  const y=top>=74 ? top-74 : Math.min(side-52,bottom+22);
  ctx.fillStyle="#08090bf2";ctx.fillRect(x,y,w,52);
  ctx.fillStyle="#fff";ctx.fillText(text,x+14,y+36);
}

function drawPlane(ctx,source,view) {
  const span=size/view.zoom;
  const k=source.width/size;
  ctx.drawImage(source,(view.x-span/2)*k,(view.y-span/2)*k,span*k,span*k,0,0,side,side);
}

export function Viewport({plane,base,label,station,inspect,point,split,onSplit,animate=false}) {
  const {t,percent,language}=useLanguage();
  const {view,pan,ruler,pair,setPair}=station;
  const canvas=useRef(null),drag=useRef(null);
  const [keyPoint,setKeyPoint]=useState(null);
  const [animating,setAnimating]=useState(()=>Boolean(animate && base && typeof window!=="undefined" &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches));
  const wipe=split!==undefined;
  useLayoutEffect(()=>{
    const ctx=canvas.current.getContext("2d");
    ctx.imageSmoothingEnabled=false;
    function paint(progress) {
      ctx.fillStyle="#000";ctx.fillRect(0,0,side,side);
      if(base && wipe) drawPlane(ctx,base,view);
      ctx.save();
      if(wipe){ctx.beginPath();ctx.rect(side*split/100,0,side,side);ctx.clip();}
      drawPlane(ctx,traceFrame(plane,progress),view);
      ctx.restore();
      if(wipe) line(ctx,{x:side*split/100,y:0},{x:side*split/100,y:side});
      drawRuler(ctx,view,pair,language);
    }
    if(!animating){paint(1);return;}
    const start=performance.now();
    let frame;
    const draw=now=>{
      const fraction=Math.max(0,Math.min(1,(now-start)/430));
      paint(fraction);
      if(fraction<1) frame=requestAnimationFrame(draw);
      else setAnimating(false);
    };
    draw(start);
    return ()=>cancelAnimationFrame(frame);
  },[plane,base,view,pair,language,split,wipe,animating]);

  function position(event) {
    return imagePoint(view,canvas.current.getBoundingClientRect(),event.clientX,event.clientY);
  }
  function start(e) {
    if(!e.isPrimary||e.button!==0)return;
    const p=position(e);
    setAnimating(false);setKeyPoint(null);
    const handle=wipe && !ruler && (e.target.closest(".ws-grip") || view.zoom===1);
    drag.current={id:e.pointerId,handle,view,x:e.clientX,y:e.clientY,origin:pair.length===1?pair[0]:p};
    e.currentTarget.setPointerCapture(e.pointerId);
    if(ruler) setPair(pair.length===1?[pair[0],p]:[p]);
    if(handle) changeDivider(e);
    inspect?.(p);
  }
  function changeDivider(e) {
    const rect=canvas.current.getBoundingClientRect();
    onSplit(Math.round(Math.max(0,Math.min(100,(e.clientX-rect.left)/rect.width*100))));
  }
  function move(e) {
    const d=drag.current;
    if(!e.isPrimary)return;
    if(keyPoint)setKeyPoint(null);
    if(d && d.id===e.pointerId) {
      if(d.handle) changeDivider(e);
      else if(ruler) {
        const p=position(e);
        if(p.x!==d.origin.x||p.y!==d.origin.y||pair.length===2)setPair([d.origin,p]);
      } else if(view.zoom>1) pan(moveView(d.view,e.clientX-d.x,e.clientY-d.y,canvas.current.getBoundingClientRect().width));
    }
    inspect?.(position(e));
  }
  function arrows(e) {
    const current=keyPoint || point || {x:clampPixel(view.x),y:clampPixel(view.y)};
    if(ruler && (e.key==="Enter" || e.key===" ")){
      e.preventDefault();setPair(pair.length===1?[pair[0],current]:[current]);return;
    }
    const p=stepPixel(current,e.key,e.shiftKey?10:1);
    if(!p)return;
    e.preventDefault();
    if(ruler || inspect) {
      setKeyPoint(p);
      inspect?.(p);
      const screen=project(view,p,side);
      if([screen.x,screen.y].some(n=>n<0||n>=side))pan(moveView(view,view.x-p.x-.5,view.y-p.y-.5,size/view.zoom));
    } else pan(moveView(view,(current.x-p.x)*36,(current.y-p.y)*36,side));
  }
  const cursor=(ruler?keyPoint:point);
  const screen=cursor && project(view,cursor,100);
  const hint=t(ruler?"Use arrows to position the ruler and Enter to mark each endpoint.":inspect?"Move the magnifier with the arrow keys.":"Zoom in, then drag to pan.");
  return <div className="ws-tile" data-ruler={ruler} data-pan={view.zoom>1} data-wipe={wipe}
    onPointerDown={start} onPointerMove={move} onPointerUp={()=>{drag.current=null;}}
    onLostPointerCapture={()=>{drag.current=null;}} onPointerCancel={()=>{drag.current=null;}}>
    <canvas ref={canvas} width={side} height={side} data-frame="" data-label={label}
      data-animating={animating} tabIndex={0} role="application" aria-label={label+" · "+hint}
      onKeyDown={arrows} onFocus={()=>{if(point)inspect?.(point);}} onBlur={()=>setKeyPoint(null)}/>
    {screen && <i className="ws-cross" style={{left:screen.x+"%",top:screen.y+"%"}}/>}
    {wipe && <>
      <span className="ws-grip" aria-hidden="true" style={{left:"clamp(17px, "+split+"%, 100% - 17px)"}}>
        <ChevronsLeftRight size={20}/></span>
      <input className="sr-only" type="range" min="0" max="100" value={split} onChange={e=>onSplit(+e.target.value)}
        aria-label={t("Move the comparison divider")} aria-valuetext={percent(split/100)}/>
    </>}
  </div>;
}
