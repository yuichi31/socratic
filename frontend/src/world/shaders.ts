// What the graphics card does: the room (sky, sun and floor in one), the figures (stone that light stays on, or glass that it goes through), the
// raw stone round them, and dust. Colours are linear inside and leave through `out_`. room.ts says what is drawn when.

export const SEAMS = 4, FEET = 12, STANDS = 48;

const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler3D;
precision highp sampler2DShadow;
const float TAU = 6.28318530718;
uniform mat4 view, model, lamp;
uniform vec3 eye, toLamp, toSun, air, signal, lit, unlit, haze, tint, drink; // tint: the marble it is, by its folder; drink: what glass takes from the light
uniform float glass; // 1: light goes through it (obsidian, jade), 0: it doesn't (marble, slate)
uniform float night, sunSize, ground, mirrored; // mirrored: -1 when it is drawn upside down for the floor
`;

const LIGHT = `
uniform sampler3D grain; // noise, and which way it rises
uniform sampler2DShadow shadows;
uniform float texel;
float dither(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
vec3 out_(vec3 c) { // to the screen, with a grain finer than its steps
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(max(c, 1e-5), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)) + (dither(gl_FragCoord.xy) - 0.5) / 255.0;
}
vec3 held(vec3 c) { return 1.0 - exp(-c * (1.0 + 0.35 * c)); } // bright things roll off
float shadowAt(vec3 p, float soft) {
  vec4 q = lamp * vec4(p, 1.0);
  vec3 s = q.xyz * 0.5 + 0.5;
  if (s.x < 0.0 || s.y < 0.0 || s.x > 1.0 || s.y > 1.0) return 1.0;
  float turn = dither(gl_FragCoord.xy) * TAU, sum = 0.0;
  for (int i = 0; i < 9; i++) { float r = sqrt((float(i) + 0.5) / 9.0) * soft * texel, a = turn + float(i) * 2.39996; sum += texture(shadows, vec3(s.xy + r * vec2(cos(a), sin(a)), s.z - 0.0016)); }
  return sum / 9.0;
}
/** What lies behind everything, in a direction. */
vec3 beyond(vec3 d, float blur) {
  float off = acos(clamp(dot(d, toSun), -1.0, 1.0)), disc = smoothstep(sunSize + 0.0009 + blur, sunSize - 0.0009 - blur * 0.6, off);
  vec3 sky = mix(haze, air, smoothstep(-0.02, 0.34, d.y));
  sky = mix(sky, mix(signal, pow(signal, vec3(1.8)) * 0.68, night), mix(0.16, 0.16, night) * exp(-max(0.0, off - sunSize) * mix(5.0, 5.0, night)));
  return mix(sky, signal * mix(1.0, 0.94, night), disc);
}
/** The room as it shows in something polished: a window on the left, a strip on the right, sky, floor, and the sun. */
vec3 room(vec3 d, float blur) {
  vec2 w = vec2(dot(d, normalize(vec3(0.62, 0.0, 0.78))), d.y - 0.52) / max(0.05, dot(d, toLamp));
  float b = 0.09 + blur, pane = smoothstep(0.62 + b, 0.62 - b, abs(w.x + 0.05)) * smoothstep(0.52 + b, 0.52 - b, abs(w.y)) * step(0.0, dot(d, toLamp)) * (1.0 - 0.8 * smoothstep(0.03 + b * 0.3, 0.012, abs(w.x + 0.05)));
  float strip = smoothstep(0.1 + b, 0.02, abs(atan(d.x, d.z) - 1.5)) * smoothstep(-0.35, -0.05, d.y) * smoothstep(0.9, 0.55, d.y);
  vec3 all = mix(lit * 0.05, lit * 0.34, smoothstep(-0.5, 1.0, d.y)) + lit * (pane * 1.25 + strip * 0.8);
  return all + signal * smoothstep(0.35, 0.98, dot(d, toSun)) * 1.1;
}`;

/** The whole screen at once: sky above, floor below, with what stands on it in it. */
export const ROOM_V = `#version 300 es
out vec2 at_;
void main() { at_ = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4.0 - 1.0; gl_Position = vec4(at_, 1.0, 1.0); }`;
export const ROOM_F = `${HEAD}${LIGHT}
uniform mat4 back; // from the screen to the world
uniform sampler2D mirror;
uniform vec4 feet[${FEET}]; // what stands where: middle, how wide, how dark it is under it
uniform float shine;
in vec2 at_;
out vec4 color;
void main() {
  vec4 q = back * vec4(at_, 1.0, 1.0);
  vec3 d = normalize(q.xyz / q.w - eye);
  vec3 c = beyond(d, 0.0);
  if (d.y < 0.0) {
    float t = (ground - eye.y) / d.y;
    vec3 p = eye + d * t;
    float near = exp(-t * mix(0.022, 0.03, night)), under = 1.0;
    for (int i = 0; i < ${FEET}; i++) { vec2 o = (p.xz - feet[i].xy) / max(0.001, feet[i].z); under *= 1.0 - feet[i].w * exp(-dot(o, o) * 1.7); }
    float light = shadowAt(p, 5.0);
    vec3 floor_ = mix(air * mix(0.965, 0.75, night), air, 0.0) + signal * 0.05 * night * near;
    floor_ *= mix(1.0, mix(0.72, 0.6, night) + (1.0 - mix(0.72, 0.6, night)) * light, near) * mix(1.0, under, mix(0.75, 0.9, night));
    // Polished: it shows what stands on it, less and less clearly the higher that is.
    vec3 r = vec3(d.x, -d.y, d.z);
    float clear = shine * mix(0.55, 1.0, pow(clamp(1.0 - r.y, 0.0, 1.0), 4.0));
    vec2 uv = at_ * 0.5 + 0.5;
    vec4 seen = vec4(0.0);
    for (int i = 0; i < 7; i++) { float k = (float(i) + dither(gl_FragCoord.xy)) / 7.0 - 0.5; seen += texture(mirror, uv + vec2(k * 0.004, k * 0.018)); }
    seen /= 7.0;
    vec3 image = mix(beyond(r, 0.05), pow(seen.rgb / max(seen.a, 1e-3), vec3(2.2)), seen.a);
    floor_ = mix(floor_, image, clear * mix(0.55, 1.0, near));
    c = mix(c, floor_, near * smoothstep(-0.005, -0.17, d.y)); // no line where the wall begins
  }
  vec2 v = at_ * vec2(0.85, 0.9);
  c *= 1.0 - mix(0.05, 0.25, night) * smoothstep(0.55, 1.5, dot(v, v));
  color = vec4(out_(c), 1.0);
}`;

/** The figures. Their corners come packed: place, how open and how thick, which way it faces, and where on its picture. */
export const FIGURE_V = `${HEAD}
layout(location = 0) in vec3 place;
layout(location = 1) in vec2 light_;
layout(location = 2) in vec3 faces_;
layout(location = 3) in vec2 uv;
uniform float reach;
out vec3 world_, own_, normal_;
out vec2 open_, uv_;
void main() {
  own_ = place * reach;
  vec4 w = model * vec4(own_, 1.0);
  world_ = w.xyz;
  normal_ = mat3(model) * faces_;
  open_ = light_;
  uv_ = uv;
  gl_Position = view * w;
}`;
export const FIGURE_F = `${HEAD}${LIGHT}
uniform sampler2D when, relief, backs;
uniform vec4 seams[${SEAMS}], spots[${SEAMS}]; // where it once was wrong: a plane, and the part of it that broke; w of spots: 1 gold, 0 still open
uniform float freed, hasRelief, deep, ghost, flat_;
uniform vec2 screen;
in vec3 world_, own_, normal_;
in vec2 open_, uv_;
out vec4 color;
void main() {
  if (world_.y < ground) discard;
  vec3 v = normalize(eye - world_), n = normalize(normal_), o = own_;
  if (hasRelief > 0.5) { // the fine shapes come from a picture
    vec3 dx = dFdx(world_), dy = dFdy(world_), m = texture(relief, uv_).xyz * 2.0 - 1.0;
    vec2 ux = dFdx(uv_), uy = dFdy(uv_);
    vec3 a = cross(dy, n), b = cross(n, dx), t = a * ux.x + b * uy.x, s = a * ux.y + b * uy.y;
    float k = inversesqrt(max(max(dot(t, t), dot(s, s)), 1e-20));
    n = normalize((t * m.x - s * m.y) * k * mirrored + n * m.z);
  }
  // Freshly cut it still has the marks of the tooth chisel; what has been free for longer is polished.
  float since = freed - texture(when, vec2(atan(o.x, o.z) / TAU, o.y * 0.5 + 0.5)).r, raw = (1.0 - smoothstep(0.02, 0.3, since)) * (1.0 - flat_);
  vec4 soft = texture(grain, o * 0.9 + 0.31), fine = texture(grain, o * 4.1);
  if (raw > 0.01) {
    float way = floor(texture(grain, o * 1.3 + 0.7).a * 7.0) * 1.9;
    vec3 across = normalize(vec3(cos(way), sin(way) * 1.3, sin(way * 0.7)) + n * 0.01);
    across = normalize(across - n * dot(across, n));
    float wave = dot(o, across) * 118.0 + soft.a * 9.0;
    n = normalize(n - raw * (across * cos(wave) * 0.26 + (fine.xyz - 0.5) * 0.55));
  }
  float light = shadowAt(world_ + n * 0.02, 2.6), facing = dot(n, toLamp), open = clamp(open_.x, 0.0, 1.0), seen = clamp(dot(n, v), 0.0, 1.0); // beyond them, powers are no numbers, and those are black
  // Seams
  float gold = 0.0, crack = 0.0;
  for (int i = 0; i < ${SEAMS}; i++) {
    if (seams[i].w > 90.0) continue;
    float w = dot(o, seams[i].xyz) - seams[i].w + (soft.a - 0.5) * 0.13 + (fine.a - 0.5) * 0.045 + (texture(grain, o * 11.0).a - 0.5) * 0.018;
    float wide = (0.006 + 0.005 * fine.r) * smoothstep(0.52, 0.3, length(o - spots[i].xyz)), edge = fwidth(w) * 0.8;
    float in_ = smoothstep(wide + edge, wide - edge, abs(w)) * step(0.0005, wide);
    if (spots[i].w > 0.5) { gold = max(gold, in_); n = normalize(n + seams[i].xyz * sign(w) * in_ * 0.35 * smoothstep(0.0, wide, abs(w))); } else crack = max(crack, in_);
  }
  vec3 c;
  float edge = pow(1.0 - seen, 4.0);
  if (glass > 0.5) {
    n = normalize(n + (soft.xyz - 0.5) * 0.07);
    vec3 r = reflect(-v, n);
    float thick = deep > 0.5 ? max(0.0, texture(backs, gl_FragCoord.xy / screen).r - distance(eye, world_)) : open_.y * 1.6 / max(0.2, seen);
    vec3 let_ = exp(-thick * drink / max(0.15, length(model[0].xyz))), bent = refract(-v, n, 0.72);
    c = mix(unlit, unlit * tint * 2.2, step(tint.b, 0.985)) * (0.35 + 0.8 * max(0.0, facing) * light) * mix(0.4, 1.0, open);
    c += beyond(bent, 0.02) * let_ * 1.15 + signal * pow(max(0.0, dot(bent, toSun)), 3.0) * let_ * 0.9;
    c += room(r, raw * 0.5) * (0.24 + 0.955 * edge * seen * 1.6) * mix(0.35, 1.0, open * light * 0.5 + open * 0.5) * mix(1.0, 0.45, raw);
    c = mix(c, vec3(0.002), crack * 0.95);
  } else {
    vec3 body = lit * tint;
    float drift = soft.a * 6.0 + fine.a * 0.9 + texture(grain, o * 9.0).a * 0.25, vein = abs(sin(dot(o, vec3(2.1, 1.3, 1.7)) + drift));
    float mark = (smoothstep(0.1, 0.0, vein) * 0.55 + smoothstep(0.55, 0.0, vein) * 0.2) * smoothstep(0.42, 0.62, texture(grain, o * 0.6 + 0.13).a);
    body = mix(body, mix(unlit * 1.5, tint * tint * 0.5, step(tint.b, 0.985)), mark * 0.7);
    vec3 soak = vec3(0.34, 0.24, 0.17), key = clamp((facing + soak) / (1.0 + soak), 0.0, 1.0); // light goes a little way into marble, the red furthest
    key *= key * mix(vec3(0.0), vec3(1.0), clamp(light + soak * 0.12 * (1.0 - light), 0.0, 1.0));
    vec3 shut = mix(pow(vec3(open), vec3(0.8, 1.05, 1.25)), vec3(1.0), 0.06);
    vec3 around = mix(haze * vec3(0.8, 0.7, 0.56), vec3(0.9, 0.95, 1.0) * 0.95, n.y * 0.5 + 0.5);
    c = body * (key * vec3(1.5, 1.38, 1.2) * mix(1.0, 0.5, night) + around * shut * mix(0.46, 0.34, night));
    c += signal * pow(max(0.0, dot(-v, normalize(toSun + n * 0.35))), 2.0) * (1.0 - open_.y) * 0.16 * open; // the sun through thin places
    c += signal * edge * max(0.0, dot(reflect(-v, n), toSun) * 0.6 + 0.4) * 0.85 * open;
    float hot = pow(max(0.0, dot(n, normalize(toLamp + v))), mix(90.0, 14.0, raw));
    c += vec3(1.0, 0.97, 0.92) * hot * light * mix(0.42, 0.08, raw) + room(reflect(-v, n), 0.3) * (0.03 + 0.35 * edge) * open * (1.0 - raw);
    c = mix(c, unlit * 0.16, crack * 0.9);
  }
  if (gold > 0.0) {
    vec3 r = reflect(-v, normalize(n + (fine.xyz - 0.5) * 0.5));
    vec3 metal = signal * (0.22 + 1.5 * room(r, 0.4) + 0.9 * max(0.0, facing) * light + 2.2 * pow(max(0.0, dot(r, toLamp)), 18.0)) + signal * 0.35 * night;
    c = mix(c, metal, gold);
  }
  c = held(c * mix(0.92, 1.0, night));
  float away = 1.0 - exp(-max(0.0, distance(eye, world_) - 6.0) * mix(0.016, 0.02, night));
  c = mix(c, haze, max(away, ghost));
  color = vec4(out_(c), 1.0);
}`;

/** The raw stone, piece by piece. Where each piece is comes in a small picture: moved by and how big; turned; how it glows. */
export const BLOCK_V = `${HEAD}
layout(location = 0) in vec3 place;
layout(location = 1) in vec3 middle;
layout(location = 2) in vec3 which; // piece, how near the rim, side
uniform highp sampler2D pieces;
out vec3 world_, own_;
out vec3 rim_; // how near the rim, side, glow
flat out float tone_;
flat out vec3 struck_; // where the blow fell that broke it off
vec3 turned(vec4 q, vec3 p) { return p + 2.0 * cross(q.xyz, cross(q.xyz, p) + q.w * p); }
void main() {
  int i = int(which.x + 0.5);
  vec4 moved = texelFetch(pieces, ivec2(i, 0), 0), way = texelFetch(pieces, ivec2(i, 1), 0), more = texelFetch(pieces, ivec2(i, 2), 0);
  vec3 p = middle + turned(way, (place - middle) * moved.w) + moved.xyz;
  own_ = place;
  tone_ = fract(sin(float(i) * 91.7) * 437.5);
  struck_ = middle + (fract(sin(float(i) * vec3(12.9, 78.2, 37.7)) * 4375.5) - 0.5) * 0.9;
  rim_ = vec3(which.y, which.z, more.x);
  vec4 w = model * vec4(p, 1.0);
  world_ = w.xyz;
  gl_Position = moved.w < 0.001 ? vec4(2.0, 2.0, 2.0, 1.0) : view * w;
}`;
export const BLOCK_F = `${HEAD}${LIGHT}
uniform float ghost, hewn; // hewn: flat planes, not broken rock
in vec3 world_, own_, rim_;
flat in float tone_;
flat in vec3 struck_;
out vec4 color;
void main() {
  if (world_.y < ground) discard;
  vec3 v = normalize(eye - world_), n = normalize(cross(dFdx(world_), dFdy(world_))) * mirrored;
  vec4 big = texture(grain, own_ * 1.7), mid = texture(grain, own_ * 5.3 + 0.4), fine = texture(grain, own_ * 17.0);
  n = normalize(n - ((big.xyz - 0.5) * 0.5 + (mid.xyz - 0.5) * 0.75 + (fine.xyz - 0.5) * 0.5) * mix(1.0, mix(0.17, 0.07, glass), hewn));
  if (hewn > 0.5 && rim_.y < 0.5) { // glass breaks in shells, round where it was struck; marble keeps the rows of the point chisel
    vec3 from = own_ - struck_, way = normalize(from + 1e-4), row = normalize(cross(n, normalize(vec3(0.3 + tone_, 0.9, 0.5 - tone_))) + 1e-4);
    float far = length(from), wave = glass > 0.5 ? cos(far * 46.0 + mid.a * 2.5) * 0.1 * smoothstep(0.1, 0.5, far) + (big.a - 0.5) * 0.2 : cos(dot(own_, row) * 84.0 + mid.a * 1.6 + big.a * 4.0) * 0.12 * smoothstep(0.35, 0.65, big.a + tone_ * 0.3);
    n = normalize(n + (glass > 0.5 ? way : row) * wave);
  }
  float light = shadowAt(world_ + n * 0.02, 2.6), facing = max(0.0, dot(n, toLamp)), pit = 0.72 + 0.28 * smoothstep(0.25, 0.6, mid.a) * smoothstep(0.2, 0.5, fine.a);
  pit = mix(pit, 1.0, hewn * 0.7);
  float worn = hewn * smoothstep(0.93, 0.985, rim_.x + (mid.a - 0.5) * 0.05) * step(rim_.y, 0.5); // edges are chipped, and lighter
  vec3 c;
  if (glass > 0.5) {
    vec3 r = reflect(-v, n);
    c = unlit * (0.5 + 1.2 * facing * light) * pit + room(r, mix(0.7, 0.3, hewn)) * (mix(0.05, 0.07, hewn) + 0.06 * worn + 0.5 * pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 4.0)) * pit * 0.7;
    c += signal * pow(max(0.0, dot(-v, toSun)), 3.0) * pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 3.0) * 0.3;
  } else {
    vec3 body = lit * mix(vec3(1.0), tint, 0.8) * mix(0.74, 0.86, tone_) * mix(vec3(1.0, 0.93, 0.82), vec3(1.0, 0.985, 0.95), big.a);
    vec3 around = mix(haze * vec3(0.8, 0.68, 0.52), vec3(0.9, 0.95, 1.0) * 0.9, n.y * 0.5 + 0.5);
    c = body * (facing * light * vec3(1.32, 1.2, 1.02) * mix(1.0, 0.45, night) + around * mix(0.4, 0.3, night)) * pit * (1.0 + 0.16 * worn);
    c += signal * pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 3.0) * max(0.0, dot(reflect(-v, n), toSun)) * 0.25;
    c += vec3(0.5) * step(0.985, texture(grain, own_ * 31.0).a + 0.25 * fine.a) * facing * light; // crystals
  }
  c = held(c * mix(0.92, 1.0, night));
  float hot = rim_.z * max(smoothstep(0.86, 1.0, rim_.x) * step(rim_.y, 0.5), step(0.5, rim_.y));
  c = mix(c, signal * mix(1.05, 1.0, night), clamp(hot, 0.0, 1.0));
  c += signal * rim_.z * 0.22 * smoothstep(0.3, 1.0, rim_.x);
  float away = 1.0 - exp(-max(0.0, distance(eye, world_) - 6.0) * mix(0.016, 0.02, night));
  color = vec4(out_(mix(c, haze, max(away, ghost))), 1.0);
}`;

/** What was built: terraces, plinths, lines let into them, small blocks (mason.ts). */
export const BUILT_V = `${HEAD}
layout(location = 0) in vec3 place;
layout(location = 1) in vec3 faces_;
layout(location = 2) in vec3 colour;
layout(location = 3) in vec2 more; // what it is made of, and how much the haze takes
out vec3 world_, normal_;
out vec3 colour_;
out vec2 more_;
void main() {
  vec4 w = model * vec4(place, 1.0);
  world_ = w.xyz;
  normal_ = mat3(model) * faces_;
  colour_ = colour;
  more_ = more;
  gl_Position = view * w;
}`;
export const BUILT_F = `${HEAD}${LIGHT}
uniform vec4 stands[${STANDS}]; // what stands on it: where, how wide
in vec3 world_, normal_, colour_;
in vec2 more_;
out vec4 color;
void main() {
  if (world_.y < ground - 0.001) discard;
  vec3 v = normalize(eye - world_), n = normalize(normal_);
  float seen = clamp(dot(n, v), 0.0, 1.0), away = 1.0 - exp(-max(0.0, distance(eye, world_) - 6.0) * mix(0.016, 0.02, night));
  if (more_.x > 1.5) { color = vec4(out_(colour_), 1.0); return; } // it shines
  vec4 soft = texture(grain, world_ * 0.5 + 0.2), fine = texture(grain, world_ * 2.7);
  float light = shadowAt(world_ + n * 0.02, 3.4), facing = max(0.0, dot(n, toLamp)), under = 1.0;
  if (n.y > 0.5) for (int i = 0; i < ${STANDS}; i++) { if (stands[i].w <= 0.0) continue; vec3 o = world_ - stands[i].xyz; if (abs(o.y) < 0.05) { o /= stands[i].w; under *= 1.0 - 0.62 * exp(-dot(o.xz, o.xz) * 1.9); } }
  vec3 c;
  if (more_.x > 0.5) {
    vec3 r = reflect(-v, normalize(n + (fine.xyz - 0.5) * 0.5));
    c = colour_ * (0.34 + 0.9 * room(r, 0.4) + 0.7 * facing * light) * under + colour_ * 0.25 * night;
  } else {
    n = normalize(n - (fine.xyz - 0.5) * mix(0.1, 0.05, glass));
    float vein = smoothstep(0.07, 0.0, abs(sin(dot(world_, vec3(1.3, 0.8, 1.1)) + soft.a * 7.0 + fine.a))) * smoothstep(0.45, 0.65, texture(grain, world_ * 0.21).a);
    vec3 body = colour_ * mix(0.95, 1.04, fine.a) * (1.0 - vein * 0.16);
    vec3 around = mix(haze * vec3(0.8, 0.7, 0.56), vec3(0.9, 0.95, 1.0) * 0.95, n.y * 0.5 + 0.5);
    c = body * (facing * light * vec3(1.32, 1.19, 1.0) * mix(1.0, 0.8, night) + around * vec3(1.03, 1.0, 0.94) * mix(0.42, 0.5, night)) * under;
    float edge = pow(1.0 - seen, 4.0);
    c += room(reflect(-v, n), 0.45) * mix(0.02 + 0.12 * edge, 0.05 + 0.5 * edge, glass) * under;
    c += signal * edge * max(0.0, dot(reflect(-v, n), toSun)) * 0.4;
  }
  color = vec4(out_(mix(held(c * mix(0.92, 1.0, night)), haze, max(away * 0.7, more_.y))), 1.0);
}`;

/** Only how far away: for shadows, and for how thick the glass is. */
export const DEPTH_F = `#version 300 es
precision highp float;
uniform vec3 eye;
uniform float ground;
in vec3 world_;
out vec4 far_;
void main() { if (world_.y < ground) discard; far_ = vec4(distance(eye, world_)); }`;

export const DUST_V = `${HEAD}
layout(location = 0) in vec4 speck; // where, how big
layout(location = 1) in vec2 look; // how clear, and what it is: 0 dust, 1 chip
uniform float height;
out vec2 look_;
flat out float turn_;
void main() {
  look_ = look;
  turn_ = speck.x * 37.0 + speck.y * 9.0;
  gl_Position = view * vec4(speck.xyz, 1.0);
  gl_PointSize = speck.w * height / gl_Position.w;
}`;
export const DUST_F = `${HEAD}${LIGHT}
in vec2 look_;
flat in float turn_;
out vec4 color;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  if (look_.y > 0.5) {
    p = mat2(cos(turn_), -sin(turn_), sin(turn_), cos(turn_)) * p;
    if (max(abs(p.x) * 1.5, abs(p.y + p.x * 0.4)) > 0.7) discard;
    vec3 c = glass > 0.5 ? mix(unlit * 1.4, lit * 0.5, step(0.2, p.y)) : lit * mix(0.62, 0.98, step(0.0, p.y));
    color = vec4(out_(c), 1.0) * look_.x;
  } else {
    float a = smoothstep(1.0, 0.0, length(p)) * look_.x;
    color = vec4(out_(mix(lit, signal, 0.35 + 0.4 * night)), 1.0) * a;
  }
}`;
