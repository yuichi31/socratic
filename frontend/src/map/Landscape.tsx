// The map as a control: a canvas to look at and take hold of, the buttons that say how to look, and the same ideas as a
// plain list for whoever can't see or point.

import { useEffect, useMemo, useRef, useState } from "react";
import type { Folder, KnowledgeMapData, SkillTreeData } from "../api";
import { IconFreeze, IconTree } from "../components/Icons";
import { useSettings } from "../settings/SettingsContext";
import { Choice } from "../ui/controls";
import { layOut } from "./land";
import { NAME_FONT } from "./paint";
import { Scene, type Stay } from "./scene";
import { TIER } from "./Dot";

let stay: Stay | null = null; // where the student was looking, for when they come back from a lesson

export function Landscape({ map, trees, folders, picked, lit, onPick, go }: {
  map: KnowledgeMapData; trees: readonly SkillTreeData[]; folders: readonly Folder[];
  /** A concept, a topic, a tree, or a tree's skill as "tree/skill". */
  picked: string | null;
  lit: ReadonlySet<string> | null;
  onPick: (key: string | null) => void;
  /** Come closer to this; `n` changes when it is asked for again. */
  go: { key: string; n: number } | null;
}) {
  const { settings: { map: look }, update } = useSettings();
  const canvas = useRef<HTMLCanvasElement>(null), scene = useRef<Scene | null>(null);
  const [fonts, setFonts] = useState(false);
  const [hover, setHover] = useState<string | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  useEffect(() => void Promise.all([document.fonts.load(NAME_FONT), document.fonts.load('italic 520 20px "Literata Variable"')]).finally(() => setFonts(true)), []);

  const heard = useRef({ onPick });
  heard.current = { onPick };
  useEffect(() => {
    scene.current = new Scene(canvas.current!, { onPick: (k) => heard.current.onPick(k), onHover: setHover }, stay, look.frozen ? { yaw: look.yaw, tilt: look.tilt } : undefined);
    return () => {
      stay = scene.current!.destroy();
      scene.current = null;
    };
  }, []);

  const land = useMemo(() => {
    const pen = document.createElement("canvas").getContext("2d")!;
    pen.font = NAME_FONT;
    return layOut(map, trees, folders, (t) => pen.measureText(t).width);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- measured again once the fonts are there
  }, [map, trees, folders, fonts]);
  useEffect(() => { if (fonts) scene.current?.setLand(land); }, [land, fonts]);
  useEffect(() => {
    scene.current?.set({ mode: look.view, frozen: look.frozen, trees: look.trees, picked, hover, focus, lit, bridges: map.links });
  }, [look.view, look.frozen, look.trees, picked, hover, focus, lit, map.links]);
  useEffect(() => { if (go && fonts) scene.current?.lookAt(go.key); }, [go, fonts]);

  const list = [
    ...map.concepts.map((c) => ({ key: c.id, name: c.name, says: TIER[c.tier] })),
    ...(look.trees ? trees.flatMap((t) => t.skills.map((s) => ({ key: `${t.tree_id}/${s.id}`, name: s.name, says: `skill of ${t.title}, ${s.tier === "new" ? "not learned yet" : TIER[s.tier].toLowerCase()}` }))) : []),
  ];
  return (
    <div className="map-chart">
      <canvas ref={canvas} tabIndex={0} role="application" aria-label={`Map of what you know, in ${look.view === "3d" ? "3D" : "2D"}. Arrow keys move it, plus and minus come closer and go back.`} />
      <ul className="visually-hidden" aria-label="Everything on the map">
        {list.map((x) => (
          <li key={x.key}>
            <button type="button" aria-pressed={picked === x.key} onFocus={() => { setFocus(x.key); scene.current?.lookAt(x.key); }} onBlur={() => setFocus(null)} onClick={() => onPick(x.key)}>{x.name}: {x.says}</button>
          </li>
        ))}
      </ul>
      <div className="map-tools">
        <Choice label="View" value={look.view} onChange={(view) => update({ map: { view } })} options={[{ id: "2d", label: "2D", title: "Flat, seen from above" }, { id: "3d", label: "3D", title: "Tilted, so you can turn it" }]} />
        {look.view === "3d" && (
          <button type="button" className="btn quiet" aria-pressed={look.frozen} title={look.frozen ? "Let it turn again" : "Keep this angle. Dragging then moves the map."} onClick={() => update({ map: look.frozen ? { frozen: false } : { frozen: true, ...scene.current?.held3d() } })}>
            <IconFreeze size={17} /> {look.frozen ? "Frozen" : "Freeze"}
          </button>
        )}
        {trees.length > 0 && (
          <button type="button" className="icon-btn" aria-pressed={look.trees} aria-label="Skill trees on the map" title={look.trees ? "Take the skill trees off the map" : "Put your skill trees on the map"} onClick={() => update({ map: { trees: !look.trees } })}><IconTree size={18} /></button>
        )}
        <i aria-hidden="true" />
        <button type="button" className="icon-btn" aria-label="Closer" onClick={() => scene.current?.zoom(1.35)}>+</button>
        <button type="button" className="icon-btn" aria-label="Further away" onClick={() => scene.current?.zoom(1 / 1.35)}>−</button>
        <button type="button" className="link" onClick={() => scene.current?.showAll()}>All</button>
      </div>
    </div>
  );
}
