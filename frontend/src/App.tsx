import { useEffect, useState } from "react";
import { api, type Health } from "./api";
import { ProjectPicker } from "./components/ProjectPicker";
import { StudyView } from "./components/StudyView";

/** Two screens: pick/upload a deck, then study it. The deck id lives in the URL hash. */
export function App() {
  const [projectId, setProjectId] = useState<string | null>(() => location.hash.slice(1) || null);
  const [health, setHealth] = useState<Health | null>(null);

  useEffect(() => {
    api.health().then(setHealth).catch(() => setHealth(null));
    const onHash = () => setProjectId(location.hash.slice(1) || null);
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const open = (id: string | null) => {
    location.hash = id ?? "";
    setProjectId(id);
  };

  return projectId ? (
    <StudyView key={projectId} projectId={projectId} health={health} onBack={() => open(null)} />
  ) : (
    <ProjectPicker onOpen={open} />
  );
}
