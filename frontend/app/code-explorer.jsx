import { useEffect, useState } from "react";
import { Braces, Check, Copy, ExternalLink, FileCode2, FileText } from "lucide-react";
import { REPOSITORY, SOURCE_FILES } from "../lib/source-catalog.mjs";
import { sourceUrl } from "../lib/publication.mjs";
import { useLanguage } from "./language";
import { SectionHeading } from "./section-ui";
import { Pending } from "./study-ui";

async function copySource(content) {
  try {
    await navigator.clipboard.writeText(content);
    return true;
  } catch {
    const previousFocus = document.activeElement;
    const field = document.createElement("textarea");
    field.value = content;
    field.readOnly = true;
    field.style.cssText = "position:fixed;left:-100vw;top:0";
    document.body.append(field);
    try {
      field.select();
      return document.execCommand("copy");
    } finally {
      field.remove();
      previousFocus?.focus();
    }
  }
}

function tokenized(line) {
  const pattern = /(#.*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b(?:def|class|import|from|return|for|if|else|elif|in|with|as|assert|and|or|raise|True|False|None|not|try|except)\b|\b\d+(?:\.\d+)?\b)/g;
  return line.split(pattern).map((part,i) => i%2 ? <span key={i} className={"syntax-" +
    (part.startsWith("#")?"comment":/^["']/.test(part)?"string":/^\d/.test(part)?"number":"keyword")}>{part}</span> : part);
}

export function CodeExplorer({ file, onFile }) {
  const { t } = useLanguage();
  const [data,setData] = useState(null);
  const [copied,setCopied] = useState(null);
  useEffect(()=>{
    const controller = new AbortController();
    fetch(sourceUrl(file), { signal:controller.signal, cache:"no-cache" })
      .then(async r=>{if (!r.ok) throw new Error(); return r.json();})
      .then(r=>{if (!controller.signal.aborted) setData({key:file,...r});})
      .catch(()=>{if (!controller.signal.aborted) setData({key:file,error:true});});
    return ()=>controller.abort();
  },[file]);
  const current=data?.key===file ? data : null;
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(null), 2400);
    return () => clearTimeout(timer);
  }, [copied]);
  async function copy() {
    try { setCopied({file,ok:await copySource(current.content)}); }
    catch { setCopied({file,ok:false}); }
  }
  return <section><SectionHeading title="Code Explorer" description="Read the implementation behind the figures and verification records.">
    <a href={REPOSITORY} target="_blank" rel="noreferrer" className="action-link">GitHub <ExternalLink size={14}/></a></SectionHeading>
    <section className="code-card"><header className="ide-heading"><span><Braces size={19}/>lgg-eval-optimism</span>
      <span className="ide-mode">{t("Read-only")}</span></header>
      <nav className="file-tabs" aria-label={t("Repository file")}>{SOURCE_FILES.map((path)=>{
        const Glyph = path.endsWith(".py") ? FileCode2 : FileText;
        return <button type="button" key={path} title={path} aria-pressed={file===path}
          onClick={()=>{setCopied(null);onFile(path);}}><Glyph size={14}/>{path.split("/").at(-1)}</button>;
      })}</nav>
      <div className="code-controls"><code>{file}</code><button type="button" onClick={copy} disabled={!current?.content}
        data-copied={copied?.file===file && copied.ok}>
        {copied?.file===file && copied.ok ? <Check size={15}/> : <Copy size={15}/>}
        {t(copied?.file===file && copied.ok ? "Copied!" : "Copy code")}</button>
        <span className="sr-only" role="status">{copied?.file===file && t(copied.ok ? "Copied!" : "Copy unavailable")}</span>
      </div>
      {current?.content ? <pre tabIndex={0} aria-label={file} className="source-code"><code>{current.content.replace(/\r\n/g,"\n").replace(/\n$/,"").split("\n").map((line,i)=>
        <span className="source-line" key={i}><span className="line-number" aria-hidden="true">{i+1}</span>
          <span>{file.endsWith(".py") ? tokenized(line) : line.startsWith("#") ? <b className="syntax-keyword">{line}</b> : line}</span>{"\n"}</span>)}</code></pre>
        : <Pending loading={!current}>{t("Source file unavailable in this checkout.")}</Pending>}
    </section></section>;
}
