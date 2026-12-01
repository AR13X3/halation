// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 AR13X3 — Halation (https://github.com/AR13X3/halation)
// A bouquet: roses, lilies and lotus blooms set in a dome, with baby's breath,
// eucalyptus, lavender and berries between them, their stems gathered to one
// tie point and held in a paper cone, layered paper, a ribbon or nothing.
// Each kind draws in its own palette (see the shaders). Like a single plant,
// the arrangement never depends on how open the blooms are.

import { clamp, mix, smoothstep, hash1 } from './math.js';
import {
  PartBuilder, gridCounts, ringCounts, bladeRows, writeBlade, writeTube, writeLathe, writeDisc, writeSheet,
  frameAlong, bezierPoints,
} from './geometry.js';
import { LILY, LOTUS, resolution, lilyExtent, lotusExtent, addLilyBloom, addLotusBloom } from './species.js';
import { ROSE, roseExtent, addRoseBloom, addRoseLeaf } from './rose.js';

const DEG = Math.PI / 180;
const TAU = Math.PI * 2;
const GOLDEN = Math.PI * (3 - Math.sqrt(5));
/** How far the bouquet leans toward the viewer, held out like a gift. */
const TILT = 30 * DEG;
// palettes (see the shaders): 1 roses, 2 lilies, 3 lotus, 4 baby's breath, 5 lavender, 6 berries, 7 eucalyptus
const PAL = { rose: 1, lily: 2, lotus: 3, gypsophila: 4, lavender: 5, berries: 6, eucalyptus: 7 };

const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const UP = [0, 1, 0];

/** Sets the palette of every part added since `from`. */
const paint = (parts, from, palette) => { for (let i = from; i < parts.length; i++) parts[i].palette = palette; };

/**
 * Collects tubes (stems, stalks, pedicels) so they can share one part, whose
 * size has to be known before anything is written.
 */
class Tubes {
  constructor() { this.list = []; }
  add(pts, radii, sides, motion) { this.list.push({ pts, radii, sides, motion }); }
  write(parts, name, kind, palette = 0, rand = 0) {
    if (!this.list.length) return;
    let v = 0, i = 0;
    for (const t of this.list) { const c = ringCounts(t.sides, t.radii.length); v += c.v; i += c.i; }
    const pb = new PartBuilder({ name, kind, species: 'bouquet', palette, rand }, v, i);
    for (const t of this.list) writeTube(pb, t.pts, t.radii, t.sides, { motion: t.motion });
    parts.push(pb.finish());
  }
}

// The last bouquet's settled blooms and wrapping clearance: a reveal rebuilds
// the bouquet every frame with only `open` changing, and neither depends on it.
const LAYOUT = { key: '', heads: null, grid: null };
const layoutKey = (f) => JSON.stringify({ ...f, open: 0 });

/**
 * A bloom's real shape for the physics: built once fully open (at size 1, in
 * its own frame) and sampled into spheres one cell apart over its surface.
 * Kept per kind and petal settings.
 */
const SHAPES = new Map();
const SHAPE_CELL = 0.085;
function bloomShape(kind, form, f) {
  const key = JSON.stringify([kind, form, f.curl, f.ruffle, f.width, f.length, f.stamens, f.seed]);
  let shape = SHAPES.get(key);
  if (shape) return shape;
  if (SHAPES.size > 24) SHAPES.clear();
  const parts = [];
  const o = { frame: { o: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }, f, open: 1, index: 0, seed: f.seed, size: 1, res: resolution(0.5), sway: 0, phase: 0, anchor: 0 };
  if (kind === 'rose') addRoseBloom(parts, { ...o, form: ROSE[form] });
  else if (kind === 'lily') addLilyBloom(parts, { ...o, V: LILY[form] });
  else addLotusBloom(parts, { ...o, form: LOTUS[form] });
  // one sample per occupied cell, at the mean of the points in it
  const cells = new Map();
  for (const p of parts) {
    const P = p.position;
    for (let i = 0; i < P.length; i += 3) {
      const key2 = `${Math.floor(P[i] / SHAPE_CELL)},${Math.floor(P[i + 1] / SHAPE_CELL)},${Math.floor(P[i + 2] / SHAPE_CELL)}`;
      const c = cells.get(key2);
      if (c) { c[0] += P[i]; c[1] += P[i + 1]; c[2] += P[i + 2]; c[3]++; } else cells.set(key2, [P[i], P[i + 1], P[i + 2], 1]);
    }
  }
  const pts = [...cells.values()].map((c) => [c[0] / c[3], c[1] / c[3], c[2] / c[3]]);
  shape = { pts, r: SHAPE_CELL * 0.75 };
  SHAPES.set(key, shape);
  return shape;
}

/** Where a bloom sits for its place on the dome, and the spheres it's held as. */
function placeDisc(h, C) {
  h.F = unit(add(add(h.dir, [0, 0.3, 0]), [h.jit[0], 0, h.jit[1]]));
  h.B = add(C, mul(h.dir, h.d));
  h.c = add(h.B, mul(h.F, h.mid));
  // the same frame the bloom is drawn in (world up, seen from the bouquet's own frame)
  const fr = frameAlong(h.B, h.F, h.up, h.roll);
  const sz = h.size, r = h.shape.r * sz;
  h.pts = h.shape.pts.map((q) => [add(h.B, add(mul(fr.x, q[0] * sz), add(mul(fr.y, q[1] * sz), mul(fr.z, q[2] * sz)))), r]);
}

