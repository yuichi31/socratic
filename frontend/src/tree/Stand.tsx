// A skill tree as stones you can walk round. The picture is a canvas (scene.ts); the names are real buttons laid over
// it, so it can be read and walked through without a pointer.

import { useEffect, useMemo, useRef, useState } from "react";
import type { SkillTreeData } from "../api";
import { Dot } from "../ui/Dot";
import { reading, TreeTools, usePlan } from "./Drawing";
import { stand } from "./grove";
import { TreeScene, type Name } from "./scene";

const GONE = 0.35; // that far round the hill a name has gone
const CROWDED = 0.45; // pixels per unit: any smaller and only what matters now is named

export function Stand({ tree, picked, asking, onPick }: { tree: SkillTreeData; picked: string | null; asking: string | null; onPick: (id: string | null) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null), scene = useRef<TreeScene | null>(null), names = useRef(new Map<string, HTMLButtonElement>());
  const [hover, setHover] = useState<string | null>(null);
  const plan = usePlan(tree.skills), grove = useMemo(() => stand(tree.skills, plan), [plan]); // eslint-disable-line react-hooks/exhaustive-deps -- the plan changes when the skills do
  const heard = useRef(onPick);
  heard.current = onPick;

  useEffect(() => {
    const place = (at: Name[], k: number) => {
      for (const n of at) {
        const el = names.current.get(n.id);
        if (!el) continue;
        el.style.transform = `translate(${n.x.toFixed(1)}px, ${n.y.toFixed(1)}px) translate(-50%, ${el.dataset.goal === undefined ? "0" : "-100%"})`;
        const shown = n.here * (k < CROWDED && !el.matches(".next, [data-goal], [aria-pressed=true]") ? 0 : Math.max(0, 1 - n.behind / GONE));
        el.style.opacity = String(shown);
        el.style.pointerEvents = shown < 0.1 ? "none" : "";
        el.style.zIndex = String(Math.round(1000 - n.far));
      }
    };
    scene.current = new TreeScene(canvas.current!.parentElement!, canvas.current!, { onNames: place, onPick: (id) => heard.current(id) });
    return () => {
      scene.current?.destroy();
      scene.current = null;
    };
  }, []);
  useEffect(() => scene.current?.setTree(tree, grove), [tree, grove]);
  useEffect(() => scene.current?.set({ picked, asking, hover }), [picked, asking, hover]);

  const goal = tree.skills[tree.skills.length - 1];
  const chosen = picked ?? hover, rests = useMemo(() => {
    if (!chosen) return null;
    const by = new Map(tree.skills.map((s) => [s.id, s])), out = new Set<string>(), down = (id: string) => { if (!out.has(id) && by.has(id)) { out.add(id); by.get(id)!.needs.forEach(down); } };
    down(chosen);
    return out;
  }, [chosen, tree]);
  return (
    <div className={picked ? "map-chart stand picked" : "map-chart stand"}>
      <canvas ref={canvas} tabIndex={0} role="application" aria-label={`Skill tree: ${tree.title}. Arrow keys turn it and go up and down, plus and minus come closer and go back.`} />
      <div className="stand-names" role="group" aria-label="Skills">
        {tree.skills.map((s) => {
          const next = asking ? s.id === asking : s.id === tree.next_id;
          return (
            <button
              key={s.id} ref={(el) => void (el ? names.current.set(s.id, el) : names.current.delete(s.id))} type="button" data-goal={s === goal ? "" : undefined}
              className={`stand-name ${s.tier}${s.ready ? "" : " later"}${next ? " next" : ""}${rests && !rests.has(s.id) ? " dim" : ""}`}
              aria-pressed={picked === s.id} aria-label={`${s.name}: ${reading(s)}${s.id === tree.next_id ? ", next" : ""}`}
              onClick={() => onPick(s.id)} onFocus={(e) => e.currentTarget.matches(":focus-visible") && scene.current?.lookAt(s.id)}
              onPointerEnter={(e) => e.pointerType === "mouse" && setHover(s.id)} onPointerLeave={() => setHover(null)}
            >
              {s.tier !== "new" && <Dot tier={s.tier} score={s.tier === "solid" ? undefined : s.score} />}{s.name}
            </button>
          );
        })}
      </div>
      <TreeTools onZoom={(by) => scene.current?.zoom(by)} onAll={() => scene.current?.showAll()} />
    </div>
  );
}
