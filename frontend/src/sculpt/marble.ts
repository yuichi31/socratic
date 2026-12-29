// The same slices as paint.ts, drawn by the graphics card: smooth stone, soft shadows it casts on itself, and the warm
// edge of the sun behind it. One context serves every sculpture on the page (browsers allow only a few), and what it
// draws is copied to where it belongs. Without WebGL2 there is paint.ts, and nobody has to know.

import { heightOf, SIDES, SLICES, type Radii } from "./forms";
import { paint, type Pose, type Stone } from "./paint";

const VERTEX = `#version 300 es
precision highp float;
const int SLICES = ${SLICES}, SIDES = ${SIDES};
const float SLAB = 2.0 / float(SLICES), TURN = 6.28318530718;
const vec3 LIGHT = normalize(vec3(-0.62, -0.52, 0.62));
uniform highp sampler2D reach, state; // how far the stone goes; per slice: turned by, lifted by, how solid
uniform vec4 place; // where the middle is on screen, how big, and how it leans
uniform vec2 screen;
uniform float yaw;
uniform int worked;
out vec3 normal_, at_;
out vec2 made_; // how much light gets there, how hollow it lies
flat out float solid_;
flat out int front_;
float far(int i, int j) { return texelFetch(reach, ivec2((j + SIDES) % SIDES, clamp(i, 0, SLICES - 1)), 0).r; }
bool there(int i) { return i >= 0 && i < SLICES && far(i, 0) + far(i, SIDES / 4) + far(i, SIDES / 2) > 0.004; }
float inside(vec3 p) { // how deep a point lies in the stone
  float row = (p.z + 1.0) / SLAB - 0.5;
  int i = int(floor(row));
  if (i < 0 || i >= SLICES - 1) return -1.0;
  float a = (atan(p.x, -p.y) - yaw - texelFetch(state, ivec2(i, 0), 0).r) / TURN * float(SIDES), j = floor(a);
  int k = int(j) + 4 * SIDES;
  return mix(mix(far(i, k), far(i, k + 1), a - j), mix(far(i + 1, k), far(i + 1, k + 1), a - j), row - float(i)) - length(p.xy);
}
void main() {
  int slab = gl_VertexID / (3 * SIDES + 1), n = gl_VertexID % (3 * SIDES + 1), side = n % SIDES; // its foot, its head, its lid, and the middle of that
  bool lid = n >= 2 * SIDES, above = n >= SIDES;
  vec4 s = texelFetch(state, ivec2(slab, 0), 0);
  solid_ = s.b;
  front_ = slab == worked ? 1 : 0;
  if (!there(slab) || s.b < 0.01) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  int row = above && there(slab + 1) ? slab + 1 : slab;
  float a = TURN * float(side) / float(SIDES) + yaw + s.r, r = far(row, side);
  if (above && row == slab) r = clamp(r * 1.5 - far(slab - 1, side) * 0.5, 0.0, r); // the last one closes the way it was going
  if (n == 3 * SIDES) r = 0.0;
  vec3 out_ = vec3(sin(a), -cos(a), 0.0), round_ = vec3(cos(a), sin(a), 0.0);
  vec3 p = out_ * r + vec3(0.0, 0.0, -1.0 + SLAB * (float(slab) + (above ? 1.0 : 0.0)) + s.g);
  // The stone turns away as fast as its reach changes, round and up.
  float roundBy = (far(row, side + 1) - far(row, side - 1)) / (2.0 * TURN / float(SIDES)) / max(r, 0.02);
  int hi = there(row + 1) ? row + 1 : row, lo = there(row - 1) ? row - 1 : row;
  float upBy = (far(hi, side) - far(lo, side)) / (SLAB * float(max(1, hi - lo)));
  normal_ = lid ? vec3(0.0, 0.0, 1.0) : normalize(out_ - round_ * roundBy - vec3(0.0, 0.0, upBy));
  float near = 0.0, shade = 0.0;
  if (!lid) for (int d = 3; d <= 11; d += 4) near += (there(row + d) && there(row - d) ? far(row + d, side) + far(row - d, side) - 2.0 * r : 0.0) + far(row, side + d) + far(row, side - d) - 2.0 * r;
  if (!lid) for (int k = 1; k <= 14; k++) { float t = 0.018 * float(k) + 0.0035 * float(k * k); shade = max(shade, inside(p + normal_ * 0.012 + LIGHT * t) / (0.02 + 0.09 * t)); }
  made_ = vec2(1.0 - clamp(shade, 0.0, 1.0), near / 12.0);
  at_ = vec3(r * sin(a - yaw), -r * cos(a - yaw), p.z);
  float ct = cos(place.w), st = sin(place.w);
  vec2 px = vec2(place.x + p.x * place.z, place.y - (p.z * ct + p.y * st) * place.z);
  gl_Position = vec4(px.x / screen.x * 2.0 - 1.0, 1.0 - px.y / screen.y * 2.0, (p.y * ct - p.z * st) * 0.25, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
const vec3 LIGHT = normalize(vec3(-0.62, -0.52, 0.62));
uniform vec3 light, dark, signal;
uniform float lean, sun, grain, rough; // rough: how high the stone is still uncut
in vec3 normal_, at_;
in vec2 made_;
flat in float solid_;
flat in int front_;
out vec4 color;
float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float noise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
void main() {
  vec3 n = normalize(normal_), eye = vec3(0.0, -cos(lean), sin(lean));
  float uncut = smoothstep(0.0, -0.03, at_.z - rough), across = abs(at_.x) > abs(at_.y) ? at_.y : at_.x;
  if (uncut > 0.0) { // the chisel goes over it slantwise
    vec3 q = vec3((across + at_.z * 0.55) * 34.0, (at_.z - across * 0.55) * 6.0, sign(at_.x + at_.y) * 3.0);
    float here = noise(q), by = noise(q + vec3(0.6, 0.0, 0.0)) - here, up = noise(q + vec3(0.0, 0.6, 0.0)) - here;
    n = normalize(n + uncut * vec3(by, by, up * 0.7 - by * 0.5) * 0.55);
  }
  float facing = dot(n, LIGHT), lit = max(0.0, facing * 0.82 + 0.18) * mix(0.42, 1.0, made_.x);
  float sky = 0.5 + 0.5 * n.z, tone = 0.17 + 0.17 * sky + 0.7 * lit - clamp(made_.y * 9.0, -0.03, 0.4);
  float drift = noise(at_ * 1.9 + 4.0) * 5.0 + noise(at_ * 5.3) * 1.3 + noise(at_ * 13.0) * 0.35;
  float vein = abs(sin(dot(at_, vec3(1.1, 0.7, 1.9)) + drift));
  tone -= grain * (smoothstep(0.09, 0.0, vein) * 0.8 + smoothstep(0.5, 0.0, vein) * 0.4) * smoothstep(0.35, 0.75, noise(at_ * 1.4 + 17.0));
  vec3 stone = mix(dark, light, clamp(tone, 0.0, 1.0));
  float edge = pow(1.0 - max(0.0, dot(n, eye)), 2.6);
  stone = mix(stone, signal, edge * sun * clamp(0.55 - 0.35 * facing, 0.0, 1.0));
  color = vec4(front_ == 1 ? signal : stone, 1.0) * solid_;
}`;

