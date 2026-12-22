import type { Bounds } from '../view.ts';
import { t } from '../i18n.ts';

export interface HeatStyle {
  bid: [number, number, number]; bidSoft: [number, number, number];
  ask: [number, number, number]; askSoft: [number, number, number];
  /** USD window mapped onto the colour ramp: log-scaled for 'size', linear for 'sides'. */
  min: number; max: number; opacity: number; mode: 'size' | 'sides' | 'dashes';
  /**
   * 'dashes' only: the grid of dashes in the view's own units, a dash `t` ms long and a row `p` long, and where the view's origin falls in
   * them (`t0 mod t`, `p0 mod p`, worked out in float64 so the dashes stay put as the view moves), and the gap after each dash (share of it).
   */
  dash?: { t: number; phaseT: number; p: number; phaseP: number; gap: number };
  /** Ali's fork: share (0-1) of the window under which cells stay background, and how many texels a level is carried over a hole (0: none). */
  threshold?: number; persist?: number;
}

/** What draws the map's heatmap: WebGL2 (`HeatGL`), or a 2D canvas where the browser gives the page no WebGL2 (`HeatCanvas`, canvas.ts). */
export interface HeatRenderer {
  /** Which: the page says so where there is no graphics acceleration (statusbar.ts). */
  readonly kind: 'webgl2' | '2d';
  readonly canvas: HTMLCanvasElement;
  /** Install the 256×1 RGBA8 colour ramp used by the 'size' style. */
  setLut(rgba: Uint8Array): void;
  /** The largest grid side it takes. */
  readonly maxSize: number;
  /** What the last grid covers. */
  readonly coverage: Bounds | null;
  /** A grid of `w` x `h` cells, two floats each (bids, asks), row 0 the lowest price, covering `bounds`. The renderer may keep `grid`: never change it after. */
  upload(grid: Float32Array, w: number, h: number, bounds: Bounds): void;
  resize(width: number, height: number, dpr: number): void;
  clear(): void;
  draw(view: Bounds, style: HeatStyle): void;
}

