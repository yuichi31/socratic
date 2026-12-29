// How the graphics card sees a sculpture (marble.ts). Two ways to lay it out, as slices and as flat planes, and one way
// to light it: a lamp from the upper left, shadows the stone casts on itself, veins, and the sun behind it on its edges.

import { HIGH, ROUND } from "./planes";
import { SIDES, SLICES } from "./slices";

const COMMON = `#version 300 es
precision highp float;
precision highp int;
const int SLICES = ${SLICES}, SIDES = ${SIDES};
const float SLAB = 2.0 / float(SLICES), TURN = 6.28318530718;
const vec3 LIGHT = normalize(vec3(-0.62, -0.52, 0.62));
`;

/** What both ways of laying it out share: reading the stone, and where a point of it ends up. */
const STONE = `
uniform highp sampler2D reach, state; // how far the stone goes; per slice: turned by, lifted by, how solid
uniform vec4 place; // where the middle is on screen, how big, and how it leans
uniform vec2 screen;
uniform float yaw;
out vec3 normal_, at_, world_;
out vec2 made_; // how much light gets there, how hollow it lies
flat out float solid_;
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
float lightAt(vec3 p, vec3 n) {
  float shade = 0.0;
  for (int k = 1; k <= 14; k++) { float t = 0.018 * float(k) + 0.0035 * float(k * k); shade = max(shade, inside(p + n * 0.012 + LIGHT * t) / (0.02 + 0.09 * t)); }
  return 1.0 - clamp(shade, 0.0, 1.0);
}
void put(vec3 p, float a, float r) {
  world_ = p;
  at_ = vec3(r * sin(a), -r * cos(a), p.z);
  float ct = cos(place.w), st = sin(place.w);
  vec2 px = vec2(place.x + p.x * place.z, place.y - (p.z * ct + p.y * st) * place.z);
  gl_Position = vec4(px.x / screen.x * 2.0 - 1.0, 1.0 - px.y / screen.y * 2.0, (p.y * ct - p.z * st) * 0.25, 1.0);
}`;

/** Every slice leans from its own outline to the outline of the next, so a pile of them is smooth. */
export const SLICED = `${COMMON}${STONE}
void main() {
  int slab = gl_VertexID / (3 * SIDES + 1), n = gl_VertexID % (3 * SIDES + 1), side = n % SIDES; // its foot, its head, its lid, and the middle of that
  bool lid = n >= 2 * SIDES, above = n >= SIDES;
  vec4 s = texelFetch(state, ivec2(slab, 0), 0);
  solid_ = s.b;
  if (!there(slab) || s.b < 0.01) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  int row = above && there(slab + 1) ? slab + 1 : slab;
  float a = TURN * float(side) / float(SIDES), r = far(row, side), w = a + yaw + s.r;
  if (above && row == slab) r = clamp(r * 1.5 - far(slab - 1, side) * 0.5, 0.0, r); // the last one closes the way it was going
  if (n == 3 * SIDES) r = 0.0;
  vec3 out_ = vec3(sin(w), -cos(w), 0.0), round_ = vec3(cos(w), sin(w), 0.0);
  vec3 p = out_ * r + vec3(0.0, 0.0, -1.0 + SLAB * (float(slab) + (above ? 1.0 : 0.0)) + s.g);
  // The stone turns away as fast as its reach changes, round and up.
  float roundBy = (far(row, side + 1) - far(row, side - 1)) / (2.0 * TURN / float(SIDES)) / max(r, 0.02);
  int hi = there(row + 1) ? row + 1 : row, lo = there(row - 1) ? row - 1 : row;
  float upBy = (far(hi, side) - far(lo, side)) / (SLAB * float(max(1, hi - lo))), near = 0.0;
  normal_ = lid ? vec3(0.0, 0.0, 1.0) : normalize(out_ - round_ * roundBy - vec3(0.0, 0.0, upBy));
  if (!lid) for (int d = 3; d <= 11; d += 4) near += (there(row + d) && there(row - d) ? far(row + d, side) + far(row - d, side) - 2.0 * r : 0.0) + far(row, side + d) + far(row, side - d) - 2.0 * r;
  made_ = vec2(lid ? 1.0 : lightAt(p, normal_), near / 12.0);
  put(p, a, r);
}`;

/** The planes: real triangles, each cut into small ones so that shadows can fall across them. */
export const PLANED = `${COMMON}${STONE}
uniform highp sampler2D corners; // per corner: how far out, how high, in which direction
in vec3 which, share; // the three corners of its triangle, and where between them
vec3 corner(float n) {
  if (n >= ${((HIGH + 1) * ROUND).toFixed(1)}) return vec3(0.0, 0.0, texelFetch(corners, ivec2(0, ${HIGH}), 0).g); // the middle of the top
  vec4 c = texelFetch(corners, ivec2(int(n) % ${ROUND}, int(n) / ${ROUND}), 0);
  float a = c.b + yaw + texelFetch(state, ivec2(clamp(int((c.g + 1.0) / SLAB), 0, SLICES - 1), 0), 0).r;
  return vec3(c.r * sin(a), -c.r * cos(a), c.g);
}
void main() {
  vec3 a = corner(which.x), b = corner(which.y), c = corner(which.z), p = a * share.x + b * share.y + c * share.z;
  solid_ = 1.0;
  normal_ = normalize(cross(b - a, c - a));
  made_ = vec2(lightAt(p, normal_), 0.0);
  put(p, atan(p.x, -p.y) - yaw, length(p.xy));
}`;

export const LIT = `${COMMON}
uniform vec3 light, dark, signal;
uniform float lean, sun, grain, front; // front: how high the smooth part ends
uniform int part; // 1: only what is above that, -1: only what is below, 0: all of it
in vec3 normal_, at_, world_;
in vec2 made_;
flat in float solid_;
out vec4 color;
float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float noise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
void main() {
  float over = at_.z - front;
  if (float(part) * over < 0.0) discard;
  vec3 n = normalize(normal_), eye = vec3(0.0, -cos(lean), sin(lean));
  if (part == 0 && over < 0.0) { vec3 plane = normalize(cross(dFdx(world_), dFdy(world_))); n = plane * sign(dot(plane, eye)); }
  float facing = dot(n, LIGHT), lit = max(0.0, facing * 0.82 + 0.18) * mix(0.42, 1.0, made_.x);
  float sky = 0.5 + 0.5 * n.z, tone = 0.17 + 0.17 * sky + 0.7 * lit - clamp(made_.y * 9.0, -0.03, 0.4);
  float drift = noise(at_ * 1.9 + 4.0) * 5.0 + noise(at_ * 5.3) * 1.3 + noise(at_ * 13.0) * 0.35, vein = abs(sin(dot(at_, vec3(1.1, 0.7, 1.9)) + drift));
  tone -= grain * (smoothstep(0.09, 0.0, vein) * 0.8 + smoothstep(0.5, 0.0, vein) * 0.4) * smoothstep(0.35, 0.75, noise(at_ * 1.4 + 17.0));
  vec3 stone = mix(dark, light, clamp(tone, 0.0, 1.0));
  float edge = pow(1.0 - max(0.0, dot(n, eye)), 2.6);
  stone = mix(stone, signal, edge * sun * clamp(0.55 - 0.35 * facing, 0.0, 1.0));
  color = vec4(abs(over) < 0.0065 ? signal : stone, 1.0) * solid_;
}`;
