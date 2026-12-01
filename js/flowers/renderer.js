// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 AR13X3 — Halation (https://github.com/AR13X3/halation)
// Draws a flower scene in a small studio: shadow map and the light reaching
// the wall → soft backdrop shadow → multisampled main pass (backdrop, stems
// and stamens, then petals) → canvas.
// The same path draws the live view, thumbnails and large exports (in tiles),
// so a download looks exactly like the screen, only sharper.

import { clamp, mix, rad, identity, multiply, ortho, lookAt, translation, transformPoint, hexToLinear, hexToRgb, srgbToLinear } from './math.js';
import { SCENE_VERT, SHADOW_VERT, SHADOW_FRAG, QUAD_VERT, BACKDROP_FRAG, BLUR_FRAG, bladeFrag, bodyFrag } from './shaders.js';
import { styleIndex, backdropTone } from './backdrop.js';

const FOV = 28;          // field of view across the shorter side of the frame (degrees)
const TILE = 1024;       // exports render in tiles of at most this size
const MAX_EXPORT = 4096;
const KINDS = { petal: 0, leaf: 1, stem: 2, filament: 3, anther: 4, pistil: 5, pod: 6, paper: 7, ribbon: 8, berry: 9 };
const SPECIES = { lily: 0, lotus: 1, rose: 2 };
const MATERIALS = ['natural', 'pearl', 'veil'];
const WRAP_MATS = ['matte', 'sheer', 'mesh', 'lace'];
// per-vertex attributes taken from each part, with their sizes; locations 5
// and 6 carry the part's own fields (kind, pattern, rand, open / whorl, bloom, species, palette)
const ATTRIBS = [['position', 3], ['normal', 3], ['uv', 2], ['motion', 4], ['shape', 4], ['info', 4], ['info2', 4]];

// Light and environment levels, balanced for the neutral tone mapper.
const KEY = 1.4;
const AMBIENT = 0.34;
const BOX = 1.0;

const isBlade = (kind) => kind === 'petal' || kind === 'leaf';
// a finite number from state (sliders may arrive as strings), else the fallback
const num = (v, d = 0) => (v !== null && v !== '' && Number.isFinite(+v) ? +v : d);
const unit = (v, d = 0) => clamp(num(v, d));
const mix3 = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
const scale3 = (a, s) => [a[0] * s, a[1] * s, a[2] * s];

/** Perspective from the tangents of the half field of view. */
function frustum(tx, ty, near, far) {
  const m = new Float32Array(16);
  m[0] = 1 / tx; m[5] = 1 / ty;
  m[10] = (far + near) / (near - far); m[11] = -1;
  m[14] = (2 * far * near) / (near - far);
  return m;
}

// ── GL helpers ──────────────────────────────────────────────────────────────
// Starts compiling at once (in the background where the browser can) and
// links on first use.
function startProgram(gl, vsSrc, fsSrc, name) {
  const vs = gl.createShader(gl.VERTEX_SHADER), fs = gl.createShader(gl.FRAGMENT_SHADER);
  gl.shaderSource(vs, vsSrc);
  gl.shaderSource(fs, fsSrc);
  gl.compileShader(vs);
  gl.compileShader(fs);
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  let done = null;
  return () => (done ??= finishProgram(gl, prog, vs, fs, vsSrc, fsSrc, name));
}

function finishProgram(gl, prog, vs, fs, vsSrc, fsSrc, name) {
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    for (const [sh, src, kind] of [[vs, vsSrc, 'vertex'], [fs, fsSrc, 'fragment']]) {
      if (gl.getShaderParameter(sh, gl.COMPILE_STATUS)) continue;
      const lines = src.split('\n').map((l, i) => `${String(i + 1).padStart(4)}: ${l}`).join('\n');
      console.error(`[flowers/${name}] ${kind} shader\n${gl.getShaderInfoLog(sh)}\n${lines}`);
    }
    throw new Error(`[flowers/${name}] shader failed: ${gl.getProgramInfoLog(prog)}`);
  }
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  const uniforms = [];
  const n = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) {
    const info = gl.getActiveUniform(prog, i);
    uniforms.push({ name: info.name.replace(/\[0\]$/, ''), type: info.type, loc: gl.getUniformLocation(prog, info.name) });
  }
  return {
    prog,
    use() { gl.useProgram(prog); return this; },
    // sets every active uniform found in the dictionary
    apply(U) {
      for (const u of uniforms) if (u.name in U) setUniform(gl, u, U[u.name]);
      return this;
    },
    dispose() { gl.deleteProgram(prog); },
  };
}

function setUniform(gl, u, v) {
  switch (u.type) {
    case gl.FLOAT: gl.uniform1f(u.loc, v); break;
    case gl.FLOAT_VEC2: gl.uniform2fv(u.loc, v); break;
    case gl.FLOAT_VEC3: gl.uniform3fv(u.loc, v); break;
    case gl.FLOAT_VEC4: gl.uniform4fv(u.loc, v); break;
    case gl.FLOAT_MAT4: gl.uniformMatrix4fv(u.loc, false, v); break;
    case gl.INT: case gl.BOOL: case gl.SAMPLER_2D: case gl.SAMPLER_2D_SHADOW: gl.uniform1i(u.loc, v); break;
    default: break;
  }
}

