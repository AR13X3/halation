// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 AR13X3 — Halation (https://github.com/AR13X3/halation)
// Mesh kit for the 3D flowers. Every surface is a grid of columns (u) × rows
// (v) — blades, tubes, lathes, discs — written straight into the typed arrays
// the renderer uploads. Normals are taken from the finished surface itself, so
// shading always agrees with the triangles, frame after frame of a reveal.
// Pure JS with no DOM: the same code runs in the browser and in node.
//
// Vertex attributes, one Float32Array each:
//   position xyz · normal xyz (unit, out of the front face) · uv
//   motion (sway weight, flutter weight, phase, anchor height)
//   shape (half-width or radius, length, arc length from the base, 0)
// Front faces (counter-clockwise) are the inner/upper surface of blades and the
// outside of tubes: a quad's first triangle runs (u, v) → (u+1, v) → (u, v+1),
// so the front normal is ∂P/∂u × ∂P/∂v.

const TAU = Math.PI * 2;

// ── parts ───────────────────────────────────────────────────────────────────
/** Vertex and index counts of a tube or lathe with `sides` facets and `rings` rings. */
export const ringCounts = (sides, rings) => ({ v: (sides + 1) * rings, i: sides * (rings - 1) * 6 });
/** Vertex and index counts of a blade or disc of nu × nv. */
export const gridCounts = (nu, nv) => ({ v: nu * nv, i: (nu - 1) * (nv - 1) * 6 });

/**
 * Collects the surfaces of one part. Sizes are known up front (they never
 * depend on how open a bloom is), so every array is allocated exactly once.
 */
export class PartBuilder {
  constructor(meta, vertices, indices) {
    this.part = {
      name: meta.name,
      kind: meta.kind,
      species: meta.species,
      pattern: meta.pattern ?? 0,
      palette: meta.palette ?? 0,
      bloom: meta.bloom ?? -1,
      whorl: meta.whorl ?? 0,
      open: meta.open ?? 1,
      rand: meta.rand ?? 0,
      doubleSided: meta.doubleSided ?? false,
      center: [0, 0, 0],
      position: new Float32Array(vertices * 3),
      normal: new Float32Array(vertices * 3),
      uv: new Float32Array(vertices * 2),
      motion: new Float32Array(vertices * 4),
      shape: new Float32Array(vertices * 4),
      index: new Uint32Array(indices),
    };
    this.v = 0;
    this.i = 0;
  }

  /** Reserves an nu × nv grid, writes its triangles and returns its first vertex. */
  grid(nu, nv) {
    const base = this.v, idx = this.part.index;
    let k = this.i;
    for (let j = 0; j < nv - 1; j++) {
      const row = base + j * nu;
      for (let i = 0; i < nu - 1; i++) {
        const a = row + i, b = a + 1, c = a + nu, d = c + 1;
        idx[k++] = a; idx[k++] = b; idx[k++] = c;
        idx[k++] = b; idx[k++] = d; idx[k++] = c;
      }
    }
    this.i = k;
    this.v += nu * nv;
    return base;
  }

  /** Checks the counts and fills in the centroid (used for depth sorting). */
  finish() {
    const p = this.part;
    if (this.v * 3 !== p.position.length || this.i !== p.index.length) {
      throw new Error(`${p.name}: wrote ${this.v} vertices / ${this.i} indices, expected ${p.position.length / 3} / ${p.index.length}`);
    }
    let x = 0, y = 0, z = 0;
    const pos = p.position, n = this.v;
    for (let k = 0; k < pos.length; k += 3) { x += pos[k]; y += pos[k + 1]; z += pos[k + 2]; }
    p.center = n ? [x / n, y / n, z / n] : [0, 0, 0];
    return p;
  }
}

// ── scratch ─────────────────────────────────────────────────────────────────
// Surfaces are evaluated in double precision into shared scratch buffers, then
// transformed into the part. Builds are synchronous, so sharing is safe.
let SP = new Float64Array(3 * 2048), SN = new Float64Array(3 * 2048);

