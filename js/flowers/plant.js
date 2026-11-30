// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 AR13X3 — Halation (https://github.com/AR13X3/halation)
// Grows a whole plant from the Flower settings: a lily's stem, leaves,
// pedicels, blooms and buds (a raceme), or lotus blooms, buds and leaves on
// their own stalks rising from below, plus where the camera should look.
// The arrangement never depends on how open the blooms are, so a reveal only
// moves vertices.

import { clamp, mix, smoothstep, hash1 } from './math.js';
import { PartBuilder, ringCounts, writeTube, frameAlong, bezierPoints, sceneOf } from './geometry.js';
import {
  LILY, LOTUS, LOTUS_PETAL, resolution, lilyExtent, lotusExtent,
  addLilyBloom, addLilyBud, addLilyLeaf, addLotusBloom, addLotusLeaf,
} from './species.js';

const DEG = Math.PI / 180;
const TAU = Math.PI * 2;

// ── small vector helpers (arrays, off the hot path) ─────────────────────────
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
/** A direction from an azimuth (0 = toward the viewer, +90° = right) and an elevation. */
const heading = (az, el) => [Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)];

const FALLBACK = {
  species: 'lily', lily: 'oriental', lotus: 'bowl', blooms: 3, buds: 2, open: 1, curl: 0.5, ruffle: 0.5,
  width: 1, length: 1, stem: 0.6, leaves: 0.5, stamens: true, seed: 0,
};

/** The Flower settings, clamped to the ranges the geometry is built for. */
function settings(flower) {
  const f = { ...FALLBACK, ...flower };
  const num = (v, d) => (Number.isFinite(+v) ? +v : d);
  return {
    species: f.species === 'lotus' ? 'lotus' : 'lily',
    lily: LILY[f.lily] ? f.lily : 'oriental',
    lotus: LOTUS[f.lotus] ? f.lotus : 'bowl',
    blooms: Math.round(clamp(num(f.blooms, 3), 1, 5)),
    buds: Math.round(clamp(num(f.buds, 2), 0, 3)),
    open: clamp(num(f.open, 1)),
    curl: clamp(num(f.curl, 0.5)),
    ruffle: clamp(num(f.ruffle, 0.5)),
    width: clamp(num(f.width, 1), 0.6, 1.4),
    length: clamp(num(f.length, 1), 0.7, 1.3),
    stem: clamp(num(f.stem, 0.6)),
    leaves: clamp(num(f.leaves, 0.5)),
    stamens: f.stamens !== false,
    seed: Math.round(clamp(num(f.seed, 0), 0, 9999)),
  };
}

/**
 * Builds the plant's meshes. `open` (optional) overrides flower.open, for the
 * bloom reveal; `detail` 1 is full resolution, 0.5 lighter. Only vertex data
 * changes with `open`: counts and part order stay the same.
 */
export function buildPlant(flower, { open, detail = 1 } = {}) {
  const f = settings(flower || {});
  const o = open == null || !Number.isFinite(+open) ? f.open : clamp(+open);
  const res = resolution(detail);
  const parts = [];
  const frame = f.species === 'lotus' ? lotusPlant(parts, f, o, res) : lilyPlant(parts, f, o, res);
  return sceneOf(parts, frame);
}

// ── layout helpers ──────────────────────────────────────────────────────────
/**
 * Pushes overlapping spheres apart (blooms, buds and leaves as simple
 * envelopes { c, r, w }). Heavier items (w) move less; `keepOff(item)` can add
 * a constraint after each round.
 */
function relax(items, iterations = 24, keepOff) {
  for (let it = 0; it < iterations; it++) {
    let moved = false;
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const a = items[i], b = items[j];
        const d = sub(b.c, a.c), dist = len(d), min = a.r + b.r;
        if (dist >= min) continue;
        const dir = dist > 1e-6 ? mul(d, 1 / dist) : [1, 0, 0];
        const push = (min - dist) * 0.55, wa = a.w / (a.w + b.w), wb = 1 - wa;
        a.c = add(a.c, mul(dir, -push * wa));
        b.c = add(b.c, mul(dir, push * wb));
        moved = true;
      }
    }
    if (keepOff) items.forEach(keepOff);
    if (!moved) break;
  }
}

