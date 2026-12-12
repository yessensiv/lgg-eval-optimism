"use client";

import { useEffect, useRef, useState } from "react";
import { PAGES_BASE } from "../lib/publication.mjs";
import { useLanguage } from "./language";
import { unpackSurface } from "./volume.mjs";

const base = PAGES_BASE + "/atlas/";
const initial = () => ({yaw:-.48,pitch:.49});
const bound = value => Math.max(-1.45, Math.min(1.45,value));
const sequence = [31,35,39,43,47,51,55];

export function AxialView() {
  const {t} = useLanguage();
  const [index,select] = useState(3);
  const caption = t("Slice {number}",{number:sequence[index]});
  return <div className="axial-view">
    <div className="axial-series" aria-hidden="true">
      {sequence.map((n,i)=><img alt="" key={n} width="236" height="246" src={base+"axial-"+n+".webp"}
        style={{"--offset":i-index,"--layer":Math.abs(i-index),zIndex:10-Math.abs(i-index)}}/>)}
    </div>
    <label><span>{t("Axial MRI")}</span>
      <input type="range" aria-label={t("MRI slice")} aria-valuetext={caption} min={0} max={sequence.length-1}
        value={index} onChange={e=>select(e.target.valueAsNumber)}/>
      <output>{caption}</output>
    </label>
  </div>;
}

export function Atlas() {
  const {t} = useLanguage();
  const description = t("Schematic illustration, not patient anatomy; slice spacing unknown");
  const surface = useRef(null);
  const drag = useRef(null);
  const pose = useRef(initial());
  const motion = useRef(null);
  const [automatic,setAutomatic] = useState(false);
  const [status,setStatus] = useState("poster");
  const playing = automatic;
  useEffect(()=>{
    const preference = matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setAutomatic(!preference.matches);
    sync();
    preference.addEventListener("change",sync);
    return () => preference.removeEventListener("change",sync);
  },[]);
  useEffect(()=>{
    const canvas = surface.current;
    const abort = new AbortController();
    let engine, frame, visible=false, last=0, phase=0;
    const current=initial();
    function refresh() {
      if (!frame && visible && engine && !document.hidden) frame=requestAnimationFrame(paint);
    }
    function paint(now) {
      frame=0;
      if (!visible || !engine) return;
      const dt = Math.min(60, now-last);
      if (dt<24) { refresh(); return; }
      last=now;
      const target=pose.current;
      if (motion.current.playing) {
        phase+=dt*.00032;
        target.yaw+=dt*.00013;
        target.pitch+=Math.cos(phase)*dt*.000046;
        target.pitch=bound(target.pitch);
      }
      const ease=1-Math.exp(-dt/65);
      current.yaw+=(target.yaw-current.yaw)*ease;
      current.pitch+=(target.pitch-current.pitch)*ease;
      engine.draw(current.yaw,current.pitch);
      if (motion.current.playing || Math.abs(current.yaw-target.yaw)+Math.abs(current.pitch-target.pitch)>.0003) refresh();
    }
    motion.current={refresh,playing:false};
    const observer=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting; refresh();});
    observer.observe(canvas);
    document.addEventListener("visibilitychange",refresh);
    async function mount(){
      const [response, { renderer }] = await Promise.all([
        fetch(base+"brain.bin",{signal:abort.signal}), import("./brain-renderer.mjs"),
      ]);
      if (!response.ok) throw Error("Surface unavailable");
      const bytes=new Uint8Array(await response.arrayBuffer());
      if(abort.signal.aborted) return;
      canvas.width=window.innerWidth<650?640:960;
      canvas.height=canvas.width*.75;
      engine=renderer(canvas,unpackSurface(bytes));
      engine.draw(current.yaw,current.pitch);
      setStatus("ready");
      refresh();
    }
    mount().catch(()=>{if(!abort.signal.aborted)setStatus("static");});
    return ()=>{abort.abort(); observer.disconnect(); cancelAnimationFrame(frame); engine?.dispose();
      document.removeEventListener("visibilitychange",refresh);};
  },[]);
  useEffect(()=>{motion.current.playing=playing; motion.current.refresh();},[playing]);
  function reset() {
    const turns = Math.round((pose.current.yaw - initial().yaw) / (2 * Math.PI));
    pose.current = initial();
    rotate(-turns * 2 * Math.PI, 0);
  }
  function rotate(dx,dy) {
    setAutomatic(false);
    pose.current.yaw-=dx;
    pose.current.pitch=bound(pose.current.pitch+dy);
    motion.current.refresh();
  }
  const ready=status==="ready";
  return <figure className="specimen" aria-label={description}>
    <div className="volume">
      {!ready && <img className="poster" src={base+"surface.webp"} alt=""/>}
      <canvas ref={surface} tabIndex={ready?0:-1} role="img" aria-label={description+" · "+t("Rotate with the arrow keys")}
        onPointerDown={e=>{
          if (!ready || !e.isPrimary) return;
          drag.current={x:e.clientX,y:e.clientY};
          e.currentTarget.setPointerCapture(e.pointerId);
          setAutomatic(false);
        }}
        onPointerMove={e=>{
          if (!drag.current || !e.isPrimary) return;
          rotate((e.clientX-drag.current.x)*.009,(e.clientY-drag.current.y)*.009);
          drag.current={x:e.clientX,y:e.clientY};
        }}
        onLostPointerCapture={()=>{drag.current=null;}}
        onKeyDown={e=>{
          const delta={ArrowLeft:[-.16,0],ArrowRight:[.16,0],ArrowUp:[0,-.16],ArrowDown:[0,.16]}[e.key];
          if (delta) {e.preventDefault();rotate(...delta);}
        }}/>
    </div>
    <figcaption>
      <div className="sample-id">{description}</div>
      <div className="sample-controls">
        {ready && <>
          <button className="motion-btn" title={t(playing?"Pause motion":"Start motion")} aria-label={t(playing?"Pause motion":"Start motion")} onClick={()=>setAutomatic(!automatic)}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d={playing?"M3 2h3v12H3zm7 0h3v12h-3z":"M3 1l11 7-11 7z"}/></svg>
          </button>
          <button className="motion-btn" title={t("Reset view")} aria-label={t("Reset view")} onClick={reset}>
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M3 4v6h6M3.5 10a8.5 8.5 0 1 1 1 7"/></svg>
          </button>
        </>}
      </div>
      {ready && <span className="drag-note"><svg width="28" height="20" viewBox="0 0 28 20" fill="none" stroke="currentColor" aria-hidden="true"><path d="M11 15c-5-.4-9-2-9-5 0-6 24-6 24 0 0 2-3 4-9 5m3-3-3 3 3 3"/></svg>{t("Drag to rotate")}</span>}
    </figcaption>
  </figure>;
}
