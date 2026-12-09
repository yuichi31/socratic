// Rendering the tutor's diagrams in the browser (the Visual Worker's render step).
//
// The server sends Mermaid or SVG source; we turn it into Excalidraw elements
// (Mermaid becomes editable shapes; SVG becomes one image element) and a PNG
// of exactly what the student will see, which goes back for the vision check.
// Heavy libraries load on first use.

import type { DiagramFormat } from "../protocol";

export type SceneElement = { id: string; x: number; y: number; width: number; height: number; [key: string]: unknown };
export type SceneFiles = Record<string, { id: string; mimeType: string; dataURL: string; created: number }>;

export interface RenderedDiagram {
  elements: SceneElement[];
  files: SceneFiles;
  png: Blob;
}

const WHITE = { exportBackground: true, viewBackgroundColor: "#ffffff" };

export async function renderDiagram(format: DiagramFormat, source: string): Promise<RenderedDiagram> {
  return format === "mermaid" ? renderMermaid(source) : renderSvg(source);
}

async function renderMermaid(source: string): Promise<RenderedDiagram> {
  const [{ parseMermaidToExcalidraw }, excalidraw] = await Promise.all([
    import("@excalidraw/mermaid-to-excalidraw"),
    import("@excalidraw/excalidraw"),
  ]);
  const { elements: skeleton, files } = await parseMermaidToExcalidraw(source);
  const elements = excalidraw.convertToExcalidrawElements(skeleton as never, { regenerateIds: true }) as unknown as SceneElement[];
  if (elements.length === 0) throw new Error("the diagram has no elements");
  const png = await excalidraw.exportToBlob({
    elements: elements as never,
    files: (files ?? {}) as never,
    appState: WHITE as never,
    mimeType: "image/png",
    exportPadding: 24,
  });
  return { elements, files: (files ?? {}) as SceneFiles, png };
}

export function svgDataUrl(svg: string): string {
  const bytes = new TextEncoder().encode(svg);
  let binary = "";
  bytes.forEach((b) => (binary += String.fromCharCode(b)));
  return `data:image/svg+xml;base64,${btoa(binary)}`;
}

/** Width and height from an SVG's pixel width/height attributes, else its viewBox, clamped to [64, 4096]. */
export function svgSize(svg: string): { width: number; height: number } {
  const head = svg.slice(0, svg.indexOf(">") + 1);
  const attr = (name: string) => Number(new RegExp(`\\s${name}\\s*=\\s*["']([\\d.]+)(?:px)?["']`, "i").exec(head)?.[1] ?? NaN);
  const viewBox = /viewBox\s*=\s*["']\s*-?[\d.]+[\s,]+-?[\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)\s*["']/i.exec(head);
  const rawW = attr("width") || Number(viewBox?.[1]) || 800;
  const rawH = attr("height") || Number(viewBox?.[2]) || 500;
  const clamp = (n: number) => Math.min(4096, Math.max(64, Math.round(n)));
  return { width: clamp(rawW), height: clamp(rawH) };
}

async function renderSvg(source: string): Promise<RenderedDiagram> {
  const dataURL = svgDataUrl(source);
  const { width, height } = svgSize(source);
  const image = new Image();
  image.decoding = "async";
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error("the SVG could not be drawn (invalid markup)"));
    image.src = dataURL;
  });
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width);
  canvas.height = Math.round(height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2D canvas available");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const png = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("PNG export failed"))), "image/png"),
  );
  const { convertToExcalidrawElements } = await import("@excalidraw/excalidraw");
  const fileId = `svg-${Math.random().toString(36).slice(2, 10)}`;
  const elements = convertToExcalidrawElements(
    [{ type: "image", fileId, x: 0, y: 0, width, height }] as never,
    { regenerateIds: true },
  ) as unknown as SceneElement[];
  return { elements, files: { [fileId]: { id: fileId, mimeType: "image/svg+xml", dataURL, created: Date.now() } }, png };
}

/**
 * Move new elements so they sit to the right of what's already on the board
 * (top-aligned), instead of on top of the student's drawing.
 */
export function placeBeside<T extends { x: number; y: number; width: number; height: number }>(
  existing: readonly T[],
  incoming: readonly T[],
  gap = 80,
): T[] {
  if (incoming.length === 0) return [];
  const minX = Math.min(...incoming.map((e) => e.x));
  const minY = Math.min(...incoming.map((e) => e.y));
  const targetX = existing.length ? Math.max(...existing.map((e) => e.x + e.width)) + gap : 0;
  const targetY = existing.length ? Math.min(...existing.map((e) => e.y)) : 0;
  return incoming.map((e) => ({ ...e, x: e.x - minX + targetX, y: e.y - minY + targetY }));
}
