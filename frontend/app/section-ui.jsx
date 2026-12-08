import { motion } from "framer-motion";
import { Activity, Braces, ChartColumn, FileChartColumn, FlaskConical, Network } from "lucide-react";
import { useLanguage } from "./language";

const glyphs = { evaluation:Activity, data:ChartColumn, architectures:Network, rationale:FlaskConical, code:Braces, report:FileChartColumn };

export function SectionHeading({ title, description, children }) {
  const { t } = useLanguage();
  return <header className="section-heading"><div><h1>{t(title)}</h1>
    {description && <p>{t(description)}</p>}</div>{children}</header>;
}

export function SectionNav({ sections, active }) {
  const { t } = useLanguage();
  return <nav className="section-nav" aria-label={t("Main navigation")}><div>
    {sections.map(([id,label]) => {
      const Glyph = glyphs[id];
      return <a key={id} href={"#"+id} aria-current={active === id ? "page" : undefined}>
        <Glyph size={16} strokeWidth={1.8}/><span>{t(label)}</span>
        {active === id && <motion.i className="tab-indicator" layoutId="study-active-tab"
          transition={{type:"spring",stiffness:470,damping:39}}/>}
      </a>;
    })}
  </div></nav>;
}
