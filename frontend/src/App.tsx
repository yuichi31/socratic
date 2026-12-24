// Two screens, home and study, chosen by the address (#project-id), with the settings panel over either.

import { useCallback, useEffect, useRef, useState } from "react";
import { api, type Health } from "./api";
import { Home } from "./home/Home";
import { Welcome } from "./home/Welcome";
import { SettingsProvider, useSettings } from "./settings/SettingsContext";
import { SettingsSheet } from "./settings/SettingsSheet";
import { StudyView } from "./study/StudyView";
import { moveTo } from "./ui/motion";

const projectFromAddress = () => decodeURIComponent(location.hash.slice(1)) || null;

function Screens() {
  const { settings } = useSettings();
  const [projectId, setProjectId] = useState<string | null>(projectFromAddress);
  const [health, setHealth] = useState<Health | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  // The slide travels between the list and the lesson, so opening a topic feels like picking it up.
  const shown = useRef(projectId);
  const show = useCallback((id: string | null, say: string | null = null) => {
    if (shown.current === id) return;
    const carried = id ?? shown.current;
    shown.current = id;
    const thumb = () => document.querySelector<HTMLElement>(`[data-topic="${CSS.escape(carried ?? "")}"] .topic-thumb`);
    if (id) thumb()?.setAttribute("data-carried", "");
    const drawn = (img: HTMLImageElement | null | undefined) => Boolean(img?.complete && img.naturalWidth);
    moveTo(id ? "lesson" : "home", () => {
      setProjectId(id);
      setSettingsOpen(false);
      setNotice(say);
    }, () => {
      if (id) return drawn(document.querySelector<HTMLImageElement>(".slide-img")) || document.querySelector(".slide-blank") !== null;
      thumb()?.setAttribute("data-carried", "");
      return drawn(thumb()?.querySelector("img"));
    });
  }, []);

  useEffect(() => {
    api.health().then(setHealth).catch(() => setHealth(null));
    const onHash = () => show(projectFromAddress());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [show]);

  const open = (id: string | null, say?: string) => {
    show(id, say);
    location.hash = id ?? "";
  };

  if (!settings.onboarded && !projectId) return <Welcome />;
  return (
    <>
      {projectId
        ? <StudyView key={projectId} projectId={projectId} health={health} settingsOpen={settingsOpen} onOpenSettings={setSettingsOpen} onLeave={() => open(null)} onMissing={() => open(null, "That topic isn't here any more.")} />
        : <Home health={health} settingsOpen={settingsOpen} onOpenSettings={setSettingsOpen} onOpen={open} notice={notice} />}
      {settingsOpen && <SettingsSheet health={health} onClose={() => setSettingsOpen(false)} />}
    </>
  );
}

export const App = () => <SettingsProvider><Screens /></SettingsProvider>;
