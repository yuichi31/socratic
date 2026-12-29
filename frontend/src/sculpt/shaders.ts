// How the graphics card sees a sculpture (marble.ts). Two ways to lay it out, as slices and as flat planes, and one way
// to light it: a lamp from the upper left, shadows the stone casts on itself, veins, and the sun behind it on its edges. By night the stone
// is not marble but obsidian: black glass that shows the room, chipped in flakes and mended with gold.

import { HIGH, ROUND } from "./planes";
import { SIDES, SLICES } from "./slices";
import { EYE } from "./socrates";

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
uniform float yaw, glass;
out vec3 normal_, at_, world_;
out vec2 made_; // how much light gets there, how hollow it lies
out float thick_; // how much glass you look through there
out float rim_; // on a flake of glass: how far from where it was struck
flat out float solid_;
flat out vec3 struck_, middle_;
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
float through(vec3 p, vec3 n) {
  vec3 into = vec3(0.0, cos(place.w), -sin(place.w));
  float sum = 0.0;
  for (int k = 0; k < 16; k++) sum += 0.07 * smoothstep(-0.02, 0.02, inside(p - n * 0.02 + into * (0.035 + 0.07 * float(k))));
  return sum;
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
  if (above && row == slab) r = far(row, 0) + far(row, SIDES / 4) + far(row, SIDES / 2) + far(row, 3 * SIDES / 4) < 0.62 ? 0.0 : clamp(r * 1.5 - far(slab - 1, side) * 0.5, 0.0, r); // the last one closes the way it was going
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
  rim_ = 0.0;
  thick_ = glass > 0.5 && !lid ? through(p, normal_) : 1.0;
  struck_ = middle_ = vec3(0.0);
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
  struck_ = a;
  middle_ = (a + b + c) / 3.0;
  rim_ = 1.0;
  thick_ = glass > 0.5 ? through(p, normal_) : 1.0;
  put(p, atan(p.x, -p.y) - yaw, length(p.xy));
}`;

export const LIT = `${COMMON}
uniform vec3 light, dark, signal;
uniform float lean, sun, grain, front, line, pixel; // front: how high the smooth part ends, and how wide the line there is
uniform float glass, eyes; // glass: not marble but obsidian; eyes: gold in the pupils of Socrates
uniform int part; // 1: only what is above that, -1: only what is below, 0: all of it
in vec3 normal_, at_, world_;
in vec2 made_;
in float rim_, thick_;
flat in float solid_;
flat in vec3 struck_, middle_;
out vec4 color;
float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float noise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
// The room that shows in black glass: a window up on the left, a strip of light on the right, a floor, and the sun behind.
vec3 room(vec3 d) {
  vec2 window = vec2(dot(d, normalize(vec3(0.62, -0.78, 0.0))), d.z - 0.5) / max(0.05, dot(d, LIGHT));
  float pane = smoothstep(0.62, 0.5, abs(window.x + 0.05)) * smoothstep(0.52, 0.42, abs(window.y)) * step(0.0, dot(d, LIGHT)) * (1.0 - 0.75 * smoothstep(0.03, 0.015, abs(window.x + 0.05)) );
  float strip = smoothstep(0.1, 0.02, abs(atan(d.x, -d.y) - 1.35)) * smoothstep(-0.35, -0.1, d.z) * smoothstep(0.85, 0.6, d.z);
  float sky = smoothstep(-0.2, 1.0, d.z), ground = smoothstep(0.0, -0.9, d.z);
  float glow = pow(max(0.0, dot(d, LIGHT)), 2.5) * 0.62 + pow(max(0.0, dot(d, normalize(vec3(0.9, -0.3, 0.15)))), 5.0) * 0.4 + pow(max(0.0, dot(d, normalize(vec3(-0.5, -0.6, -0.6)))), 6.0) * 0.16;
  return light * (pane * 1.2 + strip * 0.6 + sky * 0.2 + ground * 0.07 + glow) + signal * sun * smoothstep(0.25, 0.95, d.y) * 0.95;
}
void main() {
  float over = at_.z - front;
  if (float(part) * over < 0.0) discard;
  vec3 n = normalize(normal_), eye = vec3(0.0, -cos(lean), sin(lean));
  if (part == 0 && over < 0.0) { vec3 plane = normalize(cross(dFdx(world_), dFdy(world_))); n = plane * sign(dot(plane, eye)); }
  if (abs(over) < line) { color = vec4(signal, 1.0) * solid_; return; }
  float inlay = eyes * smoothstep(0.0215, 0.0175, length(vec2(abs(at_.x) - ${EYE[0]}, at_.z - ${EYE[1]}))) * step(at_.y, 0.0);
  if (glass > 0.5) {
    // Where a flake came off, the glass is a shallow bowl with ripples round the point that was struck.
    if (rim_ > 0.5) {
      vec3 from = world_ - struck_;
      float away = length(from);
      n = normalize(n - (world_ - middle_) * 1.5 + normalize(from + 1e-4) * sin(away * 70.0) * 0.028 * smoothstep(0.02, 0.12, away));
    } else n = normalize(n + (vec3(noise(at_ * 6.0), noise(at_ * 6.0 + 5.0), noise(at_ * 6.0 + 9.0)) - 0.5) * 0.05);
    float seen = max(0.0, dot(n, eye)), mirror = 0.055 + 0.945 * pow(1.0 - seen, 5.0), open = mix(0.35, 1.0, made_.x) * (1.0 - clamp(made_.y * 9.0, 0.0, 0.6));
    vec3 deep = dark * (0.5 + 0.9 * max(0.0, dot(n, LIGHT)) * made_.x) + dark * pow(1.0 - seen, 2.0) * 0.8;
    vec3 stone = deep + room(reflect(-eye, n)) * (mirror * 1.5 + 0.17) * open;
    float bend = noise(at_ * 1.7 + 3.0) * 2.2 + noise(at_ * 5.3) * 0.75 + noise(at_ * 15.0) * 0.22, crack = sin(dot(at_, vec3(2.9, 1.9, 2.6)) + bend + 2.8);
    crack = abs(crack) / max(1e-5, length(vec2(dFdx(crack), dFdy(crack)))) * pixel; // how far away it is, so that it is as wide everywhere
    float wide = 0.0045 + 0.004 * noise(at_ * 11.0), gold = smoothstep(wide + pixel, wide - pixel, crack) * smoothstep(0.44, 0.52, noise(at_ * 1.7 + 21.0)) * (1.0 - rim_) * grain * 6.0; // mended with gold
    gold *= mix(1.0, smoothstep(0.58, 0.64, at_.z), eyes); // on Socrates only across the crown: his face stays whole
    stone = mix(stone, signal * (0.45 + 0.75 * max(0.0, dot(n, LIGHT)) + 0.5 * pow(max(0.0, dot(reflect(-eye, n), LIGHT)), 12.0)), clamp(max(gold, inlay), 0.0, 1.0));
    // Where it is thin you see through it: what is behind it shows, browned by the glass, and glows at the edges.
    vec3 let_ = exp(-thick_ * vec3(4.6, 7.4, 12.5)) * (1.0 - max(gold * 0.9, inlay));
    float clear = clamp(let_.g * 1.2, 0.0, 0.74);
    stone = min(stone * (1.0 - clear * 0.55) + signal * let_ * 0.34, 1.0);
    color = vec4(stone * (1.0 - clear) + stone * clear * 0.6, 1.0 - clear) * solid_;
    return;
  }
  float facing = dot(n, LIGHT), lit = max(0.0, facing * 0.82 + 0.18) * mix(0.42, 1.0, made_.x);
  float sky = 0.5 + 0.5 * n.z, tone = 0.17 + 0.17 * sky + 0.7 * lit - clamp(made_.y * 9.0, -0.03, 0.4);
  float drift = noise(at_ * 1.9 + 4.0) * 5.0 + noise(at_ * 5.3) * 1.3 + noise(at_ * 13.0) * 0.35, vein = abs(sin(dot(at_, vec3(1.1, 0.7, 1.9)) + drift));
  tone -= grain * (smoothstep(0.09, 0.0, vein) * 0.8 + smoothstep(0.5, 0.0, vein) * 0.4) * smoothstep(0.35, 0.75, noise(at_ * 1.4 + 17.0));
  vec3 stone = mix(dark, light, clamp(tone, 0.0, 1.0));
  float edge = pow(1.0 - max(0.0, dot(n, eye)), 2.6);
  stone = mix(stone, signal, edge * sun * clamp(0.55 - 0.35 * facing, 0.0, 1.0));
  color = vec4(stone, 1.0) * solid_;
}`;
