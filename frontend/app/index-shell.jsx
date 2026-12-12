"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { ScanLine, ArrowUpRight } from "lucide-react";
import { LanguageSelect, useLanguage } from "./language";
import { ReportControls } from "./report-source";

import { SECTIONS as sections } from "../lib/sections.mjs";
const sourceLabels = { draft: "Draft", final: "Final report", published: "Published report", uploaded: "Opened report" };
const disclaimer = "Research/educational prototype. Not a medical device. Not for diagnosis.";
const twoDigits = (n) => String(n).padStart(2, "0");

function StudyMark() {
  return <svg viewBox="0 0 36 36" width="36" height="36" fill="none" aria-hidden="true">
    {Array.from({length:7},(_,i)=><ellipse key={i} cx="18" cy="18" rx="16" ry="7.2"
      transform={"rotate("+i*22+" 18 18)"} stroke="currentColor" strokeWidth="1.4"/>)}
  </svg>;
}

function Wordmark() {
  return <a className="ix-brand" href="#overview" aria-label="LGG Evaluation Study">
    <StudyMark/><span><strong>LGG</strong><span>Evaluation Study</span></span>
  </a>;
}

function Navigation({ activeIndex, onNavigate }) {
  const { t } = useLanguage();
  return <nav aria-label={t("Main navigation")} className="ix-nav">
    <ol>{sections.map(([key, anchor, label], index) => <li key={key}>
      <a href={"#" + anchor} aria-current={index === activeIndex ? "page" : undefined} onClick={onNavigate}>
        <span className="ix-ordinal" aria-hidden="true">{twoDigits(index + 1)}</span><span>{t(label)}</span>

      </a>
    </li>)}</ol>
  </nav>;
}

function subscribeTheme(listener) {
  function sync(event) {
    if (event.key === "lgg-theme" || event.key === null) {
      document.documentElement.dataset.theme = event.newValue === "light" ? "light" : "dark";
      listener();
    }
  }
  window.addEventListener("lgg-theme", listener);
  window.addEventListener("storage", sync);
  return () => {
    window.removeEventListener("lgg-theme", listener);
    window.removeEventListener("storage", sync);
  };
}

function ThemeSelect() {
  const { t } = useLanguage();
  const theme = useSyncExternalStore(subscribeTheme,
    () => document.documentElement.dataset.theme === "light" ? "light" : "dark", () => "dark");
  function choose(value) {
    document.documentElement.dataset.theme = value;
    try { localStorage.setItem("lgg-theme", value); } catch { /* The document still adopts the selected theme. */ }
    window.dispatchEvent(new Event("lgg-theme"));
  }
  return <div className="ix-palette" role="group" aria-label={t("Theme")}>
    {["dark", "light"].map((value) => <button type="button" key={value} title={t(value === "light" ? "Light" : "Dark")} onClick={() => choose(value)} aria-pressed={value === theme}>
      <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
        {value === "dark" ? <path d="M13.7 9.5A6 6 0 0 1 6.55 2.35a5.85 5.85 0 1 0 7.15 7.15Z"/> :
          <><circle cx="8" cy="8" r="2.7"/><path d="M8 1v2m0 10v2M1 8h2m10 0h2M3.05 3.05l1.4 1.4m7.1 7.1 1.4 1.4m0-9.9-1.4 1.4m-7.1 7.1-1.4 1.4"/></>}
      </svg><span className="sr-only">{t(value === "light" ? "Light" : "Dark")}</span>
    </button>)}
  </div>;
}

function ReportContext({ selection, scopeLabel, refresh, apiFallback, busy }) {
  const { t } = useLanguage();
  // Native <details> can acquire an open attribute before hydration.
  // Only React should change the report panel and its disclosure state.
  const menu = useRef(null);
  const trigger = useRef(null);
  const panelId = useId();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    function closeOutside(event) {
      if (!menu.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("focusin", closeOutside);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("focusin", closeOutside);
    };
  }, []);
  function dismiss(event) {
    if (event.key !== "Escape" || !open) return;
    event.preventDefault();
    setOpen(false);
    trigger.current.focus();
  }
  const active = sourceLabels[selection.activeSource] || (selection.error ? "Could not read selected report" :
    apiFallback ? "Study API" : busy ? "Loading report" : "Report pending");
  return <div className="ix-context">
    <div className="ix-source" ref={menu} onKeyDown={dismiss}>
      <button type="button" ref={trigger} aria-controls={panelId} aria-expanded={open}
        onClick={() => setOpen(value => !value)} title={t("Report source") + " · " + t(active)}>
        <span className="ix-caption">{t("Report source")}</span>
        <span className="ix-source-value"><span>{t(active)}
          {scopeLabel && <span className="ix-scope"><span aria-hidden="true"> · </span>{scopeLabel}</span>}
        </span>
          <svg aria-hidden="true" viewBox="0 0 12 12" width="12" height="12"><path d="m2 4 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.2"/></svg>
        </span>
      </button>
      <div id={panelId} hidden={!open} className="ix-source-form">
        <label className="ix-dataset">{t("Study data")}
          <select value={selection.dataset} onChange={(e) => selection.changeDataset(e.target.value)}>
            <option value="real">{t("TCGA–LGG cohort")}</option><option value="synthetic">{t("Synthetic fixture")}</option>
          </select>
        </label>
        <ReportControls selection={selection} refresh={refresh} apiFallback={apiFallback}/>
      </div>
    </div>
  </div>;
}