/** Presses the blooms together over the dome until none overlap (see bouquetPlant). */
function settle(heads, { C, Rs, capT, k }) {
  const capC = Math.cos(capT * 1.12), STEPS = 60;
  let worst = 0;
  const move = (h, v) => {
    const radial = dot(v, h.dir);
    h.dir = unit(add(h.dir, mul(sub(v, mul(h.dir, radial)), 1 / Math.max(h.d, 0.1 * k))));
    h.d = clamp(h.d + radial, h.d0 - 0.3 * Rs, h.d0 + 0.08 * Rs);
  };
  for (let it = 0; it < STEPS; it++) {
    // gathered toward the middle (the last steps only settle), and back to length
    const pull = it < STEPS - 25 ? 0.014 : 0;
    for (const h of heads) {
      h.dir = unit(add(h.dir, mul(sub(UP, h.dir), pull)));
      h.d += (h.d0 - h.d) * 0.06;
      placeDisc(h, C);
    }
    for (let a = 0; a < heads.length; a++) {
      for (let b = a + 1; b < heads.length; b++) {
        const ha = heads[a], hb = heads[b];
        if (len(sub(ha.c, hb.c)) > ha.R + hb.R + ha.t + hb.t) continue;
        let deep = 0, n = null;
        // only the samples that could reach the other bloom
        const near = (pts, o) => pts.filter(([p, r]) => len(sub(p, o.c)) < o.R + o.t + r);
        const na = near(ha.pts, hb), nb = near(hb.pts, ha);
        for (const [pa, ra] of na) {
          for (const [pb, rb] of nb) {
            const dv = sub(pa, pb), dist = len(dv), pen = ra + rb - dist;
            if (pen > deep) { deep = pen; n = dist > 1e-6 ? mul(dv, 1 / dist) : ha.dir; }
          }
        }
        if (it === STEPS - 1) worst = Math.max(worst, deep);
        if (!n) continue;
        // mostly apart across the dome (pushing straight out or in only trades
        // depth back and forth), a little in depth so one can tuck under
        const avg = unit(add(ha.dir, hb.dir)), sep = sub(ha.c, hb.c);
        const across = sub(sep, mul(avg, dot(sep, avg)));
        if (len(across) > 1e-6) n = unit(add(unit(across), mul(avg, dot(n, avg) * 0.3)));
        const wa = hb.mass / (ha.mass + hb.mass);
        move(ha, mul(n, deep * wa * 0.9));
        move(hb, mul(n, -deep * (1 - wa) * 0.9));
        placeDisc(ha, C); placeDisc(hb, C);
      }
    }
    // stay on the dome's cap
    for (const h of heads) if (h.dir[1] < capC) {
      const s = Math.hypot(h.dir[0], h.dir[2]) || 1, q = Math.sqrt(1 - capC * capC);
      h.dir = [(h.dir[0] / s) * q, capC, (h.dir[2] / s) * q];
    }
  }
  return worst;
}

/**
 * Builds a bouquet into `parts` (world space) and returns where the camera
 * should look. f: the Flower settings (plant.js), detail as for buildPlant.
 */
/** How deep the blooms of the last settled bouquet still overlap (model units; for tests). */
export const lastOverlap = () => LAYOUT.overlap ?? 0;

