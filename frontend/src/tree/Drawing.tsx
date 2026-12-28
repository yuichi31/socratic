// The tree itself, drawn in ink. A branch grows once both of its ends are yours, leaves come when a skill is solid, and
// the goal flowers when you get there. What changes, changes in that order: styles/tree.css has the timing.

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { SkillTreeData, TreeSkill } from "../api";
import { TIER } from "../map/Dot";
import { usePanZoom, type PanZoom } from "../ui/usePanZoom";
import { DOT, grow, LINE, type Branch, type Bud } from "./grow";

const FACE = '500 17px "Schibsted Grotesk Variable"';
const READABLE = 0.62; // screen pixels per unit below which names are too small: open closer to where the student is
const PETALS = 9;
const LEAF = "M0 0C3-6.500 11-8.500 19-3.500 12.500 2.500 4.500 4 0 0Z";
const VEIN = "M2.500-.500C7-2.600 11-3.300 15.500-3.200";
const PETAL = "M0-15C-8.500-21-8-33 0-39 8-33 8.500-21 0-15Z";
const GROWN_MS = 5200;

const has = (s: TreeSkill | undefined) => s?.tier === "growing" || s?.tier === "solid";

/** Skills the student can build on. */
export const skillsHad = (tree: SkillTreeData) => tree.skills.filter(has).length;

export function usePlan(skills: readonly TreeSkill[]) {
  const [fonts, setFonts] = useState(false);
  useEffect(() => void document.fonts.load(FACE).finally(() => setFonts(true)), []);
  const shape = skills.map((s) => `${s.id}:${s.name}:${s.needs.join()}`).join("|"); // what a skill is worth doesn't move it
  return useMemo(() => {
    const pen = document.createElement("canvas").getContext("2d")!;
    pen.font = `${FACE}, sans-serif`;
    return grow(skills, (t) => pen.measureText(t).width);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- measured again once the font is there
  }, [shape, fonts]);
}