interface Marble { gl: WebGL2RenderingContext; canvas: HTMLCanvasElement; at: (name: string) => WebGLUniformLocation | null; reach: WebGLTexture; state: WebGLTexture }
let made: Marble | null | undefined; // null: not here
const slices = new Float32Array(SLICES * 4);
const WALLS = SLICES * SIDES * 6, LID = SIDES * 3;
/** Which corners make the triangles: first the walls of every slice, then the lids. */
function corners(): Uint32Array<ArrayBuffer> {
  const out = new Uint32Array(WALLS + SLICES * LID);
  let n = 0;
  for (let i = 0; i < SLICES; i++) for (let j = 0, at = i * (3 * SIDES + 1); j < SIDES; j++) { const a = at + j, b = at + ((j + 1) % SIDES); out.set([a, b, b + SIDES, a, b + SIDES, a + SIDES], n); n += 6; }
  for (let i = 0; i < SLICES; i++) for (let j = 0, at = i * (3 * SIDES + 1) + 2 * SIDES; j < SIDES; j++) { out.set([at + j, at + ((j + 1) % SIDES), at + SIDES], n); n += 3; }
  return out;
}

function make(): Marble | null {
  const canvas = document.createElement("canvas"), gl = canvas.getContext("webgl2", { antialias: true, alpha: true, premultipliedAlpha: true, powerPreference: "low-power" });
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [kind, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(kind)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) { console.warn("No marble:", gl.getShaderInfoLog(shader)); return null; }
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { console.warn("No marble:", gl.getProgramInfoLog(program)); return null; }
  gl.useProgram(program);
  gl.bindVertexArray(gl.createVertexArray());
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, corners(), gl.STATIC_DRAW);
  const sheet = (unit: number, name: string, width: number, height: number, inside: number) => {
    const texture = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    for (const side of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, side, gl.NEAREST);
    gl.texStorage2D(gl.TEXTURE_2D, 1, inside, width, height);
    gl.uniform1i(gl.getUniformLocation(program, name), unit);
    return texture;
  };
  const reach = sheet(0, "reach", SIDES, SLICES, gl.R32F), state = sheet(1, "state", SLICES, 1, gl.RGBA32F);
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  const known = new Map<string, WebGLUniformLocation | null>();
  canvas.addEventListener("webglcontextlost", () => { made = undefined; }); // made again when it is needed
  return { gl, canvas, reach, state, at: (name) => { if (!known.has(name)) known.set(name, gl.getUniformLocation(program, name)); return known.get(name)!; } };
}

