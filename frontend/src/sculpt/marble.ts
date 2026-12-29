// The sculptures, drawn by the graphics card: smooth stone and, below where you know the thing, flat planes. One context
// serves every sculpture on the page (browsers allow only a few), and what it draws is copied to where it belongs.
// Without WebGL2 there is paint.ts, and nobody has to know. How the light falls is in shaders.ts.

import { paint, type Pose, type Stone } from "./paint";
import { angleOf, HIGH, ROUND, TRIANGLES, type Corners } from "./planes";
import { LIT, PLANED, SLICED } from "./shaders";
import { ends, heightOf, SIDES, SLICES, type Radii } from "./slices";

const WALLS = SLICES * SIDES * 6, LID = SIDES * 3; // corners of triangles
const CUT = 6; // small triangles along the side of a plane
const EVERYWHERE = -9; // below everything
const LINE = 0.0065, LINE_PX = 1.1; // half the line between smooth and flat: a share of the height, but never thinner than you can see

interface Way { program: WebGLProgram; layout: WebGLVertexArrayObject; count: number; at: (name: string) => WebGLUniformLocation | null }
interface Marble { gl: WebGL2RenderingContext; canvas: HTMLCanvasElement; sliced: Way; planed: Way }
let made: Marble | null | undefined; // null: not here
const perSlice = new Float32Array(SLICES * 4), perCorner = new Float32Array((HIGH + 1) * ROUND * 4);

/** Which corners make the triangles: first the walls of every slice, then the lids. */
function wallsAndLids(): Uint32Array<ArrayBuffer> {
  const out = new Uint32Array(WALLS + SLICES * LID);
  let n = 0;
  for (let i = 0; i < SLICES; i++) for (let j = 0, at = i * (3 * SIDES + 1); j < SIDES; j++) { const a = at + j, b = at + ((j + 1) % SIDES); out.set([a, b, b + SIDES, a, b + SIDES, a + SIDES], n); n += 6; }
  for (let i = 0; i < SLICES; i++) for (let j = 0, at = i * (3 * SIDES + 1) + 2 * SIDES; j < SIDES; j++) { out.set([at + j, at + ((j + 1) % SIDES), at + SIDES], n); n += 3; }
  return out;
}

/** For every corner of every small triangle: which plane it is on, and where on it. */
function planes(): Float32Array<ArrayBuffer> {
  const out: number[] = [], number = ([row, n]: readonly [number, number]) => row * ROUND + ((n % ROUND) + ROUND) % ROUND, middle = (HIGH + 1) * ROUND;
  const all = [...TRIANGLES.map((t) => t.map(number)), ...Array.from({ length: ROUND }, (_, n) => [number([HIGH, n]), number([HIGH, n + 1]), middle])];
  for (const which of all) for (let a = 0; a < CUT; a++) for (let b = 0; b < CUT - a; b++) {
    const put = (x: number, y: number) => out.push(...which, 1 - (x + y) / CUT, x / CUT, y / CUT);
    put(a, b); put(a + 1, b); put(a, b + 1);
    if (a + b < CUT - 1) { put(a + 1, b); put(a + 1, b + 1); put(a, b + 1); }
  }
  return new Float32Array(out);
}

function make(): Marble | null {
  const canvas = document.createElement("canvas"), gl = canvas.getContext("webgl2", { antialias: true, alpha: true, premultipliedAlpha: true });
  if (!gl) return null;
  const way = (layOut: string, count: number, fill: (program: WebGLProgram) => void): Way | null => {
    const program = gl.createProgram();
    for (const [kind, source] of [[gl.VERTEX_SHADER, layOut], [gl.FRAGMENT_SHADER, LIT]] as const) {
      const shader = gl.createShader(kind)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) console.warn("No marble:", gl.getShaderInfoLog(shader));
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
    const layout = gl.createVertexArray(), known = new Map<string, WebGLUniformLocation | null>();
    gl.bindVertexArray(layout);
    fill(program);
    gl.useProgram(program);
    for (const [unit, name] of ["reach", "state", "corners"].entries()) gl.uniform1i(gl.getUniformLocation(program, name), unit);
    return { program, layout, count, at: (name) => { if (!known.has(name)) known.set(name, gl.getUniformLocation(program, name)); return known.get(name)!; } };
  };
  const sliced = way(SLICED, WALLS, () => {
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, wallsAndLids(), gl.STATIC_DRAW);
  });
  const corners = planes(), planed = way(PLANED, corners.length / 6, (program) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, corners, gl.STATIC_DRAW);
    for (const [n, name] of ["which", "share"].entries()) { const at = gl.getAttribLocation(program, name); gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 3, gl.FLOAT, false, 24, n * 12); }
  });
  if (!sliced || !planed) return null;
  for (const [unit, inside, width, height] of [[0, gl.R32F, SIDES, SLICES], [1, gl.RGBA32F, SLICES, 1], [2, gl.RGBA32F, ROUND, HIGH + 1]]) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    for (const side of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, side, gl.NEAREST);
    gl.texStorage2D(gl.TEXTURE_2D, 1, inside, width, height);
  }
  for (const what of [gl.DEPTH_TEST, gl.BLEND, gl.SCISSOR_TEST]) gl.enable(what);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  canvas.addEventListener("webglcontextlost", () => { made = undefined; }); // made again when it is needed
  return { gl, canvas, sliced, planed };
}

