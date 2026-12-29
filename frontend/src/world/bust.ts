// The figure in the big block: a marble bust (Poly Haven, "Marble Bust 01", CC0), prepared by scripts/prepare_bust.py.

import type { Reach } from "./block";
import type { Mesh } from "./surface";
import file from "./bust.bin?url&inline"; // as text in this module, which is loaded when it is needed: not every server hands out a file of no known kind
import relief from "./bust-relief.webp?url";

const PACK = 1.25;

export async function loadBust(): Promise<{ mesh: Mesh; reach: Reach; relief: ImageBitmap }> {
  const bytes = Uint8Array.from(atob(file.slice(file.indexOf(",") + 1)), (c) => c.charCodeAt(0)).buffer, picture = await fetch(relief).then((r) => r.blob()).then((b) => createImageBitmap(b));
  const [n, faces, columns, rows] = new Uint32Array(bytes, 0, 4), places = new DataView(bytes, 16, n * 8), ways = new Int8Array(bytes, 16 + n * 8, n * 4);
  const at = new Float32Array(n * 3), normal = new Float32Array(n * 3), open = new Float32Array(n), thick = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) { at[i * 3 + k] = (places.getInt16(i * 8 + k * 2, true) / 32767) * PACK; normal[i * 3 + k] = ways[i * 4 + k] / 127; }
    open[i] = places.getUint8(i * 8 + 6) / 255; thick[i] = places.getUint8(i * 8 + 7) / 255;
  }
  const uvAt = 16 + n * 12, facesAt = uvAt + n * 4;
  return {
    mesh: { at, normal, open, thick, uv: new Uint16Array(bytes, uvAt, n * 2), faces: new Uint16Array(bytes, facesAt, faces) },
    reach: { columns, rows, at: Float32Array.from(new Uint8Array(bytes, facesAt + faces * 2, columns * rows), (v) => (v / 255) * PACK) }, relief: picture,
  };
}
