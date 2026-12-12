import { useLanguage } from "./language";

export function SectionHeading({ title, description, children }) {
  const { t } = useLanguage();
  return <header className="section-heading"><div><h1>{t(title)}</h1>
    {description && <p>{t(description)}</p>}</div>{children}</header>;
}
