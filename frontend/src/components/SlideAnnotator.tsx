import { useCallback, useEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import type { AnnotationColor, SlideAnnotation } from "../protocol";
import {
  IconArrowUpRight,
  IconCircle,
  IconEraser,
  IconHighlighter,
  IconLaser,
  IconPen,
  IconSquare,
  IconUndo,
} from "./Icons";

type Tool = "pen" | "highlight" | "arrow" | "circle" | "box" | "laser";
type Thickness = "fine" | "medium" | "bold";

interface Point {
  x: number; // normalized [0, 1] across slide width
  y: number; // normalized [0, 1] across slide height
}

interface LaserPoint extends Point {
  t: number;
}

interface Stroke {
  tool: Exclude<Tool, "laser">;
  color: string;
  size: Thickness;
  points: Point[];
}

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

const COLORS = [
  { hex: "#e0533d", label: "Red" },
  { hex: "#0f766e", label: "Teal" },
  { hex: "#2563eb", label: "Blue" },
  { hex: "#e2a51f", label: "Amber" },
  { hex: "#14171a", label: "Ink" },
] as const;

const WIDTH_MULT: Record<Thickness, number> = {
  fine: 0.72,
  medium: 1.0,
  bold: 1.65,
};

const PROF_COLORS: Record<AnnotationColor, string> = {
  red: "#e0533d",
  teal: "#0d6e64",
  amber: "#d97706",
  blue: "#2563eb",
};

interface Props {
  active: boolean;
  slideIndex: number;
  imgRef: RefObject<HTMLImageElement | null>;
  professorAnnotations?: SlideAnnotation[];
  onClearProfessorAnnotations?: () => void;
  onSend: (png: Blob, summary?: string) => Promise<void> | void;
  onClose: () => void;
}

function drawStroke(ctx: CanvasRenderingContext2D, s: Stroke, w: number, h: number): void {
  if (s.points.length === 0) return;
  const scale = (Math.max(w, h) / 900) * WIDTH_MULT[s.size];
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = s.color;
  ctx.fillStyle = s.color;

  if (s.tool === "highlight") {
    ctx.globalAlpha = 0.34;
    ctx.lineWidth = Math.max(10, 16 * scale);
  } else {
    ctx.lineWidth = Math.max(2.2, 3.2 * scale);
  }

  const start = s.points[0];
  const end = s.points[s.points.length - 1];

  if (s.tool === "arrow") {
    const x1 = start.x * w;
    const y1 = start.y * h;
    const x2 = end.x * w;
    const y2 = end.y * h;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    const dx = x2 - x1;
    const dy = y2 - y1;
    const dist = Math.hypot(dx, dy);
    if (dist > 4) {
      const head = Math.max(10, 13 * scale);
      const angle = Math.atan2(dy, dx);
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - head * Math.cos(angle - Math.PI / 6), y2 - head * Math.sin(angle - Math.PI / 6));
      ctx.lineTo(x2 - head * Math.cos(angle + Math.PI / 6), y2 - head * Math.sin(angle + Math.PI / 6));
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
    return;
  }

  if (s.tool === "circle") {
    const cx = ((start.x + end.x) / 2) * w;
    const cy = ((start.y + end.y) / 2) * h;
    const rx = Math.max(6, (Math.abs(end.x - start.x) * w) / 2);
    const ry = Math.max(6, (Math.abs(end.y - start.y) * h) / 2);
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (s.tool === "box") {
    const rx = Math.min(start.x, end.x) * w;
    const ry = Math.min(start.y, end.y) * h;
    const rw = Math.max(8, Math.abs(end.x - start.x) * w);
    const rh = Math.max(8, Math.abs(end.y - start.y) * h);
    ctx.beginPath();
    ctx.rect(rx, ry, rw, rh);
    ctx.stroke();
    ctx.restore();
    return;
  }

  const pts = s.points;
  ctx.beginPath();
  ctx.moveTo(pts[0].x * w, pts[0].y * h);
  if (pts.length === 1) {
    ctx.lineTo(pts[0].x * w + 0.1, pts[0].y * h + 0.1);
  } else {
    for (let i = 1; i < pts.length - 1; i++) {
      const midX = ((pts[i].x + pts[i + 1].x) * w) / 2;
      const midY = ((pts[i].y + pts[i + 1].y) * h) / 2;
      ctx.quadraticCurveTo(pts[i].x * w, pts[i].y * h, midX, midY);
    }
    ctx.lineTo(end.x * w, end.y * h);
  }
  ctx.stroke();
  ctx.restore();
}

function drawLaserTrail(ctx: CanvasRenderingContext2D, trail: LaserPoint[], w: number, h: number, now: number): void {
  if (trail.length === 0) return;
  const maxAge = 900;
  for (let i = 1; i < trail.length; i++) {
    const age = now - trail[i].t;
    const alpha = Math.max(0, 1 - age / maxAge);
    if (alpha <= 0) continue;
    ctx.save();
    ctx.lineCap = "round";
    ctx.strokeStyle = `rgba(239, 68, 68, ${alpha * 0.85})`;
    ctx.lineWidth = Math.max(3, (w / 240) * alpha);
    ctx.shadowColor = "rgba(239, 68, 68, 0.7)";
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.moveTo(trail[i - 1].x * w, trail[i - 1].y * h);
    ctx.lineTo(trail[i].x * w, trail[i].y * h);
    ctx.stroke();
    ctx.restore();
  }
  const head = trail[trail.length - 1];
  const headAlpha = Math.max(0, 1 - (now - head.t) / maxAge);
  if (headAlpha > 0) {
    ctx.save();
    ctx.fillStyle = `rgba(239, 68, 68, ${headAlpha})`;
    ctx.shadowColor = "#e0533d";
    ctx.shadowBlur = 14;
    ctx.beginPath();
    ctx.arc(head.x * w, head.y * h, Math.max(5, w / 160), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

function computeProfShape(ann: SlideAnnotation) {
  const x = Math.max(0, Math.min(1000, ann.x));
  const y = Math.max(0, Math.min(1000, ann.y));
  const x2 = ann.x2 != null ? Math.max(0, Math.min(1000, ann.x2)) : null;
  const y2 = ann.y2 != null ? Math.max(0, Math.min(1000, ann.y2)) : null;

  if (ann.kind === "box" || ann.kind === "highlight") {
    if (x2 != null && y2 != null && x2 > x && y2 > y) {
      return { rx: x, ry: y, rw: Math.max(40, x2 - x), rh: Math.max(28, y2 - y), cx: (x + x2) / 2, cy: y };
    }
    const w = x2 != null ? Math.max(50, x2) : 240;
    const h = y2 != null ? Math.max(32, y2) : 70;
    return { rx: Math.max(0, x - w / 2), ry: Math.max(0, y - h / 2), rw: w, rh: h, cx: x, cy: Math.max(20, y - h / 2) };
  }
  if (ann.kind === "circle") {
    const rw = x2 != null ? Math.max(48, x2) : 170;
    const rh = y2 != null ? Math.max(36, y2) : 95;
    return { rx: rw / 2, ry: rh / 2, rw, rh, cx: x, cy: y };
  }
  return {
    rx: x,
    ry: y,
    rw: x2 ?? Math.min(960, x + 150),
    rh: y2 ?? y,
    cx: x,
    cy: y,
  };
}

/**
 * Zoom-style bi-directional slide annotation surface:
 *   - Professor vector annotations (animated circles, boxes, highlights, arrows, spotlights, callout pills)
 *   - Student transparent ink canvas (Pen, Highlight, Arrow, Circle, Box, Laser pointer) composited over slide PNG
 */
export function SlideAnnotator({
  active,
  slideIndex,
  imgRef,
  professorAnnotations = [],
  onClearProfessorAnnotations,
  onSend,
  onClose,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const laserTrailRef = useRef<LaserPoint[]>([]);
  const laserRafRef = useRef<number | null>(null);
  const [tool, setTool] = useState<Tool>("pen");
  const [color, setColor] = useState<string>(COLORS[0].hex);
  const [thickness, setThickness] = useState<Thickness>("medium");
  const [bySlide, setBySlide] = useState<Record<number, Stroke[]>>({});
  const [draft, setDraft] = useState<Stroke | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [box, setBox] = useState<Box>({ left: 0, top: 0, width: 0, height: 0 });

  const strokes = bySlide[slideIndex] ?? [];
  const hasStudentInk = active || strokes.length > 0;
  const hasVisible = hasStudentInk || professorAnnotations.length > 0;

  const paintCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || box.width <= 0 || box.height <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(box.width * dpr));
    const h = Math.max(1, Math.round(box.height * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    for (const s of strokes) drawStroke(ctx, s, w, h);
    if (draft) drawStroke(ctx, draft, w, h);
    const now = performance.now();
    laserTrailRef.current = laserTrailRef.current.filter((pt) => now - pt.t < 900);
    if (laserTrailRef.current.length > 0) drawLaserTrail(ctx, laserTrailRef.current, w, h, now);
  }, [box.height, box.width, draft, strokes]);

  const syncBoxAndRedraw = useCallback(() => {
    const img = imgRef.current;
    if (!img) return;
    const nextBox: Box = {
      left: img.offsetLeft,
      top: img.offsetTop,
      width: img.clientWidth,
      height: img.clientHeight,
    };
    setBox((prev) =>
      prev.left === nextBox.left &&
      prev.top === nextBox.top &&
      prev.width === nextBox.width &&
      prev.height === nextBox.height
        ? prev
        : nextBox,
    );
    paintCanvas();
  }, [imgRef, paintCanvas]);

  const runLaserLoop = useCallback(() => {
    if (laserRafRef.current !== null) return;
    const tick = () => {
      paintCanvas();
      if (laserTrailRef.current.length > 0) {
        laserRafRef.current = requestAnimationFrame(tick);
      } else {
        laserRafRef.current = null;
      }
    };
    laserRafRef.current = requestAnimationFrame(tick);
  }, [paintCanvas]);

  useEffect(() => {
    return () => {
      if (laserRafRef.current !== null) cancelAnimationFrame(laserRafRef.current);
    };
  }, []);

  useEffect(() => {
    if (!hasVisible) return;
    syncBoxAndRedraw();
  }, [hasVisible, box, paintCanvas, syncBoxAndRedraw]);

  useEffect(() => {
    if (!hasVisible) return;
    const img = imgRef.current;
    if (!img) return;
    const onLoad = () => syncBoxAndRedraw();
    img.addEventListener("load", onLoad);
    window.addEventListener("resize", syncBoxAndRedraw);
    let ro: ResizeObserver | undefined;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(() => syncBoxAndRedraw());
      ro.observe(img);
      if (img.parentElement) ro.observe(img.parentElement);
    }
    return () => {
      img.removeEventListener("load", onLoad);
      window.removeEventListener("resize", syncBoxAndRedraw);
      ro?.disconnect();
    };
  }, [hasVisible, slideIndex, imgRef, syncBoxAndRedraw]);

  useEffect(() => {
    setDraft(null);
    setStatus(null);
    laserTrailRef.current = [];
  }, [slideIndex]);

  const undo = useCallback(() => {
    setBySlide((prev) => {
      const list = prev[slideIndex] ?? [];
      return list.length ? { ...prev, [slideIndex]: list.slice(0, -1) } : prev;
    });
  }, [slideIndex]);

  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        undo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, undo]);

  const toNormalized = (e: PointerEvent<HTMLCanvasElement>): Point | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    };
  };

  const onPointerDown = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!active) return;
    const pt = toNormalized(e);
    if (!pt) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore synthetic pointer events */
    }
    setStatus(null);
    if (tool === "laser") {
      laserTrailRef.current.push({ ...pt, t: performance.now() });
      runLaserLoop();
      return;
    }
    setDraft({ tool, color, size: thickness, points: [pt] });
  };

  const onPointerMove = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!active) return;
    if (tool === "laser" && e.buttons > 0) {
      const pt = toNormalized(e);
      if (!pt) return;
      laserTrailRef.current.push({ ...pt, t: performance.now() });
      runLaserLoop();
      return;
    }
    if (!draft) return;
    const pt = toNormalized(e);
    if (!pt) return;
    const twoPoint = draft.tool === "arrow" || draft.tool === "circle" || draft.tool === "box";
    setDraft((prev) =>
      prev ? { ...prev, points: twoPoint ? [prev.points[0], pt] : [...prev.points, pt] } : null,
    );
  };

  const finishStroke = () => {
    if (!draft) return;
    const finished = draft;
    setDraft(null);
    setBySlide((prev) => ({ ...prev, [slideIndex]: [...(prev[slideIndex] ?? []), finished] }));
  };

  const clear = () => {
    setStatus(null);
    setBySlide((prev) => ({ ...prev, [slideIndex]: [] }));
  };

  const share = async () => {
    if (strokes.length === 0) {
      setStatus("Draw on the slide first.");
      return;
    }
    setSending(true);
    try {
      const img = imgRef.current;
      const readyImg = Boolean(img && img.complete && img.naturalWidth > 0);
      let w = readyImg && img ? img.naturalWidth : 1280;
      let h = readyImg && img ? img.naturalHeight : 720;
      if (w > 1600) {
        h = Math.round((h * 1600) / w);
        w = 1600;
      }
      const offscreen = document.createElement("canvas");
      offscreen.width = w;
      offscreen.height = h;
      const ctx = offscreen.getContext("2d");
      if (!ctx) return;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, w, h);
      if (readyImg && img) ctx.drawImage(img, 0, 0, w, h);
      for (const s of strokes) drawStroke(ctx, s, w, h);
      const blob = await new Promise<Blob | null>((resolve) => offscreen.toBlob(resolve, "image/png"));
      if (!blob) return;
      await onSend(blob, `Student drew annotations on slide ${slideIndex + 1}.`);
      setStatus("Sent");
    } finally {
      setSending(false);
    }
  };

  if (!hasVisible) return null;

  return (
    <>
      {professorAnnotations.length > 0 && box.width > 0 && (
        <>
          <svg
            className="prof-annotations-svg"
            viewBox="0 0 1000 1000"
            preserveAspectRatio="none"
            style={{
              left: `${box.left}px`,
              top: `${box.top}px`,
              width: `${box.width}px`,
              height: `${box.height}px`,
            }}
            aria-hidden="true"
          >
            <defs>
              {(["red", "teal", "amber", "blue"] as const).map((cname) => (
                <marker
                  key={cname}
                  id={`prof-arrow-${cname}`}
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" fill={PROF_COLORS[cname]} />
                </marker>
              ))}
            </defs>

            {professorAnnotations.map((ann) => {
              const stroke = PROF_COLORS[ann.color] ?? PROF_COLORS.red;
              const geom = computeProfShape(ann);
              if (ann.kind === "circle") {
                return (
                  <ellipse
                    key={ann.annotation_id}
                    pathLength={1} className="prof-ann-stroke"
                    cx={geom.cx}
                    cy={geom.cy}
                    rx={geom.rx}
                    ry={geom.ry}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={3.2}
                    vectorEffect="non-scaling-stroke"
                  />
                );
              }
              if (ann.kind === "box") {
                return (
                  <rect
                    key={ann.annotation_id}
                    pathLength={1} className="prof-ann-stroke"
                    x={geom.rx}
                    y={geom.ry}
                    width={geom.rw}
                    height={geom.rh}
                    rx={12}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={3}
                    vectorEffect="non-scaling-stroke"
                  />
                );
              }
              if (ann.kind === "highlight") {
                return (
                  <rect
                    key={ann.annotation_id}
                    className="prof-ann-highlight"
                    x={geom.rx}
                    y={geom.ry}
                    width={geom.rw}
                    height={geom.rh}
                    rx={8}
                    fill={stroke}
                    fillOpacity={0.22}
                    stroke={stroke}
                    strokeOpacity={0.45}
                    strokeWidth={1.5}
                    vectorEffect="non-scaling-stroke"
                  />
                );
              }
              if (ann.kind === "arrow") {
                return (
                  <line
                    key={ann.annotation_id}
                    pathLength={1} className="prof-ann-stroke"
                    x1={geom.rx}
                    y1={geom.ry}
                    x2={geom.rw}
                    y2={geom.rh}
                    stroke={stroke}
                    strokeWidth={3.2}
                    markerEnd={`url(#prof-arrow-${ann.color})`}
                    vectorEffect="non-scaling-stroke"
                  />
                );
              }
              if (ann.kind === "spotlight") {
                return (
                  <g key={ann.annotation_id} className="prof-ann-spotlight">
                    <circle
                      cx={ann.x}
                      cy={ann.y}
                      r={36}
                      fill={stroke}
                      fillOpacity={0.14}
                      stroke={stroke}
                      strokeWidth={2.5}
                      vectorEffect="non-scaling-stroke"
                    />
                    <circle cx={ann.x} cy={ann.y} r={9} fill={stroke} />
                  </g>
                );
              }
              return (
                <circle
                  key={ann.annotation_id}
                  cx={ann.x}
                  cy={ann.y}
                  r={7}
                  fill={stroke}
                />
              );
            })}
          </svg>

          <div
            className="prof-labels-layer"
            style={{
              left: `${box.left}px`,
              top: `${box.top}px`,
              width: `${box.width}px`,
              height: `${box.height}px`,
            }}
            aria-hidden="true"
          >
            {professorAnnotations.map((ann) => {
              if (!ann.label?.trim()) return null;
              const geom = computeProfShape(ann);
              // On a box, a tab on its top right corner: over the line, not over what the box is about.
              const tab = ann.kind === "box" || ann.kind === "highlight";
              const leftPct = Math.max(8, Math.min(92, (ann.kind === "arrow" ? geom.rx : geom.cx) / 10));
              const topPct = Math.max(7, Math.min(94, ((ann.kind === "circle" ? geom.cy - geom.ry : geom.cy) / 10) - 2));
              return (
                <span
                  key={`${ann.annotation_id}:lbl`}
                  className={`prof-ann-label color-${ann.color}${tab ? " tab" : ""}`}
                  style={tab ? { left: `${Math.min(99, (geom.rx + geom.rw) / 10)}%`, top: `${Math.max(3, geom.ry / 10)}%` } : { left: `${leftPct}%`, top: `${topPct}%` }}
                >
                  {ann.label}
                </span>
              );
            })}
          </div>

          {onClearProfessorAnnotations && (
            <button type="button" className="btn compact prof-ann-clear" onClick={onClearProfessorAnnotations}>
              Clear marks
            </button>
          )}
        </>
      )}

      {hasStudentInk && (
        <canvas
          ref={canvasRef}
          className={`slide-annotator-canvas ${active ? "interactive" : "passive"} tool-${tool}`}
          style={{
            left: `${box.left}px`,
            top: `${box.top}px`,
            width: `${box.width}px`,
            height: `${box.height}px`,
          }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={finishStroke}
          onPointerCancel={finishStroke}
        />
      )}

      {active && (
        <div className="annotator-bar" role="toolbar" aria-label="Slide annotation tools">
          <div className="annotator-tools">
            {(
              [
                { id: "pen", label: "Pen", icon: <IconPen size={16} /> },
                { id: "highlight", label: "Highlight", icon: <IconHighlighter size={16} /> },
                { id: "arrow", label: "Arrow", icon: <IconArrowUpRight size={16} /> },
                { id: "circle", label: "Circle", icon: <IconCircle size={16} /> },
                { id: "box", label: "Box", icon: <IconSquare size={16} /> },
                { id: "laser", label: "Laser", icon: <IconLaser size={16} /> },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                className="icon-btn"
                aria-pressed={tool === t.id}
                aria-label={t.label}
                title={t.label}
                onClick={() => setTool(t.id)}
              >
                {t.icon}
              </button>
            ))}
          </div>
          <div className="annotator-colors">
            {COLORS.map((c) => (
              <button
                key={c.hex}
                type="button"
                className={`color-dot ${color === c.hex ? "selected" : ""}`}
                style={{ backgroundColor: c.hex }}
                aria-label={c.label}
                onClick={() => setColor(c.hex)}
              />
            ))}
          </div>
          <div className="annotator-widths" role="group" aria-label="Stroke weight">
            {(["fine", "medium", "bold"] as const).map((w) => (
              <button
                key={w}
                type="button"
                className="icon-btn"
                aria-pressed={thickness === w}
                aria-label={`${w} line`}
                title={`${w} line`}
                onClick={() => setThickness(w)}
              >
                {w === "fine" ? "S" : w === "medium" ? "M" : "L"}
              </button>
            ))}
          </div>
          <button type="button" className="icon-btn" aria-label="Undo" title="Undo" onClick={undo} disabled={strokes.length === 0}>
            <IconUndo size={16} />
          </button>
          <button type="button" className="icon-btn" aria-label="Clear" title="Clear" onClick={clear} disabled={strokes.length === 0}>
            <IconEraser size={16} />
          </button>
          <button type="button" className="btn compact primary" onClick={() => void share()} disabled={sending}>
            {sending ? "Sending" : "Show the tutor"}
          </button>
          <button type="button" className="btn compact quiet" onClick={onClose}>
            Done
          </button>
          {status && <span className="annotator-status">{status}</span>}
        </div>
      )}
    </>
  );
}