/** Scratch positions for a grid of n vertices (local space, xyz…). */
function scratch(n) {
  if (SP.length < n * 3) {
    SP = new Float64Array(n * 6);
    SN = new Float64Array(n * 6);
  }
  return SP;
}

// ── frames ──────────────────────────────────────────────────────────────────
/** A rigid frame: world = o + x·lx + y·ly + z·lz. */
export const IDENTITY_FRAME = Object.freeze({ o: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] });

/**
 * The frame whose local +y is `axis` (unit), with local +z leaning toward
 * `toward` (any vector not parallel to the axis), then rolled by `roll`.
 */
export function frameAlong(origin, axis, toward = [0, 1, 0], roll = 0) {
  const y = axis;
  let d = toward[0] * y[0] + toward[1] * y[1] + toward[2] * y[2];
  let z = [toward[0] - y[0] * d, toward[1] - y[1] * d, toward[2] - y[2] * d];
  let l = Math.hypot(z[0], z[1], z[2]);
  if (l < 1e-6) {
    // axis parallel to `toward`: any perpendicular will do
    const a = Math.abs(y[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1];
    d = a[0] * y[0] + a[1] * y[1] + a[2] * y[2];
    z = [a[0] - y[0] * d, a[1] - y[1] * d, a[2] - y[2] * d];
    l = Math.hypot(z[0], z[1], z[2]);
  }
  z = [z[0] / l, z[1] / l, z[2] / l];
  let x = [y[1] * z[2] - y[2] * z[1], y[2] * z[0] - y[0] * z[2], y[0] * z[1] - y[1] * z[0]];
  if (roll) {
    const c = Math.cos(roll), s = Math.sin(roll);
    const x2 = [x[0] * c + z[0] * s, x[1] * c + z[1] * s, x[2] * c + z[2] * s];
    z = [z[0] * c - x[0] * s, z[1] * c - x[1] * s, z[2] * c - x[2] * s];
    x = x2;
  }
  return { o: origin, x, y, z };
}

// ── normals ─────────────────────────────────────────────────────────────────
/**
 * Unit normals of the nu × nv grid in scratch, by central differences on the
 * grid itself. `wrapU`: the last column repeats the first (tubes, discs), so
 * differences reach across the seam. Rows that collapse to a point (a blade
 * tip, a disc center, a closed tube end) take the mean normal of the next row
 * in, which points the way the surface closes.
 */
function gridNormals(nu, nv, wrapU) {
  const P = SP, N = SN;
  let poles = false;
  for (let j = 0; j < nv; j++) {
    const j0 = j > 0 ? j - 1 : 0, j1 = j < nv - 1 ? j + 1 : nv - 1;
    for (let i = 0; i < nu; i++) {
      let i0, i1;
      if (wrapU) { i0 = i > 0 ? i - 1 : nu - 2; i1 = i < nu - 1 ? i + 1 : 1; }
      else { i0 = i > 0 ? i - 1 : 0; i1 = i < nu - 1 ? i + 1 : nu - 1; }
      const a = (j * nu + i0) * 3, b = (j * nu + i1) * 3, c = (j0 * nu + i) * 3, d = (j1 * nu + i) * 3;
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
      const vx = P[d] - P[c], vy = P[d + 1] - P[c + 1], vz = P[d + 2] - P[c + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.sqrt(nx * nx + ny * ny + nz * nz);
      const k = (j * nu + i) * 3;
      const scale = (ux * ux + uy * uy + uz * uz) * (vx * vx + vy * vy + vz * vz);
      if (l * l > 1e-18 * scale && l > 1e-30) { N[k] = nx / l; N[k + 1] = ny / l; N[k + 2] = nz / l; }
      else { N[k] = N[k + 1] = N[k + 2] = 0; poles = true; }
    }
  }
  if (!poles) return;
  for (let j = 0; j < nv; j++) {
    const src = j === 0 ? 1 : j === nv - 1 ? nv - 2 : j - 1;
    let sx = 0, sy = 0, sz = 0, need = false;
    for (let i = 0; i < nu; i++) {
      const k = (j * nu + i) * 3;
      if (N[k] === 0 && N[k + 1] === 0 && N[k + 2] === 0) need = true;
    }
    if (!need) continue;
    for (let i = 0; i < (wrapU ? nu - 1 : nu); i++) {
      const k = (src * nu + i) * 3;
      sx += N[k]; sy += N[k + 1]; sz += N[k + 2];
    }
    let l = Math.sqrt(sx * sx + sy * sy + sz * sz);
    if (l < 1e-12) { sx = 0; sy = 1; sz = 0; l = 1; }
    for (let i = 0; i < nu; i++) {
      const k = (j * nu + i) * 3;
      if (N[k] === 0 && N[k + 1] === 0 && N[k + 2] === 0) { N[k] = sx / l; N[k + 1] = sy / l; N[k + 2] = sz / l; }
    }
  }
}

/** Normals for the scratch grid, then positions and normals into the part through `frame`. */
function emitGrid(pb, base, nu, nv, wrapU, frame = IDENTITY_FRAME) {
  gridNormals(nu, nv, wrapU);
  const P = SP, N = SN, n = nu * nv;
  const pos = pb.part.position, nor = pb.part.normal;
  const { o, x, y, z } = frame;
  for (let k = 0; k < n; k++) {
    const s = k * 3, t = (base + k) * 3;
    const px = P[s], py = P[s + 1], pz = P[s + 2];
    pos[t] = o[0] + x[0] * px + y[0] * py + z[0] * pz;
    pos[t + 1] = o[1] + x[1] * px + y[1] * py + z[1] * pz;
    pos[t + 2] = o[2] + x[2] * px + y[2] * py + z[2] * pz;
    const nx = N[s], ny = N[s + 1], nz = N[s + 2];
    nor[t] = x[0] * nx + y[0] * ny + z[0] * nz;
    nor[t + 1] = x[1] * nx + y[1] * ny + z[1] * nz;
    nor[t + 2] = x[2] * nx + y[2] * ny + z[2] * nz;
  }
}

/**
 * Motion for a grid: sway weight, phase and anchor are per part (or per row
 * when given as arrays); flutter is per row.
 */
function writeMotion(pb, base, nu, nv, mo, flutterRow) {
  const m = pb.part.motion;
  const swayA = typeof mo.sway !== 'number', anchorA = typeof mo.anchor !== 'number';
  for (let j = 0; j < nv; j++) {
    const sw = swayA ? mo.sway[j] : mo.sway, an = anchorA ? mo.anchor[j] : mo.anchor, fl = flutterRow(j);
    for (let i = 0; i < nu; i++) {
      const t = (base + j * nu + i) * 4;
      m[t] = sw; m[t + 1] = fl; m[t + 2] = mo.phase; m[t + 3] = an;
    }
  }
}

// ── blades ──────────────────────────────────────────────────────────────────
/** Per-row profile arrays for writeBlade, shared between calls. */
const ROWS = {};
const ROW_KEYS = ['theta', 'half', 'cup', 'twist', 'side', 'ruff', 'groove', 'imb', 'lift'];
let ROW_N = 0;
/** Zeroed row arrays (length ≥ nv) to fill before writeBlade. */
export function bladeRows(nv) {
  if (ROW_N < nv) { ROW_N = nv; for (const k of ROW_KEYS) ROWS[k] = new Float64Array(nv); }
  else for (const k of ROW_KEYS) ROWS[k].fill(0, 0, nv);
  return ROWS;
}
const CR = { r: new Float64Array(0), h: new Float64Array(0) };

/**
 * Where each row of a blade sits along it (0 at the base, 1 at the tip).
 * tipPow > 1 packs rows toward the tip, so a rounded tip stays round.
 */
export function bladeRowV(nv, tipPow = 1) {
  const v = new Float64Array(nv);
  for (let j = 0; j < nv; j++) v[j] = 1 - Math.pow(1 - j / (nv - 1), tipPow);
  return v;
}

/**
 * Integrates a blade centerline in the (radial, axial) plane: it starts at
 * (r0, h0) and each row turns to `theta` (radians from the axis; 0 runs along
 * the axis, π/2 straight out, beyond that it recurves). Fills out.r / out.h.
 * rowV (optional, from bladeRowV): where the rows sit; evenly spaced without.
 */
export function integrateCenterline(theta, nv, length, r0, h0, out, rowV = null) {
  const step = length / (nv - 1);
  out.r[0] = r0; out.h[0] = h0;
  for (let j = 1; j < nv; j++) {
    const t = (theta[j - 1] + theta[j]) * 0.5;
    const ds = rowV ? length * (rowV[j] - rowV[j - 1]) : step;
    out.r[j] = out.r[j - 1] + ds * Math.sin(t);
    out.h[j] = out.h[j - 1] + ds * Math.cos(t);
  }
  return out;
}

/**
 * A blade (tepal, petal or leaf): a ribbon swept along a centerline that lives
 * in the plane of the frame's +y axis and the blade's own direction (azimuth
 * `phi` around that axis). Each row is an arc across the blade, so the width is
 * kept as the blade cups, curls or wraps around a bud.
 *
 * spec: nu (odd: one column on the midrib), nv, length, r0, h0, phi,
 *       ruffleFreq (waves along the blade), rufflePhase [left, right],
 *       grooveWidth (model units), flutterPow, rowV (optional row positions,
 *       see bladeRowV), edgePack (< 1 packs columns toward the margins, where
 *       the waves and the outline need them)
 * rows (from bladeRows): theta, half, cup (arc half-angle; + lifts the margins
 *       toward the inner face), twist, side (drift along the width), ruff
 *       (margin wave amplitude), groove (midrib channel depth), imb
 *       (0..1, shingling: the +u half cups less and dips outward while the −u
 *       half stays tucked in, so neighbours in a ring overlap one way round
 *       instead of crossing), lift (both margins rise toward the inner face by
 *       lift × half-width, or dip outward when negative: an inner whorl's
 *       tepals then lie over the outer whorl's wherever they overlap)
 * Returns the centerline end point (local).
 */
export function writeBlade(pb, spec, rows, frame, mo) {
  const { nu, nv, length } = spec;
  const base = pb.grid(nu, nv);
  const P = scratch(nu * nv);
  if (CR.r.length < nv) { CR.r = new Float64Array(nv); CR.h = new Float64Array(nv); }
  const { theta, half, cup, twist, side, ruff, groove, imb, lift } = rows;
  const rowV = spec.rowV || null;
  integrateCenterline(theta, nv, length, spec.r0, spec.h0, CR, rowV);
  const cp = Math.cos(spec.phi), sp = Math.sin(spec.phi);
  const fq = TAU * (spec.ruffleFreq || 0), phL = spec.rufflePhase ? spec.rufflePhase[0] : 0, phR = spec.rufflePhase ? spec.rufflePhase[1] : 0;
  const gw = spec.grooveWidth || 0.01, ig = 1 / (gw * gw);
  const uv = pb.part.uv, sh = pb.part.shape;
  const pack = spec.edgePack ?? 1;
  const U = colU(nu, pack);

  for (let j = 0; j < nv; j++) {
    const v = rowV ? rowV[j] : j / (nv - 1);
    const th = theta[j], ct = Math.cos(th), st = Math.sin(th);
    // centerline point, tangent T, inner normal N and across B (all local)
    const cx = CR.r[j] * cp, cy = CR.h[j], cz = CR.r[j] * sp;
    let nx = -ct * cp, ny = st, nz = -ct * sp;
    let bx = -sp, by = 0, bz = cp;
    const tw = twist[j];
    if (tw) {
      const c = Math.cos(tw), s = Math.sin(tw);
      const bx2 = c * bx + s * nx, by2 = c * by + s * ny, bz2 = c * bz + s * nz;
      nx = -s * bx + c * nx; ny = -s * by + c * ny; nz = -s * bz + c * nz;
      bx = bx2; by = by2; bz = bz2;
    }
    const w = half[j], a = cup[j], rf = ruff[j], gr = groove[j], im = imb[j], lf = lift[j], sd = side[j];
    // margin waves for this row, left and right (two frequencies so they never look printed)
    const wave = fq * v;
    const wl = rf ? rf * (Math.sin(wave + phL) + 0.25 * Math.sin(wave * 1.6 + phR * 1.7)) : 0;
    const wr = rf ? rf * (Math.sin(wave + phR) + 0.25 * Math.sin(wave * 1.6 + phL * 1.7)) : 0;
    // the cross-section: an arc of half-angle a (u runs −1 … 1 across it,
    // symmetric, so each sine and cosine serves two columns)
    const flat = Math.abs(a) < 1e-4;
    if (!flat) {
      for (let i = 0; i <= nu >> 1; i++) {
        const s = Math.sin(U[i] * a), c = Math.cos(U[i] * a);
        ARC_S[i] = s; ARC_S[nu - 1 - i] = -s;
        ARC_C[i] = ARC_C[nu - 1 - i] = c;
      }
    }
    for (let i = 0; i < nu; i++) {
      const u = U[i];
      let x, z;
      if (flat) { x = w * u; z = 0; }
      else { x = (w * ARC_S[i]) / a; z = (w * (1 - ARC_C[i])) / a; }
      const au = Math.abs(u);
      if (u > 0) z *= 1 - im;
      z -= im * 0.12 * u * w;
      if (rf && au > 0.4) { const m = (au - 0.4) / 0.6; z += m * m * (u < 0 ? wl : wr); } // waves live at the margins
      if (lf) z += lf * au * Math.sqrt(au) * w;
      if (gr) { const d = u * w; z -= gr * Math.exp(-d * d * ig); }
      x += sd;
      const k = (j * nu + i) * 3;
      P[k] = cx + bx * x + nx * z;
      P[k + 1] = cy + by * x + ny * z;
      P[k + 2] = cz + bz * x + nz * z;
      const t = base + j * nu + i;
      uv[t * 2] = u; uv[t * 2 + 1] = v;
      sh[t * 4] = w; sh[t * 4 + 1] = length; sh[t * 4 + 2] = v * length; sh[t * 4 + 3] = 0;
    }
  }
  const fp = spec.flutterPow ?? 1.4;
  writeMotion(pb, base, nu, nv, mo, (j) => Math.pow(rowV ? rowV[j] : j / (nv - 1), fp));
  emitGrid(pb, base, nu, nv, false, frame);
  return [CR.r[nv - 1] * cp, CR.h[nv - 1], CR.r[nv - 1] * sp];
}

// Column positions across a blade (u, −1 … 1), shared by every blade of a size.
const COLS = new Map();
const ARC_S = new Float64Array(64), ARC_C = new Float64Array(64);
function colU(nu, pack) {
  const key = nu + ':' + pack;
  let U = COLS.get(key);
  if (!U) {
    U = new Float64Array(nu);
    for (let i = 0; i < nu; i++) {
      const s = -1 + (2 * i) / (nu - 1);
      U[i] = Math.sign(s) * Math.pow(Math.abs(s), pack);
    }
    COLS.set(key, U);
  }
  return U;
}

// ── tubes ───────────────────────────────────────────────────────────────────
let TF = new Float64Array(0);

/**
 * A tube around a centerline. pts: flat xyz… (one point per ring, in the
 * frame's local space), radii: one per ring (0 closes the tube there).
 * The seam column is repeated so u runs 0 → 1 without a jump.
 * opts: frame, normal0 (initial ring orientation), lobe(ring, angle) → radius
 * scale (e.g. a three-lobed stigma), motion { sway, phase, anchor (numbers or
 * per-ring arrays), flutter (number or per-ring array) }.
 */
export function writeTube(pb, pts, radii, sides, opts = {}) {
  const m = radii.length, nu = sides + 1;
  const base = pb.grid(nu, m);
  const P = scratch(nu * m);
  if (TF.length < m * 10) TF = new Float64Array(m * 10);
  const F = TF; // per ring: T(3) n(3) b(3) s(1)
  // tangents, rotation-minimising normals and arc length
  let s = 0;
  for (let j = 0; j < m; j++) {
    const a = Math.max(0, j - 1) * 3, b = Math.min(m - 1, j + 1) * 3;
    let tx = pts[b] - pts[a], ty = pts[b + 1] - pts[a + 1], tz = pts[b + 2] - pts[a + 2];
    let l = Math.hypot(tx, ty, tz) || 1;
    tx /= l; ty /= l; tz /= l;
    let nx, ny, nz;
    if (j === 0) {
      // the first ring's orientation: normal0 if it is usable, else any perpendicular
      let r = opts.normal0 || [0, 1, 0];
      if (Math.abs(r[0] * tx + r[1] * ty + r[2] * tz) > 0.95 * Math.hypot(r[0], r[1], r[2])) r = Math.abs(ty) < 0.9 ? [0, 1, 0] : [1, 0, 0];
      const d = r[0] * tx + r[1] * ty + r[2] * tz;
      nx = r[0] - tx * d; ny = r[1] - ty * d; nz = r[2] - tz * d;
    } else {
      const q = (j - 1) * 10 + 3;
      nx = F[q]; ny = F[q + 1]; nz = F[q + 2];
      const d = nx * tx + ny * ty + nz * tz;
      nx -= tx * d; ny -= ty * d; nz -= tz * d;
      s += Math.hypot(pts[j * 3] - pts[j * 3 - 3], pts[j * 3 + 1] - pts[j * 3 - 2], pts[j * 3 + 2] - pts[j * 3 - 1]);
    }
    l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    const q = j * 10;
    F[q] = tx; F[q + 1] = ty; F[q + 2] = tz;
    F[q + 3] = nx; F[q + 4] = ny; F[q + 5] = nz;
    F[q + 6] = ty * nz - tz * ny; F[q + 7] = tz * nx - tx * nz; F[q + 8] = tx * ny - ty * nx;
    F[q + 9] = s;
  }
  const total = s || 1;
  const uv = pb.part.uv, sh = pb.part.shape, lobe = opts.lobe;
  for (let j = 0; j < m; j++) {
    const q = j * 10, cx = pts[j * 3], cy = pts[j * 3 + 1], cz = pts[j * 3 + 2], r = radii[j];
    for (let i = 0; i < nu; i++) {
      const ang = (TAU * (i % sides)) / sides, ca = Math.cos(ang), sa = Math.sin(ang);
      const rr = lobe ? r * lobe(j, ang) : r;
      const k = (j * nu + i) * 3;
      P[k] = cx + rr * (ca * F[q + 3] + sa * F[q + 6]);
      P[k + 1] = cy + rr * (ca * F[q + 4] + sa * F[q + 7]);
      P[k + 2] = cz + rr * (ca * F[q + 5] + sa * F[q + 8]);
      const t = base + j * nu + i;
      uv[t * 2] = i / sides; uv[t * 2 + 1] = F[q + 9] / total;
      sh[t * 4] = r; sh[t * 4 + 1] = total; sh[t * 4 + 2] = F[q + 9]; sh[t * 4 + 3] = 0;
    }
  }
  const mo = opts.motion || { sway: 0, phase: 0, anchor: 0, flutter: 0 };
  const fl = mo.flutter ?? 0;
  writeMotion(pb, base, nu, m, mo, typeof fl === 'number' ? () => fl : (j) => fl[j]);
  emitGrid(pb, base, nu, m, true, opts.frame || IDENTITY_FRAME);
  return base;
}

// ── lathes and discs ────────────────────────────────────────────────────────
/**
 * A surface of revolution around the frame's +y axis. Profile rows (r, h) run
 * from the bottom up; `bump(x, z, row)` (optional) lifts points along +y (seed
 * dimples on a pod top). Front faces point outward / upward.
 */
export function writeLathe(pb, r, h, nv, sides, opts = {}) {
  const nu = sides + 1;
  const base = pb.grid(nu, nv);
  const P = scratch(nu * nv);
  const uv = pb.part.uv, sh = pb.part.shape, bump = opts.bump;
  let total = 0;
  const arc = new Float64Array(nv);
  for (let j = 1; j < nv; j++) { total += Math.hypot(r[j] - r[j - 1], h[j] - h[j - 1]); arc[j] = total; }
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const a = (TAU * (i % sides)) / sides;
      const x = r[j] * Math.cos(a), z = -r[j] * Math.sin(a);
      const k = (j * nu + i) * 3;
      P[k] = x; P[k + 1] = h[j] + (bump ? bump(x, z, j) : 0); P[k + 2] = z;
      const t = base + j * nu + i;
      uv[t * 2] = i / sides; uv[t * 2 + 1] = arc[j] / (total || 1);
      sh[t * 4] = r[j]; sh[t * 4 + 1] = total; sh[t * 4 + 2] = arc[j]; sh[t * 4 + 3] = 0;
    }
  }
  const mo = opts.motion || { sway: 0, phase: 0, anchor: 0, flutter: 0 };
  writeMotion(pb, base, nu, nv, mo, () => mo.flutter ?? 0);
  emitGrid(pb, base, nu, nv, true, opts.frame || IDENTITY_FRAME);
  return base;
}