const VERT = `#version 300 es
out vec2 uv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  uv = p; gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;
const FRAG = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 uv; out vec4 color;
uniform sampler2D grid;
uniform sampler2D lut;
uniform vec4 view;   // t0, t1, p0, p1 of the screen
uniform vec4 tex;    // t0, t1, p0, p1 covered by the texture
uniform vec4 range;  // min, max, opacity, mode (0 = size ramp, 1 = two hues)
uniform vec3 bidC, bidS, askC, askS;
uniform vec4 dash;   // dash length (ms), its phase, row height (price), its phase
uniform float gap;
uniform vec2 ali;    // threshold (0-1), persistence in texels
float cellAt(ivec2 c, ivec2 size) {
  if (c.x < 0 || c.y < 0 || c.x >= size.x || c.y >= size.y) return 0.0;
  vec2 w = texelFetch(grid, c, 0).rg; return w.r + w.g;
}
void main() {
  float t = mix(view.x, view.y, uv.x);
  float p = mix(view.z, view.w, uv.y);
  vec2 q = vec2((t - tex.x) / (tex.y - tex.x), (p - tex.z) / (tex.w - tex.z));
  if (q.x < 0.0 || q.x >= 1.0 || q.y < 0.0 || q.y >= 1.0) discard;
  ivec2 size = textureSize(grid, 0);
  vec2 v = texelFetch(grid, ivec2(q * vec2(size)), 0).rg;
  float total = v.r + v.g;
  if (total <= 0.0 && (range.w > 0.5 || ali.y < 0.5)) discard;
  if (range.w < 0.5) {
    // One ramp for size, log-scaled (Ali's fork: Bookmap-like). A level is carried over short holes in the samples and held a little over
    // the two columns before it, so a resting wall reads as one steady band rather than a flicker; cells under the threshold stay background.
    ivec2 c = ivec2(q * vec2(size));
    float tot = total;
    if (ali.y > 0.5) {
      tot = max(tot, 0.92 * cellAt(c - ivec2(1, 0), size));
      tot = max(tot, 0.84 * cellAt(c - ivec2(2, 0), size));
      if (tot <= 0.0) for (int dx = 3; dx <= 14; dx++) { if (float(dx) > ali.y) break; float m = cellAt(c - ivec2(dx, 0), size); if (m > 0.0) { tot = m * 0.7; break; } }
    }
    if (tot <= 0.0) discard;
    float lo = log(max(range.x, 1.0)), hi = log(max(range.y, range.x * 1.0001 + 1.0));
    float s = (log(tot) - lo) / max(hi - lo, 1e-6);
    float th = ali.x;
    if (s <= th) discard;
    float k = clamp((s - th) / max(1.0 - th, 1e-3), 0.0, 1.0);
    // Most of the book stays deep blue; the ramp's bright end is kept for what stands out (a gamma on the share).
    float g = pow(k, 1.25);
    color = vec4(texture(lut, vec2(g, 0.5)).rgb, smoothstep(0.0, 0.18, k) * range.z);
    return;
  }
  if (range.w > 1.5) {
    // Levels as dashes (Ali's fork): a dash per row and stretch of time, lit by the biggest cell under it, thin for most and thicker and
    // white for the walls, so the book reads as lines of resting orders over the candles rather than as a coloured field.
    float ct = (t + dash.y) / dash.x, cp = (p + dash.w) / dash.z;
    if (fract(ct) > 1.0 - gap) discard;
    float tc = (floor(ct) + 0.5) * dash.x - dash.y;
    float best = 0.0; bool ask = false;
    for (int k = 0; k < 4; k++) {
      float pc = (floor(cp) + (float(k) + 0.5) / 4.0) * dash.z - dash.w;
      // Carried forward over a short hole in the samples (up to about 26 px back, never ahead of its time): a venue's snapshot can miss a
      // stretch, and a level that rests should read as one line until it is pulled, not as broken pieces.
      for (int dx = 0; dx >= -13; dx--) {
        if (float(-dx) > ali.y && dx < 0) break;
        float tt = tc + float(dx) * dash.x;
        vec2 r = vec2((tt - tex.x) / (tex.y - tex.x), (pc - tex.z) / (tex.w - tex.z));
        if (r.x >= 1.0 || r.x < 0.0 || r.y < 0.0 || r.y >= 1.0) break;
        vec2 w = texelFetch(grid, ivec2(r * vec2(size)), 0).rg;
        float m = max(w.r, w.g) * (dx == 0 ? 1.0 : 0.94);
        if (m > best) { best = m; ask = w.g > w.r; }
        if (m > 0.0) break;
      }
    }
    if (best <= 0.0) discard;
    // Linear in size against the view's own spread (p15 to p96), so only the levels that stand out of the book draw and the ordinary depth stays
    // black, as on OpenMarket: thin lines in the side's colour, brighter with size, and the walls (past the 96th percentile) thick and white.
    float s = (best - range.x) / max(range.y - range.x, 1e-6);
    float cut = 0.25 + ali.x;
    if (s <= cut) discard;
    float th = mix(0.34, 0.66, smoothstep(0.85, 1.4, s));
    if (abs(fract(cp) - 0.5) > th * 0.5) discard;
    vec3 soft = ask ? askS : bidS, main = ask ? askC : bidC;
    vec3 c = s < 0.85 ? mix(soft, main, smoothstep(cut, 0.8, s)) : mix(main, vec3(1.0), smoothstep(1.0, 1.45, s));
    color = vec4(c, s >= 0.95 ? 1.0 : mix(0.5, 1.0, smoothstep(cut, 0.85, s)) * range.z);
    return;
  }
  bool isAsk = v.g > v.r;
  float a = clamp((max(v.r, v.g) - range.x) / max(range.y - range.x, 1e-6), 0.0, 1.0);
  if (a <= 0.0) discard;
  vec3 c = mix(isAsk ? askS : bidS, isAsk ? askC : bidC, a);
  color = vec4(c, pow(a, 0.75) * range.z);
}`;