function IndexContent({ activeIndex, onNavigate, workspace, ...context }) {
  const { t } = useLanguage();
  return <>
    <Navigation activeIndex={activeIndex} onNavigate={onNavigate}/>
    <div className="ix-settings">
      <ReportContext {...context}/>
      <div className="ix-pref"><span className="ix-caption">{t("Interface language")}</span><LanguageSelect/></div>
      <div className="ix-pref"><span className="ix-caption">{t("Theme")}</span><ThemeSelect/></div>
    </div>
  </>;
}

function Disclaimer({ className = "" }) {
  const { t } = useLanguage();
  return <aside className={"ix-disclaimer " + className} aria-label={t("Research use disclaimer")}>
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
      <circle cx="8" cy="8" r="6.25"/><path d="M8 7v4m0-7v1.3"/>
    </svg>
    <span>{t(disclaimer)}</span>
  </aside>;
}

export function IndexShell({ section, workspace, presentation, selection, scopeLabel, refresh, apiFallback, busy, children }) {
  const { t } = useLanguage();
  const activeIndex = Math.max(0, sections.findIndex(([id]) => id === section));
  const dialog = useRef(null);
  const main = useRef(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const context = { activeIndex, workspace, selection, scopeLabel, refresh, apiFallback, busy };
  const top = useRef(null);
  const mast = useRef(null);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => {
      if (mast.current) mast.current.dataset.scrolled = String(!entry.isIntersecting);
    });
    observer.observe(top.current);
    return () => observer.disconnect();
  }, []);
  function focusContent() { main.current?.focus({ preventScroll:true }); }
  function openSheet() { dialog.current?.showModal(); setSheetOpen(true); }
  function navigateSheet() { dialog.current?.close(); requestAnimationFrame(focusContent); }

  return <div className="study-shell">
    <a className="ix-skip" href="#shell-content" onClick={(e) => { e.preventDefault(); focusContent(); main.current?.scrollIntoView(); }}>{t("Skip to content")}</a>
    <span className="ix-top" aria-hidden="true" ref={top}/>
    <header ref={mast} className="ix-mast">
      <div className="ix-rail" aria-label={t("Study index")}>
        <Wordmark/>
        <div className="ix-shortcuts">
          <a href="#workspace" aria-current={workspace ? "page" : undefined}><ScanLine size={17}/><span>{t("Segmentation")}</span></a>
          <a href="#study-metrics">{t("Results")}</a>
          <a href="#report" aria-current={section==="report"?"page":undefined}>{t("Report & Export")}</a>
        </div>
        {presentation}
        <div className="ix-tools">
          <ReportContext {...context}/>
          <LanguageSelect/>
          <ThemeSelect/>
        </div>
        <button className="ix-menu" type="button" onClick={openSheet} aria-expanded={sheetOpen}
          aria-label={t("Study index")} aria-controls="study-index-sheet" aria-haspopup="dialog">
          <span>{t("Sections")}</span><svg width="20" height="18" viewBox="0 0 20 18" aria-hidden="true" stroke="currentColor" strokeWidth="1.5">
            <path d="M1 6h18M1 12h18"/>
          </svg>
        </button>
      </div>
      <Disclaimer className="ix-notice"/>
    </header>
    <Disclaimer className="ix-print"/>
    <main ref={main} tabIndex={-1} id="shell-content" className="study-content">{children}</main>
    <footer className="ix-foot"><Wordmark/></footer>
    <dialog ref={dialog} id="study-index-sheet" className="ix-sheet" aria-labelledby="ix-sheet-title"
      onClose={() => setSheetOpen(false)} onClick={(e) => {
        if (e.target !== dialog.current) return;
        const bounds = dialog.current.getBoundingClientRect();
        if (e.clientY < bounds.top || e.clientY > bounds.bottom || e.clientX < bounds.left || e.clientX > bounds.right) dialog.current.close();
      }}>
      <header><h2 id="ix-sheet-title">{t("Study index")}</h2>
        <button type="button" aria-label={t("Close index")} onClick={() => dialog.current.close()} autoFocus>
          <svg aria-hidden="true" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor"><path d="m3 3 10 10m0-10L3 13"/></svg>
        </button>
      </header>
      <IndexContent {...context} onNavigate={navigateSheet}/>
      <Disclaimer/>
    </dialog>
  </div>;
}
