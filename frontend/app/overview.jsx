import { motion } from "framer-motion";
import { ArrowUpRight, BrainCircuit, Crosshair, Database, Layers3, Lightbulb, ScanLine, TrendingUp, UsersRound } from "lucide-react";
import { MODELS } from "../lib/study.mjs";
import { seedStatus, studyHighlights } from "../lib/visuals.mjs";
import { exampleImage, IS_PUBLICATION } from "../lib/publication.mjs";
import { useLanguage } from "./language";
import { useStudyArtifact } from "./study-ui";

export function CohortSwitch({ report, dataset, changeDataset }) {
  const { t, integer } = useLanguage();
  const seeds = seedStatus(report);
  const seedLabel = seeds?.ids ? t(seeds.ids.length === 1 ? "Seed" : "Seeds") : t("Seeds per model");
  const seedValue = seeds?.ids ? seeds.ids.join(", ") : !seeds ? "—" :
    seeds.min === seeds.max ? integer.format(seeds.min) : seeds.min+"–"+seeds.max;
  return <div className="cohort-switch"><Database size={14} aria-hidden="true"/>
    <label><span className="sr-only">{t("Study data")}</span>
      <select value={dataset} onChange={(e)=>changeDataset(e.target.value)}>
        <option value="real">{t("TCGA–LGG cohort")}</option><option value="synthetic">{t("Synthetic fixture")}</option>
      </select></label><span className="seed-status" title={seedLabel+" "+seedValue}>
      <span className="seed-full">{seedLabel}</span><span className="seed-short">{seeds?.ids ? "seed" : "n"}</span> {seedValue}</span></div>;
}

function ArchivePreview({ dataset, model, refreshKey, openArchive }) {
  const { t, integer } = useLanguage();
  const query = new URLSearchParams({ dataset, model, protocol:"C", position:"0" });
  const resource = useStudyArtifact("/study/example?"+query, dataset, refreshKey);
  const sample = resource.data?.sample;
  if (!sample) return null;
  return <a className="hero-film" href="#case-gallery" onClick={openArchive}>
    <div className="hero-film-image"><img src={exampleImage(sample.images.original)} alt={t(dataset === "real" ? "Original FLAIR" : "Original channel")}/></div>
    <div className="film-info"><span className="film-tag"><ScanLine size={14}/>{t("Held-out slice")}</span>
      <strong>{dataset === "real" ? "FLAIR" : t("Original channel")}</strong>
      <span>{t("Site")} {sample.site} · {t("Slice")} {integer.format(sample.slice)}</span>
      <span className="film-link">{t(IS_PUBLICATION ? "Published fold examples" : "Local fold archive")} <ArrowUpRight size={13}/></span></div>
  </a>;
}

export function StudyHero({ report, index, dataset, model, refreshKey, archive, openArchive }) {
  const { t, integer, score, signed } = useLanguage();
  const { best, leakage, takeaway } = studyHighlights(report);
  const count = (n) => Number.isFinite(n) ? integer.format(n) : "—";
  const names = (entry) => entry?.models.map((m)=>MODELS[m]).join(" / ");
  const cards = [
    { title:"Patients", value:count(index?.n_patients), note:index?.sites?.length ? t("Across {count} sites",{count:integer.format(index.sites.length)}) : t("Study data"), icon:UsersRound, tone:"blue" },
    { title:"2D slices", value:count(index?.n_slices), note:t(dataset === "real" ? "MRI slices" : "Synthetic slices"), icon:Layers3, tone:"indigo" },
    { title:"Best cross-site Dice", value:score(best?.value), note:"C · "+(names(best) || t("Pending")), icon:Crosshair, tone:"teal" },
    { title:"Max leakage inflation", value:signed(leakage?.value), note:"A − B · "+(names(leakage) || t("Pending")), icon:TrendingUp, tone:"rose" },
  ];
  return <div className="evaluation-lead">
    <section className="evaluation-hero" aria-labelledby="study-title"><div className="lead-copy">
      <p className="kicker"><BrainCircuit size={15}/>{t("MRI segmentation study")}</p>
      <h1 id="study-title" aria-label={t("Evaluation optimism")+" "+t("in brain MRI")}>{t("Evaluation optimism")} <em>{t("in brain MRI")}</em></h1>
      <div className="takeaway"><Lightbulb size={18}/><p>{t(takeaway)}</p></div>
      <a className="mobile-workspace" href="#workspace"><ScanLine size={15}/>{t("Workspace")} <ArrowUpRight size={13}/></a>
    </div>{archive && <ArchivePreview dataset={dataset} model={model} refreshKey={refreshKey} openArchive={openArchive}/>}</section>
    <motion.div className="kpi-grid" initial="enter" animate="ready" variants={{ready:{transition:{staggerChildren:0.045}}}}>
      {cards.map(({title,value,note,icon:Glyph,tone})=><motion.article key={title} className={"kpi-card "+tone}
        variants={{enter:{y:7,opacity:0.65},ready:{y:0,opacity:1,transition:{duration:0.22}}}}>
        <header><span>{t(title)}</span><i className={"instrument-icon "+tone}><Glyph size={18}/></i></header>
        <strong>{value}</strong><small>{note}</small>
      </motion.article>)}</motion.div>
  </div>;
}
