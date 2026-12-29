// The address chooses the screen: home, a folder (#/folder/its-id), a lesson (#project-id), the knowledge map (#/map, or
// #/map/idea/its-name, /map/tree/id, /map/topic/id, /map/folder/id to arrive at something), and a skill tree
// (#/tree/its-id, .../a-skill, .../a-skill/test, or .../+practise). Starting something new and the settings lie over it.

import { useCallback, useEffect, useRef, useState } from "react";
import { api, type Health } from "./api";
import { Begin, type Start } from "./home/Begin";
import { Home } from "./home/Home";
import { Welcome } from "./home/Welcome";
import { KnowledgeMap, type MapPlace } from "./map/KnowledgeMap";
import { SettingsProvider, useSettings } from "./settings/SettingsContext";
import { SettingsSheet } from "./settings/SettingsSheet";
import { StudyView } from "./study/StudyView";
import type { Arrival } from "./tree/SkillPanel";
import { SkillTree, type TreeArrival } from "./tree/SkillTree";
import { moveTo } from "./ui/motion";

const MAP = "/map"; // no project id starts with a slash
const TREE = "/tree/";
const FOLDER = "/folder/";
const PRACTISE = "+practise"; // no skill id has a plus in it
const enc = encodeURIComponent;
/** Screens keep their address as it is written; a lesson's is its id. */
const projectFromAddress = () => (location.hash.startsWith("#/") ? location.hash.slice(1) : decodeURIComponent(location.hash.slice(1))) || null;
const partsOf = (address: string, of: string) => address.slice(of.length).split("/").filter(Boolean).map(decodeURIComponent);
const isMap = (address: string | null) => address === MAP || Boolean(address?.startsWith(`${MAP}/`));

function Screens() {
  const { settings } = useSettings();
  const [projectId, setProjectId] = useState<string | null>(projectFromAddress);
  const [health, setHealth] = useState<Health | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [cameFrom, setCameFrom] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [starting, setStarting] = useState<Start | null>(null); // a new lecture or tree, being set up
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
      setStarting(null);
      setSettingsOpen(false);
      setNotice(say);
      setCameFrom(!id && carried ? carried.startsWith(TREE) ? partsOf(carried, TREE)[0] : carried : null);
    }, () => {
      if (isMap(id) || id?.startsWith(TREE)) return document.querySelector(".map-screen") !== null;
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
  const list = useRef<string | null>(null); // all topics, or the folder they were opened from
  const open = useCallback((id: string | null, say?: string, at: Arrival | null = null) => {
    const here = shown.current;
    if (!here || here.startsWith(FOLDER)) list.current = here;
    setFrom(id && !id.startsWith("/") && here?.startsWith("/") ? here : null);
    show(id, say);
    setArrival(at);
    location.hash = id ?? "";
  }, [show]);
  /** The same screen, looking at something else: what is picked is part of the address, so coming back finds it again. */
  const look = useCallback((at: string) => {
    shown.current = at;
    setProjectId(at);
    history.replaceState(null, "", `#${at}`);
  }, []);
  const leave = useCallback(() => open(list.current), [open]);
  const gone = useCallback(() => open(null, "That tree isn't here any more."), [open]);
  const [treeId, skillId, what] = projectId?.startsWith(TREE) ? partsOf(projectId, TREE) : [];
  const treeAt: TreeArrival = skillId === PRACTISE ? { skillId: null, what: "practise" } : { skillId: skillId ?? null, what: what === "test" ? "test" : null };
  const [mapKind, mapId] = isMap(projectId) ? partsOf(projectId!, MAP) : [];
  const folderId = projectId?.startsWith(FOLDER) ? partsOf(projectId, FOLDER)[0] ?? null : null;
  const lookOnMap = useCallback((place: MapPlace | null) => look(place ? `${MAP}/${place.kind}/${enc(place.id)}` : MAP), [look]);
  const lookInTree = useCallback((tree: string, skill: string | null) => look(`${TREE}${tree}${skill ? `/${enc(skill)}` : ""}`), [look]);
  const toMap = (kind?: MapPlace["kind"], id?: string) => open(kind && id ? `${MAP}/${kind}/${enc(id)}` : MAP);
  const start = (it: Start) => moveTo("step", () => setStarting(it));
  const backTo = !from ? "your topics" : isMap(from) ? "the map" : from.startsWith(FOLDER) ? "the folder" : "the tree";

  if (!settings.onboarded && !projectId) return <Welcome />;
  return (
    <>
      {starting
        ? <Begin what={starting} onBack={() => moveTo("step", () => setStarting(null))} onOpen={open} onTree={(id) => open(`${TREE}${id}`)} />
        : isMap(projectId)
        ? <KnowledgeMap key="map" at={mapKind && mapId ? { kind: mapKind as MapPlace["kind"], id: mapId } : null} health={health} onLeave={leave} onLook={lookOnMap} onOpen={(id, at) => open(id, undefined, at)}
            onStart={start} onTree={(id, skill, to) => open([`${TREE}${id}`, to === "practise" ? PRACTISE : skill, to === "test" ? to : null].filter(Boolean).join("/"))} />
        : treeId
        ? <SkillTree key={treeId} treeId={treeId} at={treeAt} health={health} onLeave={leave} onLook={lookInTree} onOpen={(id, at) => open(id, undefined, at)} onStart={start}
            onMap={(idea) => (idea ? toMap("idea", idea) : toMap("tree", treeId))} onTree={(id) => open(`${TREE}${id}`)} onGone={gone} />
        : projectId && !folderId
        ? <StudyView key={projectId} arrival={arrival} projectId={projectId} health={health} settingsOpen={settingsOpen} onOpenSettings={setSettingsOpen} onLeave={leave} onBack={() => open(from)} backTo={backTo} onTree={(at) => open(`${TREE}${at}`)} onMissing={() => open(null, "That topic isn't here any more.")} />
        : <Home folderId={folderId} onFolder={(id) => open(id ? `${FOLDER}${id}` : null)} health={health} settingsOpen={settingsOpen} onOpenSettings={setSettingsOpen} onOpen={open} onMap={(folder) => (folder ? toMap("folder", folder) : toMap())} onTree={(id) => open(`${TREE}${id}`)} cameFrom={cameFrom} notice={notice} />}
      {settingsOpen && <SettingsSheet health={health} onClose={() => setSettingsOpen(false)} />}
    </>
  );
}

export const App = () => <SettingsProvider><Screens /></SettingsProvider>;
