// A skill tree as a hill you can walk round. The room behind the page draws it (scene.ts tells it how); the names are real
// buttons laid over it, so it can be read and walked through without a pointer.

import { useEffect, useMemo, useRef, useState } from "react";
import type { SkillTreeData } from "../api";
import { Dot } from "../ui/Dot";
import { reading, TreeTools, usePlan } from "./Drawing";
import { stand } from "./grove";
import type { Name } from "./hill";
import { TreeScene } from "./scene";
import { useWorld } from "../world/World";

const GONE = 0.35; // that far round the hill a name has gone
const CROWDED = 0.3; // pixels per unit: any smaller and only what matters now is named

export function Stand({ tree, picked, asking, onPick }: { tree: SkillTreeData; picked: string | null; asking: string | null; onPick: (id: string | null) => void }) {
  const world = useWorld()!, hold = useRef<HTMLDivElement>(null), scene = useRef<TreeScene | null>(null), names = useRef(new Map<string, HTMLButtonElement>());
  const [hover, setHover] = useState<string | null>(null);
  const plan = usePlan(tree.skills), grove = useMemo(() => stand(tree.skills, plan), [plan]); // eslint-disable-line react-hooks/exhaustive-deps -- the plan changes when the skills do
  const heard = useRef(onPick);
  heard.current = onPick;

  useEffect(() => {
    const sizes = new Map<string, { w: number; h: number; of: string }>();
    const sizeOf = (id: string, el: HTMLElement) => {
      const was = sizes.get(id);
      if (was?.of === el.className) return was;
      const now = { w: el.offsetWidth, h: el.offsetHeight, of: el.className };
      sizes.set(id, now);
      return now;
    };
    const place = (at: Name[], k: number) => {
      const taken: { x0: number; x1: number; y0: number; y1: number }[] = [];
      const first = (id: string) => names.current.get(id)?.matches(".next, [data-goal], [aria-pressed=true], :hover") ?? false;
      for (const n of at.sort((a, b) => Number(first(b.id)) - Number(first(a.id)) || a.far - b.far)) {
        const el = names.current.get(n.id);
        if (!el) continue;
        const { w, h } = sizeOf(n.id, el), goal = el.dataset.goal !== undefined, box = { x0: n.x - w / 2, x1: n.x + w / 2, y0: goal ? n.y - h : n.y, y1: goal ? n.y : n.y + h };
        const free = first(n.id) || (k >= CROWDED && n.behind < GONE && !taken.some((t) => box.x0 < t.x1 && t.x0 < box.x1 && box.y0 < t.y1 && t.y0 < box.y1)), shown = free ? n.here : 0;
        if (free) taken.push(box);
        el.style.transform = `translate(${n.x.toFixed(1)}px, ${n.y.toFixed(1)}px) translate(-50%, ${goal ? "-100%" : "0"})`;
        el.style.opacity = String(shown);
        el.style.pointerEvents = shown < 0.1 ? "none" : "";
        el.style.zIndex = String(Math.round(1000 - n.far));
      }
    };
    scene.current = new TreeScene(world, hold.current!.parentElement!, hold.current!, { onNames: place, onPick: (id) => heard.current(id) });
    return () => {
      scene.current?.destroy();
      scene.current = null;
    };
  }, [world]);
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
      <div ref={hold} className="map-hold" tabIndex={0} role="application" aria-label={`Skill tree: ${tree.title}. Arrow keys turn it and go up and down, plus and minus come closer and go back.`} />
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
