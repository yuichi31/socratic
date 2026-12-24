// Two screens, home and study, chosen by the address (#project-id), with the settings panel over either.

import { useEffect, useState } from "react";
import { api, type Health } from "./api";
import { Home } from "./home/Home";
import { Welcome } from "./home/Welcome";
import { SettingsProvider, useSettings } from "./settings/SettingsContext";
import { SettingsSheet } from "./settings/SettingsSheet";
import { StudyView } from "./study/StudyView";

const projectFromAddress = () => decodeURIComponent(location.hash.slice(1)) || null;

function Screens() {
  const { settings } = useSettings();
  const [projectId, setProjectId] = useState<string | null>(projectFromAddress);
  const [health, setHealth] = useState<Health | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  useEffect(() => {
    api.health().then(setHealth).catch(() => setHealth(null));
    const onHash = () => setProjectId(projectFromAddress());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const open = (id: string | null) => {
    location.hash = id ?? "";
    setProjectId(id);
    setSettingsOpen(false);
  };

  if (!settings.onboarded && !projectId) return <Welcome />;
  return (
    <>
      {projectId
        ? <StudyView key={projectId} projectId={projectId} health={health} settingsOpen={settingsOpen} onOpenSettings={setSettingsOpen} onLeave={() => open(null)} />
        : <Home health={health} settingsOpen={settingsOpen} onOpenSettings={setSettingsOpen} onOpen={open} />}
      {settingsOpen && <SettingsSheet health={health} onClose={() => setSettingsOpen(false)} />}
    </>
  );
}

export const App = () => <SettingsProvider><Screens /></SettingsProvider>;