/** The camera target: a sphere around the given envelopes, in the screen plane. */
function frameAround(items, extraBottom) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const it of items) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], it.c[k] - it.r);
      max[k] = Math.max(max[k], it.c[k] + it.r);
    }
  }
  if (extraBottom != null) min[1] = Math.min(min[1], extraBottom);
  const center = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  const radius = Math.max(max[0] - min[0], max[1] - min[1]) / 2 * 1.04;
  return { center, radius };
}

// ── lily ────────────────────────────────────────────────────────────────────
// Blooms up the raceme, lowest first: the lowest faces the viewer, the others
// stand around the stem (azimuth, 0 = front) and turn partly back toward the
// viewer (turn), so the cluster reads from the front like a bouquet.
const LILY_AZ = [0, 124, -120, 62, -66];
// the rounded top of a lily's stem, radius per ring (spaced a quarter radius apart)
const STEM_CAP = [0.92, 0.7, 0.38, 0];
const LILY_TURN = [0, 0.4, 0.42, 0.5, 0.5];
const LILY_BUD_AZ = [-52, 150, 48];

/**
 * Where the lily's blooms and buds sit for a stem of `lower` units below the
 * raceme: attachment points on the stem, stalk ends (B) and facing (F).
 */
function lilyLayout(V, f, ext, lower, rand) {
  const L = V.length * f.length, k = L / 0.56;
  const nB = f.blooms, nb = f.buds;
  const gap = ext.radius * 0.92;
  const sp = [rand(1) * TAU, rand(2) * TAU];
  const stemAt = (y) => [
    0.055 * k * (Math.sin((1.6 * y) / k + sp[0]) - Math.sin(sp[0])) + 0.02 * y,
    y,
    0.03 * k * (Math.sin((1.1 * y) / k + sp[1]) - Math.sin(sp[1])),
  ];
  const stemTangent = (y) => unit(sub(stemAt(y + 0.01), stemAt(y - 0.01)));

  const blooms = [];
  for (let i = 0; i < nB; i++) {
    const r = (n) => rand(100 + i * 10 + n);
    const y = lower + i * gap * (1 - 0.05 * i);
    const az = (LILY_AZ[i] + (i ? (r(1) - 0.5) * 18 : 0)) * DEG;
    const faceAz = az * LILY_TURN[i] + (r(2) - 0.5) * (i ? 14 : 6) * DEG;
    const el = (V.elevation + (i ? 5 + 3 * i : 0) + (r(3) - 0.5) * 10) * DEG;
    const F = heading(faceAz, el);
    const A = stemAt(y);
    const out = heading(az, (f.lily === 'tiger' ? 20 : 36) * DEG);
    const B = add(A, mul(out, V.pedicel * k * (1.08 - 0.05 * i)));
    const size = 1 - 0.035 * i;
    // spacing envelope: the body of the bloom, a little inside its reach
    const lift = (ext.front + ext.back) * 0.3 * size;
    blooms.push({ i, y, az, A, F, B, size, lift, c: add(B, mul(F, lift)), r: ext.radius * size * 0.9, w: i ? 1 : 0.25 });
  }

  // buds above the blooms, on short stalks pointing up and out
  const yTop = blooms[nB - 1].y;
  const buds = [];
  for (let b = 0; b < nb; b++) {
    const r = (n) => rand(300 + b * 10 + n);
    const terminal = b === nb - 1;
    const y = yTop + gap * (terminal ? 0.42 + 0.22 * b : 0.24 + 0.2 * b);
    const az = (LILY_BUD_AZ[b] + (r(1) - 0.5) * 24) * DEG;
    const tilt = (terminal ? 6 + 10 * r(2) : 40 + 14 * r(2)) * DEG;
    const F = unit([Math.sin(tilt) * Math.sin(az), Math.cos(tilt), Math.sin(tilt) * Math.cos(az)]);
    const A = stemAt(y);
    const reach = (terminal ? 0.05 : 0.2) * k;
    const B = add(A, mul(unit(add(F, mul(heading(az, 0), terminal ? 0.2 : 0.8))), reach));
    const size = (terminal ? 0.6 : 0.72 - 0.05 * b) * (0.94 + 0.12 * r(3));
    const Lb = L * size;
    buds.push({ b, y, az, A, F, B, size, terminal, lift: Lb * 0.45, c: add(B, mul(F, Lb * 0.45)), r: Lb * 0.38, w: 1 });
  }

  // spread everything so no two blooms touch, and keep them clear of the stem
  const items = [...blooms, ...buds];
  relax(items, 30, (it) => {
    const s = stemAt(it.c[1]);
    const dx = it.c[0] - s[0], dz = it.c[2] - s[2], d = Math.hypot(dx, dz);
    const min = it.r * (it.terminal ? 0.25 : 0.58);
    if (d < min) {
      const ux = d > 1e-6 ? dx / d : Math.sin(it.az), uz = d > 1e-6 ? dz / d : Math.cos(it.az);
      it.c = [s[0] + ux * min, it.c[1], s[2] + uz * min];
    }
  });
  for (const it of items) it.B = sub(it.c, mul(it.F, it.lift));
  return { lower, gap, stemAt, stemTangent, blooms, buds, items };
}

