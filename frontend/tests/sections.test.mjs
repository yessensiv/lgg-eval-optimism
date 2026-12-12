import assert from "node:assert/strict";
import { resolveObjectURL } from "node:buffer";
import { register } from "node:module";
import test from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SECTIONS, sectionFromHash } from "../lib/sections.mjs";
import { fixtureReport } from "./report-fixture.mjs";

register("./jsx-loader.mjs",import.meta.url);
const {LanguageProvider, LanguageSelect} = await import("../app/language.jsx");
const {IndexShell} = await import("../app/index-shell.jsx");
const {DataSection} = await import("../app/data-section.jsx");
const {ArchitectureSection,RationaleSection} = await import("../app/model-sections.jsx");
const {ReportActions, ReportSection} = await import("../app/report-section.jsx");
const {CodeExplorer} = await import("../app/code-explorer.jsx");
const {Staircase} = await import("../app/staircase.jsx");
const { ScanFrames } = await import("../app/upload-workspace.jsx");
const { Overview } = await import("../app/overview.jsx");
const { overviewData } = await import("../lib/overview-data.mjs");
const render=(component,props,language="en")=> renderToStaticMarkup(h(LanguageProvider,{initialLanguage:language},h(component,props)));

test("all six sections are linkable, localized, and legacy anchors open evaluation",()=>{
  const nav=render(IndexShell,{section:"code",selection:{source:"auto",dataset:"real"}},"kk");
  for(const [id,anchor] of SECTIONS) { assert.match(nav,new RegExp('href="#'+anchor+'"')); assert.equal(sectionFromHash("#"+anchor),id); }
  assert.equal(sectionFromHash("#evaluation"),"evaluation");
  assert.equal(sectionFromHash("#code?file=ml/splits.py"),"code");
  assert.equal(sectionFromHash("#workspace"),"evaluation");
  assert.match(nav,/МРТ деректері/); assert.match(nav,/aria-current="page"/);
});
test("research sections and print preview render the opened report",()=>{
  const report=fixtureReport();
  assert.match(render(Staircase,{report,model:"unet"}),/0\.750/);
  const eda=render(DataSection,{report,index:report.index});
  assert.match(eda,/Distribution by TSS/); assert.match(eda,/low n/);
  assert.match(eda,/Horizontal flip/); assert.match(eda,/Hold out one TSS/);
  assert.match(render(ArchitectureSection,{report}),/22,896,417/);
  for (const component of [RationaleSection, ArchitectureSection, ReportSection]) {
    const scoped = render(component, {report, source:"draft"});
    assert.match(scoped,/A − B/);
    assert.match(scoped,/\+20\.00/);
    assert.match(scoped,/Draft · seed 14 only/);
    assert.doesNotMatch(scoped,/Δ \(A − C\)/);
  }
  assert.match(render(CodeExplorer,{file:"ml/splits.py",onFile:()=>{}}),/Copy code/);
  const print=render(ReportSection,{report});
  for(const s of ["Executive summary","Bootstrap CI","Holm p","Metrics CSV","0.750","aaaaaaa"]) assert.ok(print.includes(s),s);
  assert.match(render(ReportSection,{report:null}),/Choose a report/);
});

test("the export buttons download the opened report as three named files and invoke browser print", async (t) => {
  const report = fixtureReport();
  const downloads = new Map();
  const print = t.mock.fn();
  globalThis.window = { print };
  globalThis.document = {
    body: { append() {} },
    createElement(tag) {
      assert.equal(tag, "a");
      return {
        click() { downloads.set(this.download, resolveObjectURL(this.href)); },
        remove() {},
      };
    },
  };
  t.after(() => { delete globalThis.window; delete globalThis.document; });
  const actions = ReportActions({ report, language: "en", t: (label) => label });
  for (const button of actions.props.children) button.props.onClick();
  assert.equal(print.mock.callCount(), 1);
  const markdown = downloads.get("lgg-real-report.md");
  assert.match(markdown.type, /^text\/markdown/);
  assert.match(await markdown.text(), /0\.750/);
  for (const key of ["metrics", "contrasts"]) {
    const csv = downloads.get("lgg-real-" + key + ".csv");
    assert.match(csv.type, /^text\/csv/);
    assert.equal((await csv.text()).trimEnd().split("\r\n").length, report[key].length + 1);
  }
});

test("the localized overview and three MRI panels retain separate image sources", () => {
  const r = fixtureReport();
  const hero = render(Overview,{report:r,view:overviewData(r,"draft","unet")},"ru");
  assert.match(hero,/Парное сравнение/);
  assert.match(hero,/Шкала протоколов/);
  assert.match(hero,/href="#workspace"[^]*Сегментация МРТ/);
  const switcher = render(LanguageSelect,{},"kk");
  assert.match(switcher,/aria-pressed="true"[^>]*>KZ/);
  const frames = render(ScanFrames,{view:"compare",original:"/original.png",
    images:{mask:"/mask.png",overlay:"/overlay.png"},opacity:40,model:"unet",onFocusView:()=>{}});
  assert.equal((frames.match(/<figure /g)||[]).length,3);
  for(const url of ["/original.png","/mask.png","/overlay.png"]) assert.ok(frames.includes(url));
  assert.match(frames,/opacity:0.4/);
  const pending = render(ScanFrames,{view:"compare",model:"unet"});
  assert.match(pending,/Awaiting segmentation/);
  assert.doesNotMatch(pending,/<img /);
});
