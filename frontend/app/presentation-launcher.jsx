"use client";

import {lazy,Suspense,useEffect,useRef,useState} from "react";
import {createPortal} from "react-dom";
import {Presentation, X} from "lucide-react";
import {useLanguage} from "./language";

const Deck=lazy(()=>import("./presentation"));

export function PresentationLauncher(props) {
  const {t}=useLanguage();
  const [open,setOpen]=useState(false);
  const dialog=useRef(null), trigger=useRef(null), native=useRef(false);
  function launch(){
    setOpen(true);
    // The modal also fills the viewport where native fullscreen is denied.
    if(document.fullscreenEnabled && !document.fullscreenElement) {
      document.documentElement.requestFullscreen().then(()=>{
        native.current=true;
        if(!dialog.current && document.fullscreenElement)document.exitFullscreen().catch(()=>{});
      }).catch(()=>{});
    }
  }
  useEffect(()=>{
    if(!open)return;
    const panel=dialog.current;
    panel.showModal();
    const changed=()=>{
      if(!document.fullscreenElement)setOpen(false);
    };
    document.addEventListener("fullscreenchange",changed);
    return ()=>{
      document.removeEventListener("fullscreenchange",changed);
      panel.close();
      if(native.current && document.fullscreenElement===document.documentElement)
        document.exitFullscreen().catch(()=>{});
      native.current=false;
      trigger.current?.focus({preventScroll:true});
    };
  },[open]);
  return <>
    <button type="button" className="pd-launch" ref={trigger} aria-haspopup="dialog" onClick={launch}>
      <Presentation size={17}/>{t("Presentation")}
    </button>
    {open && createPortal(<dialog ref={dialog} className="pd" aria-label={t("Presentation")}
      onCancel={e=>{e.preventDefault();setOpen(false);}}>
      <Suspense fallback={<div className="pd-wait"><span>{t("Research/educational prototype. Not a medical device. Not for diagnosis.")}</span>
        <button type="button" onClick={()=>setOpen(false)}><X/>{t("Exit")}</button></div>}>
        <Deck {...props} exit={()=>setOpen(false)}/>
      </Suspense>
    </dialog>,document.body)}
  </>;
}