/** The lowest point the open blooms reach (they may nod below their stalks). */
function lowestPoint(blooms, ext) {
  let low = Infinity;
  for (const b of blooms) {
    const fy = b.F[1];
    const along = Math.min(0, fy * ext.front, fy * ext.back) * b.size;
    low = Math.min(low, b.B[1] + along - ext.radius * b.size * Math.sqrt(Math.max(0, 1 - fy * fy)));
  }
  return low;
}

function lilyPlant(parts, f, open, res) {
  const V = LILY[f.lily];
  const rand = (n) => hash1(f.seed * 7919 + n, 1);
  const L = V.length * f.length;
  const k = L / 0.56;
  const nB = f.blooms;
  const ext = lilyExtent(V, f);

  // the stem: a gentle S-curve from the ground (y = 0) up through the raceme;
  // a short stem still leaves room for nodding blooms above the ground
  const want = mix(0.16, 2.1, f.stem) * k;
  let lay = lilyLayout(V, f, ext, want, rand);
  const low = lowestPoint(lay.blooms, ext);
  if (low < 0.02 * k) lay = lilyLayout(V, f, ext, want + 0.02 * k - low, rand);
  const { lower, stemAt, stemTangent, blooms, buds, items } = lay;
  const yTop = blooms[nB - 1].y;

  const H = Math.max(yTop, ...buds.map((b) => b.y));
  const swayAt = (y) => Math.pow(clamp(y / (H + 0.2 * k)), 1.5);
  const phaseOf = (n) => rand(500 + n) * TAU;

  // ── stem and pedicels: one part ──
  const sr = res.stem, pr = res.pedicel;
  const sc = ringCounts(sr.sides, sr.rings), pc = ringCounts(pr.sides, pr.rings);
  const stem = new PartBuilder({ name: 'stem', kind: 'stem', species: 'lily', rand: rand(7) }, sc.v + pc.v * items.length, sc.i + pc.i * items.length);
  const R0 = 0.03 * k, R1 = 0.0155 * k;
  {
    const n = sr.rings;
    const pts = new Float64Array(n * 3), radii = new Float64Array(n);
    const sway = new Float64Array(n), anchor = new Float64Array(n);
    // Rings 0 and 1 close the cut base flat. The topmost stalk carries the
    // stem on at full width, so the stem ends just inside its root, under a
    // rounded cap of the last four rings.
    const body = n - 4, yEnd = H - 0.004 * k;
    for (let j = 0; j < n; j++) {
      const t = j / (body - 1);
      const y = j === 0 ? 0 : j === 1 ? 0.002 * k : j < body ? yEnd * t : yEnd + 0.25 * R1 * (j - body + 1);
      pts.set(stemAt(y), j * 3);
      radii[j] = j === 0 ? 0 : j < body ? mix(R0, R1, Math.pow(t, 0.8)) : R1 * STEM_CAP[j - body];
      sway[j] = swayAt(y);
      anchor[j] = y;
    }
    writeTube(stem, pts, radii, sr.sides, { motion: { sway, anchor, phase: 0, flutter: 0 } });
  }
  const receptacle = (V.whorlBase || [0.032])[0];
  for (const it of items) {
    const n = pr.rings;
    const T = stemTangent(it.y);
    const d = len(sub(it.B, it.A));
    // the topmost stalk continues the stem; the others leave it at an angle
    const continues = it.terminal || (!buds.length && it === blooms[nB - 1]);
    const bud = it.b != null;
    const leave = continues ? T : unit(add(mul(T, 0.55), mul(heading(it.az, 0), 0.85)));
    // a bloom's stalk swells into the receptacle the tepals rise from, then
    // closes just inside their bases
    const end = add(it.B, mul(it.F, (bud ? 0 : 0.002) * k));
    const p1 = add(it.A, mul(leave, d * 0.42)), p2 = sub(it.B, mul(it.F, d * 0.4));
    const pts = new Float64Array(n * 3);
    pts.set(bezierPoints(it.A, p1, p2, end, n - 1));
    pts.set(add(it.B, mul(it.F, (bud ? 0.006 : 0.016) * k)), (n - 1) * 3);
    const radii = new Float64Array(n);
    const r0 = (bud ? 0.0085 : 0.0105) * k, r1 = bud ? 0.0105 * k : (receptacle + 0.004) * k * it.size;
    for (let j = 0; j < n - 1; j++) {
      const t = j / (n - 2);
      radii[j] = mix(r0, r1, Math.pow(smoothstep(0.45, 1, t), bud ? 1 : 2.4));
      // the stalk that carries the stem on starts at its width
      if (continues) radii[j] = mix(R1, radii[j], smoothstep(0, 0.4, t));
    }
    const first = writeTube(stem, pts, radii, pr.sides, { motion: { sway: swayAt(it.y), anchor: it.y, phase: 0, flutter: 0 } });
    if (!bud) {
      // The tip inside the bloom shows between the tepal bases as the ovary,
      // so the shader gives it the pistil's colour, fading out toward the rim
      // (which shows from behind, and stays the stalk's colour).
      const nu = pr.sides + 1, shape = stem.part.shape;
      for (let i = 0; i < nu; i++) shape[(first + (n - 1) * nu + i) * 4 + 3] = 1;
    }
  }
  parts.push(stem.finish());

  // ── leaves: scattered up the stem below the blooms, smaller toward the top ──
  const nLeaves = Math.min(22, Math.round(f.leaves * V.leaf.density * (lower / k - 0.12)));
  const golden = 137.508 * DEG;
  let leafAz = rand(9) * TAU;
  for (let n = 0; n < nLeaves; n++) {
    const r = (m) => rand(700 + n * 7 + m);
    const t = nLeaves === 1 ? 0.8 : n / (nLeaves - 1);
    const y = mix(0.1 * lower, lower - 0.07 * k, Math.pow(t, 0.8)) + (r(1) - 0.5) * 0.05 * k;
    leafAz += golden + (r(2) - 0.5) * 0.5;
    // never straight at the viewer, where a leaf would hide the stem
    let a = Math.atan2(Math.sin(leafAz), Math.cos(leafAz));
    if (Math.abs(a) < 22 * DEG) a = Math.sign(a || 1) * 22 * DEG;
    const frame = frameAlong(stemAt(y), stemTangent(y), [0, 0, 1]);
    const shrink = mix(1, 0.72, t);
    addLilyLeaf(parts, {
      name: `leaf${n}`, frame, phi: Math.PI / 2 - a,
      length: V.leaf.length * k * shrink * (0.85 + 0.3 * r(3)),
      half: V.leaf.half * k * shrink * (0.85 + 0.3 * r(4)) * mix(0.85, 1.15, (f.width - 0.6) / 0.8),
      stemRadius: 0.024 * k, rand: r(5), droop: 1 - t,
      sway: swayAt(y), phase: phaseOf(100 + n), anchor: y, res,
    });
  }

  // ── blooms and buds (lower, older blooms a touch further open) ──
  for (const bl of blooms) {
    addLilyBloom(parts, {
      frame: frameAlong(bl.B, bl.F, [0, 1, 0], rand(800 + bl.i) * TAU), f, V, open: open * (1 - 0.035 * bl.i), index: bl.i, seed: f.seed,
      size: bl.size, res, sway: swayAt(bl.y), phase: phaseOf(bl.i), anchor: bl.y,
    });
  }
  for (const bd of buds) {
    addLilyBud(parts, {
      frame: frameAlong(bd.B, bd.F, [0, 1, 0], rand(900 + bd.b) * TAU), f, V, index: nB + bd.b, seed: f.seed,
      size: bd.size, res, sway: swayAt(bd.y), phase: phaseOf(nB + bd.b), anchor: bd.y, swell: 1 - bd.b * 0.4,
    });
  }

  // frame the blooms (with their stamens) and a little stem below them
  const reach = Math.max(ext.radius, ext.stamens, (ext.front - ext.back) / 2);
  const framed = [
    ...blooms.map((bl) => ({ c: add(bl.B, mul(bl.F, ((ext.front + ext.back) / 2) * bl.size)), r: reach * bl.size })),
    ...buds.map((bd) => ({ c: bd.c, r: L * bd.size * 0.55 })),
  ];
  return frameAround(framed, blooms[0].A[1] - 0.16 * k);
}

