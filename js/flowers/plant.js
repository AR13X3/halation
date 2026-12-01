// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 AR13X3 — Halation (https://github.com/AR13X3/halation)
// Grows a whole plant from the Flower settings: a lily's stem, leaves,
// pedicels, blooms and buds (a raceme); lotus blooms, buds and leaves on
// their own stalks rising from below; or a rose's thorny stem with its side
// shoots and compound leaves; plus where the camera should look.
// The arrangement never depends on how open the blooms are, so a reveal only
// moves vertices.

import { clamp, mix, smoothstep, hash1 } from './math.js';
import { PartBuilder, ringCounts, writeTube, frameAlong, bezierPoints, sceneOf } from './geometry.js';
import {
  LILY, LOTUS, LOTUS_PETAL, resolution, lilyExtent, lotusExtent,
  addLilyBloom, addLilyBud, addLilyLeaf, addLotusBloom, addLotusLeaf,
} from './species.js';
import { ROSE, roseExtent, addRoseBloom, addRoseLeaf } from './rose.js';
import { bouquetPlant } from './bouquet.js';

const DEG = Math.PI / 180;
const TAU = Math.PI * 2;

// ── small vector helpers (arrays, off the hot path) ─────────────────────────
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** A direction from an azimuth (0 = toward the viewer, +90° = right) and an elevation. */
const heading = (az, el) => [Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)];

const FALLBACK = {
  species: 'lily', lily: 'oriental', lotus: 'bowl', rose: 'classic', blooms: 3, buds: 2, open: 1, curl: 0.5, ruffle: 0.5,
  width: 1, length: 1, stem: 0.6, leaves: 0.5, stamens: true, seed: 0,
  roses: 7, lilies: 2, lotuses: 0, gypsophila: 0.5, eucalyptus: 0.4, lavender: 0, berries: 0, wrap: 'cone',
};
const WRAPS = ['cone', 'layered', 'tied', 'none'];