export function bouquetPlant(parts, f, open, res, detail = 1) {
  const rand = (n) => hash1(f.seed * 3307 + n, 5);
  const k = f.length;
  // many blooms: each a little lighter, so a reveal stays smooth
  const heads0 = f.roses + f.lilies + f.lotuses;
  const hr = resolution(detail * (heads0 > 6 ? 0.72 : heads0 > 3 ? 0.85 : 1));

  // ── the frame: the tie point at the local origin, the bouquet's axis +y ──
  const A = [0, Math.cos(TILT), Math.sin(TILT)], Z = [0, -Math.sin(TILT), Math.cos(TILT)], X = [1, 0, 0];

  // ── heads: what goes in, and how big each is ──
  const kinds = { rose: ROSE[f.rose], lily: LILY[f.lily], lotus: LOTUS[f.lotus] };
  const ext = {
    rose: roseExtent(kinds.rose, f),
    lily: lilyExtent(kinds.lily, f),
    lotus: lotusExtent(kinds.lotus, f),
  };
  // as florists see them: a rose head is about two thirds of a lily's or a lotus's
const SIZE = { rose: 1, lily: 1.55, lotus: 1.3 };
  const n = heads0;

  // ── the dome they sit on: places spread evenly over a cap ──
  const capT = mix(50, 78, clamp((n - 1) / 10)) * DEG;
  const cap = 1 - Math.cos(capT);
  const spin = rand(2) * TAU;
  const spots = Array.from({ length: n }, (_, i) => {
    const cz = 1 - (cap * (i + 0.5)) / Math.max(1, n);
    const sz = Math.sqrt(Math.max(0, 1 - cz * cz)), ph = spin + i * GOLDEN;
    return [sz * Math.cos(ph), cz, sz * Math.sin(ph)];
  });
  // the big blooms take places as far from each other as they can get;
  // roses fill in around them
  const slots = new Array(n).fill(null);
  const big = [...new Array(f.lotuses).fill('lotus'), ...new Array(f.lilies).fill('lily')];
  const taken = [];
  big.forEach((kind, j) => {
    let best = -1, bestD = -1;
    for (let s = 0; s < n; s++) {
      if (slots[s]) continue;
      const d = taken.length ? Math.min(...taken.map((t) => 1 - dot(spots[s], spots[t]))) : rand(30 + s);
      if (d > bestD) { bestD = d; best = s; }
    }
    slots[best] = kind;
    taken.push(best);
  });
  for (let s = 0; s < n; s++) if (!slots[s]) slots[s] = 'rose';
  const kindList = slots.map((kind, i) => {
    const size = SIZE[kind] * (0.92 + 0.12 * rand(20 + i));
    return { kind, size, r: ext[kind].radius * size * 0.86 };
  });
  const area = kindList.reduce((t, h) => t + h.r * h.r, 0);
  const Rs = Math.max(0.3 * k, Math.sqrt(area / (2 * cap)) * 0.95);
  // the stems meet a little below the dome's middle
  const yC = Rs * 0.72 + 0.05 * k;
  const C = [0, yC, 0];
  const heads = kindList.map((h, i) => ({ ...h, i, dir: spots[i] }));
  if (n === 1) heads[0].dir = [0, 1, 0];
  // ── physics: the blooms pressed together without passing through each
  // other. Each bloom is a disc riding on the dome, held as spheres (one at its
  // heart, a ring halfway out and a ring round its rim). Every step pulls them
  // toward the middle and back to their stems' length, then pushes apart any
  // two that meet, sideways or by letting one sink a little under the other.
  // Fixed steps from a seeded start: a design always settles the same way,
  // and the result is kept, since it never depends on how open the blooms are.
  for (const h of heads) {
    const e = ext[h.kind], r = (m) => rand(100 + h.i * 7 + m);
    h.jit = [(r(1) - 0.5) * 0.25, (r(2) - 0.5) * 0.25];
    h.mid = (e.front + e.back) * 0.5 * h.size;
    h.d0 = Rs - (e.front + e.back) * 0.45 * h.size;
    h.d = h.d0;
    h.R = e.radius * h.size * 1.05;
    h.shape = bloomShape(h.kind, f[h.kind], f);
    h.roll = rand(800 + h.i) * TAU;
    h.up = [0, Math.cos(TILT), -Math.sin(TILT)];   // world up in the bouquet's frame
    h.t = Math.max(0.03 * k, ((e.front - e.back) / 2) * h.size * 0.4, (Math.PI * h.R) / 16);
    h.mass = h.size * h.size * e.radius;
  }
  const settled = LAYOUT.key === layoutKey(f) ? LAYOUT.heads : null;
  if (settled) heads.forEach((h, i) => { h.dir = settled[i].dir; h.d = settled[i].d; });
  else LAYOUT.overlap = settle(heads, { C, Rs, capT, k });
  for (const h of heads) placeDisc(h, C);
  LAYOUT.key = layoutKey(f);
  LAYOUT.heads = heads.map((h) => ({ dir: h.dir, d: h.d }));

  // ── local → world, with the handle's foot just above the ground ──
  const Hh = mix(0.18, 1.0, f.stem) * (0.55 + 0.45 * Rs / k) * k;
  const O = [0, 0.02 + Hh * A[1], Hh * A[2]];
  const W = (p) => add(O, add(mul(X, p[0]), add(mul(A, p[1]), mul(Z, p[2]))));
  const Wd = (d) => add(mul(X, d[0]), add(mul(A, d[1]), mul(Z, d[2])));
  const top = W([0, yC + Rs, 0])[1];
  const swayAt = (y) => Math.pow(clamp(y / (top + 0.2 * k)), 1.5);
  const phaseOf = (m) => rand(500 + m) * TAU;

  // ── how many of each add-on, and the bundle at the tie point ──
  const nGyp = Math.round(f.gypsophila * (5 + n * 1.1));
  const nEuc = Math.round(f.eucalyptus * (3 + n * 0.4));
  const nLav = Math.round(f.lavender * (3 + n * 0.5));
  const nBer = Math.round(f.berries * (2 + n * 0.35));
  const nLeaf = Math.round(f.leaves * (3 + n * 0.5));
  const N = Math.max(1, n + nGyp + nEuc + nLav + nBer + nLeaf);
  const Rb = 0.03 * k * Math.sqrt(N);
  let slot = 0;
  const bundleAt = () => {
    const s = slot++;
    const rr = Rb * Math.sqrt((s % N + 0.5) / N), a = s * GOLDEN;
    return [rr * Math.cos(a), 0, rr * Math.sin(a)];
  };
  /** A stem from below the tie point, through it, to `end` arriving along `dir` (local). */
  const stem = (tubes, end, dir, r0, r1, rings = 18, swell = null) => {
    const o = bundleAt();
    const below = 3;
    const foot = add(mul(o, 1.4), [(rand(900 + slot) - 0.5) * 0.01 * k, -Hh, 0]);
    const p0 = o, L = len(sub(end, p0));
    const pts = new Float64Array((below + rings) * 3), radii = new Float64Array(below + rings);
    for (let j = 0; j < below; j++) pts.set(W(add(foot, mul(sub(p0, foot), j / below))), j * 3);
    const up = bezierPoints(p0, add(p0, [0, L * 0.4, 0]), sub(end, mul(dir, L * 0.3)), end, rings);
    for (let j = 0; j < rings; j++) pts.set(W([up[j * 3], up[j * 3 + 1], up[j * 3 + 2]]), (below + j) * 3);
    const sway = new Float64Array(below + rings), anchor = new Float64Array(below + rings);
    for (let j = 0; j < below + rings; j++) {
      const t = Math.max(0, j - below) / (rings - 1);
      radii[j] = mix(r0, r1, t) * (swell ? swell(t) : 1);
      anchor[j] = pts[j * 3 + 1];
      sway[j] = swayAt(anchor[j]);
    }
    radii[0] = 0;
    tubes.add(pts, radii, 7, { sway, anchor, phase: 0, flutter: 0 });
  };

  const tubes = new Tubes();       // green stems and stalks
  const framed = [];
  // ── blooms ──
  for (const h of heads) {
    const Bw = W(h.B), Fw = Wd(h.F);
    const frame = frameAlong(Bw, Fw, [0, 1, 0], rand(800 + h.i) * TAU);
    const o = {
      frame, f, open: open * (0.9 + 0.1 * rand(700 + h.i)), index: h.i, seed: f.seed + h.i * 13, size: h.size, res: hr,
      sway: swayAt(Bw[1]), phase: phaseOf(h.i), anchor: Bw[1],
    };
    const from = parts.length;
    const sk = h.size * k;
    if (h.kind === 'rose') {
      addRoseBloom(parts, { ...o, form: kinds.rose });
      stem(tubes, sub(h.B, mul(h.F, 0.1 * sk)), h.F, 0.026 * k, 0.02 * sk);
    } else if (h.kind === 'lily') {
      addLilyBloom(parts, { ...o, V: kinds.lily });
      const L = kinds.lily.length * f.length * h.size, kl = L / 0.56;
      const rec = ((kinds.lily.whorlBase || [0.032])[0] + 0.004) * kl;
      stem(tubes, add(h.B, mul(h.F, 0.004 * kl)), h.F, 0.028 * k, 0.0105 * kl, 18, (t) => mix(1, rec / (0.0105 * kl), Math.pow(smoothstep(0.55, 1, t), 2.4)));
    } else {
      addLotusBloom(parts, { ...o, form: kinds.lotus });
      stem(tubes, add(h.B, mul(h.F, 0.01 * sk)), h.F, 0.034 * k, 0.022 * sk, 18, (t) => 1 + 0.6 * smoothstep(0.9, 1, t));
    }
    paint(parts, from, PAL[h.kind]);
    const e = ext[h.kind];
    framed.push({ c: W(add(h.B, mul(h.F, (e.front + e.back) * 0.5 * h.size))), r: Math.max(e.radius, (e.front - e.back) / 2) * h.size });
  }
  if (!heads.length) framed.push({ c: W(C), r: Rs });

  // places between and around the blooms for the add-ons: over the dome,
  // offset from the blooms' own spiral
  let spot = 0;
  const between = (lo = 0, hi = 1.05) => {
    const s = spot++;
    const t = ((s * 0.618034 + rand(1000 + s) * 0.3) % 1);
    const c = Math.cos(capT * mix(lo, hi, Math.sqrt(t)));
    const q = Math.sqrt(1 - c * c), ph = spin + GOLDEN * 0.5 + s * 2.39996 + rand(1100 + s) * 0.4;
    return [q * Math.cos(ph), c, q * Math.sin(ph)];
  };
  // how far out from the dome's center the blooms reach at a direction, so
  // add-ons can rest on them instead of passing through
  for (const h of heads) {
    const e = ext[h.kind];
    h.top = (e.front - (e.front + e.back) * 0.45) * h.size;
    h.reach = e.radius * h.size;
  }
  const surfaceAt = (d) => {
    let out = Rs;
    for (const h of heads) {
      const rho = Math.acos(clamp(dot(d, h.dir), -1, 1)) * Rs;
      if (rho < h.reach) out = Math.max(out, Rs + h.top * Math.sqrt(1 - (rho / h.reach) ** 2));
    }
    return out;
  };
  /**
   * A point `want` out along a direction from the dome's center, or just clear
   * of the blooms there if they reach further: add-ons rest on the blooms.
   */
  const onTop = (d, want, clear) => add(C, mul(d, Math.max(want, surfaceAt(d) + clear)));
  /** A stalk from `p` back toward `from`, stopped where it would enter a bloom. */
  const clearStalk = (p, from) => {
    const d = unit(sub(from, p)), L = len(sub(from, p));
    let t = 0;
    for (const s of [0.15, 0.3, 0.45, 0.6, 0.75, 0.9, 1]) {
      const q = add(p, mul(d, L * s)), qd = unit(sub(q, C));
      if (len(sub(q, C)) < surfaceAt(qd) + 0.004 * k) break;
      t = s;
    }
    return add(p, mul(d, L * Math.max(t, 0.12)));
  };
  // Everything placed above the tie point, as spheres (local center, radius):
  // the wrapping keeps outside all of it
  // (a bloom as the physics holds it: spheres at its heart and round its rim)
  const hull = [];
  for (const h of heads) for (const [c, r] of h.pts) hull.push({ c, r });
  // what already takes room on the dome (direction, radius along it)
  const taken2 = heads.map((h) => ({ dir: h.dir, r: h.r * 1.05 }));
  /**
   * The roomiest of a few places on the dome: away from the blooms and the
   * add-ons already placed. Returns the direction and how much room is left
   * there (model units), and claims `size` of it.
   */
  // an even spread of places over the dome to choose from
  const GRID = Array.from({ length: 72 }, (_, i) => {
    const t = (i + 0.5) / 72, c = Math.cos(capT * 1.12 * Math.sqrt(t)), q = Math.sqrt(1 - c * c), ph = spin + 0.7 + i * GOLDEN;
    return { d: [q * Math.cos(ph), c, q * Math.sin(ph)], a: Math.sqrt(t) * 1.12 };
  });
  const gap = (lo, hi, size) => {
    let best = null, room = -Infinity;
    const jitter = rand(1200 + spot++) * 0.02 * k;   // ties broken differently each time
    for (const g of GRID) {
      if (g.a < lo || g.a > hi) continue;
      const d = g.d;
      let m = Infinity;
      for (const t of taken2) m = Math.min(m, Math.acos(clamp(dot(d, t.dir), -1, 1)) * Rs - t.r);
      m += jitter * Math.sin(dot(d, [3.1, 5.7, 2.3]) * 9);
      if (m > room) { room = m; best = d; }
    }
    taken2.push({ dir: best, r: Math.min(size, Math.max(room, 0) + 0.02 * k) });
    return { dir: best, room: Math.max(0, room) };
  };

  // ── baby's breath: airy sprays of tiny florets ──
  if (nGyp) {
    const fl = res.florets || { nu: 11, nv: 3 };
    const per = Math.max(30, Math.round(70 * Math.min(1, detail)));
    const c = gridCounts(fl.nu, fl.nv);
    const pb = new PartBuilder({ name: 'gypsophila', kind: 'petal', species: 'bouquet', pattern: 2, palette: PAL.gypsophila, rand: rand(3), doubleSided: true }, c.v * per * nGyp, c.i * per * nGyp);
    const twigs = new Tubes();
    for (let g = 0; g < nGyp; g++) {
      const r = (m) => rand(2000 + g * 97 + m);
      const { dir, room } = gap(0, 1.1, 0.2 * k);
      // a cloud as big as the gap it fills
      const sprayR = clamp(room + 0.12 * k, 0.13 * k, 0.26 * k);
      const S = add(C, mul(dir, Rs + 0.02 * k));
      const P0 = add(C, mul(dir, Rs - 0.14 * k));
      stem(tubes, P0, dir, 0.01 * k, 0.007 * k, 14);
      const Sw = W(S), sw = swayAt(Sw[1]), ph = phaseOf(100 + g);
      const across = unit(cross(dir, Math.abs(dir[1]) > 0.9 ? [1, 0, 0] : UP)), other = cross(dir, across);
      for (let q = 0; q < per; q++) {
        // florets scattered over a little dome around the spray's center
        const a = r(10 + q) * TAU, rr = sprayR * Math.sqrt(r(60 + q)), lift = 0.3 * sprayR * (1 - (rr / sprayR) ** 2) + (r(110 + q) - 0.5) * 0.04 * k;
        // over the dome, resting just above any bloom underneath
        const fd = unit(add(dir, add(mul(across, (Math.cos(a) * rr) / Rs), mul(other, (Math.sin(a) * rr) / Rs))));
        const p = add(onTop(fd, Rs + 0.02 * k, 0.012 * k), mul(fd, lift));
        const d = unit(sub(p, P0));
        const pw = W(p), dw = Wd(d);
        // the twig reaches back toward the spray's stem until a bloom is in the way
        const t0 = clearStalk(p, P0);
        const tp = new Float64Array(9);
        tp.set(W(t0), 0); tp.set(W(add(t0, mul(sub(p, t0), 0.5 + 0.2 * r(160 + q)))), 3); tp.set(pw, 6);
        twigs.add(tp, new Float64Array([0.0028 * k, 0.0022 * k, 0.0016 * k]), 3, { sway: sw, phase: ph, anchor: pw[1], flutter: 0.2 });
        const R = 0.02 * k * (0.75 + 0.5 * r(210 + q));
        const turn = r(260 + q) * TAU;
        writeDisc(pb, fl.nu, fl.nv, (u, v, out) => {
          const ang = u * Math.PI;
          const rim = R * (1 + 0.22 * Math.cos(5 * (ang + turn)));
          out[0] = v * rim * Math.cos(ang); out[1] = R * 0.35 * (1 - (1 - v) * (1 - v)) - R * 0.15; out[2] = v * rim * Math.sin(ang); out[3] = Math.PI * v * rim;
        }, { frame: frameAlong(pw, dw, [0, 1, 0]), length: R, motion: { sway: sw, phase: ph, anchor: pw[1] }, flutterPow: 1 });
      }
      framed.push({ c: Sw, r: sprayR });
      hull.push({ c: S, r: sprayR + 0.03 * k });
    }
    parts.push(pb.finish());
    twigs.write(parts, 'gypsophila.twigs', 'stem', 0, rand(4));
  }

  // ── eucalyptus: arching sprays of round leaves around the edge ──
  if (nEuc) {
    const disc = { nu: 17, nv: 4 }, pairs = 6;
    const c = gridCounts(disc.nu, disc.nv);
    const pb = new PartBuilder({ name: 'eucalyptus', kind: 'leaf', species: 'bouquet', pattern: 2, palette: PAL.eucalyptus, rand: rand(5), doubleSided: true }, c.v * pairs * 2 * nEuc, c.i * pairs * 2 * nEuc);
    for (let e = 0; e < nEuc; e++) {
      const r = (m) => rand(3000 + e * 53 + m);
      const { dir } = gap(0.55, 1.05, 0.07 * k);
      // toward the back they rise more steeply, inside the paper standing there
      const out = unit(add(dir, [0, dir[2] < 0 ? 1.1 : 0.5, 0]));
      const R1 = add(C, mul(dir, Rs * 0.9));
      const tip = add(R1, mul(out, (0.55 + 0.25 * r(1)) * k));
      // the spray: its own stem up to the dome, then arching out
      const o = bundleAt();
      const ctrl = [o, add(o, [0, yC * 0.6, 0]), sub(R1, mul(dir, 0.2 * k)), tip];
      const rings = 22, pts = bezierPoints(...ctrl, rings), wp = new Float64Array(rings * 3);
      const radii = new Float64Array(rings), sway = new Float64Array(rings), anchor = new Float64Array(rings);
      for (let j = 0; j < rings; j++) {
        wp.set(W([pts[j * 3], pts[j * 3 + 1], pts[j * 3 + 2]]), j * 3);
        radii[j] = mix(0.011, 0.005, j / (rings - 1)) * k;
        anchor[j] = wp[j * 3 + 1]; sway[j] = swayAt(anchor[j]);
      }
      radii[rings - 1] = 0;
      tubes.add(wp, radii, 5, { sway, anchor, phase: phaseOf(200 + e), flutter: 0 });
      // leaves only once the stem is clear of the blooms
      let tFree = 0.45;
      for (let j = Math.floor(0.45 * (rings - 1)); j < rings - 2; j++) {
        const q = [pts[j * 3], pts[j * 3 + 1], pts[j * 3 + 2]];
        if (len(sub(q, C)) > surfaceAt(unit(sub(q, C))) + 0.11 * k) break;
        tFree = (j + 1) / (rings - 1);
      }
      tFree = Math.min(tFree, 0.75);
      for (let j = 0; j < rings; j++) hull.push({ c: [pts[j * 3], pts[j * 3 + 1], pts[j * 3 + 2]], r: j / (rings - 1) >= tFree ? 0.12 * k : 0.02 * k });
      for (let q = 0; q < pairs; q++) {
        const t = mix(tFree, 0.97, q / (pairs - 1));
        const j = Math.min(rings - 2, Math.floor(t * (rings - 1)));
        const p = [wp[j * 3], wp[j * 3 + 1], wp[j * 3 + 2]];
        const T = unit(sub([wp[j * 3 + 3], wp[j * 3 + 4], wp[j * 3 + 5]], p));
        const side0 = unit(cross(T, Wd(dir)));
        const R = mix(0.1, 0.055, q / (pairs - 1)) * k * (0.9 + 0.2 * r(10 + q));
        for (const sgn of [-1, 1]) {
          const side = mul(side0, sgn);
          // each leaf stands off its stem, facing up and out, turned a little
          const N = unit(add(add(cross(side, T), mul(Wd(dir), 0.6)), mul(side, (r(20 + q) - 0.5) * 0.4)));
          const ctr = add(p, mul(side, R * 0.95));
          const cupK = 0.05 + 0.06 * r(30 + q);
          writeDisc(pb, disc.nu, disc.nv, (u, v, o2) => {
            const ang = u * Math.PI;
            o2[0] = v * R * Math.cos(ang); o2[1] = R * cupK * v * v; o2[2] = v * R * Math.sin(ang) * 0.92; o2[3] = Math.PI * v * R;
          }, { frame: frameAlong(ctr, unit(N), side), length: R, motion: { sway: swayAt(ctr[1]), phase: phaseOf(200 + e), anchor: ctr[1] }, flutterPow: 1.6 });
        }
      }
      framed.push({ c: W(tip), r: 0.1 * k });
    }
    parts.push(pb.finish());
  }

  // ── lavender: slender spikes rising above the blooms ──
  if (nLav) {
    const whorls = 12, per = 6, rings = 5, sides = 5;
    const c = ringCounts(sides, rings);
    const pb = new PartBuilder({ name: 'lavender', kind: 'anther', species: 'bouquet', palette: PAL.lavender, rand: rand(6) }, c.v * whorls * per * nLav, c.i * whorls * per * nLav);
    const pts = new Float64Array(rings * 3), radii = new Float64Array(rings);
    for (let v = 0; v < nLav; v++) {
      const r = (m) => rand(4000 + v * 71 + m);
      const { dir } = gap(0, 0.95, 0.06 * k);
      const tip = add(C, mul(dir, Rs + (0.45 + 0.15 * r(1)) * k));
      for (let j = 0; j <= 6; j++) hull.push({ c: add(C, mul(dir, mix(Rs, len(sub(tip, C)), j / 6))), r: 0.03 * k });
      stem(tubes, tip, unit(add(dir, [0, 0.6, 0])), 0.009 * k, 0.006 * k, 16);
      const D = unit(add(dir, [0, 0.6, 0]));
      const across = unit(cross(D, [1, 0, 0])), other = cross(D, across);
      const sp = 0.4 * k;
      for (let w = 0; w < whorls; w++) {
        const t = w / (whorls - 1);
        const at = sub(tip, mul(D, sp * (1 - t)));
        const sz = mix(1, 0.6, t) * k;
        for (let q = 0; q < per; q++) {
          const a = (q / per) * TAU + w * 0.5 + r(10 + w) * 0.4;
          const out = unit(add(add(mul(across, Math.cos(a)), mul(other, Math.sin(a))), mul(D, 0.9)));
          const base = add(at, mul(sub(out, mul(D, dot(out, D))), 0.008 * sz));
          for (let j = 0; j < rings; j++) {
            const s = j / (rings - 1);
            pts.set(W(add(base, mul(out, 0.034 * sz * s))), j * 3);
            radii[j] = 0.0105 * sz * Math.pow(Math.sin(Math.PI * (0.1 + 0.9 * s)), 0.6) * (j === rings - 1 ? 0 : 1);
          }
          writeTube(pb, pts, radii, sides, { motion: { sway: swayAt(W(at)[1]), phase: phaseOf(300 + v), anchor: W(at)[1], flutter: 0.1 } });
        }
      }
      framed.push({ c: W(tip), r: 0.06 * k });
    }
    parts.push(pb.finish());
  }

  // ── berries: glossy clusters peeping between the blooms ──
  if (nBer) {
    const per = 9, rings = 7, sides = 10;
    const c = ringCounts(sides, rings);
    const pb = new PartBuilder({ name: 'berries', kind: 'berry', species: 'bouquet', palette: PAL.berries, rand: rand(7) }, c.v * per * nBer, c.i * per * nBer);
    const stalks = new Tubes();
    const pts = new Float64Array(rings * 3), radii = new Float64Array(rings);
    for (let b = 0; b < nBer; b++) {
      const r = (m) => rand(5000 + b * 61 + m);
      const { dir, room } = gap(0.1, 1.05, 0.11 * k);
      const clusterR = clamp(room + 0.03 * k, 0.05 * k, 0.09 * k);
      const S = add(C, mul(dir, Rs + 0.05 * k));
      hull.push({ c: S, r: clusterR + 0.04 * k });
      const P0 = add(C, mul(dir, Rs - 0.08 * k));
      stem(tubes, P0, dir, 0.01 * k, 0.008 * k, 14);
      const across = unit(cross(dir, Math.abs(dir[1]) > 0.9 ? [1, 0, 0] : UP)), other = cross(dir, across);
      for (let q = 0; q < per; q++) {
        const a = q * GOLDEN * 2 + r(q) * 0.5, rr = clusterR * Math.sqrt((q + 0.5) / per);
        const R = 0.028 * k * (0.85 + 0.3 * r(20 + q));
        const fd = unit(add(dir, add(mul(across, (Math.cos(a) * rr) / Rs), mul(other, (Math.sin(a) * rr) / Rs))));
        const p = onTop(fd, Rs + 0.03 * k - rr * 0.3, R * 1.05);
        const d = unit(sub(p, P0));
        const pw = W(p), sw = swayAt(pw[1]), ph = phaseOf(400 + b);
        const s0 = clearStalk(sub(p, mul(d, R * 0.8)), P0);
        const sp = new Float64Array(9);
        sp.set(W(s0), 0); sp.set(W(add(s0, mul(sub(p, s0), 0.5))), 3); sp.set(W(sub(p, mul(d, R * 0.8))), 6);
        stalks.add(sp, new Float64Array([0.0036 * k, 0.003 * k, 0.0026 * k]), 4, { sway: sw, phase: ph, anchor: pw[1], flutter: 0 });
        for (let j = 0; j < rings; j++) {
          const s = j / (rings - 1);
          pts.set(W(add(p, mul(d, R * (s * 2 - 1) * 0.95))), j * 3);
          radii[j] = R * Math.sqrt(Math.max(0, 1 - (s * 2 - 1) ** 2));
        }
        writeTube(pb, pts, radii, sides, { motion: { sway: sw, phase: ph, anchor: pw[1], flutter: 0 } });
      }
      framed.push({ c: W(S), r: 0.12 * k });
    }
    parts.push(pb.finish());
    stalks.write(parts, 'berries.stalks', 'stem', 0, rand(8));
  }

  // ── greenery: rose leaves tucked in around the edge ──
  for (let l = 0; l < nLeaf; l++) {
    const r = (m) => rand(6000 + l * 41 + m);
    // round the back and sides, never hanging over the front
    const ph = spin + (l / nLeaf) * TAU + r(1) * 0.5;
    if (Math.sin(ph) > 0.35) continue;
    const c = Math.cos(capT * (1.02 + 0.08 * r(2))), q = Math.sqrt(1 - c * c);
    const dir = [q * Math.cos(ph), c, q * Math.sin(ph)];
    const p0 = add(C, mul(dir, Rs * 0.82));
    const out = unit(add(dir, [0, -0.45, 0]));
    const Lr = (0.42 + 0.12 * r(3)) * k;
    stem(tubes, p0, dir, 0.011 * k, 0.009 * k, 14);
    const pts = bezierPoints(p0, add(p0, mul(out, Lr * 0.4)), add(p0, mul(out, Lr * 0.75)), add(p0, add(mul(out, Lr), [0, -0.04 * Lr, 0])), 9);
    const wp = new Float64Array(27);
    for (let j = 0; j < 9; j++) {
      wp.set(W([pts[j * 3], pts[j * 3 + 1], pts[j * 3 + 2]]), j * 3);
      hull.push({ c: [pts[j * 3], pts[j * 3 + 1], pts[j * 3 + 2]], r: (j / 8) * 0.16 * k + 0.02 * k });
    }
    const radii = new Float64Array(9).map((_, j) => (j === 8 ? 0 : mix(0.009, 0.004, j / 8) * k));
    const y0 = wp[1];
    tubes.add(wp, radii, 5, { sway: swayAt(y0), phase: phaseOf(600 + l), anchor: y0, flutter: 0 });
    const at = (t) => {
      const j = Math.min(7, Math.floor(t * 8)), u = t * 8 - j;
      const a = [wp[j * 3], wp[j * 3 + 1], wp[j * 3 + 2]], b = [wp[j * 3 + 3], wp[j * 3 + 4], wp[j * 3 + 5]];
      return { p: add(a, mul(sub(b, a), u)), d: unit(sub(b, a)) };
    };
    const points = [];
    for (const [t, side, scale] of [[1, 0, 1], [0.66, 1, 0.86], [0.66, -1, 0.86], [0.3, 1, 0.68], [0.3, -1, 0.68]]) {
      const { p, d } = at(t);
      const across = unit(cross(d, [0, 1, 0])), up = unit(cross(across, d));
      const ang = (side ? 58 + 12 * r(10 + points.length) : 0) * DEG * side;
      points.push({
        frame: frameAlong(p, unit(add(mul(d, Math.cos(ang)), mul(across, Math.sin(ang)))), up),
        length: 0.24 * k * scale, half: 0.075 * k * scale,
      });
    }
    addRoseLeaf(parts, { name: `bq.leaf${l}`, points, rand: r(5), sway: swayAt(y0), phase: phaseOf(600 + l), anchor: y0, res });
  }

  tubes.write(parts, 'stems', 'stem', 0, rand(9));

  // ── the wrap ──
  const bottom = W([0, -Hh, 0]);
  // How far out the wrapping must stay, by height and direction round the
  // stems: where a ray out from the axis leaves the last thing it passes
  // through. Worked out once on a grid, then read between its points.
  const GH = 28, GA = 48;
  const yTop = Math.max(...hull.map((h) => h.c[1] + h.r));
  const fresh = !LAYOUT.grid || LAYOUT.gridKey !== LAYOUT.key;
  const grid = fresh ? new Float32Array(GH * GA) : LAYOUT.grid;
  LAYOUT.grid = grid; LAYOUT.gridKey = LAYOUT.key;
  for (let i = 0; fresh && i < GH; i++) {
    const y = (yTop * i) / (GH - 1);
    for (let j = 0; j < GA; j++) {
      const a = (TAU * j) / GA, dx = Math.cos(a), dz = Math.sin(a);
      let out = 0;
      for (const h of hull) {
        const dy = y - h.c[1];
        const b = dx * h.c[0] + dz * h.c[2];
        const disc = b * b - (h.c[0] * h.c[0] + h.c[2] * h.c[2]) + h.r * h.r - dy * dy;
        if (disc >= 0) out = Math.max(out, b + Math.sqrt(disc));
      }
      grid[i * GA + j] = out;
    }
  }
  /** The clearance at height y (local), in direction a (radians, 0 = +x); a sheet spanning ±span reads the widest. */
  const clearAt = (y, a, span = 0) => {
    if (y <= 0 || y >= yTop) return 0;
    const fi = (y / yTop) * (GH - 1), i = Math.min(GH - 2, Math.floor(fi)), ti = fi - i;
    let out = 0;
    for (let s = -2; s <= 2; s++) {
      const fj = ((((a + (span * s) / 2) / TAU) % 1) + 1) % 1 * GA, j = Math.floor(fj) % GA, j2 = (j + 1) % GA;
      // the larger of neighbouring samples, so nothing slips between them
      out = Math.max(out, mix(Math.max(grid[i * GA + j], grid[i * GA + j2]), Math.max(grid[(i + 1) * GA + j], grid[(i + 1) * GA + j2]), ti));
      if (!span) break;
    }
    return out;
  };
  addWrap(parts, f, { k, Rb, Rs, yC, capT, Hh, W, Wd, A, Z, rand, swayAt, clearAt });
  framed.push({ c: bottom, r: 0.02 * k });
  return frameAround(framed, bottom[1] - 0.02 * k);
}