// ── lotus ───────────────────────────────────────────────────────────────────
// Around the hero bloom, in bloom diameters: other blooms, buds and leaves
// (x right, y up, z toward the viewer), each on its own stalk from below.
const LOTUS_BLOOMS = [
  { x: 0, y: 0, z: 0, size: 1 },
  { x: -0.9, y: 0.26, z: -0.7, size: 0.86 },
  { x: 0.92, y: -0.2, z: -0.5, size: 0.82 },
];
const LOTUS_BUDS = [{ x: 0.6, y: 0.3, z: -0.55 }, { x: -0.46, y: 0.12, z: -0.95 }];
// leaves: center offset, how far the leaf faces right (nx) and toward the viewer (nz)
const LOTUS_LEAVES = [{ x: -0.62, y: -0.62, z: -0.4, nx: 0.3, nz: 0.5 }, { x: 0.8, y: -0.95, z: -0.3, nx: -0.32, nz: 0.5 }];

function lotusPlant(parts, f, open, res) {
  const form = LOTUS[f.lotus];
  const rand = (n) => hash1(f.seed * 6007 + n, 2);
  const nB = Math.min(3, f.blooms), nb = Math.min(2, f.buds);
  const k = f.length;
  const ext = lotusExtent(form, f);
  const D = 2 * ext.radius; // a bloom across
  const H = mix(0.16, 2.0, f.stem);
  const nL = f.leaves < 0.08 ? 0 : f.leaves < 0.6 ? 1 : 2;
  // leaves stand lower than the blooms on tall stems, beside them on short ones
  const drop = mix(0.25, 1, smoothstep(0.05, 0.45, f.stem));

  const items = [];
  for (let i = 0; i < nB; i++) {
    const s = LOTUS_BLOOMS[i], r = (n) => rand(10 + i * 10 + n);
    const tilt = (i === 0 ? form.tilt : form.tilt * 0.8 + 8 * r(1)) * DEG;
    const towards = i === 0 ? 0 : Math.atan2(s.x, 2.4) + (r(2) - 0.5) * 0.3;
    const F = heading(towards, Math.PI / 2 - tilt);
    const base = [s.x * D, H + s.y * D + (r(3) - 0.5) * 0.06, s.z * D];
    const lift = (ext.front + ext.back) * 0.4 * s.size;
    items.push({ kind: 'bloom', i, F, size: s.size, lift, c: add(base, mul(F, lift)), r: ext.radius * s.size * 0.9, w: i ? 1 : 0.15 });
  }
  for (let b = 0; b < nb; b++) {
    const s = LOTUS_BUDS[b], r = (n) => rand(60 + b * 10 + n);
    const F = unit([s.x * 0.12 + (r(1) - 0.5) * 0.12, 1, 0.06]);
    const base = [s.x * D, H + s.y * D, s.z * D];
    const Lb = LOTUS_PETAL.length * k * 0.62;
    items.push({ kind: 'bud', b, F, size: 0.62, lift: Lb * 0.45, c: add(base, mul(F, Lb * 0.45)), r: Lb * 0.42, w: 1 });
  }
  const leaves = [];
  for (let l = 0; l < nL; l++) {
    const s = LOTUS_LEAVES[l], r = (n) => rand(90 + l * 10 + n);
    const N = unit([s.nx + (r(1) - 0.5) * 0.2, 1, s.nz]);
    const R = 0.52 * D * (0.85 + 0.3 * f.leaves) * (l ? 0.84 : 1);
    leaves.push({ kind: 'leaf', l, N, R, c: [s.x * D, H + s.y * D * drop, s.z * D], r: R * 0.7, w: 1.5 });
  }
  relax([...items, ...leaves], 30);
  for (const it of items) it.B = sub(it.c, mul(it.F, it.lift));

  // keep everything above the ground (y = 0), whatever the stem length
  let low = Infinity;
  for (const it of items) low = Math.min(low, it.c[1] - it.r);
  for (const lf of leaves) low = Math.min(low, lf.c[1] - lf.R * Math.sqrt(1 - lf.N[1] * lf.N[1]) - 0.04 * D);
  const raise = Math.max(0, 0.03 - low);
  for (const it of [...items, ...leaves]) {
    it.c = add(it.c, [0, raise, 0]);
    if (it.B) it.B = add(it.B, [0, raise, 0]);
  }

  // ── stalks rising from below, gathered toward one root: one part ──
  // Below the ground (y = 0) they run on, out of the picture, so no stalk
  // ever ends in mid-air however tall the frame; the plant's bounds leave
  // that part out.
  const sr = res.stem;
  const rings = Math.max(14, Math.round(sr.rings * 0.6));
  const below = 3;
  const sides = Math.max(6, sr.sides - 2);
  const sc = ringCounts(sides, below + rings);
  const all = [...items, ...leaves];
  const stem = new PartBuilder({ name: 'stem', kind: 'stem', species: 'lotus', rand: rand(7) }, sc.v * all.length, sc.i * all.length);
  const phaseOf = (n) => rand(500 + n) * TAU;
  const depth = 1.2 * Math.max(...all.map((it) => it.c[1])) + 2 * D;
  for (const it of all) {
    const leaf = it.kind === 'leaf';
    const end = leaf ? add(it.c, mul(it.N, -0.004 * k)) : add(it.B, mul(it.F, 0.01 * k));
    const dirEnd = leaf ? it.N : it.F;
    const foot = [end[0] * 0.3, 0, end[2] * 0.3];
    const h = Math.max(0.05, end[1]);
    const p1 = add(foot, [0, h * 0.5, 0]);
    const p2 = sub(end, mul(dirEnd, h * (leaf ? 0.22 : 0.3)));
    const n = below + rings;
    const pts = new Float64Array(n * 3);
    bezierPoints(foot, p1, p2, end, rings, pts.subarray(below * 3));
    const root = [foot[0] * 0.8, -depth, foot[2] * 0.8];
    for (let j = 0; j < below; j++) pts.set(add(foot, mul(sub(root, foot), 1 - j / below)), j * 3);
    const radii = new Float64Array(n), sway = new Float64Array(n), anchor = new Float64Array(n);
    const r0 = (it.kind === 'bud' ? 0.016 : 0.021) * k, r1 = (it.kind === 'bud' ? 0.014 : 0.018) * k;
    for (let j = 0; j < n; j++) {
      const t = Math.max(0, j - below) / (rings - 1);
      // a bloom's stalk swells into the receptacle just under the petals
      radii[j] = mix(r0, r1, t) * (it.kind === 'bloom' ? 1 + 0.6 * smoothstep(0.9, 1, t) : 1);
      sway[j] = Math.pow(t, 1.5);
      anchor[j] = Math.max(0, pts[j * 3 + 1]);
    }
    // closed at both ends
    radii[0] = radii[n - 1] = 0;
    writeTube(stem, pts, radii, sides, { motion: { sway, anchor, phase: 0, flutter: 0 } });
  }
  parts.push(stem.finish());

  for (const lf of leaves) {
    const frame = frameAlong(lf.c, lf.N, [0, 0, 1], rand(95 + lf.l) * TAU);
    addLotusLeaf(parts, { name: `leaf${lf.l}`, frame, radius: lf.R, rand: rand(97 + lf.l), sway: 1, phase: phaseOf(50 + lf.l), anchor: lf.c[1], res });
  }
  for (const it of items) {
    const bloom = it.kind === 'bloom';
    const index = bloom ? it.i : nB + it.b;
    addLotusBloom(parts, {
      frame: frameAlong(it.B, it.F, [0, 0, 1], rand(800 + index) * TAU), f, form, open: bloom ? open * (1 - 0.05 * it.i) : 0, index,
      seed: f.seed, size: it.size, res, bud: !bloom, sway: 1, phase: phaseOf(index), anchor: it.B[1],
    });
  }

  // frame the blooms and buds; leaves only edge into the picture
  const hero = items[0];
  const reach = Math.max(ext.radius, (ext.front - ext.back) / 2);
  const framed = [
    ...items.map((it) => (it.kind === 'bloom'
      ? { c: add(it.B, mul(it.F, ((ext.front + ext.back) / 2) * it.size)), r: reach * it.size * 1.02 }
      : { c: it.c, r: it.r * 1.3 })),
    ...leaves.map((lf) => ({ c: add(lf.c, mul(unit(sub(hero.B, lf.c)), lf.R * 0.45)), r: lf.R * 0.2 })),
  ];
  return frameAround(framed, hero.B[1] - 0.25 * D);
}
