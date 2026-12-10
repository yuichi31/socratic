import { useCallback, useEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import { IconArrowUpRight, IconCheck, IconEraser, IconHighlighter, IconPen, IconUndo } from "./Icons";

type Tool = "pen" | "arrow" | "highlight";

interface Point {
  x: number; // normalized [0, 1] across slide width
  y: number; // normalized [0, 1] across slide height
}

interface Stroke {
  tool: Tool;
  color: string;
  points: Point[];
}

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

const COLORS = [
  { hex: "#ef4444", label: "Red" },
  { hex: "#0f766e", label: "Teal" },
  { hex: "#2563eb", label: "Blue" },
  { hex: "#eab308", label: "Yellow" },
] as const;

interface Props {
  active: boolean;
  slideIndex: number;
  imgRef: RefObject<HTMLImageElement | null>;
  onSend: (png: Blob, summary?: string) => Promise<void> | void;
  onClose: () => void;
}

function drawStroke(ctx: CanvasRenderingContext2D, s: Stroke, w: number, h: number): void {
  if (s.points.length === 0) return;
  const scale = Math.max(w, h) / 900;
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = s.color;
  ctx.fillStyle = s.color;

  if (s.tool === "highlight") {
    ctx.globalAlpha = 0.34;
    ctx.lineWidth = Math.max(10, 16 * scale);
  } else {
    ctx.lineWidth = Math.max(2.5, 3.2 * scale);
  }

  if (s.tool === "arrow") {
    const start = s.points[0];
    const end = s.points[s.points.length - 1];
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
    const last = pts[pts.length - 1];
    ctx.lineTo(last.x * w, last.y * h);
  }
  ctx.stroke();
  ctx.restore();
}

/**
 * Transparent drawing overlay aligned precisely over the slide <img> element.
 * Composites the slide image + ink strokes onto an offscreen PNG when sent to the professor.
 */
export function SlideAnnotator({ active, slideIndex, imgRef, onSend, onClose }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [tool, setTool] = useState<Tool>("pen");
  const [color, setColor] = useState<string>(COLORS[0].hex);
  const [bySlide, setBySlide] = useState<Record<number, Stroke[]>>({});
  const [draft, setDraft] = useState<Stroke | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [box, setBox] = useState<Box>({ left: 0, top: 0, width: 0, height: 0 });

  const strokes = bySlide[slideIndex] ?? [];
  const hasVisible = active || strokes.length > 0;

  const syncBoxAndRedraw = useCallback(() => {
    const img = imgRef.current;
    const canvas = canvasRef.current;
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
    if (!canvas || nextBox.width <= 0 || nextBox.height <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(nextBox.width * dpr));
    const h = Math.max(1, Math.round(nextBox.height * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    for (const s of strokes) drawStroke(ctx, s, w, h);
    if (draft) drawStroke(ctx, draft, w, h);
  }, [imgRef, strokes, draft]);

  useEffect(() => {
    if (!hasVisible) return;
    syncBoxAndRedraw();
  }, [hasVisible, box, syncBoxAndRedraw]);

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
  }, [slideIndex]);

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
    e.currentTarget.setPointerCapture(e.pointerId);
    setStatus(null);
    setDraft({ tool, color, points: [pt] });
  };

  const onPointerMove = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!draft) return;
    const pt = toNormalized(e);
    if (!pt) return;
    setDraft((prev) =>
      prev ? { ...prev, points: prev.tool === "arrow" ? [prev.points[0], pt] : [...prev.points, pt] } : null,
    );
  };

  const finishStroke = () => {
    if (!draft) return;
    const finished = draft;
    setDraft(null);
    setBySlide((prev) => ({ ...prev, [slideIndex]: [...(prev[slideIndex] ?? []), finished] }));
  };

  const undo = () => {
    setBySlide((prev) => {
      const list = prev[slideIndex] ?? [];
      return list.length ? { ...prev, [slideIndex]: list.slice(0, -1) } : prev;
    });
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
      setStatus("Sent to professor.");
    } finally {
      setSending(false);
    }
  };

  if (!hasVisible) return null;

  return (
    <>
      <canvas
        ref={canvasRef}
        className={`slide-annotator-canvas ${active ? "interactive" : "passive"}`}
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
      {active && (
        <div className="annotator-bar glass-pill" role="toolbar" aria-label="Slide annotation tools">
          <div className="annotator-tools">
            {(["pen", "arrow", "highlight"] as const).map((t) => (
              <button
                key={t}
                type="button"
                className={tool === t ? "small toggle-pill on" : "ghost small toggle-pill"}
                onClick={() => setTool(t)}
              >
                {t === "pen" ? <IconPen size={13} /> : t === "arrow" ? <IconArrowUpRight size={13} /> : <IconHighlighter size={13} />}
                <span>{t === "pen" ? "Pen" : t === "arrow" ? "Arrow" : "Highlight"}</span>
              </button>
            ))}
          </div>
          <span className="dock-sep" aria-hidden="true" />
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
          <span className="dock-sep" aria-hidden="true" />
          <button type="button" className="ghost small" onClick={undo} disabled={strokes.length === 0}>
            <IconUndo size={13} /> Undo
          </button>
          <button type="button" className="ghost small" onClick={clear} disabled={strokes.length === 0}>
            <IconEraser size={13} /> Clear
          </button>
          <button type="button" className="small" onClick={() => void share()} disabled={sending}>
            {sending ? "Sending…" : "Show professor"}
          </button>
          <button type="button" className="ghost small" onClick={onClose}>
            <IconCheck size={13} /> Done
          </button>
          {status && <span className="annotator-status">{status}</span>}
        </div>
      )}
    </>
  );
}
