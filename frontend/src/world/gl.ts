// The little of WebGL2 the room needs: programs, buffers, textures, and matrices (column by column, as the card wants them).

export type Mat4 = Float32Array;
export type V3 = readonly [number, number, number];

export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const unit = (a: V3): V3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

export function times(a: Mat4, b: Mat4): Mat4 {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) out[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return out;
}
export function lookAt(eye: V3, at: V3): Mat4 {
  const back = unit(sub(eye, at)), right = unit(cross([0, 1, 0], back)), up = cross(back, right);
  return new Float32Array([right[0], up[0], back[0], 0, right[1], up[1], back[1], 0, right[2], up[2], back[2], 0, -dot(right, eye), -dot(up, eye), -dot(back, eye), 1]);
}
/** What is in the middle of the picture comes to lie at `shift` (-1 to 1) on the screen. */
export function perspective(fov: number, aspect: number, near: number, far: number, shift: readonly [number, number] = [0, 0]): Mat4 {
  const f = 1 / Math.tan(fov / 2);
  return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, -shift[0], -shift[1], (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0]);
}
export const box = (w: number, h: number, near: number, far: number): Mat4 => new Float32Array([1 / w, 0, 0, 0, 0, 1 / h, 0, 0, 0, 0, -2 / (far - near), 0, 0, 0, -(far + near) / (far - near), 1]);
/** Turned about its height, scaled, and put somewhere. */
export function placed(at: V3, size: number, yaw: number): Mat4 {
  const c = Math.cos(yaw) * size, s = Math.sin(yaw) * size;
  return new Float32Array([c, 0, -s, 0, 0, size, 0, 0, s, 0, c, 0, at[0], at[1], at[2], 1]);
}
export const through = (m: Mat4, p: V3): [number, number, number] => {
  const w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
  return [0, 1, 2].map((r) => (m[r] * p[0] + m[r + 4] * p[1] + m[r + 8] * p[2] + m[r + 12]) / w) as [number, number, number];
};

export class Program {
  readonly program: WebGLProgram;
  private readonly at = new Map<string, WebGLUniformLocation | null>();
  constructor(private readonly gl: WebGL2RenderingContext, vertex: string, fragment: string) {
    this.program = gl.createProgram()!;
    for (const [kind, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(kind)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(this.program, shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(shader) ?? "a shader doesn't compile");
    }
    gl.linkProgram(this.program);
    if (!gl.getProgramParameter(this.program, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(this.program) ?? "a program doesn't link");
  }
  use(): this { this.gl.useProgram(this.program); return this; }
  where(name: string): WebGLUniformLocation | null {
    if (!this.at.has(name)) this.at.set(name, this.gl.getUniformLocation(this.program, name));
    return this.at.get(name)!;
  }
  f(name: string, ...v: number[]): this {
    const { gl } = this, at = this.where(name);
    if (v.length === 1) gl.uniform1f(at, v[0]); else if (v.length === 2) gl.uniform2f(at, v[0], v[1]); else if (v.length === 3) gl.uniform3f(at, v[0], v[1], v[2]); else gl.uniform4f(at, v[0], v[1], v[2], v[3]);
    return this;
  }
  fs(name: string, v: Float32Array): this { this.gl.uniform4fv(this.where(name), v); return this; }
  m(name: string, v: Mat4): this { this.gl.uniformMatrix4fv(this.where(name), false, v); return this; }
  t(name: string, unit: number, texture: WebGLTexture | null, kind: number = this.gl.TEXTURE_2D): this {
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(kind, texture);
    gl.uniform1i(this.where(name), unit);
    return this;
  }
}

/** A picture to draw into, with or without depth. */
export interface Plate { texture: WebGLTexture; frame: WebGLFramebuffer; w: number; h: number; free(): void }
export function plate(gl: WebGL2RenderingContext, w: number, h: number, kind: "color" | "float" | "shadow"): Plate {
  const texture = gl.createTexture()!, frame = gl.createFramebuffer()!, depth = kind === "shadow" ? null : gl.createRenderbuffer()!;
  gl.bindTexture(gl.TEXTURE_2D, texture);
  if (kind === "shadow") gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, w, h, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
  else if (kind === "float") gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, w, h, 0, gl.RED, gl.HALF_FLOAT, null);
  else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  const smooth = kind === "color" || kind === "shadow" ? gl.LINEAR : gl.NEAREST;
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, smooth);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, smooth);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
  if (kind === "shadow") {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, texture, 0);
  } else {
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, w, h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { texture, frame, w, h, free: () => { gl.deleteTexture(texture); gl.deleteFramebuffer(frame); gl.deleteRenderbuffer(depth); } };
}
