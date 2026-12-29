// Draws one frame of the room on its canvas: shadows first, then what the floor mirrors, how thick the glass is (at
// night), and then all of it. It knows nothing of topics or screens; scene.ts tells it what stands where.

import type { Block } from "./block";
import { PER_CORNER } from "./block";
import { type Carving, ROWS } from "./carving";
import { box, dot, lookAt, type Mat4, perspective, placed, plate, type Plate, Program, sub, times, unit, type V3 } from "./gl";
import { BLOCK_F, BLOCK_V, BUILT_F, BUILT_V, DEPTH_F, DUST_F, DUST_V, FEET, FIGURE_F, FIGURE_V, ROOM_F, ROOM_V, SEAMS, STANDS } from "./shaders";
import { LIGHT, PER_CORNER_BUILT, type Built } from "./mason";
import type { Mesh } from "./surface";

export interface Colours { air: V3; haze: V3; signal: V3; lit: V3; unlit: V3; /** Of the light that came through glass. */ through: V3; night: boolean; glass: boolean }
export interface Camera { eye: V3; at: V3; fov: number; /** Where on the screen that comes to lie, -1 to 1. */ shift: readonly [number, number] }
export interface Seam { plane: V3; off: number; spot: V3; gold: boolean }
export interface Standing { figure: string; block: string | null; carving: Carving | null; model: Mat4; size: number; seams: readonly Seam[]; /** 0 there, 1 lost in the haze. */ ghost: number; foot: readonly [x: number, z: number, wide: number, dark: number]; polished: boolean; hewn: boolean; tint: V3 }
export interface Frame { camera: Camera; standing: readonly Standing[]; toSun: V3; sunSize: number; ground: number; shine: number; dust: Float32Array; specks: number; /** Middle and half width of where shadows fall. */ stage: readonly [V3, number]; /** What was built there, and how far it is turned. */ built?: { mesh: Built; model: Mat4 } | null; /** The sun as a disc that stands on the ground, where the sky is out of sight. */ disc?: { at: V3; size: number } | null }

interface Made { array: WebGLVertexArrayObject; buffers: WebGLBuffer[]; count: number; kind: number; relief: WebGLTexture | null; reach: number }
interface MadeBlock { array: WebGLVertexArrayObject; buffers: WebGLBuffer[]; count: number; when: WebGLTexture; pieces: WebGLTexture; n: number }
const SHADOW = 1536, NOISE = 48, PACK = 1.25;
const THIN = 0.1; // how thick glass is when light has the colour `through`
const TO_LAMP = unit([-0.62, 0.66, 0.6]);