const TOO_SLOW_MS = 75, PATIENCE = 12;
let pace = 0, frames = 0;
/** Tells how long a frame took while something moved. A browser that only pretends to have a graphics card is given up on. */
export function frameTook(ms: number): void {
  if (!made) return;
  pace = frames ? pace * 0.85 + ms * 0.15 : ms;
  if (++frames > PATIENCE && pace > TOO_SLOW_MS) made = null;
}

/** Whether the graphics card does it. What it drew looks a little different, so a change means drawing all of it again. */
export const byCard = (): boolean => Boolean(made);

/** Draws a sculpture on a canvas of `width` × `height` pixels, `ratio` of them to a CSS pixel. */
export function carveOut(ctx: CanvasRenderingContext2D, width: number, height: number, ratio: number, r: Radii, stone: Stone, p: Pose, corners?: Corners): void {
  if (made === undefined) made = make();
  if (!made) { paint(ctx, r, stone, p); return; }
  const { gl, canvas, sliced, planed } = made, w = Math.max(1, Math.round(width)), h = Math.max(1, Math.round(height)), rough = p.front !== undefined && p.front >= 0;
  if (canvas.width < w || canvas.height < h) { canvas.width = Math.max(canvas.width, w); canvas.height = Math.max(canvas.height, h); }
  gl.viewport(0, 0, w, h);
  gl.scissor(0, 0, w, h);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  let moved = false;
  for (let i = 0; i < SLICES; i++) {
    perSlice.set([p.turn?.[i] ?? 0, p.lift?.[i] ?? 0, p.solid?.[i] ?? 1, 0], i * 4);
    moved ||= i > 0 && (Math.abs(perSlice[i * 4] - perSlice[i * 4 - 4]) > 1e-4 || Math.abs(perSlice[i * 4 + 1] - perSlice[i * 4 - 3]) > 1e-4 || perSlice[i * 4 + 2] < 1);
  }
  gl.activeTexture(gl.TEXTURE0);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, SIDES, SLICES, gl.RED, gl.FLOAT, r as Float32Array<ArrayBuffer>);
  gl.activeTexture(gl.TEXTURE1);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, SLICES, 1, gl.RGBA, gl.FLOAT, perSlice);
  const inPlanes = rough && corners !== undefined && corners.length > 0;
  if (inPlanes) {
    for (let row = 0, k = 0; row <= HIGH; row++) for (let n = 0; n < ROUND; n++, k++) perCorner.set([corners[k * 2], corners[k * 2 + 1], angleOf(row, n), 0], k * 4);
    gl.activeTexture(gl.TEXTURE2);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, ROUND, HIGH + 1, gl.RGBA, gl.FLOAT, perCorner);
  }
  const ready = (way: Way, part: number) => {
    gl.useProgram(way.program);
    gl.bindVertexArray(way.layout);
    gl.uniform4f(way.at("place"), p.x * ratio, p.y * ratio, p.k * ratio, p.tilt);
    gl.uniform2f(way.at("screen"), w, h);
    gl.uniform1f(way.at("yaw"), p.yaw);
    gl.uniform1f(way.at("lean"), p.tilt);
    gl.uniform1f(way.at("sun"), p.sun ?? 0);
    gl.uniform1f(way.at("grain"), stone.grain);
    gl.uniform1f(way.at("glass"), stone.glass ? 1 : 0);
    gl.uniform1f(way.at("eyes"), p.eyes ?? 0);
    gl.uniform1f(way.at("front"), rough ? heightOf(p.front!) : EVERYWHERE);
    gl.uniform1f(way.at("line"), Math.max(LINE, LINE_PX / (p.k * ratio)));
    gl.uniform1f(way.at("pixel"), 1 / (p.k * ratio));
    gl.uniform1i(way.at("part"), part);
    for (const name of ["light", "dark", "signal"] as const) gl.uniform3fv(way.at(name), stone.rgb[name]);
  };
  const top = ends(r)[1], all = () => {
    ready(sliced, inPlanes ? 1 : 0);
    gl.drawElements(gl.TRIANGLES, WALLS, gl.UNSIGNED_INT, 0);
    // The lids only show where nothing stands on them, or what does is on its way.
    if (moved) gl.drawElements(gl.TRIANGLES, SLICES * LID, gl.UNSIGNED_INT, WALLS * 4); else gl.drawElements(gl.TRIANGLES, LID, gl.UNSIGNED_INT, (WALLS + top * LID) * 4);
    if (inPlanes) { ready(planed, -1); gl.drawArrays(gl.TRIANGLES, 0, planed.count); }
  };
  if (stone.glass) { // you can look through it, so first find out what is in front, then draw only that
    gl.enable(gl.CULL_FACE);
    gl.colorMask(false, false, false, false);
    all();
    gl.colorMask(true, true, true, true);
    gl.depthFunc(gl.LEQUAL);
  }
  all();
  gl.depthFunc(gl.LESS);
  gl.disable(gl.CULL_FACE);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(canvas, 0, canvas.height - h, w, h, 0, 0, w, h);
  ctx.restore();
}