/** A sphere around the given envelopes, in the screen plane (see plant.js). */
function frameAround(items, extraBottom) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const it of items) for (let q = 0; q < 3; q++) { min[q] = Math.min(min[q], it.c[q] - it.r); max[q] = Math.max(max[q], it.c[q] + it.r); }
  min[1] = Math.min(min[1], extraBottom);
  const center = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  return { center, radius: (Math.max(max[0] - min[0], max[1] - min[1]) / 2) * 1.04 };
}

// ── wraps ───────────────────────────────────────────────────────────────────
function addWrap(parts, f, g) {
  const { k, Rb, Rs, yC, capT, Hh, W, Wd, A, Z, rand, swayAt, clearAt } = g;
  const mo = (y) => ({ sway: swayAt(y), phase: 0, anchor: y });
  const rim = Rs * Math.sin(Math.min(capT, 72 * DEG)) + 0.12 * k;   // round the dome's edge
  let ribbonR = Rb + 0.008 * k;

  const frame = { o: W([0, 0, 0]), x: [1, 0, 0], y: A, z: Z };
  const top = mo(W([0, yC, 0])[1]);
  const waist = Rb + 0.02 * k, foot = Rb * 0.95 + 0.012 * k, yb = -Hh * 0.86;
  /** The paper's radius at height y: a skirt round the stems below the waist, flaring to the rim above. */
  const paperR = (y, rimR) => (y < 0
    ? mix(waist, foot, Math.pow(clamp(-y / Hh), 1.3))
    : mix(waist, rimR, Math.pow(clamp(y / yC), 0.75)));
  /**
   * A sheet wound once round (and a little more), from below the waist up
   * to `back` behind the blooms and `front` in front of them.
   */
  const wound = (name, pattern, a0, front, back, rimR, nu = 72, nv = 18, gapOut = 0) => {
    const c = gridCounts(nu, nv);
    const pb = new PartBuilder({ name, kind: 'paper', species: 'bouquet', pattern, rand: rand(40 + pattern), doubleSided: true }, c.v, c.i);
    // both sheets of a cone share their folds, so the outer one follows the
    // inner one a set distance out instead of crossing it
    const turn = TAU * 1.1, ph = rand(50) * TAU;
    writeSheet(pb, nu, nv, (u, v, out) => {
      const a = a0 + u * turn;
      const facing = (1 + Math.sin(a)) / 2;            // 1 at the front (+z)
      const yt = mix(back, front, Math.pow(facing, 1.3)) + 0.04 * k * Math.sin(3 * a + ph);
      const y = mix(yb, yt, v);
      const t = clamp(y / Math.max(1e-3, yt));
      // never through what it wraps: out past the blooms and add-ons at this height
      let r = Math.max(paperR(y, rimR), y > 0 ? clearAt(y, a) + 0.02 * k : 0) * (1 + 0.035 * u + (gapOut ? 0.04 : 0)) + gapOut;
      // soft folds, strongest toward the top edge
      r += 0.02 * k * Math.sin(7 * a + ph) * t * t + 0.008 * k * Math.sin(13 * a + 2 * ph) * t;
      out[0] = r * Math.cos(a); out[1] = y; out[2] = r * Math.sin(a);
    }, { frame, motion: top });
    parts.push(pb.finish());
  };
  /**
   * Broad sheets fanning out of the waist; each { phi, top (height of its
   * upper edge), lean (degrees out), width (of the dome radius), pattern }.
   */
  const fan = (sheets, base = { r0: waist * 0.9, h0: -0.1 * Hh }, outside = () => 0) => {
    const nu = 13, nv = 18;
    const c = gridCounts(nu, nv);
    for (const pattern of [0, 1]) {
      const mine = sheets.filter((sh) => sh.pattern === pattern);
      if (!mine.length) continue;
      const pb = new PartBuilder({ name: `paper.fan${pattern}`, kind: 'paper', species: 'bouquet', pattern, rand: rand(43 + pattern), doubleSided: true }, c.v * mine.length, c.i * mine.length);
      mine.forEach((sh) => {
        const q = sheets.indexOf(sh);   // its place in the stack, across both papers
        const r = (m) => rand(7000 + sh.phi * 100 + q * 13 + m);
        const R = bladeRows(nv);
        const lean = sh.lean * DEG;
        const L = (sh.top - base.h0) / Math.max(0.3, Math.cos(lean * 0.8)) * (0.96 + 0.08 * r(2));
        // the sheet leans out at least as far as it must to clear what's inside
        // it (and the sheets laid before it, a little further each)
        const r0 = base.r0 + q * 0.008 * k, ds = L / (nv - 1);
        let cr = r0, ch = base.h0;
        for (let j = 0; j < nv; j++) {
          const v = j / (nv - 1);
          let th = mix(3 * DEG, lean, Math.pow(smoothstep(0.08, 0.6, v), 1.1));
          if (j) {
            const need = (y) => (y > 0 ? Math.max(clearAt(y, sh.phi, 0.6), outside(y, sh.phi)) + 0.03 * k + q * 0.008 * k : 0);
            while (th < 82 * DEG && cr + ds * Math.sin(th) < need(ch + ds * Math.cos(th))) th += 2 * DEG;
            th = Math.max(th, R.theta[j - 1] - 1 * DEG);
            cr += ds * Math.sin((th + R.theta[j - 1]) / 2); ch += ds * Math.cos((th + R.theta[j - 1]) / 2);
          }
          R.theta[j] = th;
          R.half[j] = mix(waist * 1.2, sh.width * Rs, smoothstep(0.05, 0.6, v));
          R.cup[j] = mix(2.4, 0.5, smoothstep(0.05, 0.5, v));
          R.ruff[j] = 0.025 * k * smoothstep(0.6, 1, v);
          R.imb[j] = 0.3;
        }
        writeBlade(pb, {
          nu, nv, length: L, r0, h0: base.h0, phi: sh.phi, ruffleFreq: 1.6 + r(4), rufflePhase: [r(5) * TAU, r(6) * TAU], flutterPow: 2,
        }, R, frame, top);
      });
      parts.push(pb.finish());
    }
  };
  const BACK = -Math.PI / 2;
  const rimR = rim * 1.05;

  if (f.wrap === 'cone') {
    // a florist's cone of two sheets, the paler one inside and taller, and
    // three more standing up behind the blooms
    // the cone: the paler sheet inside, the outer one a little further out
    wound('paper1', 1, Math.PI / 2 + 0.7 + 1.9, yC - Rs * 0.32, yC + Rs * 0.55, rimR, 72, 18, 0);
    wound('paper0', 0, Math.PI / 2 + 0.7, yC - Rs * 0.48, yC + Rs * 0.32, rimR, 72, 18, 0.025 * k);
    // the sheets behind stand outside the cone, from its waist up
    const coneAt = (y, a) => Math.max(paperR(y, rimR * 1.06), clearAt(y, a, 0.6) + 0.05 * k) * 1.04;
    fan([-0.75, 0, 0.75].map((d, q) => ({ phi: BACK + d, top: yC + Rs * (0.95 - 0.15 * Math.abs(d)), lean: 26 + 10 * Math.abs(d), width: 0.62, pattern: q % 2 ? 0 : 1 })),
      { r0: waist + 0.04 * k, h0: 0 }, coneAt);
  } else if (f.wrap === 'layered') {
    // a skirt round the stems, and broad sheets fanning out of the waist all
    // round: tall at the back, folding out low at the front
    wound('paper0', 0, Math.PI / 2 + 0.7, 0.1 * yC, 0.2 * yC, rimR, 48, 10);
    const sheets = [];
    for (let q = 0; q < 9; q++) {
      const phi = BACK + (q / 9) * TAU + (rand(7100 + q) - 0.5) * 0.25;
      const facing = (1 + Math.sin(phi)) / 2;
      sheets.push({ phi, top: yC + Rs * mix(1.0, -0.15, facing), lean: mix(28, 62, facing), width: mix(0.62, 0.5, facing), pattern: q % 2 });
    }
    fan(sheets);
  }
  ribbonR = f.wrap === 'cone' || f.wrap === 'layered' ? waist + 0.012 * k : Rb + 0.008 * k;

  if (f.wrap === 'none') return;
  // ── the ribbon: a band round the tie point and a bow at the front ──
  const w = 0.06 * k;
  const yTie = W([0, 0, 0])[1];
  {
    const rr = [ribbonR, ribbonR + 0.002 * k, ribbonR + 0.002 * k, ribbonR];
    const hh = [-w / 2, -w / 2 + 0.002 * k, w / 2 - 0.002 * k, w / 2];
    const c = ringCounts(28, 4);
    const pb = new PartBuilder({ name: 'ribbon.band', kind: 'ribbon', species: 'bouquet', rand: rand(60) }, c.v, c.i);
    writeLathe(pb, new Float64Array(rr), new Float64Array(hh), 4, 28, { frame: { o: W([0, 0, 0]), x: [1, 0, 0], y: A, z: Z }, motion: { ...mo(yTie), flutter: 0 } });
    parts.push(pb.finish());
  }
  const knot = W([0, 0, ribbonR + 0.006 * k]);
  const bowFrame = frameAlong(knot, Wd([0, 0, 1]), Wd([0, 1, 0]));
  const nu = 7, nv = 30;
  const c = gridCounts(nu, nv);
  const pb = new PartBuilder({ name: 'ribbon.bow', kind: 'ribbon', species: 'bouquet', rand: rand(61), doubleSided: true }, c.v * 4, c.i * 4);
  // bowFrame: local +y toward the viewer, local x to the viewer's left, local z up
  const loopL = 0.28 * k;
  for (const side of [1, -1]) {
    // a loop: out to the side, round, and back behind itself
    const R = bladeRows(nv);
    for (let j = 0; j < nv; j++) {
      const v = j / (nv - 1);
      R.theta[j] = (78 + 190 * smoothstep(0.32, 0.7, v)) * DEG;
      R.half[j] = w * 0.48 * (1 - 0.25 * Math.sin(Math.PI * v));
      R.cup[j] = 0.25;
      R.twist[j] = side * 0.15 * Math.sin(Math.PI * v);
    }
    writeBlade(pb, { nu, nv, length: loopL, r0: 0.004 * k, h0: 0, phi: (side > 0 ? 0 : Math.PI) + side * 22 * DEG, flutterPow: 2 }, R, bowFrame, { ...mo(yTie), flutter: 0 });
  }
  for (const side of [1, -1]) {
    // the tails, hanging down in front of the stems
    const R = bladeRows(nv);
    for (let j = 0; j < nv; j++) {
      const v = j / (nv - 1);
      R.theta[j] = (88 + 6 * v) * DEG;
      R.half[j] = w * 0.46;
      R.cup[j] = 0.2 * Math.sin(Math.PI * v * 2);
      R.twist[j] = side * 0.35 * v;
    }
    writeBlade(pb, { nu, nv, length: (0.42 + 0.06 * side) * k, r0: 0.004 * k, h0: 0, phi: (side > 0 ? 0 : Math.PI) - side * 72 * DEG, flutterPow: 1.6 }, R, bowFrame, { ...mo(yTie), flutter: 0.6 });
  }
  parts.push(pb.finish());
  // the knot over the middle
  const kc = ringCounts(12, 7);
  const kb = new PartBuilder({ name: 'ribbon.knot', kind: 'ribbon', species: 'bouquet', rand: rand(62) }, kc.v, kc.i);
  const kp = new Float64Array(21), kr = new Float64Array(7);
  for (let j = 0; j < 7; j++) {
    const s = j / 6;
    kp.set([(s - 0.5) * 0.045 * k, 0.008 * k, 0], j * 3);
    kr[j] = 0.016 * k * Math.pow(Math.sin(Math.PI * (0.06 + 0.88 * s)), 0.5);
  }
  writeTube(kb, kp, kr, 12, { frame: bowFrame, motion: { ...mo(yTie), flutter: 0 } });
  parts.push(kb.finish());
}