/** Draws a sculpture on a canvas of `width` × `height` pixels, `ratio` of them to a CSS pixel. */
export function carveOut(ctx: CanvasRenderingContext2D, width: number, height: number, ratio: number, r: Radii, stone: Stone, p: Pose): void {
  if (made === undefined) made = make();
  if (!made) { paint(ctx, r, stone, p); return; }
  const { gl, canvas, at } = made, w = Math.max(1, Math.round(width)), h = Math.max(1, Math.round(height));
  if (canvas.width < w || canvas.height < h) { canvas.width = Math.max(canvas.width, w); canvas.height = Math.max(canvas.height, h); }
  gl.viewport(0, 0, w, h);
  gl.enable(gl.SCISSOR_TEST);
  gl.scissor(0, 0, w, h);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  for (let i = 0; i < SLICES; i++) { slices[i * 4] = p.turn?.[i] ?? 0; slices[i * 4 + 1] = p.lift?.[i] ?? 0; slices[i * 4 + 2] = p.solid?.[i] ?? 1; }
  gl.activeTexture(gl.TEXTURE0);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, SIDES, SLICES, gl.RED, gl.FLOAT, r as Float32Array<ArrayBuffer>);
  gl.activeTexture(gl.TEXTURE1);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, SLICES, 1, gl.RGBA, gl.FLOAT, slices);
  gl.uniform4f(at("place"), p.x * ratio, p.y * ratio, p.k * ratio, p.tilt);
  gl.uniform2f(at("screen"), w, h);
  gl.uniform1f(at("yaw"), p.yaw);
  gl.uniform1f(at("lean"), p.tilt);
  gl.uniform1f(at("sun"), p.sun ?? 0);
  gl.uniform1f(at("grain"), stone.grain);
  gl.uniform1f(at("rough"), (p.at ?? -1) < 0 ? -2 : heightOf(p.at!));
  gl.uniform1i(at("worked"), p.at ?? -1);
  gl.uniform3fv(at("light"), stone.rgb.light);
  gl.uniform3fv(at("dark"), stone.rgb.dark);
  gl.uniform3fv(at("signal"), stone.rgb.signal);
  gl.drawElements(gl.TRIANGLES, WALLS, gl.UNSIGNED_INT, 0);
  // The lids only show where nothing stands on them, or what does is on its way.
  let top = SLICES - 1, moved = false;
  while (top > 0 && r[top * SIDES] + r[top * SIDES + SIDES / 4] + r[top * SIDES + SIDES / 2] <= 0.004) top--;
  for (let i = 4; !moved && i < slices.length; i++) moved = Math.abs(slices[i] - slices[i - 4]) > 1e-4;
  if (moved) gl.drawElements(gl.TRIANGLES, SLICES * LID, gl.UNSIGNED_INT, WALLS * 4); else gl.drawElements(gl.TRIANGLES, LID, gl.UNSIGNED_INT, (WALLS + top * LID) * 4);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(canvas, 0, canvas.height - h, w, h, 0, 0, w, h);
  ctx.restore();
}

/** Whether the graphics card does it: then every frame can have all the sides. */
export const isQuick = () => Boolean(made);
