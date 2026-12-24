// Everything the student has met, on one map: topics as islands, concepts as dots that fill up as they are mastered,
// and the connections between topics that make the next one easier.

import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { api, type Knowledge, type KnowledgeMapData, type MapConcept, type MapLink } from "../api";
import { IconArrowLeft, IconSearch, IconX } from "../components/Icons";
import { plural, topicTitle } from "../study/text";
import { arrange, DOT, LINE, type Spot } from "./arrange";

const TIER: Record<MapConcept["tier"], string> = { solid: "Solid", growing: "Getting there", shaky: "Shaky", new: "Not tested yet" };
const MIN_ZOOM = 0.5, MAX_ZOOM = 5;
const READABLE = 0.52; // screen pixels per unit of the map, below which the ideas' names are too small to read

export interface Arrival { slide: number; ask?: string }

export function KnowledgeMap({ onLeave, onOpen }: { onLeave: () => void; onOpen: (projectId: string, at: Arrival) => void }) {
  const [knowledge, setKnowledge] = useState<Knowledge | null>(null);
  const [looking, setLooking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [hover, setHover] = useState<string | null>(null); // on the map or in the list

  useEffect(() => {
    let current = true;
    // A few topics at a time, for as long as that gets anywhere.
    const lookFurther = async (waiting: number) => {
      setLooking(true);
      try {
        for (;;) {
          const found = await api.findConnections();
          if (!current) return;
          setKnowledge(found);
          if (!found.pending || found.pending >= waiting) return;
          waiting = found.pending;
        }
      } catch {
        // The map is worth showing without them; the next visit tries again.
      } finally {
        if (current) setLooking(false);
      }
    };
    api.knowledge().then((k) => {
      if (!current) return;
      setKnowledge(k);
      if (k.pending) void lookFurther(k.pending);
    }).catch((e) => current && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      current = false;
    };
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && (picked ? setPicked(null) : onLeave());
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [picked, onLeave]);

  const pick = (id: string | null) => {
    setPicked(id);
    setHover(null); // the row it was picked from is gone, and with it the pointer leaving it
  };

  const map = knowledge?.map ?? null;
  const byId = useMemo(() => new Map(map?.concepts.map((c) => [c.id, c])), [map]);
  const concept = picked ? byId.get(picked) ?? null : null;
  const found = query.trim() ? map?.concepts.filter((c) => c.places.some((p) => p.name.toLowerCase().includes(query.trim().toLowerCase())) || c.name.toLowerCase().includes(query.trim().toLowerCase())) ?? [] : null;

  return (
    <div className="map-screen">
      <header className="study-head">
        <button type="button" className="icon-btn" aria-label="Back to your topics" title="Back" onClick={onLeave}><IconArrowLeft size={18} /></button>
        <h1 className="map-title">What you know</h1>
        {looking && <span className="study-status"><span className="spinner" /><span>Looking for connections</span></span>}
        <span className="spacer" />
        {map && map.concepts.length > 0 && (
          <label className="search"><IconSearch size={16} /><input type="search" value={query} placeholder="Find an idea" aria-label="Find an idea" onChange={(e) => setQuery(e.target.value)} /></label>
        )}
      </header>
      <main>
        {error ? <p className="map-empty error-text">{error}</p>
          : !map ? <p className="map-empty"><span className="spinner" /></p>
          : map.concepts.length === 0 ? <p className="map-empty">Your first lecture puts its ideas here. The second one shows what they share.</p>
          : (
            <>
              <Chart map={map} picked={picked} onPick={pick} hover={hover} onHover={setHover} found={found ? new Set(found.map((c) => c.id)) : null} />
              <aside className="map-side" key={picked ?? "all"}>
                {concept
                  ? <About concept={concept} map={map} byId={byId} onPick={pick} onOpen={onOpen} />
                  : <Overview map={map} byId={byId} looking={looking} onPick={pick} onHover={setHover} />}
              </aside>
            </>
          )}
      </main>
    </div>
  );
}

function Overview({ map, byId, looking, onPick, onHover }: {
  map: KnowledgeMapData; byId: Map<string, MapConcept>; looking: boolean; onPick: (id: string) => void; onHover: (id: string | null) => void;
}) {
  const over = (id: string) => ({ onClick: () => onPick(id), onPointerEnter: () => onHover(id), onPointerLeave: () => onHover(null) });
  const shared = map.concepts.filter((c) => new Set(c.places.map((p) => p.project_id)).size > 1);
  const pairs = new Map<string, MapConcept[]>(); // what two topics share, together
  for (const c of shared) {
    const topics = [...new Set(c.places.map((p) => topicTitle(p.topic)))].join(" and ");
    pairs.set(topics, [...(pairs.get(topics) ?? []), c]);
  }
  const shaky = map.concepts.filter((c) => c.tier === "shaky" || c.mistakes.length > 0).slice(0, 5);
  const solid = map.concepts.filter((c) => c.tier === "solid").length;
  return (
    <>
      <p className="map-sum">{plural(map.concepts.length, "idea")} in {plural(map.topics.length, "topic")}.{solid > 0 && ` ${solid} solid.`}</p>
      <ul className="map-key" aria-label="Key">
        {(["new", "shaky", "growing", "solid"] as const).map((t) => <li key={t}><Dot tier={t} /> {TIER[t]}</li>)}
      </ul>
      {(shared.length > 0 || map.links.length > 0) && (
        <section>
          <h2>Where topics meet</h2>
          {[...pairs].map(([topics, ideas]) => (
            <div key={topics} className="map-pair">
              <span>{topics}</span>
              <p>{ideas.map((c, i) => <span key={c.id}>{i > 0 && ", "}<button type="button" className="link" {...over(c.id)}>{c.name}</button></span>)}</p>
            </div>
          ))}
          <ul className="map-list">
            {map.links.map((l) => (
              <li key={`${l.a}${l.b}`}><button type="button" {...over(l.a)}><strong>{sentence(l, byId)}</strong><span>{l.why}</span></button></li>
            ))}
          </ul>
        </section>
      )}
      {!shared.length && !map.links.length && !looking && <p className="muted">{map.topics.length > 1 ? "Nothing connects these topics yet." : "A second topic shows what they share."}</p>}
      {shaky.length > 0 && (
        <section>
          <h2>Worth another look</h2>
          <ul className="map-list">
            {shaky.map((c) => <li key={c.id}><button type="button" {...over(c.id)}><strong>{c.name}</strong><span>{c.mistakes[0] ?? topicTitle(c.places[0].topic)}</span></button></li>)}
          </ul>
        </section>
      )}
    </>
  );
}

const sentence = (l: MapLink, byId: Map<string, MapConcept>) => `${byId.get(l.a)?.name} ${l.kind === "like" ? "is like" : "builds on"} ${byId.get(l.b)?.name}`;

function About({ concept: c, map, byId, onPick, onOpen }: {
  concept: MapConcept; map: KnowledgeMapData; byId: Map<string, MapConcept>; onPick: (id: string | null) => void; onOpen: (projectId: string, at: Arrival) => void;
}) {
  const links = map.links.filter((l) => l.a === c.id || l.b === c.id);
  const best = [...c.places].sort((a, b) => b.attempts - a.attempts)[0];
  return (
    <>
      <div className="map-about">
        <h2>{c.name}</h2>
        <button type="button" className="icon-btn" aria-label="Close" onClick={() => onPick(null)}><IconX size={16} /></button>
      </div>
      <p className="map-state"><Dot tier={c.tier} score={c.score} /> {TIER[c.tier]}{c.attempts > 0 && `, ${c.score} out of 100 after ${plural(c.attempts, "answer")}`}</p>
      {c.mistakes.map((m) => <p key={m} className="map-mistake">{m}</p>)}
      <button type="button" className="btn primary" onClick={() => onOpen(best.project_id, { slide: best.slide, ask: `Quiz me on ${c.name}: one question that makes me use it.` })}>Quiz me on this</button>
      <section>
        <h3>{c.places.length > 1 ? "Taught in" : "From"}</h3>
        <ul className="map-list">
          {c.places.map((p) => (
            <li key={p.project_id + p.chapter_id}><button type="button" onClick={() => onOpen(p.project_id, { slide: p.slide })}><strong>{topicTitle(p.topic)}</strong><span>{p.chapter}</span></button></li>
          ))}
        </ul>
      </section>
      {links.length > 0 && (
        <section>
          <h3>Connected to</h3>
          <ul className="map-list">
            {links.map((l) => {
              const other = byId.get(l.a === c.id ? l.b : l.a)!;
              return <li key={other.id}><button type="button" onClick={() => onPick(other.id)}><strong>{other.name}</strong><span>{l.why}</span></button></li>;
            })}
          </ul>
        </section>
      )}
    </>
  );
}

/** A concept as a dot that fills up. */
function Dot({ tier, score }: { tier: MapConcept["tier"]; score?: number }) {
  return <svg className={`level ${tier}`} width="18" height="18" viewBox="-12 -12 24 24" aria-hidden="true"><Level score={score ?? { new: 0, shaky: 25, growing: 60, solid: 100 }[tier]} /></svg>;
}
function Level({ score }: { score: number }) {
  // The surface of the ink in the dot, as a chord of the circle.
  const y = DOT - (Math.max(0, Math.min(100, score)) / 100) * DOT * 2, x = Math.sqrt(Math.max(0, DOT * DOT - y * y));
  return (
    <>
      <circle className="cup" r={DOT} />
      {score >= 99 ? <circle className="ink" r={DOT} /> : score > 0 && <path className="ink" d={`M${-x} ${y}A${DOT} ${DOT} 0 ${y < 0 ? 1 : 0} 0 ${x} ${y}Z`} />}
      <circle className="rim" r={DOT} />
    </>
  );
}

function Chart({ map, picked, onPick, hover, onHover: setHover, found }: {
  map: KnowledgeMapData; picked: string | null; onPick: (id: string | null) => void; hover: string | null; onHover: (id: string | null) => void; found: Set<string> | null;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const [fonts, setFonts] = useState(false);
  useEffect(() => void document.fonts.load('500 17px "Schibsted Grotesk Variable"').finally(() => setFonts(true)), []);
  const plan = useMemo(() => {
    const pen = document.createElement("canvas").getContext("2d")!;
    pen.font = '500 17px "Schibsted Grotesk Variable", sans-serif';
    return arrange(map, (t) => pen.measureText(t).width);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- measured again once the font is there
  }, [map, fonts]);

  // From far away only the topics and what they share are named; the rest comes as you go closer.
  const [fit, setFit] = useState(1);
  const zoomTo = useRef<(by: number) => void>(() => undefined);
  useEffect(() => {
    let first = true;
    const seen = new ResizeObserver(([e]) => {
      const all = Math.min(e.contentRect.width / plan.box.w, e.contentRect.height / plan.box.h);
      setFit(all);
      // Nearly readable: open a little closer rather than without names. The edges are mostly margin.
      if (first && all < READABLE && all > READABLE * 0.78) zoomTo.current(READABLE * 1.01 / all);
      first = false;
    });
    seen.observe(svg.current!);
    return () => seen.disconnect();
  }, [plan]);
  const [look, setLook] = useState({ x: 0, y: 0, k: 1 }); // moved and zoomed from "everything fits"
  const near = useMemo(() => {
    const id = picked ?? hover;
    if (!id) return null;
    const out = new Set([id]);
    for (const l of map.links) if (l.a === id || l.b === id) out.add(l.a).add(l.b);
    return out;
  }, [picked, hover, map]);
  const dim = (id: string) => (found ? !found.has(id) : near ? !near.has(id) : false);

  // Drag to move, wheel or pinch to zoom around the pointer.
  const unit = () => {
    const box = svg.current!.getBoundingClientRect();
    return { box, scale: Math.max(plan.box.w / box.width, plan.box.h / box.height) };
  };
  const zoom = (by: number, at?: { x: number; y: number }) => setLook((v) => {
    const k = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, v.k * by));
    const cx = plan.box.x + plan.box.w / 2, cy = plan.box.y + plan.box.h / 2, p = at ?? { x: cx, y: cy };
    return { k, x: p.x - ((p.x - v.x) * k) / v.k, y: p.y - ((p.y - v.y) * k) / v.k };
  });
  const place = (clientX: number, clientY: number) => {
    const { box, scale } = unit();
    return { x: plan.box.x + plan.box.w / 2 + (clientX - box.left - box.width / 2) * scale, y: plan.box.y + plan.box.h / 2 + (clientY - box.top - box.height / 2) * scale };
  };
  const wheel = useRef(zoom);
  wheel.current = zoom;
  zoomTo.current = zoom;
  useEffect(() => {
    const node = svg.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      wheel.current(Math.exp(-e.deltaY * (e.ctrlKey ? 0.012 : 0.0016)), place(e.clientX, e.clientY));
    };
    node.addEventListener("wheel", onWheel, { passive: false });
    return () => node.removeEventListener("wheel", onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- place() reads the current plan
  }, [plan]);
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const travelled = useRef(0);
  const down = (e: ReactPointerEvent) => {
    fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    travelled.current = 0;
  };
  const move = (e: ReactPointerEvent) => {
    const from = fingers.current.get(e.pointerId);
    if (!from) return;
    const to = { x: e.clientX, y: e.clientY }, others = [...fingers.current].filter(([id]) => id !== e.pointerId).map(([, p]) => p);
    travelled.current += Math.hypot(to.x - from.x, to.y - from.y);
    if (travelled.current > 4) svg.current!.setPointerCapture(e.pointerId);
    if (others.length) zoom(Math.hypot(to.x - others[0].x, to.y - others[0].y) / (Math.hypot(from.x - others[0].x, from.y - others[0].y) || 1), place((to.x + others[0].x) / 2, (to.y + others[0].y) / 2));
    else if (travelled.current > 4) {
      const { scale } = unit();
      setLook((v) => ({ ...v, x: v.x + (to.x - from.x) * scale, y: v.y + (to.y - from.y) * scale }));
    }
    fingers.current.set(e.pointerId, to);
  };
  const up = (e: ReactPointerEvent) => fingers.current.delete(e.pointerId);

  const { box } = plan;
  return (
    <div className="map-chart">
      <svg
        ref={svg} className={fit * look.k < READABLE ? "far" : undefined} viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`} role="group" aria-label="Map of what you know"
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onClick={() => travelled.current < 5 && onPick(null)}
      >
        <g transform={`translate(${look.x} ${look.y}) scale(${look.k})`}>
          {plan.islands.map((i, n) => (
            <g key={i.id} className={`island i${i.color}`} style={{ animationDelay: `${n * 0.12}s` }}>
              <path d={i.path} />
            </g>
          ))}
          {plan.islands.map((i, n) => <text key={i.id} className="island-name" x={i.label.x} y={i.label.y} style={{ animationDelay: `${n * 0.12}s` }}>{topicTitle(i.title)}</text>)}
          {map.topics.map((t, n) => t.concepts.slice(1).map((id, k) => {
            const a = plan.spots.get(t.concepts[k])!, b = plan.spots.get(id)!;
            return <path key={`${t.project_id}${id}`} className="thread" pathLength={1} d={between(a, b, 0)} style={{ animationDelay: `${0.4 + n * 0.12 + k * 0.05}s`, opacity: near || found ? 0.25 : undefined }} />;
          }))}
          {map.links.map((l, n) => {
            const a = plan.spots.get(l.a), b = plan.spots.get(l.b);
            if (!a || !b) return null;
            const lit = near ? near.has(l.a) && near.has(l.b) && (l.a === (picked ?? hover) || l.b === (picked ?? hover)) : !found;
            return <path key={`${l.a}${l.b}`} className={`bridge ${l.kind}${near && lit ? " lit" : ""}`} pathLength={l.kind === "like" ? undefined : 1} d={between(b, a, 0.16)} style={{ animationDelay: `${1.1 + n * 0.14}s`, opacity: lit ? undefined : 0.12 }} />;
          })}
          {map.concepts.map((c, n) => {
            const s = plan.spots.get(c.id)!;
            return (
              <g
                key={c.id} className={`concept ${c.tier}${near?.has(c.id) || found?.has(c.id) ? " lit" : ""}${picked === c.id ? " picked" : ""}${dim(c.id) ? " dim" : ""}`} transform={`translate(${s.x.toFixed(1)} ${s.y.toFixed(1)})`}
                role="button" tabIndex={0} aria-label={`${c.name}: ${TIER[c.tier]}`} aria-pressed={picked === c.id}
                onPointerEnter={() => setHover(c.id)} onPointerLeave={() => setHover(null)}
                onClick={(e) => { e.stopPropagation(); if (travelled.current < 5) onPick(c.id); }}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick(c.id); } }}
              >
                <g className="concept-in" style={{ animationDelay: `${0.3 + n * 0.018}s` }}>
                  <rect className="hit" x={-s.w / 2} y={-DOT - 4} width={s.w} height={s.h} />
                  <Level score={c.attempts ? Math.max(8, c.score) : 0} />
                  {new Set(c.places.map((p) => p.project_id)).size > 1 && <circle className="shared" r={DOT + 5} />}
                  {s.lines.map((line, i) => <text key={i} y={DOT + 20 + i * LINE}>{line}</text>)}
                </g>
              </g>
            );
          })}
        </g>
      </svg>
      <div className="map-zoom">
        <button type="button" className="icon-btn" aria-label="Closer" onClick={() => zoom(1.35)}>+</button>
        <button type="button" className="icon-btn" aria-label="Further away" onClick={() => zoom(1 / 1.35)}>−</button>
        <button type="button" className="link" onClick={() => setLook({ x: 0, y: 0, k: 1 })}>All</button>
      </div>
    </div>
  );
}

/** A line between two dots, stopping at their rims; `bow` bends it so that it stands out from the threads. */
function between(a: Spot, b: Spot, bow: number): string {
  const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1, gap = DOT + 6, ux = dx / d, uy = dy / d;
  const x1 = a.x + ux * gap, y1 = a.y + uy * gap, x2 = b.x - ux * gap, y2 = b.y - uy * gap;
  return bow
    ? `M${x1.toFixed(1)} ${y1.toFixed(1)}Q${((x1 + x2) / 2 - dy * bow).toFixed(1)} ${((y1 + y2) / 2 + dx * bow).toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`
    : `M${x1.toFixed(1)} ${y1.toFixed(1)}L${x2.toFixed(1)} ${y2.toFixed(1)}`;
}