/** The Flower settings, clamped to the ranges the geometry is built for. */
function settings(flower) {
  const f = { ...FALLBACK, ...flower };
  const num = (v, d) => (Number.isFinite(+v) ? +v : d);
  return {
    species: ['lotus', 'rose', 'bouquet'].includes(f.species) ? f.species : 'lily',
    lily: LILY[f.lily] ? f.lily : 'oriental',
    lotus: LOTUS[f.lotus] ? f.lotus : 'bowl',
    rose: ROSE[f.rose] ? f.rose : 'classic',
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
    roses: Math.round(clamp(num(f.roses, 7), 0, 12)),
    lilies: Math.round(clamp(num(f.lilies, 2), 0, 6)),
    lotuses: Math.round(clamp(num(f.lotuses, 0), 0, 3)),
    gypsophila: clamp(num(f.gypsophila, 0.5)),
    eucalyptus: clamp(num(f.eucalyptus, 0.4)),
    lavender: clamp(num(f.lavender, 0)),
    berries: clamp(num(f.berries, 0)),
    wrap: WRAPS.includes(f.wrap) ? f.wrap : 'cone',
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
  const grow = { lotus: lotusPlant, rose: rosePlant, bouquet: bouquetPlant }[f.species] || lilyPlant;
  const frame = grow(parts, f, o, res, detail);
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

// ── rose ────────────────────────────────────────────────────────────────────
// The hero bloom tops the stem, facing the viewer; other blooms and buds ride
// on side shoots below it (azimuth, 0 = front), turned partly back to the front.
const ROSE_AZ = [0, 118, -104];
const ROSE_BUD_AZ = [-62, 148];

function roseLayout(form, f, ext, H, rand) {
  const k = f.length;
  const nB = Math.min(3, f.blooms), nb = Math.min(2, f.buds);
  const D = 2 * ext.radius;
  const sp = [rand(1) * TAU, rand(2) * TAU];
  const stemAt = (y) => [
    0.05 * k * (Math.sin((1.3 * y) / k + sp[0]) - Math.sin(sp[0])),
    y,
    0.03 * k * (Math.sin((0.9 * y) / k + sp[1]) - Math.sin(sp[1])),
  ];
  const stemTangent = (y) => unit(sub(stemAt(y + 0.01), stemAt(y - 0.01)));
  const items = [];
  for (let i = 0; i < nB; i++) {
    const r = (n) => rand(100 + i * 10 + n);
    const y = i ? H - D * (0.45 + 0.42 * (i - 1)) : H;
    const az = (ROSE_AZ[i] + (i ? (r(1) - 0.5) * 20 : 0)) * DEG;
    const el = (form.elevation + (i ? 6 : 0) + (r(3) - 0.5) * 8) * DEG;
    const F = heading(az * (i ? 0.45 : 0) + (r(2) - 0.5) * 10 * DEG, el);
    const A = stemAt(y);
    const T = stemTangent(y);
    const out = i ? heading(az, 42 * DEG) : unit(add(T, mul(F, 0.6)));
    const B = add(A, mul(out, (i ? 0.3 : 0.1) * k * (1 + 0.2 * r(4))));
    const size = i ? 0.86 - 0.05 * i : 1;
    const lift = (ext.front + ext.back) * 0.35 * size;
    items.push({ kind: 'bloom', i, y, az, A, F, B, size, lift, c: add(B, mul(F, lift)), r: ext.radius * size * 0.92, w: i ? 1 : 0.2, top: !i });
  }
  for (let b = 0; b < nb; b++) {
    const r = (n) => rand(300 + b * 10 + n);
    const y = H - D * (0.22 + 0.5 * b) - 0.04 * k;
    const az = (ROSE_BUD_AZ[b] + (r(1) - 0.5) * 24) * DEG;
    const tilt = (24 + 16 * r(2)) * DEG;
    const F = unit([Math.sin(tilt) * Math.sin(az), Math.cos(tilt), Math.sin(tilt) * Math.cos(az)]);
    const A = stemAt(y);
    const B = add(A, mul(unit(add(F, mul(heading(az, 0), 0.7))), 0.18 * k));
    const size = 0.62 + 0.08 * r(3);
    const Lb = form.length * k * size;
    items.push({ kind: 'bud', b, y, az, A, F, B, size, lift: Lb * 0.4, c: add(B, mul(F, Lb * 0.4)), r: Lb * 0.45, w: 1 });
  }
  relax(items, 30, (it) => {
    if (it.top) return;
    const s = stemAt(it.c[1]);
    const dx = it.c[0] - s[0], dz = it.c[2] - s[2], d = Math.hypot(dx, dz), min = it.r * 0.7;
    if (d < min) {
      const ux = d > 1e-6 ? dx / d : Math.sin(it.az), uz = d > 1e-6 ? dz / d : Math.cos(it.az);
      it.c = [s[0] + ux * min, it.c[1], s[2] + uz * min];
    }
  });
  for (const it of items) it.B = sub(it.c, mul(it.F, it.lift));
  return { stemAt, stemTangent, items };
}

function rosePlant(parts, f, open, res) {
  const form = ROSE[f.rose];
  const rand = (n) => hash1(f.seed * 4421 + n, 3);
  const k = f.length;
  const ext = roseExtent(form, f);
  // a short stem still leaves room for the side shoots above the ground
  let H = mix(0.22, 2.1, f.stem) * k;
  let lay = roseLayout(form, f, ext, H, rand);
  const lowest = (its) => Math.min(...its.map((it) => Math.min(it.c[1] - it.r, it.A[1])));
  const low = lowest(lay.items);
  if (low < 0.06 * k) { H += 0.06 * k - low; lay = roseLayout(form, f, ext, H, rand); }
  const { stemAt, stemTangent, items } = lay;
  const blooms = items.filter((it) => it.kind === 'bloom');
  const top = Math.max(...items.map((it) => it.y));
  const swayAt = (y) => Math.pow(clamp(y / (top + 0.2 * k)), 1.5);
  const phaseOf = (n) => rand(500 + n) * TAU;
  const R0 = 0.03 * k, R1 = 0.017 * k;
  const radiusAt = (y) => mix(R0, R1, Math.pow(clamp(y / H), 0.8));

  // ── leaves: on the stem below the shoots, never straight at the viewer ──
  const yLow = Math.min(...items.map((it) => it.y));
  const span = yLow - 0.08 * k;
  const nLeaves = span > 0.1 * k ? Math.min(9, Math.round(f.leaves * 8 * Math.min(1, span / (1.1 * k)) + f.leaves * 1.5)) : 0;
  const leaves = [];
  let leafAz = rand(9) * TAU;
  for (let n = 0; n < nLeaves; n++) {
    const r = (m) => rand(700 + n * 7 + m);
    const t = nLeaves === 1 ? 0.7 : n / (nLeaves - 1);
    const y = mix(0.12 * span, span, Math.pow(t, 0.85)) + (r(1) - 0.5) * 0.04 * k;
    leafAz += 144 * DEG + (r(2) - 0.5) * 0.5;
    let a = Math.atan2(Math.sin(leafAz), Math.cos(leafAz));
    if (Math.abs(a) < 28 * DEG) a = Math.sign(a || 1) * 28 * DEG;
    const shrink = mix(1, 0.75, t) * (0.9 + 0.2 * r(3));
    const base = stemAt(y);
    const dir = heading(a, (28 + 18 * r(4)) * DEG);
    const Lr = 0.42 * k * shrink;
    // the stalk arches out and a little down; leaflets sit along it
    const p0 = add(base, mul(dir, radiusAt(y) * 0.8));
    const p3 = add(p0, add(mul(dir, Lr), [0, -0.05 * Lr, 0]));
    const p1 = add(p0, mul(dir, Lr * 0.4));
    const p2 = add(p0, add(mul(dir, Lr * 0.75), [0, 0.02 * Lr, 0]));
    leaves.push({ n, y, a, p0, p1, p2, p3, Lr, shrink, rand: r(5) });
  }

  // ── thorns: hooked down, scattered up the stem ──
  const nThorns = Math.round(3 + 9 * f.stem);
  const thorns = [];
  for (let n = 0; n < nThorns; n++) {
    const r = (m) => rand(900 + n * 5 + m);
    const y = mix(0.06, 0.92, (n + r(1)) / nThorns) * (yLow > 0.1 * k ? yLow : H);
    thorns.push({ y, az: r(2) * TAU, size: 0.8 + 0.4 * r(3) });
  }

  // ── stem, shoots, leaf stalks and thorns: one part ──
  const sr = res.stem, pr = res.pedicel, th = res.thorn;
  const sc = ringCounts(sr.sides, sr.rings), pc = ringCounts(pr.sides, pr.rings), tc = ringCounts(th.sides, th.rings);
  const nTubes = items.length + leaves.length;
  const stem = new PartBuilder({ name: 'stem', kind: 'stem', species: 'rose', rand: rand(7) },
    sc.v + pc.v * nTubes + tc.v * thorns.length, sc.i + pc.i * nTubes + tc.i * thorns.length);
  {
    const n = sr.rings;
    const pts = new Float64Array(n * 3), radii = new Float64Array(n);
    const sway = new Float64Array(n), anchor = new Float64Array(n);
    // the hero's stalk carries the stem on, so the stem ends just inside it
    const body = n - 4, yEnd = H - 0.004 * k;
    for (let j = 0; j < n; j++) {
      const t = j / (body - 1);
      const y = j === 0 ? 0 : j === 1 ? 0.002 * k : j < body ? yEnd * t : yEnd + 0.25 * R1 * (j - body + 1);
      pts.set(stemAt(y), j * 3);
      radii[j] = j === 0 ? 0 : j < body ? radiusAt(y) : R1 * STEM_CAP[j - body];
      sway[j] = swayAt(y);
      anchor[j] = y;
    }
    writeTube(stem, pts, radii, sr.sides, { motion: { sway, anchor, phase: 0, flutter: 0 } });
  }
  for (const it of items) {
    const n = pr.rings;
    const T = stemTangent(it.y);
    const bud = it.kind === 'bud';
    const sz = it.size * k;
    // the stalk ends inside the hip, under the petals
    const end = add(it.B, mul(it.F, -0.1 * sz));
    const d = len(sub(end, it.A));
    const leave = it.top ? T : unit(add(mul(T, 0.6), mul(heading(it.az, 0), 0.8)));
    const pts = bezierPoints(it.A, add(it.A, mul(leave, d * 0.42)), sub(end, mul(it.F, d * 0.4)), end, n);
    const radii = new Float64Array(n);
    for (let j = 0; j < n; j++) {
      const t = j / (n - 1);
      radii[j] = mix(bud ? 0.009 * k : 0.011 * k, 0.013 * sz, smoothstep(0.6, 1, t));
      if (it.top) radii[j] = mix(R1, radii[j], smoothstep(0, 0.5, t));
    }
    writeTube(stem, pts, radii, pr.sides, { motion: { sway: swayAt(it.y), anchor: it.y, phase: 0, flutter: 0 } });
  }
  for (const lf of leaves) {
    const n = pr.rings;
    const pts = bezierPoints(lf.p0, lf.p1, lf.p2, lf.p3, n);
    const radii = new Float64Array(n);
    for (let j = 0; j < n; j++) radii[j] = mix(0.009, 0.004, j / (n - 1)) * k * lf.shrink;
    radii[n - 1] = 0;
    writeTube(stem, pts, radii, pr.sides, { motion: { sway: swayAt(lf.y), anchor: lf.y, phase: phaseOf(100 + lf.n), flutter: 0 } });
    lf.pts = pts;
  }
  for (const t of thorns) {
    const n = th.rings;
    const c = stemAt(t.y), T = stemTangent(t.y);
    const out = unit(sub(heading(t.az, 0), mul(T, dot(heading(t.az, 0), T))));
    const ri = radiusAt(t.y), L = 0.032 * k * t.size;
    const pts = new Float64Array(n * 3), radii = new Float64Array(n);
    for (let j = 0; j < n; j++) {
      const u = j / (n - 1);
      // out from inside the stem, hooking down toward the tip
      const p = add(c, add(mul(out, ri * 0.5 + L * u), mul(T, -L * 0.55 * u * u)));
      pts.set(p, j * 3);
      radii[j] = mix(Math.min(ri * 0.9, 0.011 * k * t.size), 0, Math.pow(u, 0.8));
    }
    writeTube(stem, pts, radii, th.sides, { motion: { sway: swayAt(t.y), anchor: t.y, phase: 0, flutter: 0 } });
  }
  parts.push(stem.finish());

  // ── leaflets along each leaf stalk ──
  for (const lf of leaves) {
    const P = lf.pts, n = P.length / 3;
    const at = (t) => {
      const q = Math.min(n - 2, Math.floor(t * (n - 1)));
      const u = t * (n - 1) - q;
      const a = [P[q * 3], P[q * 3 + 1], P[q * 3 + 2]], b = [P[q * 3 + 3], P[q * 3 + 4], P[q * 3 + 5]];
      return { p: add(a, mul(sub(b, a), u)), d: unit(sub(b, a)) };
    };
    const points = [];
    const r = (m) => rand(1300 + lf.n * 9 + m);
    for (const [t, sideways, scale] of [[1, 0, 1], [0.66, 1, 0.86], [0.66, -1, 0.86], [0.3, 1, 0.68], [0.3, -1, 0.68]]) {
      const { p, d } = at(t);
      const across = unit(cross(d, [0, 1, 0]));
      const up = unit(cross(across, d));
      // leaflets fan out from the stalk and lie in the leaf's plane, facing up
      const ang = (sideways ? 58 + 12 * r(points.length) : 0) * DEG * sideways;
      const dir = unit(add(mul(d, Math.cos(ang)), mul(across, Math.sin(ang))));
      const normal = unit(add(up, mul(across, (r(5 + points.length) - 0.5) * 0.4)));
      points.push({
        frame: frameAlong(p, dir, normal),
        length: 0.22 * k * lf.shrink * scale * (0.92 + 0.16 * r(10 + points.length)),
        half: 0.068 * k * lf.shrink * scale * mix(0.85, 1.15, (f.width - 0.6) / 0.8),
      });
    }
    addRoseLeaf(parts, { name: `leaf${lf.n}`, points, rand: lf.rand, sway: swayAt(lf.y), phase: phaseOf(100 + lf.n), anchor: lf.y, res });
  }

  // ── blooms and buds (side blooms a touch less open) ──
  for (const it of items) {
    const bloom = it.kind === 'bloom';
    const index = bloom ? it.i : blooms.length + it.b;
    addRoseBloom(parts, {
      frame: frameAlong(it.B, it.F, [0, 1, 0], rand(800 + index) * TAU), f, form, open: bloom ? open * (1 - 0.06 * it.i) : 0,
      index, seed: f.seed, size: it.size, res, bud: !bloom, swell: 1 - 0.4 * (it.b ?? 0),
      sway: swayAt(it.y), phase: phaseOf(index), anchor: it.y,
    });
  }

  const reach = Math.max(ext.radius, (ext.front - ext.back) / 2);
  const framed = items.map((it) => (it.kind === 'bloom'
    ? { c: add(it.B, mul(it.F, ((ext.front + ext.back) / 2) * it.size)), r: reach * it.size }
    : { c: it.c, r: it.r * 1.2 }));
  return frameAround(framed, Math.min(...items.map((it) => it.A[1])) - 0.18 * k);
}