/**
 * A round disc around the frame's +y axis, front face up (a peltate leaf).
 * u = angle/π ∈ [-1, 1], v = 0 at the center → 1 at the rim.
 * point(u, v, out) writes the local xyz of each vertex; meta(u, v) can return
 * [halfWidth-like, length, arc] for the shape attribute.
 */
export function writeDisc(pb, nu, nv, point, opts = {}) {
  const base = pb.grid(nu, nv);
  const P = scratch(nu * nv);
  const uv = pb.part.uv, sh = pb.part.shape, out = [0, 0, 0, 0];
  for (let j = 0; j < nv; j++) {
    const v = j / (nv - 1);
    for (let i = 0; i < nu; i++) {
      const u = i === nu - 1 ? 1 : -1 + (2 * i) / (nu - 1);
      point(i === nu - 1 ? -1 : u, v, out); // the seam column repeats the first exactly
      const k = (j * nu + i) * 3;
      P[k] = out[0]; P[k + 1] = out[1]; P[k + 2] = out[2];
      const t = base + j * nu + i;
      uv[t * 2] = u; uv[t * 2 + 1] = v;
      sh[t * 4] = out[3]; sh[t * 4 + 1] = opts.length || 1; sh[t * 4 + 2] = v * (opts.length || 1); sh[t * 4 + 3] = 0;
    }
  }
  const mo = opts.motion || { sway: 0, phase: 0, anchor: 0 };
  const fp = opts.flutterPow ?? 1.5;
  writeMotion(pb, base, nu, nv, mo, (j) => Math.pow(j / (nv - 1), fp));
  emitGrid(pb, base, nu, nv, true, opts.frame || IDENTITY_FRAME);
  return base;
}