/** Draws a bid/ask USD grid texture as a colour-mapped heatmap. */
export class HeatGL implements HeatRenderer {
  readonly kind = 'webgl2' as const;
  readonly gl: WebGL2RenderingContext;
  #program: WebGLProgram;
  #texture: WebGLTexture;
  #lut: WebGLTexture;
  #loc: Record<string, WebGLUniformLocation | null> = {};
  #bounds: Bounds | null = null;
  #size: [number, number] = [0, 0];

  constructor(readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { premultipliedAlpha: false, alpha: true, antialias: false, preserveDrawingBuffer: true });
    if (!gl) throw new Error(t('WebGL2 is required for the heatmap'));
    this.gl = gl;
    // A context that cannot draw the heatmap (a lost one, a shader the driver refuses) is let go at once: the page draws it without WebGL.
    try {
      const compile = (type: number, source: string) => {
        const shader = gl.createShader(type)!; gl.shaderSource(shader, source); gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) || t('shader compile failed'));
        return shader;
      };
      const program = gl.createProgram()!;
      gl.attachShader(program, compile(gl.VERTEX_SHADER, VERT)); gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAG));
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || t('program link failed'));
      this.#program = program;
      for (const name of ['grid', 'lut', 'view', 'tex', 'range', 'bidC', 'bidS', 'askC', 'askS', 'dash', 'gap', 'ali']) this.#loc[name] = gl.getUniformLocation(program, name);
      this.#texture = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, this.#texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      this.#lut = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, this.#lut);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      if (gl.isContextLost()) throw new Error('WebGL2 context lost');
    } catch (error) {
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      throw error;
    }
  }

  /** Install the 256×1 RGBA8 colour ramp used by the 'size' style. */
  setLut(rgba: Uint8Array): void {
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, this.#lut);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
  }

  get maxSize(): number { return this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE) as number; }
  get coverage(): Bounds | null { return this.#bounds; }

  upload(grid: Float32Array, w: number, h: number, bounds: Bounds): void {
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, this.#texture);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG32F, w, h, 0, gl.RG, gl.FLOAT, grid);
    this.#bounds = bounds; this.#size = [w, h];
  }

  resize(width: number, height: number, dpr: number): void {
    const w = Math.max(1, Math.round(width * dpr)), h = Math.max(1, Math.round(height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
  }

  clear(): void {
    const { gl } = this;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
  }

  draw(view: Bounds, style: HeatStyle): void {
    const { gl } = this;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    if (!this.#bounds || this.#size[0] === 0) return;
    gl.useProgram(this.#program);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.#lut);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.#texture);
    const b = this.#bounds, l = this.#loc;
    gl.uniform1i(l.grid!, 0); gl.uniform1i(l.lut!, 1);
    // Absolute epoch-ms exceed float32 precision (~2 min at 1.8e12); send everything relative to the view origin.
    gl.uniform4f(l.view!, 0, view.t1 - view.t0, 0, view.p1 - view.p0);
    gl.uniform4f(l.tex!, b.t0 - view.t0, b.t1 - view.t0, b.p0 - view.p0, b.p1 - view.p0);
    gl.uniform4f(l.range!, style.min, style.max, style.opacity, style.mode === 'size' ? 0 : style.mode === 'dashes' && style.dash ? 2 : 1);
    const d = style.dash ?? { t: 1, phaseT: 0, p: 1, phaseP: 0, gap: 0 };
    gl.uniform4f(l.dash!, d.t, d.phaseT, d.p, d.phaseP); gl.uniform1f(l.gap!, d.gap);
    gl.uniform2f(l.ali!, style.threshold ?? 0, style.persist ?? 13);
    gl.uniform3fv(l.bidC!, style.bid); gl.uniform3fv(l.bidS!, style.bidSoft);
    gl.uniform3fv(l.askC!, style.ask); gl.uniform3fv(l.askS!, style.askSoft);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
