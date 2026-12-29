// The figures that were modelled rather than worked out. All by Poly Haven (polyhaven.com), CC0, prepared by
// scripts/prepare_figures.py: Marble Bust 01, Lion Head, Horse Statue 01, Concrete Cat Statue, Bull Head, Rubber
// Duck Toy. One is fetched when it is first needed, and kept.

import type { Reach } from "./block";
import type { Mesh } from "./surface";

/** As text in a script of its own: not every server hands out a file of no known kind. */
const FILES = import.meta.glob<string>("./figures/*.bin", { query: "?url&inline", import: "default" });
/** Files, even the small ones: a page may forbid fetching what is written inside a script. */
const RELIEFS = import.meta.glob<string>("./figures/*.webp", { query: "?url&no-inline", import: "default" });
const PACK = 1.25;
/** No wider than that, or it takes the place of the next. */
const WIDEST = { great: 0.95, topic: 0.72 };

export interface Modelled { mesh: Mesh; reach: Reach; relief: ImageBitmap }
const had = new Map<string, Promise<Modelled>>();

export async function loadFigure(id: string, as: keyof typeof WIDEST): Promise<Modelled> {
  if (!had.has(id)) { const asked = fetched(id); had.set(id, asked); asked.catch(() => had.delete(id)); }
  return fitted(await had.get(id)!, WIDEST[as]);
}

async function fetched(id: string): Promise<Modelled> {
  const [file, relief] = await Promise.all([FILES[`./figures/${id}.bin`](), RELIEFS[`./figures/${id}.webp`]().then((at) => fetch(at)).then((r) => r.blob()).then((b) => createImageBitmap(b))]);
  const bytes = Uint8Array.from(atob(file.slice(file.indexOf(",") + 1)), (c) => c.charCodeAt(0)).buffer;
  const [n, faces, columns, rows] = new Uint32Array(bytes, 0, 4), places = new DataView(bytes, 16, n * 8), ways = new Int8Array(bytes, 16 + n * 8, n * 4);
  const at = new Float32Array(n * 3), normal = new Float32Array(n * 3), open = new Float32Array(n), thick = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) { at[i * 3 + k] = (places.getInt16(i * 8 + k * 2, true) / 32767) * PACK; normal[i * 3 + k] = ways[i * 4 + k] / 127; }
    open[i] = places.getUint8(i * 8 + 6) / 255; thick[i] = places.getUint8(i * 8 + 7) / 255;
  }
  const uvAt = 16 + n * 12, facesAt = uvAt + n * 4;
  return {
    mesh: { at, normal, open, thick, uv: new Uint16Array(bytes, uvAt, n * 2), faces: new Uint16Array(bytes, facesAt, faces) },
    reach: { columns, rows, at: Float32Array.from(new Uint8Array(bytes, facesAt + faces * 2, columns * rows), (v) => (v / 255) * PACK) }, relief,
  };
}

/** The same, small enough, with its feet still on the ground. */
export function fitted(m: Modelled, widest: number): Modelled {
  const by = widest / m.reach.at.reduce((most, r) => Math.max(most, r), 0);
  if (by >= 1) return m;
  const { columns, rows } = m.reach, at = m.mesh.at.map((v, i) => (i % 3 === 1 ? (v + 1) * by - 1 : v * by));
  const reach = Float32Array.from(m.reach.at, (_, i) => { const row = Math.floor(i / columns), y = -1 + (2 * (row + 0.5)) / rows, from = Math.floor(((((y + 1) / by - 1) + 1) / 2) * rows); return from < rows ? m.reach.at[from * columns + (i % columns)] * by : 0; });
  return { ...m, mesh: { ...m.mesh, at, thick: m.mesh.thick.map((t) => t * by) }, reach: { columns, rows, at: reach } };
}