/**
 * An open sheet (wrapping paper): like writeDisc, but the first and last
 * columns are free edges. point(u, v, out) writes local xyz for u ∈ [0, 1]
 * across and v ∈ [0, 1] up the sheet.
 */
export function writeSheet(pb, nu, nv, point, opts = {}) {
  const base = pb.grid(nu, nv);
  const P = scratch(nu * nv);
  const uv = pb.part.uv, sh = pb.part.shape, out = [0, 0, 0];
  for (let j = 0; j < nv; j++) {
    const v = j / (nv - 1);
    for (let i = 0; i < nu; i++) {
      const u = i / (nu - 1);
      point(u, v, out);
      const k = (j * nu + i) * 3;
      P[k] = out[0]; P[k + 1] = out[1]; P[k + 2] = out[2];
      const t = base + j * nu + i;
      uv[t * 2] = u; uv[t * 2 + 1] = v;
      sh[t * 4] = 0; sh[t * 4 + 1] = 1; sh[t * 4 + 2] = v; sh[t * 4 + 3] = 0;
    }
  }
  const mo = opts.motion || { sway: 0, phase: 0, anchor: 0 };
  writeMotion(pb, base, nu, nv, mo, () => 0);
  emitGrid(pb, base, nu, nv, false, opts.frame || IDENTITY_FRAME);
  return base;
}