function texture2D(gl, w, h, { internal = gl.RGBA8, format = gl.RGBA, type = gl.UNSIGNED_BYTE, filter = gl.LINEAR, mips = false } = {}) {
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  if (mips) gl.texStorage2D(gl.TEXTURE_2D, Math.log2(Math.max(w, h)) + 1, internal, w, h);
  else gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_NEAREST : filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return t;
}

function framebuffer(gl, attach) {
  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  for (const [point, obj, isRb] of attach) {
    if (isRb) gl.framebufferRenderbuffer(gl.FRAMEBUFFER, point, gl.RENDERBUFFER, obj);
    else gl.framebufferTexture2D(gl.FRAMEBUFFER, point, gl.TEXTURE_2D, obj, 0);
  }
  const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  if (status !== gl.FRAMEBUFFER_COMPLETE) throw new Error(`Framebuffer incomplete (${status})`);
  return fbo;
}

// ── renderer ────────────────────────────────────────────────────────────────
export class FlowerRenderer {
  constructor(canvas, { lowPower = false } = {}) {
    this.canvas = canvas;
    this.lowPower = lowPower;
    this._scene = null;
    this._lost = false;
    this._stats = { ms: 0, drawCalls: 0, triangles: 0 };
    this._onLost = (e) => { e.preventDefault(); this._lost = true; };
    this._onRestored = () => {
      this._lost = false;
      this._init();
      const s = this._scene;
      this._scene = null;
      if (s) this.setScene(s);
    };
    canvas.addEventListener('webglcontextlost', this._onLost);
    canvas.addEventListener('webglcontextrestored', this._onRestored);
    this._init();
  }

