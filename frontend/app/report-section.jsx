import { Download, FileChartColumn, FileSpreadsheet, GitCompareArrows, Printer, ShieldCheck } from "lucide-react";
import { SERIES } from "../lib/visuals.mjs";
import { csvExport, downloadText, markdownExport, reportDocument } from "../lib/report-export.mjs";
import { useLanguage } from "./language";
import { SectionHeading } from "./section-ui";
import { Pending } from "./study-ui";

function DataTable({ title, table }) {
  const { t } = useLanguage();
  return <section className="report-block"><h2>{t(title)}</h2>
    {table.rows.length ? <div className="table-scroll"><table><thead><tr>{table.headers.map((h)=><th key={h}>{h}</th>)}</tr></thead>
      <tbody>{table.rows.map((row,i)=><tr key={i}>{row.map((v,j)=>j===0?<th key={j} scope="row">{v}</th>:<td key={j}>{v}</td>)}</tr>)}</tbody></table></div>
      : <Pending>{t("Report metrics pending")}</Pending>}</section>;
}
export function ReportActions({ report, source, language, t }) {
  const prefix = "lgg-" + report.dataset;
  return <div className="export-actions no-print">
      <button type="button" onClick={()=>downloadText(prefix+"-report.md",markdownExport(report,language,source),"text/markdown;charset=utf-8")}><Download size={16}/>{t("Download Markdown")}</button>
      <button type="button" disabled={!report.metrics.length} onClick={()=>downloadText(prefix+"-metrics.csv",csvExport(report.metrics),"text/csv;charset=utf-8")}><FileSpreadsheet size={16}/>{t("Metrics CSV")}</button>
      <button type="button" disabled={!report.contrasts.length} onClick={()=>downloadText(prefix+"-contrasts.csv",csvExport(report.contrasts),"text/csv;charset=utf-8")}><GitCompareArrows size={16}/>{t("Contrasts CSV")}</button>
      <button type="button" onClick={()=>window.print()}><Printer size={16}/>{t("Print / Save as PDF")}</button>
    </div>;
}

export function ReportSection({ report, source }) {
  const { t, language } = useLanguage();
  const doc = report && reportDocument(report, language, source);
  return <section className="print-report"><SectionHeading title="Report & Export" description="Review the active report and export its results."/>
    {doc ? <><ReportActions report={report} source={source} language={language} t={t}/>
    <article className="report-paper"><header><p className="kicker"><FileChartColumn size={17}/> LGG Evaluation Study</p><h2>{doc.title}</h2>
      <dl className="report-facts">{doc.metadata.map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></header>
      <section className="report-block"><h2>{t("Executive summary")}</h2><p>{t("Paired A − B compares slice and patient splits in Dice points. Tables below use the original Dice scale.")}</p>
        <ul className="executive-findings">{doc.summary.map((s,i)=><li key={s} style={{"--series":SERIES[report.models[i]]}}>{s}</li>)}</ul></section>
      <DataTable title="Patient-level metrics" table={doc.metrics}/><DataTable title="Paired contrasts" table={doc.contrasts}/>
      <section className="report-block"><h2 className="verification-title"><ShieldCheck size={21}/> {t("Cohort verification")}</h2>
        {doc.verification.length ? <dl className="verification-facts">{doc.verification.map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl> :
          <Pending>{t("Verification status will appear with the cohort evaluation report.")}</Pending>}
        {doc.scope.map((s)=><p key={s}>{s}</p>)}</section>
      <footer className="report-footnote">{doc.disclaimer}</footer></article></> :
      <div className="figure-card editorial-card"><Pending>{t("Choose a report to preview and export.")}</Pending></div>}
  </section>;
}