// ── curves ──────────────────────────────────────────────────────────────────
/** n points (flat xyz…) along a cubic Bézier, evenly in t. */
export function bezierPoints(p0, p1, p2, p3, n, out = new Float64Array(n * 3)) {
  for (let j = 0; j < n; j++) {
    const t = j / (n - 1), u = 1 - t;
    const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
    out[j * 3] = a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0];
    out[j * 3 + 1] = a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1];
    out[j * 3 + 2] = a * p0[2] + b * p1[2] + c * p2[2] + d * p3[2];
  }
  return out;
}

/** 1D Catmull-Rom through evenly spaced knots, at t ∈ [0, 1]. */
export function knots(k, t) {
  const n = k.length - 1;
  const f = Math.min(Math.max(t, 0), 1) * n, i = Math.min(n - 1, Math.floor(f)), s = f - i;
  const p0 = k[Math.max(0, i - 1)], p1 = k[i], p2 = k[i + 1], p3 = k[Math.min(n, i + 2)];
  return 0.5 * (2 * p1 + (-p0 + p2) * s + (2 * p0 - 5 * p1 + 4 * p2 - p3) * s * s + (-p0 + 3 * p1 - 3 * p2 + p3) * s * s * s);
}

// ── scene ───────────────────────────────────────────────────────────────────
/**
 * Bounds and a topology key for a list of finished parts. `bounds` covers the
 * plant above the ground (y ≥ 0), what casts its shadows; `extent` covers
 * everything, stalks running on below the ground too.
 */
export function sceneOf(parts, frame) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  let low = Infinity;
  let key = '';
  for (const p of parts) {
    const pos = p.position;
    for (let k = 0; k < pos.length; k += 3) {
      const x = pos[k], y = pos[k + 1], z = pos[k + 2];
      if (y < -1e-3) { if (y < low) low = y; continue; }
      if (x < min[0]) min[0] = x; if (x > max[0]) max[0] = x;
      if (y < min[1]) min[1] = y; if (y > max[1]) max[1] = y;
      if (z < min[2]) min[2] = z; if (z > max[2]) max[2] = z;
    }
    key += `${p.name}:${pos.length / 3}:${p.index.length};`;
  }
  if (!(min[1] <= max[1])) { min.fill(0); max.fill(0); }
  const extent = { min: [min[0], Math.min(min[1], low), min[2]], max: [...max] };
  return { parts, frame, bounds: { min, max }, extent, topologyKey: hashString(key) };
}

/** A short stable hash (FNV-1a, base 36) so the key stays small. */
function hashString(s) {
  let h1 = 0x811c9dc5, h2 = 0x01000193 ^ s.length;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x5bd1e995);
  }
  return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36) + '.' + s.length;
}
