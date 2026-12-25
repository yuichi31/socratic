// Four screens chosen by the address: home, a lesson (#project-id), the knowledge map (#/map) and a skill tree
// (#/tree/its-id, or #/tree/its-id/skill to be tested on one), with the settings panel over any of them.

import { useCallback, useEffect, useRef, useState } from "react";
import { api, type Health } from "./api";
import { Home } from "./home/Home";
import { Welcome } from "./home/Welcome";
import { KnowledgeMap, type Arrival } from "./map/KnowledgeMap";
import { SettingsProvider, useSettings } from "./settings/SettingsContext";
import { SettingsSheet } from "./settings/SettingsSheet";
import { StudyView } from "./study/StudyView";
import { SkillTree } from "./tree/SkillTree";
import { moveTo } from "./ui/motion";

const MAP = "/map"; // no project id starts with a slash
const TREE = "/tree/";
const projectFromAddress = () => decodeURIComponent(location.hash.slice(1)) || null;

function Screens() {
  const { settings } = useSettings();
  const [projectId, setProjectId] = useState<string | null>(projectFromAddress);
  const [health, setHealth] = useState<Health | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [arrival, setArrival] = useState<Arrival | null>(null); // coming from the map: where to go, what to ask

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
      if (id === MAP || id?.startsWith(TREE)) return document.querySelector(".map-screen") !== null;
      if (id) return document.querySelector(".live-slide .s-page") !== null || drawn(document.querySelector<HTMLImageElement>(".slide-img:not(.behind)")) || document.querySelector(".slide-blank") !== null;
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

  // Opened from the map or a tree, a lesson leads back there.
  const [from, setFrom] = useState<string | null>(null);
  const open = useCallback((id: string | null, say?: string, at: Arrival | null = null) => {
    const here = shown.current;
    setFrom(id && !id.startsWith("/") && here?.startsWith("/") ? here.split("/").slice(0, 3).join("/") : null);
    show(id, say);
    setArrival(at);
    location.hash = id ?? "";
  }, [show]);
  const leave = useCallback(() => open(null), [open]);
  const gone = useCallback(() => open(null, "That tree isn't here any more."), [open]);
  const [treeId, skillId] = projectId?.startsWith(TREE) ? projectId.slice(TREE.length).split("/") : [];

  if (!settings.onboarded && !projectId) return <Welcome />;
  return (
    <>
      {projectId === MAP
        ? <KnowledgeMap onLeave={leave} onOpen={(id, at) => open(id, undefined, at)} />
        : treeId
        ? <SkillTree key={projectId} treeId={treeId} skillId={skillId ?? null} health={health} onLeave={leave} onOpen={(id, at) => open(id, undefined, at)} onGone={gone} />
        : projectId
        ? <StudyView key={projectId} arrival={arrival} projectId={projectId} health={health} settingsOpen={settingsOpen} onOpenSettings={setSettingsOpen} onLeave={leave} onBack={() => open(from)} backTo={!from ? "your topics" : from === MAP ? "the map" : "the tree"} onTree={(at) => open(`${TREE}${at}`)} onMissing={() => open(null, "That topic isn't here any more.")} />
        : <Home health={health} settingsOpen={settingsOpen} onOpenSettings={setSettingsOpen} onOpen={open} onMap={() => open(MAP)} onTree={(id) => open(`${TREE}${id}`)} notice={notice} />}
      {settingsOpen && <SettingsSheet health={health} onClose={() => setSettingsOpen(false)} />}
    </>
  );
}

export const App = () => <SettingsProvider><Screens /></SettingsProvider>;