export function Drawing({ tree, picked, asking, onPick }: { tree: SkillTreeData; picked: string | null; asking: string | null; onPick: (id: string | null) => void }) {
  const svg = useRef<SVGSVGElement>(null);
  const plan = usePlan(tree.skills);
  const by = useMemo(() => new Map(tree.skills.map((s) => [s.id, s])), [tree]);
  const top = tree.skills[tree.skills.length - 1];
  const next = tree.next_id && !asking ? tree.next_id : null;

  // It grows on arrival: everything starts from nothing, and the rows follow each other.
  const [stage, setStage] = useState<"seed" | "rising" | "up">("seed");
  useEffect(() => {
    const start = requestAnimationFrame(() => setStage("rising"));
    const done = window.setTimeout(() => setStage("up"), GROWN_MS);
    return () => {
      cancelAnimationFrame(start);
      window.clearTimeout(done);
    };
  }, []);

  const view = usePanZoom(svg, plan.box, (fit, first) => {
    const here = plan.buds.get(tree.next_id ?? top.id);
    if (first && fit < READABLE && here) view.goTo(view.around(here, READABLE / fit));
  });

  // Picking a skill lights up everything it rests on.
  const [hover, setHover] = useState<string | null>(null);
  const near = useMemo(() => {
    const id = picked ?? hover;
    if (!id || !by.has(id)) return null;
    const out = new Set<string>();
    const down = (i: string) => {
      if (out.has(i)) return;
      out.add(i);
      by.get(i)?.needs.forEach(down);
    };
    down(id);
    return out;
  }, [picked, hover, by]);
  const pick = (id: string | null) => {
    setHover(null);
    onPick(id);
  };

  const { box } = plan;
  return (
    <div className="map-chart">
      <svg
        ref={svg} className={`tree ${stage}`} viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`} role="group" aria-label={`Skill tree: ${tree.title}`}
        {...view.handlers} onClick={() => view.clicked() && pick(null)}
      >
        <defs><clipPath id="cup"><circle r={DOT} /></clipPath><clipPath id="cup-goal"><circle r={plan.buds.get(top.id)!.r} /></clipPath></defs>
        <g transform={view.transform}>
          <path className="soil" d={plan.ground} pathLength={1} />
          {plan.branches.map((b) => <Limb key={b.id} branch={b} from={b.from ? by.get(b.from) : undefined} to={by.get(b.to)} dim={near !== null && !(near.has(b.to) && (!b.from || near.has(b.from)))} />)}
          {tree.skills.map((s) => {
            const bud = plan.buds.get(s.id);
            return bud && (
              <Skill
                key={s.id} skill={s} bud={bud} goal={s === top} next={s.id === next} asking={s.id === asking} picked={picked === s.id} dim={near !== null && !near.has(s.id)}
                onPick={() => view.clicked() && pick(s.id)} onHover={(over) => setHover(over ? s.id : null)}
              />
            );
          })}
        </g>
      </svg>
      <ZoomButtons view={view} />
    </div>
  );
}

function Limb({ branch: b, from, to, dim }: { branch: Branch; from?: TreeSkill; to?: TreeSkill; dim: boolean }) {
  const stands = b.from === null || has(from);
  const state = stands && has(to) ? "grown" : stands ? "open" : "bare";
  return (
    <g className={`limb ${state}${to?.tier === "solid" ? " leafy" : ""}${to?.fading ? " fading" : ""}${dim ? " dim" : ""}`} style={{ "--row": to?.level ?? 0 } as CSSProperties}>
      <path className="way" d={b.line} />
      <path className="wood" d={b.shape} />
      {b.leaves.map((l, i) => (
        <g key={i} transform={`translate(${l.x.toFixed(1)} ${l.y.toFixed(1)}) rotate(${l.turn.toFixed(0)}) scale(${l.size.toFixed(2)})`}>
          <g className="leaf" style={{ "--n": i } as CSSProperties}><path d={LEAF} /><path className="vein" d={VEIN} /></g>
        </g>
      ))}
    </g>
  );
}

function ZoomButtons({ view }: { view: PanZoom }) {
  return (
    <div className="map-tools">
      <button type="button" className="icon-btn" aria-label="Closer" onClick={() => view.zoom(1.35)}>+</button>
      <button type="button" className="icon-btn" aria-label="Further away" onClick={() => view.zoom(1 / 1.35)}>−</button>
      <button type="button" className="link" onClick={view.showAll}>All</button>
    </div>
  );
}

export const reading = (s: TreeSkill) => (s.tier === "new" ? (s.ready ? "Ready to learn" : "Later") : TIER[s.tier]);

function Skill({ skill: s, bud: b, goal, next, asking, picked, dim, onPick, onHover }: {
  skill: TreeSkill; bud: Bud; goal: boolean; next: boolean; asking: boolean; picked: boolean; dim: boolean; onPick: () => void; onHover: (over: boolean) => void;
}) {
  const full = s.tier === "solid" ? 1 : s.tier === "new" ? 0 : Math.max(0.16, Math.min(0.86, s.score / 100));
  const line = goal ? LINE * 1.25 : LINE;
  const x = goal ? 0 : b.side * (b.r + 11), y0 = goal ? -b.r * 2.1 - (b.lines.length - 1) * line - 4 : -((b.lines.length - 1) * line) / 2 + 6;
  const wide = b.w - (goal ? 0 : 11) + 14, left = goal ? -wide / 2 : b.side > 0 ? x - 6 : x - wide + 8;
  return (
    <g
      className={`skill ${s.tier}${s.ready ? "" : " later"}${goal ? " goal" : ""}${next ? " next" : ""}${asking ? " asking" : ""}${picked ? " picked" : ""}${dim ? " dim" : ""}`}
      transform={`translate(${b.x} ${b.y})`} style={{ "--row": s.level } as CSSProperties}
      role="button" tabIndex={0} aria-pressed={picked} aria-label={`${s.name}: ${reading(s)}${next ? ", next" : ""}`}
      onPointerEnter={() => onHover(true)} onPointerLeave={() => onHover(false)}
      onClick={(e) => { e.stopPropagation(); onPick(); }}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick(); } }}
    >
      <g className="skill-in">
        {goal && <g className="flower">{Array.from({ length: PETALS }, (_, i) => <g key={i} transform={`rotate(${(360 / PETALS) * i})`}><path className="petal" style={{ "--n": i } as CSSProperties} d={PETAL} /></g>)}</g>}
        <rect className="hit" x={goal ? -b.w / 2 : b.side > 0 ? -b.r - 4 : -b.r - b.w} y={y0 - 20} width={goal ? b.w : b.w + b.r * 2} height={goal ? -y0 + b.r + 20 : Math.max(b.r * 2 + 8, b.lines.length * line + 10)} />
        {!goal && <Highlight on={next} x={left} y={y0 - 16} w={wide} h={line} lines={b.lines.length} />}
        <circle className="cup" r={b.r} />
        <g clipPath={goal ? "url(#cup-goal)" : "url(#cup)"}><rect className="ink" x={-b.r} y={-b.r} width={b.r * 2} height={b.r * 2} style={{ transform: `translateY(${((1 - full) * b.r * 2).toFixed(1)}px)` }} /></g>
        <circle className="rim" r={b.r} />
        <path className="tick" pathLength={1} d="M-5.500 .500C-3.800 1.800-2.600 3.200-1.800 4.800 .300 .600 2.800-2.700 6-5" />
        {b.lines.map((text, i) => <text key={i} x={x} y={y0 + i * line} textAnchor={goal ? "middle" : b.side > 0 ? "start" : "end"}>{text}</text>)}
      </g>
    </g>
  );
}

/** The highlighter, on what to do now. */
function Highlight({ on, x, y, w, h, lines }: { on: boolean; x: number; y: number; w: number; h: number; lines: number }) {
  return (
    <g className={on ? "mark on" : "mark"} aria-hidden="true">
      {Array.from({ length: lines }, (_, i) => (
        <path key={i} style={{ "--n": i } as CSSProperties} d={`M${x + 2} ${y + i * h + 2}L${x + w - 3} ${y + i * h}C${x + w + 2} ${y + i * h + 7} ${x + w - 1} ${y + i * h + 13} ${x + w} ${y + i * h + h}L${x} ${y + i * h + h + 1.5}C${x + 2.500} ${y + i * h + 13} ${x - 2} ${y + i * h + 8} ${x + 2} ${y + i * h + 2}Z`} />
      ))}
    </g>
  );
}

/** A small, still picture of a tree, for the list. */
export function TreeThumb({ tree }: { tree: SkillTreeData }) {
  const { buds, branches, box } = usePlan(tree.skills);
  const by = new Map(tree.skills.map((s) => [s.id, s]));
  return (
    <svg className="tree-thumb" viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`} aria-hidden="true">
      {branches.map((b) => <path key={b.id} className={(b.from === null || has(by.get(b.from))) && has(by.get(b.to)) ? "wood" : "way"} d={b.line} />)}
      {[...buds.values()].map((b) => <circle key={b.id} className={by.get(b.id)?.tier} cx={b.x} cy={b.y} r={b.r * 1.5} />)}
    </svg>
  );
}