export class Room {
  private readonly gl: WebGL2RenderingContext;
  private readonly programs: { room: Program; figure: Program; block: Program; figureDepth: Program; blockDepth: Program; builtDepth: Program; built: Program; dust: Program };
  private readonly figures = new Map<string, Made>(); private readonly blocks = new Map<string, MadeBlock>();
  private readonly shadow: Plate; private mirror: Plate | null = null; private backs: Plate | null = null;
  private readonly grain: WebGLTexture; private readonly blank: WebGLTexture; private readonly none: WebGLTexture;
  private readonly specks: WebGLBuffer; private readonly dustArray: WebGLVertexArrayObject; private readonly empty: WebGLVertexArrayObject;
  private readonly floats: boolean;
  private w = 1; private h = 1;
  private building: { array: WebGLVertexArrayObject; corners: WebGLBuffer; order: WebGLBuffer; count: number; version: number } | null = null;
  private readonly round: { array: WebGLVertexArrayObject; count: number };

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", { antialias: true, alpha: false, powerPreference: "high-performance", failIfMajorPerformanceCaveat: true });
    if (!gl) throw new Error("no WebGL2 here");
    this.gl = gl;
    this.floats = Boolean(gl.getExtension("EXT_color_buffer_float") ?? gl.getExtension("EXT_color_buffer_half_float"));
    const p = (v: string, f: string) => new Program(gl, v, f);
    this.programs = { room: p(ROOM_V, ROOM_F), figure: p(FIGURE_V, FIGURE_F), block: p(BLOCK_V, BLOCK_F), figureDepth: p(FIGURE_V, DEPTH_F), blockDepth: p(BLOCK_V, DEPTH_F), built: p(BUILT_V, BUILT_F), builtDepth: p(BUILT_V, DEPTH_F), dust: p(DUST_V, DUST_F) };
    this.shadow = plate(gl, SHADOW, SHADOW, "shadow");
    this.grain = this.noise();
    const flat = (px: number[]) => { const t = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(px)); return t; };
    this.blank = flat([128, 128, 255, 255]);
    this.none = flat([0, 0, 0, 0]);
    this.empty = gl.createVertexArray()!;
    this.dustArray = gl.createVertexArray()!;
    this.specks = gl.createBuffer()!;
    gl.bindVertexArray(this.dustArray);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.specks);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 24, 16);
    gl.bindVertexArray(null);
    this.round = this.disc();
  }

  /** Soft noise that repeats, and the direction it rises in: one look at it bends the light and colours the stone. */
  private noise(): WebGLTexture {
    const { gl } = this, N = NOISE, value = new Float32Array(N ** 3);
    for (const [cells, much] of [[6, 0.55], [12, 0.3], [24, 0.15]]) {
      const lattice = Float32Array.from({ length: cells ** 3 }, (_, i) => { const s = Math.sin(i * 127.1 + cells * 311.7) * 43758.5453; return s - Math.floor(s); });
      const low = new Int32Array(N), high = new Int32Array(N), part = new Float32Array(N); // the same along every side
      for (let i = 0; i < N; i++) { const u = (i * cells) / N, f = Math.floor(u), t = u - f; low[i] = f % cells; high[i] = (f + 1) % cells; part[i] = t * t * (3 - 2 * t); }
      for (let z = 0; z < N; z++) for (let y = 0; y < N; y++) {
        const near = low[z] * cells * cells, far = high[z] * cells * cells, up = low[y] * cells, down = high[y] * cells, b = part[y], c = part[z], from = (z * N + y) * N;
        const w00 = (1 - b) * (1 - c) * much, w10 = b * (1 - c) * much, w01 = (1 - b) * c * much, w11 = b * c * much;
        for (let x = 0; x < N; x++) {
          const i = low[x], k = high[x], a = part[x];
          value[from + x] += (lattice[near + up + i] * (1 - a) + lattice[near + up + k] * a) * w00 + (lattice[near + down + i] * (1 - a) + lattice[near + down + k] * a) * w10
            + (lattice[far + up + i] * (1 - a) + lattice[far + up + k] * a) * w01 + (lattice[far + down + i] * (1 - a) + lattice[far + down + k] * a) * w11;
        }
      }
    }
    const px = new Uint8Array(N ** 3 * 4), steep = 127.5 * 5.5, held = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v);
    for (let z = 0; z < N; z++) for (let y = 0; y < N; y++) {
      const row = (z * N + y) * N, up = (z * N + ((y + 1) % N)) * N, down = (z * N + ((y + N - 1) % N)) * N, behind = (((z + 1) % N) * N + y) * N, before = (((z + N - 1) % N) * N + y) * N;
      for (let x = 0; x < N; x++) {
        const o = (row + x) * 4;
        px[o] = held(127.5 + (value[row + ((x + 1) % N)] - value[row + ((x + N - 1) % N)]) * steep);
        px[o + 1] = held(127.5 + (value[up + x] - value[down + x]) * steep);
        px[o + 2] = held(127.5 + (value[behind + x] - value[before + x]) * steep);
        px[o + 3] = held(((value[row + x] - 0.5) * 1.5 + 0.5) * 255);
      }
    }
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_3D, t);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, N, N, N, 0, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.generateMipmap(gl.TEXTURE_3D);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    return t;
  }

  /** A flat round thing, one across to every side, facing the front. */
  private disc(): { array: WebGLVertexArrayObject; count: number } {
    const { gl } = this, n = 128, corners = new Float32Array((n + 2) * PER_CORNER_BUILT), faces = new Uint32Array(n * 3);
    for (let i = 0; i <= n + 1; i++) { const a = ((i - 1) / n) * 2 * Math.PI, r = i ? 1 : 0; corners.set([r * Math.cos(a), r * Math.sin(a), 0, 0, 0, 1, 1, 1, 1, LIGHT, 0], i * PER_CORNER_BUILT); }
    for (let i = 0; i < n; i++) faces.set([0, i + 1, i + 2], i * 3);
    const array = gl.createVertexArray()!;
    gl.bindVertexArray(array);
    this.buffer(gl.ARRAY_BUFFER, corners); this.layBuilt(); this.buffer(gl.ELEMENT_ARRAY_BUFFER, faces);
    gl.bindVertexArray(null);
    return { array, count: n * 3 };
  }
  private layBuilt(): void {
    const { gl } = this;
    [[3, 0], [3, 3], [3, 6], [2, 9]].forEach(([size, from], i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, size, gl.FLOAT, false, PER_CORNER_BUILT * 4, from * 4); });
  }
  /** Takes over what was built, when it changed. */
  private take(mesh: Built): NonNullable<Room["building"]> {
    const { gl } = this, had = this.building;
    if (had?.version === mesh.version) return had;
    const b = had ?? { array: gl.createVertexArray()!, corners: gl.createBuffer()!, order: gl.createBuffer()!, count: 0, version: -1 };
    gl.bindVertexArray(b.array);
    gl.bindBuffer(gl.ARRAY_BUFFER, b.corners); gl.bufferData(gl.ARRAY_BUFFER, mesh.corners, gl.DYNAMIC_DRAW);
    if (!had) this.layBuilt();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b.order); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.faces, gl.DYNAMIC_DRAW);
    gl.bindVertexArray(null);
    return (this.building = { ...b, count: mesh.faces.length, version: mesh.version });
  }
  /** It is not needed any more. */
  drop(id: string): void {
    const { gl } = this, f = this.figures.get(id), b = this.blocks.get(id);
    for (const x of [f, b]) if (x) { gl.deleteVertexArray(x.array); x.buffers.forEach((y) => gl.deleteBuffer(y)); }
    for (const t of [f?.relief, b?.when, b?.pieces]) if (t) gl.deleteTexture(t);
    this.figures.delete(id); this.blocks.delete(id);
  }
  private buffer(kind: number, data: ArrayBufferView): WebGLBuffer {
    const b = this.gl.createBuffer()!;
    this.gl.bindBuffer(kind, b);
    this.gl.bufferData(kind, data, this.gl.STATIC_DRAW);
    return b;
  }

  addFigure(id: string, mesh: Mesh, relief: TexImageSource | null = null): void {
    const { gl } = this, n = mesh.at.length / 3, bytes = 20, data = new DataView(new ArrayBuffer(n * bytes));
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 3; k++) { data.setInt16(i * bytes + k * 2, (mesh.at[i * 3 + k] / PACK) * 32767, true); data.setInt8(i * bytes + 8 + k, mesh.normal[i * 3 + k] * 127); }
      data.setUint8(i * bytes + 6, mesh.open[i] * 255); data.setUint8(i * bytes + 7, mesh.thick[i] * 255);
      if (mesh.uv) { data.setUint16(i * bytes + 12, mesh.uv[i * 2], true); data.setUint16(i * bytes + 14, mesh.uv[i * 2 + 1], true); }
    }
    const array = gl.createVertexArray()!, faces = n < 65536 ? Uint16Array.from(mesh.faces) : Uint32Array.from(mesh.faces);
    gl.bindVertexArray(array);
    const corners = this.buffer(gl.ARRAY_BUFFER, data);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.SHORT, true, bytes, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.UNSIGNED_BYTE, true, bytes, 6);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 3, gl.BYTE, true, bytes, 8);
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 2, gl.UNSIGNED_SHORT, true, bytes, 12);
    const order = this.buffer(gl.ELEMENT_ARRAY_BUFFER, faces);
    gl.bindVertexArray(null);
    let picture: WebGLTexture | null = null;
    if (relief) {
      picture = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, picture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, relief);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      const fine = gl.getExtension("EXT_texture_filter_anisotropic");
      if (fine) gl.texParameterf(gl.TEXTURE_2D, fine.TEXTURE_MAX_ANISOTROPY_EXT, 8);
    }
    this.figures.set(id, { array, buffers: [corners, order], count: faces.length, kind: n < 65536 ? gl.UNSIGNED_SHORT : gl.UNSIGNED_INT, relief: picture, reach: PACK });
  }

  addBlock(id: string, block: Block, columns: number, rows: number): void {
    const { gl } = this, array = gl.createVertexArray()!, n = block.pieces.length;
    gl.bindVertexArray(array);
    const corners = this.buffer(gl.ARRAY_BUFFER, block.corners);
    for (let k = 0; k < 3; k++) { gl.enableVertexAttribArray(k); gl.vertexAttribPointer(k, 3, gl.FLOAT, false, PER_CORNER * 4, k * 12); }
    const order = this.buffer(gl.ELEMENT_ARRAY_BUFFER, block.faces);
    gl.bindVertexArray(null);
    const when = gl.createTexture()!, pieces = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, when);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, columns, rows, 0, gl.RED, gl.UNSIGNED_BYTE, Uint8Array.from(block.when, (v) => v * 255));
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    for (const [key, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.REPEAT], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, key, v);
    gl.bindTexture(gl.TEXTURE_2D, pieces);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, n, ROWS, 0, gl.RGBA, gl.FLOAT, null);
    for (const [key, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST]]) gl.texParameteri(gl.TEXTURE_2D, key, v);
    this.blocks.set(id, { array, buffers: [corners, order], count: block.faces.length, when, pieces, n });
  }

  resize(w: number, h: number): void {
    if (w === this.w && h === this.h) return;
    [this.w, this.h] = [w, h];
    this.mirror?.free(); this.backs?.free();
    this.mirror = plate(this.gl, Math.ceil(w / 2), Math.ceil(h / 2), "color");
    this.backs = this.floats ? plate(this.gl, w, h, "float") : null;
  }

  static view(c: Camera, aspect: number): Mat4 { return times(perspective(c.fov, aspect, 0.1, 90, c.shift), lookAt(c.eye, c.at)); }

  draw(f: Frame, colours: Colours): void {
    const { gl, w, h } = this, view = Room.view(f.camera, w / h), [mid, wide] = f.stage, lamp = times(box(wide, wide, 1, 60), lookAt([mid[0] + TO_LAMP[0] * 30, mid[1] + TO_LAMP[1] * 30, mid[2] + TO_LAMP[2] * 30], mid));
    for (const s of f.standing) if (s.carving?.fresh && s.block) {
      const b = this.blocks.get(s.block);
      if (!b) continue;
      gl.bindTexture(gl.TEXTURE_2D, b.pieces);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, b.n, ROWS, gl.RGBA, gl.FLOAT, s.carving.data);
      s.carving.fresh = false;
    }
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadow.frame);
    gl.viewport(0, 0, SHADOW, SHADOW);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.5, 3);
    this.depths(f, lamp, false);
    gl.disable(gl.POLYGON_OFFSET_FILL);

    if (this.mirror && f.shine > 0) {
      const flip = new Float32Array([1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 2 * f.ground, 0, 1]);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.mirror.frame);
      gl.viewport(0, 0, this.mirror.w, this.mirror.h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      this.solids(f, times(view, flip), lamp, colours, null, -1);
    }
    if (colours.glass && this.backs) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.backs.frame);
      gl.viewport(0, 0, this.backs.w, this.backs.h);
      gl.clearColor(0, 0, 0, 0); gl.clearDepth(0); gl.depthFunc(gl.GREATER);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      this.depths(f, view, true);
      gl.clearDepth(1); gl.depthFunc(gl.LESS);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.disable(gl.DEPTH_TEST);
    const p = this.common(this.programs.room, f, view, lamp, colours), feet = new Float32Array(FEET * 4);
    f.standing.slice(0, FEET).forEach((s, i) => feet.set(s.foot, i * 4));
    p.m("back", inverse(view)).fs("feet", feet).f("shine", f.shine).t("mirror", 2, this.mirror?.texture ?? this.none);
    gl.bindVertexArray(this.empty);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.enable(gl.DEPTH_TEST);
    this.solids(f, view, lamp, colours, colours.glass ? this.backs : null);

    if (f.specks) {
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
      this.common(this.programs.dust, f, view, lamp, colours).f("height", h);
      gl.bindVertexArray(this.dustArray);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.specks);
      gl.bufferData(gl.ARRAY_BUFFER, f.dust.subarray(0, f.specks * 6), gl.DYNAMIC_DRAW);
      gl.drawArrays(gl.POINTS, 0, f.specks);
      gl.depthMask(true); gl.disable(gl.BLEND);
    }
    gl.bindVertexArray(null);
  }

  private common(p: Program, f: Frame, view: Mat4, lamp: Mat4, c: Colours): Program {
    return p.use().m("view", view).m("lamp", lamp).f("eye", ...f.camera.eye).f("toLamp", ...TO_LAMP).f("toSun", ...f.toSun).f("air", ...c.air).f("haze", ...c.haze).f("signal", ...c.signal).f("lit", ...c.lit).f("unlit", ...c.unlit).f("drink", ...c.through.map((v) => -Math.log(Math.max(0.01, Math.min(0.97, v))) / THIN))
      .f("night", c.night ? 1 : 0).f("glass", c.glass ? 1 : 0).f("sunSize", f.sunSize).f("ground", f.ground).f("texel", 1 / SHADOW).t("grain", 0, this.grain, this.gl.TEXTURE_3D).t("shadows", 1, this.shadow.texture);
  }

  private depths(f: Frame, view: Mat4, backs: boolean): void {
    const { gl } = this;
    if (backs) { gl.enable(gl.CULL_FACE); gl.cullFace(gl.FRONT); }
    const a = this.programs.figureDepth.use().m("view", view).f("eye", ...f.camera.eye).f("ground", f.ground);
    for (const s of f.standing) { const m = this.figures.get(s.figure); if (m) { a.m("model", s.model).f("reach", m.reach); this.run(m); } }
    gl.disable(gl.CULL_FACE);
    if (backs) return;
    if (f.built) {
      const g = this.take(f.built.mesh);
      this.programs.builtDepth.use().m("view", view).f("eye", ...f.camera.eye).f("ground", f.ground).m("model", f.built.model);
      gl.bindVertexArray(g.array); gl.drawElements(gl.TRIANGLES, g.count, gl.UNSIGNED_INT, 0);
    }
    const b = this.programs.blockDepth.use().m("view", view).f("eye", ...f.camera.eye).f("ground", f.ground);
    for (const s of f.standing) { const m = s.block && this.blocks.get(s.block); if (m) { b.m("model", s.model).t("pieces", 3, m.pieces); gl.bindVertexArray(m.array); gl.drawElements(gl.TRIANGLES, m.count, gl.UNSIGNED_SHORT, 0); } }
  }

  private solids(f: Frame, view: Mat4, lamp: Mat4, c: Colours, backs: Plate | null, mirrored = 1): void {
    this.buildings(f, view, lamp, c, mirrored);
    const { gl } = this, a = this.common(this.programs.figure, f, view, lamp, c).f("screen", this.w, this.h).f("deep", backs ? 1 : 0).t("backs", 4, backs?.texture ?? this.none).f("mirrored", mirrored);
    for (const s of f.standing) {
      const m = this.figures.get(s.figure), b = s.block ? this.blocks.get(s.block) : null;
      if (!m) continue;
      const planes = new Float32Array(SEAMS * 4).fill(99), spots = new Float32Array(SEAMS * 4);
      s.seams.slice(0, SEAMS).forEach((e, i) => { planes.set([...e.plane, e.off], i * 4); spots.set([...e.spot, e.gold ? 1 : 0], i * 4); });
      a.m("model", s.model).f("tint", ...s.tint).f("reach", m.reach).f("ghost", s.ghost).f("freed", b && s.carving ? s.carving.freed : 9).f("flat_", s.polished ? 1 : 0).f("hasRelief", m.relief ? 1 : 0).fs("seams", planes).fs("spots", spots).t("when", 2, b?.when ?? this.none).t("relief", 3, m.relief ?? this.blank);
      this.run(m);
    }
    const p = this.common(this.programs.block, f, view, lamp, c).f("mirrored", mirrored);
    for (const s of f.standing) { const m = s.block && this.blocks.get(s.block); if (m) { p.m("model", s.model).f("tint", ...s.tint).f("ghost", s.ghost).f("hewn", s.hewn ? 1 : 0).t("pieces", 3, m.pieces); gl.bindVertexArray(m.array); gl.drawElements(gl.TRIANGLES, m.count, gl.UNSIGNED_SHORT, 0); } }
  }
  /** What was built, and the sun behind it. */
  private buildings(f: Frame, view: Mat4, lamp: Mat4, c: Colours, mirrored: number): void {
    if (!f.built && !f.disc) return;
    const { gl } = this, p = this.common(this.programs.built, f, view, lamp, c).f("mirrored", mirrored), stands = new Float32Array(STANDS * 4);
    f.standing.slice(0, STANDS).forEach((s, i) => stands.set([s.model[12], s.model[13] - s.size, s.model[14], s.size * 0.8 * (1 - s.ghost)], i * 4));
    p.fs("stands", stands);
    if (f.disc) {
      const { at, size } = f.disc, k = c.signal, bright = c.night ? 0.94 : 1;
      gl.bindVertexArray(this.round.array);
      gl.disableVertexAttribArray(2); gl.vertexAttrib3f(2, k[0] * bright, k[1] * bright, k[2] * bright); // its colour is the signal's
      p.m("model", placed(at, size, 0));
      gl.drawElements(gl.TRIANGLES, this.round.count, gl.UNSIGNED_INT, 0);
    }
    if (f.built) { const b = this.take(f.built.mesh); p.m("model", f.built.model); gl.bindVertexArray(b.array); gl.drawElements(gl.TRIANGLES, b.count, gl.UNSIGNED_INT, 0); }
  }
  private run(m: Made): void { this.gl.bindVertexArray(m.array); this.gl.drawElements(this.gl.TRIANGLES, m.count, m.kind, 0); }
}

export function inverse(m: Mat4): Mat4 {
  const a = Array.from({ length: 4 }, (_, r) => [m[r], m[r + 4], m[r + 8], m[r + 12], ...[0, 1, 2, 3].map((c) => (c === r ? 1 : 0))]);
  for (let c = 0; c < 4; c++) {
    let best = c;
    for (let r = c; r < 4; r++) if (Math.abs(a[r][c]) > Math.abs(a[best][c])) best = r;
    [a[c], a[best]] = [a[best], a[c]];
    const by = a[c][c] || 1e-12;
    a[c] = a[c].map((v) => v / by);
    for (let r = 0; r < 4; r++) if (r !== c) { const k = a[r][c]; a[r] = a[r].map((v, i) => v - k * a[c][i]); }
  }
  const out = new Float32Array(16);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) out[c * 4 + r] = a[r][c + 4];
  return out;
}
export const direction = (from: V3, to: V3): V3 => unit(sub(to, from));
export { dot };