  _init() {
    const gl = this.canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: false,
      powerPreference: this.lowPower ? 'default' : 'high-performance',
    });
    if (!gl) throw new Error('WebGL 2 is not available');
    this.gl = gl;
    gl.getExtension('KHR_parallel_shader_compile');
    const maxSamples = gl.getParameter(gl.MAX_SAMPLES) || 1;
    this.caps = {
      samples: Math.min(this.lowPower ? 2 : 4, maxSamples),
      exportSamples: Math.min(this.lowPower ? 4 : 8, maxSamples),
      maxRenderbuffer: gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),
      maxViewport: Math.min(...gl.getParameter(gl.MAX_VIEWPORT_DIMS)),
      shadowSize: this.lowPower ? 1024 : 2048,
      wallSize: this.lowPower ? 512 : 1024,
      maxMask: this.lowPower ? 256 : 512,
    };

    const low = { low: this.lowPower };
    const prog = (vs, fs, name) => startProgram(gl, vs, fs, name);
    this._prog = {
      natural: prog(SCENE_VERT, bladeFrag('natural', low), 'natural'),
      pearl: prog(SCENE_VERT, bladeFrag('pearl', low), 'pearl'),
      veil: prog(SCENE_VERT, bladeFrag('veil', low), 'veil'),
      body: prog(SCENE_VERT, bodyFrag(low), 'body'),
      shadow: prog(SHADOW_VERT, SHADOW_FRAG, 'shadow'),
      backdrop: prog(QUAD_VERT, BACKDROP_FRAG, 'backdrop'),
      blur: prog(QUAD_VERT, BLUR_FRAG, 'blur'),
    };

    // full-frame triangle
    this._quad = gl.createVertexArray();
    gl.bindVertexArray(this._quad);
    this._quadBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this._quadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    this._geo = null;
    this._targets = {};   // multisampled targets by name
    this._shadow = null;
    this._wall = null;
    this._mask = null;
    this._white = texture2D(gl, 1, 1);
    gl.bindTexture(gl.TEXTURE_2D, this._white);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
  }

  /** Drawing-buffer size in device pixels. */
  resize(width, height) {
    const w = Math.max(1, Math.round(width)), h = Math.max(1, Math.round(height));
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
  }

  get stats() { return { ...this._stats }; }

  // ── geometry ──────────────────────────────────────────────────────────────
  /** Uploads a scene; updates the buffers in place while its topology holds. */
  setScene(scene) {
    this._scene = scene;
    if (this._lost || !scene) return;
    const g = this._geo;
    if (g && g.key === scene.topologyKey && g.parts.length === scene.parts.length && sameCounts(g, scene)) {
      this._fill(g, scene, false);
      const gl = this.gl;
      for (const [name] of ATTRIBS) {
        gl.bindBuffer(gl.ARRAY_BUFFER, g.buffers[name]);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, g.arrays[name]);
      }
    } else {
      if (g) this._disposeGeo(g);
      this._geo = this._buildGeo(scene);
    }
    this._frameFrom(this._geo, scene);
  }

  _buildGeo(scene) {
    const gl = this.gl;
    // bodies first, then blades, each part kept contiguous (see-through petals
    // are drawn part by part, sorted)
    const order = [...scene.parts.keys()].sort((a, b) => isBlade(scene.parts[a].kind) - isBlade(scene.parts[b].kind) || a - b);
    let nv = 0, ni = 0;
    for (const i of order) { nv += scene.parts[i].position.length / 3; ni += scene.parts[i].index.length; }
    const g = {
      key: scene.topologyKey,
      order,
      vertexCount: nv,
      indexCount: ni,
      parts: [],
      arrays: {},
      buffers: {},
      vao: gl.createVertexArray(),
    };
    for (const [name, size] of ATTRIBS) g.arrays[name] = new Float32Array(nv * size);
    const index = new Uint32Array(ni);
    this._fill(g, scene, true, index);

    gl.bindVertexArray(g.vao);
    ATTRIBS.forEach(([name, size], loc) => {
      const b = (g.buffers[name] = gl.createBuffer());
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, g.arrays[name], gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
    });
    g.indexBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, g.indexBuffer);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW);
    gl.bindVertexArray(null);

    const blades = g.parts.filter((p) => p.blade);
    g.bodyCount = g.parts.filter((p) => !p.blade).reduce((s, p) => s + p.count, 0);
    g.bladeFirst = blades.length ? blades[0].first : g.indexCount;
    g.bladeCount = g.indexCount - g.bladeFirst;
    g.blades = blades;
    return g;
  }

  // Copies the parts into the big arrays (and, on a full build, the indices).
  _fill(g, scene, full, index) {
    const A = g.arrays;
    let v0 = 0, i0 = 0;
    g.order.forEach((pi, k) => {
      const p = scene.parts[pi];
      const n = p.position.length / 3;
      A.position.set(p.position, v0 * 3);
      A.normal.set(p.normal, v0 * 3);
      if (p.uv) A.uv.set(p.uv, v0 * 2); else A.uv.fill(0, v0 * 2, (v0 + n) * 2);
      if (p.motion) A.motion.set(p.motion, v0 * 4); else A.motion.fill(0, v0 * 4, (v0 + n) * 4);
      if (p.shape) A.shape.set(p.shape, v0 * 4); else A.shape.fill(0, v0 * 4, (v0 + n) * 4);
      const kind = KINDS[p.kind] ?? 2, pattern = p.pattern ?? 0, rand = p.rand ?? 0, open = p.open ?? 1;
      const whorl = p.whorl ?? 0, bloom = p.bloom ?? -1, species = SPECIES[p.species] ?? 0, palette = p.palette ?? 0;
      const I = A.info, I2 = A.info2;
      for (let o = v0 * 4, end = (v0 + n) * 4; o < end; o += 4) {
        I[o] = kind; I[o + 1] = pattern; I[o + 2] = rand; I[o + 3] = open;
        I2[o] = whorl; I2[o + 1] = bloom; I2[o + 2] = species; I2[o + 3] = palette;
      }
      if (full) {
        for (let j = 0; j < p.index.length; j++) index[i0 + j] = p.index[j] + v0;
        g.parts.push({ name: p.name, kind: p.kind, blade: isBlade(p.kind), first: i0, count: p.index.length, center: p.center || [0, 0, 0] });
      } else {
        g.parts[k].center = p.center || [0, 0, 0];
      }
      v0 += n;
      i0 += p.index.length;
    });
  }

  _frameFrom(g, scene) {
    const b = scene.bounds || { min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] };
    g.center = scene.frame?.center || [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
    g.radius = Math.max(scene.frame?.radius || 0.6, 1e-3);
    g.bounds = b;
    // everything drawn, stalks running on below the ground included
    g.extent = scene.extent || b;
    g.height = Math.max(b.max[1], 0.1);
  }

  _disposeGeo(g) {
    const gl = this.gl;
    for (const k in g.buffers) gl.deleteBuffer(g.buffers[k]);
    gl.deleteBuffer(g.indexBuffer);
    gl.deleteVertexArray(g.vao);
  }

  // ── targets ───────────────────────────────────────────────────────────────
  // A multisampled colour + depth target and the texture it resolves into.
  _target(name, w, h, samples) {
    const cur = this._targets[name];
    if (cur && cur.w === w && cur.h === h && cur.samples === samples) return cur;
    if (cur) this._disposeTarget(cur);
    const gl = this.gl;
    const color = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, color);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGBA8, w, h);
    const depth = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH_COMPONENT24, w, h);
    const msaa = framebuffer(gl, [[gl.COLOR_ATTACHMENT0, color, true], [gl.DEPTH_ATTACHMENT, depth, true]]);
    const tex = texture2D(gl, w, h, { filter: gl.NEAREST });
    const resolve = framebuffer(gl, [[gl.COLOR_ATTACHMENT0, tex, false]]);
    return (this._targets[name] = { w, h, samples, color, depth, msaa, tex, resolve });
  }

  _disposeTarget(t) {
    const gl = this.gl;
    gl.deleteFramebuffer(t.msaa);
    gl.deleteFramebuffer(t.resolve);
    gl.deleteRenderbuffer(t.color);
    gl.deleteRenderbuffer(t.depth);
    gl.deleteTexture(t.tex);
  }

  // Shadow map: depth only, for self-shadowing.
  _shadowTargets() {
    if (this._shadow) return this._shadow;
    const gl = this.gl, n = this.caps.shadowSize;
    const depth = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, depth);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, n, n);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    const fbo = framebuffer(gl, [[gl.DEPTH_ATTACHMENT, depth, false]]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.drawBuffers([gl.NONE]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return (this._shadow = { size: n, depth, fbo });
  }

  // The light that gets through toward the backdrop, seen from the wall's
  // light (mipmapped, so it can be read at mask size).
  _wallTargets() {
    if (this._wall) return this._wall;
    const gl = this.gl, n = this.caps.wallSize;
    const color = texture2D(gl, n, n, { mips: true });
    return (this._wall = { size: n, color, fbo: framebuffer(gl, [[gl.COLOR_ATTACHMENT0, color, false]]) });
  }

  _maskTargets(n) {
    if (this._mask?.n === n) return this._mask;
    const gl = this.gl;
    if (this._mask) for (const t of [this._mask.a, this._mask.b]) { gl.deleteFramebuffer(t.fbo); gl.deleteTexture(t.tex); }
    const make = () => { const tex = texture2D(gl, n, n); return { tex, fbo: framebuffer(gl, [[gl.COLOR_ATTACHMENT0, tex, false]]) }; };
    return (this._mask = { n, a: make(), b: make() });
  }

  // ── per-frame state ───────────────────────────────────────────────────────
  // Camera, light and material uniforms for an image of W × H pixels.
  _frameState(frame, W, H) {
    const g = this._geo;
    const style = frame.style || {}, sc = frame.scene || {}, mo = frame.motion || {};
    const center = g?.center || [0, 0.5, 0], radius = g?.radius || 0.6;
    const bounds = g?.bounds || { min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] };
    const extent = g?.extent || bounds;
    const height = g?.height || 1;

    // Camera: the frame radius fits the shorter side. Zooming in narrows the
    // lens (a longer lens keeps the flower's proportions); zooming out steps back.
    const zoom = clamp(num(frame.zoom, 1) || 1, 0.2, 8);
    const tShort = Math.tan(rad(FOV / 2));
    const dist = radius / tShort / Math.min(zoom, 1);
    const t = tShort / Math.max(zoom, 1);
    const aspect = W / H;
    const tanX = aspect >= 1 ? t * aspect : t, tanY = aspect >= 1 ? t : t / aspect;
    const pan = frame.pan || [0, 0];
    const rot = frame.rotation || identity();
    const model = multiply(translation(pan[0] * radius, pan[1] * radius, -dist), multiply(rot, translation(-center[0], -center[1], -center[2])));

    // What the plant can reach, including how far the breeze may bend it: the
    // part above the ground casts the shadows, all of it must fit the depth range.
    const sway = unit(mo.sway), wind = unit(mo.wind);
    const bend = sway * sway * mix(0.05, 0.11, wind) * height + 0.02;
    const middle = (b) => [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
    const halfDiag = (b) => Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]) / 2;
    const br = halfDiag(bounds) + bend;
    const sphere = transformPoint(model, middle(bounds));
    const er = halfDiag(extent) + bend, ez = transformPoint(model, middle(extent))[2];
    const near = Math.max(dist * 0.02, -ez - er * 1.05);
    const far = Math.max(near + 0.01, -ez + er * 1.05);
    const proj = frustum(tanX, tanY, near, far);
    // the plant's box in view space
    const corners = [];
    for (let c = 0; c < 8; c++) {
      corners.push(transformPoint(model, [(c & 1 ? bounds.max : bounds.min)[0], (c & 2 ? bounds.max : bounds.min)[1], (c & 4 ? bounds.max : bounds.min)[2]]));
    }

    // Key light from (angle, height), attached to the camera.
    const la = rad(num(sc.lightAngle, 135)), lh = rad(clamp(num(sc.lightHeight, 45), 1, 89));
    const L = [Math.cos(la) * Math.cos(lh), Math.sin(la) * Math.cos(lh), Math.sin(lh)];
    // The wall's shadow comes from a steeper copy of the key light. From the
    // key itself a low light throws it far off to the side, mostly out of
    // frame; this way it falls just behind the flower, an echo of its shape.
    const lw = Math.max(lh, rad(66));
    const LW = [Math.cos(la) * Math.cos(lw), Math.sin(la) * Math.cos(lw), Math.sin(lw)];
    const softness = unit(sc.softness, 0.5);
    const shadow = unit(sc.shadow, 0.5);
    const sigmaW = radius * mix(0.012, 0.11, softness * softness * 0.6 + softness * 0.4);   // backdrop blur (model units)
    // An orthographic light view of the plant's box from direction D, `margin` wider.
    const eyeD = br * 2 + 0.1;
    const lnear = eyeD - br * 1.02, lfar = eyeD + br * 1.02;
    const lightBox = (D, margin) => {
      const eye = [sphere[0] + D[0] * eyeD, sphere[1] + D[1] * eyeD, sphere[2] + D[2] * eyeD];
      const view = lookAt(eye, sphere, Math.abs(D[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0]);
      let e = 0;
      for (const p of corners) {
        const q = transformPoint(view, p);
        e = Math.max(e, Math.abs(q[0]), Math.abs(q[1]));
      }
      e += bend + margin;
      return { E: e, vp: multiply(ortho(-e, e, -e, e, lnear, lfar), view) };
    };
    const key = lightBox(L, 0);
    const lightVP = key.vp;
    const sm = this.caps.shadowSize;
    const texelW = (2 * key.E) / sm;
    const pcfW = radius * mix(0.0025, 0.0075, softness);          // self-shadow softness (model units)
    // the wall's view leaves room for the blur
    const wallLight = lightBox(LW, 3 * sigmaW);

    // backdrop shadow mask: a few texels per blur sigma is plenty
    let maskN = this.caps.maxMask;
    while (maskN > 64 && (2 * wallLight.E) / maskN < sigmaW / 6) maskN /= 2;
    const maskTexel = (2 * wallLight.E) / maskN;
    // the wall stands just behind the deepest corner of the plant's box
    const deepest = Math.min(...corners.map((p) => p[2]));

    // ── materials ──
    const material = MATERIALS.includes(style.material) ? style.material : 'natural';
    const veil = material === 'veil';
    const lin = (hex, fb) => hexToLinear(hex || fb);
    const petal = lin(style.petal, '#f6f1ec'), throat = lin(style.throat, '#e9e4c2'), edge = lin(style.edge, '#e7b9c4');
    const stemC = lin(style.stemColor, '#5d7a45'), leafC = lin(style.leafColor, '#55753f'), anther = lin(style.anther, '#b5541f');
    const white = [1, 1, 1];
    const pearl = material === 'pearl';
    // Pearl keeps the heart pale and luminous: blush filaments, a pale style
    // with a small taupe stigma, and a celadon-cream seed pod.
    const heart = (petal, throat, edge, anther) => ({
      filament: veil ? edge : pearl ? mix3(petal, throat, 0.35) : mix3(mix3(throat, petal, 0.5), mix3(white, stemC, 0.15), 0.45),
      pistil: veil ? edge : pearl ? mix3(petal, stemC, 0.15) : mix3(mix3(stemC, white, 0.55), petal, 0.25),
      stigma: veil ? scale3(edge, 0.7) : pearl ? mix3(scale3(anther, 0.5), [0.2, 0.15, 0.14], 0.7) : mix3(scale3(stemC, 0.9), scale3(anther, 0.6), 0.3),
      pod: veil ? mix3(edge, petal, 0.35) : pearl ? mix3(petal, hexToLinear('#dcd9a4'), 0.55) : mix3(hexToLinear('#d8d36c'), stemC, 0.15),
    });
    // Palettes (see the shaders): 0 the flower's own; in a bouquet 1 roses,
    // 2 lilies, 3 lotus, 4 baby's breath, 5 lavender, 6 berries, 7 eucalyptus.
    const own = { petal, throat, edge, leaf: leafC, anther };
    const kindPal = (k) => ({ ...own, petal: lin(style[`${k}Petal`], style.petal), throat: lin(style[`${k}Center`], style.throat), edge: lin(style[`${k}Edge`], style.edge) });
    const gyp = lin(style.gypsophila, '#f6f4ee'), lav = lin(style.lavenderColor, '#8c74c4');
    const pals = [
      own, kindPal('rose'), kindPal('lily'), kindPal('lotus'),
      { ...own, petal: gyp, throat: mix3(gyp, stemC, 0.3), edge: gyp },
      { ...own, petal: lav, throat: lav, edge: lav, anther: lav },
      { ...own, anther: lin(style.berryColor, '#b8283a') },
      { ...own, leaf: lin(style.eucalyptusColor, '#8faaa0') },
    ];
    const flat = (pick) => new Float32Array(pals.flatMap(pick));
    const hearts = pals.map((q) => heart(q.petal, q.throat, q.edge, q.anther));

    const hex = (v, fb) => hexToRgb(/^#[0-9a-f]{6}$/i.test(v || '') ? v : fb);
    const top = hex(sc.bgTop, '#efedf1'), bottom = hex(sc.bgBottom, '#dcd8de');
    // what the surroundings reflect: the backdrop's middle tone
    const wall = srgbToLinear(backdropTone(sc));
    // Backdrop shapes are placed from the flower's frame centre on screen
    // (where pan puts it) and measured in its projected radius.
    const frameR = (zoom * Math.min(W, H)) / 2;

    const U = {
      u_model: model,
      u_proj: proj,
      u_lightVP: lightVP,
      u_lightMVP: multiply(lightVP, model),
      u_wallVP: wallLight.vp,
      u_time: num(frame.time),
      u_motion: [sway, unit(mo.flutter), wind, height],
      u_L: L,
      u_keyI: KEY,
      u_boxI: BOX,
      u_ambient: AMBIENT,
      u_envTop: mix3(white, wall, 0.25),
      u_envBottom: mix3(scale3(wall, 0.6), [0.05, 0.05, 0.05], 0.25),
      u_envWall: scale3(wall, 0.95),
      u_shadowMap: 0,
      u_mask: 1,
      u_shadowInfo: [1 / sm, texelW, clamp((pcfW / texelW) * 1.6, 1.6, 4), (texelW * 2) / (lfar - lnear)],
      u_exposure: Math.pow(2, clamp(num(sc.exposure), -2, 2)),
      u_vignette: unit(sc.vignette),
      u_frameRect: [0, 0, W, H],
      u_bgTop: top,
      u_bgBottom: bottom,
      u_bgAccent: hex(sc.bgAccent, '#fff4e0'),
      u_backdrop: styleIndex(sc.backdrop),
      u_bgAngle: rad(clamp(num(sc.bgAngle), -180, 180)),
      u_bdFrame: [W / 2 + pan[0] * frameR, H / 2 + pan[1] * frameR, frameR],
      u_bdShape: [clamp(num(sc.glowSize, 1), 0.05, 4), clamp(num(sc.glowX), -1, 1), clamp(num(sc.glowY), -1, 1)],
      u_bdLight: [Math.cos(la), Math.sin(la)],
      u_bokeh: [unit(sc.bokehAmount, 0.5), unit(sc.bokehSize, 0.5)],
      u_bgTime: num(frame.drift),
      u_texture: unit(sc.texture),
      u_tanHalf: [tanX, tanY],
      u_wallZ: -deepest + radius * 0.05,
      u_shadow: shadow,
      u_pal: flat((q) => [...q.petal, ...q.throat, ...q.edge]),
      u_leafPal: flat((q) => q.leaf),
      u_spotColor: lin(style.spotColor, '#7a1f2c'),
      u_stem: stemC,
      u_paper: lin(style.paper, '#ece4d8'),
      u_paper2: lin(style.paperInner, '#f8f5f0'),
      u_paperMat: [WRAP_MATS.indexOf(style.wrapOuter), WRAP_MATS.indexOf(style.wrapInner)].map((i) => Math.max(0, i)),
      u_ribbon: lin(style.ribbon, '#b8485f'),
      u_spots: unit(style.spots),
      u_veins: unit(style.veins, 0.4),
      u_edgeTint: unit(style.edgeTint),
      u_translucency: unit(style.translucency, 0.5),
      u_gloss: unit(style.gloss, 0.4),
      u_irid: unit(style.iridescence),
      u_sparkle: unit(style.sparkle),
      u_filamentPal: flat((q, i) => hearts[i].filament), u_antherPal: flat((q) => q.anther),
      u_pistilPal: flat((q, i) => hearts[i].pistil), u_stigmaPal: flat((q, i) => hearts[i].stigma), u_podPal: flat((q, i) => hearts[i].pod),
      u_bodyGloss: unit(style.gloss, 0.4),
      u_zero: 0,
    };

    // see-through petals: far to near
    let sorted = null;
    if (veil && g) {
      sorted = g.blades.map((p) => ({ p, z: model[2] * p.center[0] + model[6] * p.center[1] + model[10] * p.center[2] + model[14] }));
      sorted.sort((a, b) => a.z - b.z);
    }
    // light the backdrop shadow passes through see-through tissue: tinted, lighter
    const veilPass = mix3(white, mix3(petal, edge, 0.5), 0.55).map((x) => clamp(x * 0.9 + 0.1 * 0.6));

    return { U, wallMVP: multiply(wallLight.vp, model), material, veil, veilPass, sorted, shadow, sigmaW, maskN, maskTexel, proj, W, H };
  }

  // ── passes ────────────────────────────────────────────────────────────────
  _shadowPass(S) {
    const gl = this.gl, g = this._geo, sh = this._shadowTargets();
    // see-through tissue lets light through, so it casts no depth
    const opaque = g ? (S.veil ? g.bodyCount : g.indexCount) : 0;
    gl.bindFramebuffer(gl.FRAMEBUFFER, sh.fbo);
    gl.viewport(0, 0, sh.size, sh.size);
    gl.clearDepth(1);
    gl.depthMask(true);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    const p = this._prog.shadow().use().apply(S.U).apply({ u_pass: [0, 0, 0] });
    if (opaque) {
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(1.1, 2.0);
      gl.bindVertexArray(g.vao);
      this._draw(0, opaque);
      gl.disable(gl.POLYGON_OFFSET_FILL);
    }
    gl.disable(gl.DEPTH_TEST);
    if (S.shadow <= 0) {
      gl.bindVertexArray(null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return;
    }

    // The light reaching the wall: opaque parts block it, see-through tissue
    // multiplies its tint in. Both commute, so no depth is needed.
    const w = this._wallTargets();
    gl.bindFramebuffer(gl.FRAMEBUFFER, w.fbo);
    gl.viewport(0, 0, w.size, w.size);
    gl.clearColor(1, 1, 1, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (g) {
      p.apply({ u_lightMVP: S.wallMVP });
      gl.bindVertexArray(g.vao);
      if (opaque) this._draw(0, opaque);
      if (S.veil && g.bladeCount) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ZERO, gl.SRC_COLOR);
        p.apply({ u_pass: S.veilPass });
        this._draw(g.bladeFirst, g.bladeCount);
        gl.disable(gl.BLEND);
      }
    }
    gl.bindVertexArray(null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    // Backdrop shadow: blur the light that reaches the wall.
    gl.bindTexture(gl.TEXTURE_2D, w.color);
    gl.generateMipmap(gl.TEXTURE_2D);
    const m = this._maskTargets(S.maskN);
    const sigma = Math.max(0.5, S.sigmaW / S.maskTexel);
    const blur = this._prog.blur().use();
    gl.bindVertexArray(this._quad);
    gl.activeTexture(gl.TEXTURE2);
    const passes = [
      [w.color, m.a, [1 / m.n, 0], Math.log2(w.size / m.n)],
      [m.a.tex, m.b, [0, 1 / m.n], 0],
    ];
    for (const [src, dst, step, lod] of passes) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo);
      gl.viewport(0, 0, m.n, m.n);
      gl.bindTexture(gl.TEXTURE_2D, src);
      blur.apply({ u_src: 2, u_size: [m.n, m.n], u_step: step, u_sigma: sigma, u_lod: lod, u_zero: 0 });
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      this._calls++;
    }
    gl.bindVertexArray(null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  _draw(first, count) {
    this.gl.drawElements(this.gl.TRIANGLES, count, this.gl.UNSIGNED_INT, first * 4);
    this._calls++;
  }

  // Draws one image (or one tile of it) into a multisampled target.
  _mainPass(S, T, tile) {
    const gl = this.gl, g = this._geo, U = S.U;
    U.u_frameRect = [tile.x, tile.y, S.W, S.H];
    if (tile.w !== S.W || tile.h !== S.H) {
      // a tile: crop the projection to this part of the frame
      const ax = (2 * tile.x) / S.W - 1, bx = (2 * (tile.x + tile.w)) / S.W - 1;
      const ay = (2 * tile.y) / S.H - 1, by = (2 * (tile.y + tile.h)) / S.H - 1;
      const crop = identity();
      crop[0] = 2 / (bx - ax); crop[12] = -(ax + bx) / (bx - ax);
      crop[5] = 2 / (by - ay); crop[13] = -(ay + by) / (by - ay);
      U.u_proj = multiply(crop, S.proj);
    } else {
      U.u_proj = S.proj;
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, T.msaa);
    gl.viewport(0, 0, tile.w, tile.h);
    gl.depthMask(true);
    gl.clearDepth(1);
    gl.clear(gl.DEPTH_BUFFER_BIT);

    // textures: unit 0 = shadow map (compare sampler), unit 1 = backdrop mask
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this._shadowTargets().depth);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, S.shadow > 0 && this._mask ? this._mask.b.tex : this._white);

    // backdrop
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    this._prog.backdrop().use().apply(U);
    gl.bindVertexArray(this._quad);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this._calls++;
    if (!g) { gl.bindVertexArray(null); return; }

    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.bindVertexArray(g.vao);
    if (g.bodyCount) {
      this._prog.body().use().apply(U);
      // see-through wrapping covers only some of each pixel's samples; the
      // image keeps its alpha at 1
      gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
      gl.colorMask(true, true, true, false);
      this._draw(0, g.bodyCount);
      gl.colorMask(true, true, true, true);
      gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
      this._tris += g.bodyCount / 3;
    }
    if (g.bladeCount) {
      this._prog[S.material]().use().apply(U);
      if (!S.veil) {
        this._draw(g.bladeFirst, g.bladeCount);
      } else {
        // premultiplied tissue, far to near; back faces before front faces
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.depthMask(false);
        gl.enable(gl.CULL_FACE);
        for (const { p } of S.sorted) {
          gl.cullFace(gl.FRONT);
          this._draw(p.first, p.count);
          gl.cullFace(gl.BACK);
          this._draw(p.first, p.count);
        }
        gl.disable(gl.CULL_FACE);
        gl.disable(gl.BLEND);
        gl.depthMask(true);
      }
      this._tris += g.bladeCount / 3;
    }
    gl.bindVertexArray(null);
  }

  _resolve(T) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, T.msaa);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, T.resolve);
    gl.blitFramebuffer(0, 0, T.w, T.h, 0, 0, T.w, T.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
  }

  // ── public drawing ────────────────────────────────────────────────────────
  /** Draws one frame to the canvas. */
  render(frame) {
    if (this._lost || this.gl.isContextLost()) return;
    const t0 = performance.now();
    const gl = this.gl;
    const W = this.canvas.width, H = this.canvas.height;
    this._calls = 0;
    this._tris = 0;
    const S = this._frameState(frame, W, H);
    this._shadowPass(S);
    const T = this._target('screen', W, H, this.caps.samples);
    this._mainPass(S, T, { x: 0, y: 0, w: W, h: H });
    this._resolve(T);
    // the canvas may not share the resolve format (no alpha), so copy without multisampling
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, T.resolve);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    gl.blitFramebuffer(0, 0, W, H, 0, 0, W, H, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this._stats = { ms: performance.now() - t0, drawCalls: this._calls, triangles: Math.round(this._tris) };
  }

  /**
   * Renders the frame offscreen at any size (up to 4096 on the longer side)
   * and returns a PNG. Same framing rule as the screen. Pass `scene` to draw
   * another scene (e.g. a thumbnail) without replacing the current one.
   */
  async snapshot(frame, { width, height, scene = null } = {}) {
    if (this._lost || this.gl.isContextLost()) throw new Error('The graphics context was lost');
    const gl = this.gl;
    let w = Math.max(1, Math.round(width || this.canvas.width)), h = Math.max(1, Math.round(height || this.canvas.height));
    const k = Math.min(1, MAX_EXPORT / Math.max(w, h));
    w = Math.max(1, Math.round(w * k));
    h = Math.max(1, Math.round(h * k));

    const saved = this._geo;
    if (scene) {
      this._geo = this._buildGeo(scene);
      this._frameFrom(this._geo, scene);
    }
    let canvas, ctx;
    try {
      this._calls = 0;
      this._tris = 0;
      const S = this._frameState(frame, w, h);
      this._shadowPass(S);
      canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
      ctx = canvas.getContext('2d');
      const tile = Math.min(TILE, this.caps.maxRenderbuffer, this.caps.maxViewport);
      for (let y = 0; y < h; y += tile) {
        for (let x = 0; x < w; x += tile) {
          const tw = Math.min(tile, w - x), th = Math.min(tile, h - y);
          const T = this._target(`snap${tw}x${th}`, tw, th, this.caps.exportSamples);
          this._mainPass(S, T, { x, y, w: tw, h: th });
          this._resolve(T);
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, T.resolve);
          const px = new Uint8Array(tw * th * 4);
          gl.readPixels(0, 0, tw, th, gl.RGBA, gl.UNSIGNED_BYTE, px);
          // GL rows run bottom-up
          const img = new ImageData(tw, th);
          const row = tw * 4;
          for (let r = 0; r < th; r++) img.data.set(px.subarray((th - 1 - r) * row, (th - r) * row), r * row);
          ctx.putImageData(img, x, h - y - th);
        }
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    } finally {
      if (scene) {
        this._disposeGeo(this._geo);
        this._geo = saved;
      }
      // tiles are kept only for the current size
      for (const name of Object.keys(this._targets)) {
        if (name.startsWith('snap')) { this._disposeTarget(this._targets[name]); delete this._targets[name]; }
      }
    }
    if (canvas.convertToBlob) return canvas.convertToBlob({ type: 'image/png' });
    return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('Could not encode the image'))), 'image/png'));
  }

  dispose() {
    this.canvas.removeEventListener('webglcontextlost', this._onLost);
    this.canvas.removeEventListener('webglcontextrestored', this._onRestored);
    const gl = this.gl;
    if (!gl || gl.isContextLost()) return;
    if (this._geo) this._disposeGeo(this._geo);
    for (const name in this._targets) this._disposeTarget(this._targets[name]);
    if (this._shadow) { gl.deleteFramebuffer(this._shadow.fbo); gl.deleteTexture(this._shadow.depth); }
    if (this._wall) { gl.deleteFramebuffer(this._wall.fbo); gl.deleteTexture(this._wall.color); }
    if (this._mask) for (const t of [this._mask.a, this._mask.b]) { gl.deleteFramebuffer(t.fbo); gl.deleteTexture(t.tex); }
    for (const k in this._prog) { try { this._prog[k]().dispose(); } catch { /* never compiled */ } }
    gl.deleteTexture(this._white);
    gl.deleteBuffer(this._quadBuf);
    gl.deleteVertexArray(this._quad);
    this._geo = null;
    this._targets = {};
    this._shadow = this._wall = this._mask = null;
  }
}

function sameCounts(g, scene) {
  let nv = 0, ni = 0;
  for (const p of scene.parts) { nv += p.position.length / 3; ni += p.index.length; }
  return nv === g.vertexCount && ni === g.indexCount;
}
