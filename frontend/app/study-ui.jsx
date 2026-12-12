"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { getStudyArtifact } from "../lib/api.mjs";
import { IS_PUBLICATION, publishedStudy } from "../lib/publication.mjs";
import { MODELS } from "../lib/study.mjs";
import { useLanguage } from "./language";

const DashboardRecords = createContext(null);

export function DashboardRecordsProvider({ records, children }) {
  return <DashboardRecords.Provider value={records}>{children}</DashboardRecords.Provider>;
}

export function useDashboardRecords() {
  return useContext(DashboardRecords);
}

export function useStudyArtifact(path, dataset, refreshKey, enabled = true) {
  const key = `${path}/${refreshKey}`;
  const [resource, setResource] = useState(null);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const load = IS_PUBLICATION ? publishedStudy : getStudyArtifact;
    load(path, dataset, controller.signal).then((data) => {
      if (!controller.signal.aborted) setResource({ key, data });
    }).catch((error) => {
      if (!controller.signal.aborted) setResource({ key, error: error.message });
    });
    return () => controller.abort();
  }, [key, path, dataset, enabled]);
  if (!enabled) return {};
  return resource?.key === key ? resource : { loading: true };
}

export function ModelLabel({ name }) {
  return <span className="model-label"><i className="model-mark" data-model={name}/>{MODELS[name] || name}</span>;
}

export function ProtocolLabel({ name }) {
  return <span className="protocol-label" data-protocol={name}>{name}</span>;
}

export function Pending({ children, loading }) {
  const { t } = useLanguage();
  return <div className="pending-state" role="status"><i aria-hidden="true"/><span>
    {loading ? t("Reading study artifacts…") : children}
  </span></div>;
}
