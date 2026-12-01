// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 AR13X3 — Halation (https://github.com/AR13X3/halation)
// Roses: petals set in a spiral (outer ones opening wide, inner ones wrapped
// round the heart), sepals and the hip below them, stamens on a single rose,
// buds, and compound leaves of serrated leaflets. Like species.js, everything
// is written through a bloom frame (local +y is the bloom's axis) and opening
// only moves vertices.

import { clamp, mix, smoothstep, hash1 } from './math.js';
import {
  PartBuilder, gridCounts, ringCounts, bladeRows, bladeRowV, writeBlade, writeTube, writeLathe, writeDisc,
  bezierPoints, integrateCenterline, knots,
} from './geometry.js';
import { profile, widthAt, rowOpen, fitRing, closedCenterline, attached } from './species.js';

const DEG = Math.PI / 180;
const TAU = Math.PI * 2;
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

/**
 * Rose forms, in model units for length = width = 1. Pairs run outer → inner
 * petal (s = 0 … 1 through the spiral).
 *   petals           how many
 *   length, half     the outer petals' length and widest half-width; width: profile
 *   inner            inner petals' length and width, as a share of the outer ones
 *   theta, thetaPow  lean from the axis at the base (degrees), and how quickly
 *                    it falls toward the inner petals
 *   bend             extra lean by the tip (degrees, − turns the tip in)
 *   recurve          tip roll at curl = 1 (degrees), from recurveFrom; reflex:
 *                    how much of it the innermost petals keep
 *   roll             margins rolling back near the tip at curl = 1 (radians)
 *   cup              spoon-shaped cross-section of an open petal (knots)
 *   wrapFrom         from this s on, petals wrap the heart instead of cupping
 *   lag              how far behind the outer petals the inner ones open
 *   r0, h0           where the outer and inner petals rise from the hip
 *   elevation        how far blooms face above the horizon (degrees)
 *   single           five petals in a ring around showy stamens
 */
export const ROSE = {
  // hybrid tea: a high spiral heart, outer petals rolling back to points
  classic: {
    petals: 30, length: 0.4, half: 0.17, width: profile(0.64, 0.6, 0.72, 0.2), inner: [0.52, 0.56],
    theta: [62, 5], thetaPow: 0.55, bend: [24, -14], recurve: 78, recurveFrom: 0.4, reflex: 0.35,
    roll: [2.9, 1.4], cup: [0.5, 0.85, 1.0, 0.9, 0.7, 0.5], wrapFrom: 0.22, lag: 0.8,
    r0: [0.066, 0.018], h0: [0, 0.012], elevation: 32,
  },
  // old garden rose: many short petals folded into a full, cupped bloom
  garden: {
    petals: 46, length: 0.34, half: 0.17, width: profile(0.7, 0.6, 0.38, 0.2), inner: [0.46, 0.6],
    theta: [66, 16], thetaPow: 0.45, bend: [-6, -34], recurve: 46, recurveFrom: 0.6, reflex: 0,
    roll: [0.5, 0], cup: [0.6, 1.0, 1.2, 1.25, 1.15, 1.0], wrapFrom: 0.55, lag: 0.45,
    r0: [0.07, 0.022], h0: [0, 0.014], elevation: 40,
  },
  // wild rose: five broad petals open flat around a ring of stamens
  wild: {
    petals: 5, length: 0.3, half: 0.17, width: profile(0.72, 0.3, 0.34, 0.3), inner: [1, 1],
    theta: [76, 76], thetaPow: 1, bend: [8, 8], recurve: 40, recurveFrom: 0.5, reflex: 1,
    roll: [0.5, 0.5], cup: [0.5, 0.45, 0.35, 0.25, 0.18, 0.12], wrapFrom: 2, lag: 0,
    r0: [0.036, 0.036], h0: [0, 0], elevation: 52, single: true,
  },
};

/** A petal's place in the spiral: its size and lean, from s (0 outer … 1 inner). */
function petalShape(form, s) {
  return {
    length: mix(1, form.inner[0], Math.pow(s, 0.8)),
    half: mix(1, form.inner[1], s),
    theta: mix(form.theta[0], form.theta[1], Math.pow(s, form.thetaPow)) * DEG,
    bend: mix(form.bend[0], form.bend[1], s) * DEG,
    recurve: mix(1, form.reflex, smoothstep(0, 0.7, s)),
    roll: mix(form.roll[0], form.roll[1], s),
    r0: mix(form.r0[0], form.r0[1], s),
    h0: mix(form.h0[0], form.h0[1], s),
  };
}

/** The open centerline angle of a petal at v. */
function openTheta(form, P, f, v) {
  const rec = Math.pow(smoothstep(form.recurveFrom, 1, v), 1.3);
  return P.theta + P.bend * v * v + f.curl * form.recurve * DEG * P.recurve * rec;
}

/** Extent of an open rose bloom (see lilyExtent). */
export function roseExtent(form, f, size = 1) {
  const k = f.length * size, nv = 21;
  const P = petalShape(form, 0);
  const L = form.length * k;
  const th = new Float64Array(nv), c = { r: new Float64Array(nv), h: new Float64Array(nv) };
  for (let j = 0; j < nv; j++) th[j] = openTheta(form, P, f, j / (nv - 1));
  integrateCenterline(th, nv, L, P.r0 * k, 0, c);
  let radius = 0, front = 0, back = -0.1 * k;
  for (let j = 0; j < nv; j++) {
    radius = Math.max(radius, c.r[j] + 0.5 * form.half * f.width * size * widthAt(form.width, j / (nv - 1)));
    front = Math.max(front, c.h[j]);
    back = Math.min(back, c.h[j]);
  }
  // the heart stands above the outer petals
  const Pi = petalShape(form, 1);
  front = Math.max(front, (Pi.h0 + form.length * Pi.length * Math.cos(Pi.theta)) * k);
  return { radius, front, back };
}

// Closed centerlines depend only on a petal's size, never on how open it is,
// so they are kept between the frames of a reveal.
const CLOSED_CACHE = new Map();
function closedFor(nv, length, r0, lean, turnFrom, turnPow, rowV) {
  const key = `${nv}|${length.toFixed(5)}|${r0.toFixed(5)}|${lean.toFixed(4)}|${turnFrom}|${turnPow}`;
  let c = CLOSED_CACHE.get(key);
  if (!c) {
    if (CLOSED_CACHE.size > 4000) CLOSED_CACHE.clear();
    c = closedCenterline(nv, length, r0, lean, turnFrom, turnPow, rowV);
    CLOSED_CACHE.set(key, c);
  }
  return c;
}

/** The widest a wrapped petal may curl (radians, half the arc): beyond this it would close on itself. */
const MAX_WRAP = 2.5;

function writeRosePetal(pb, t, form, f, frame, mo, res) {
  const { nu, nv } = res;
  const R = bladeRows(nv);
  const e = t.open, P = t.P;
  const ruff = f.ruffle * t.halfMax * 0.16;
  const twist = (t.rnd[2] - 0.5) * 0.22;
  const side = (t.rnd[3] - 0.5) * 0.05 * t.length;
  const lean = (t.rnd[1] - 0.5) * 6 * DEG;
  // inner petals wrap the heart; outer ones open into spoons
  const wrap = form.single ? 0 : smoothstep(form.wrapFrom, Math.min(1, form.wrapFrom + 0.35), t.s);
  const roll = f.curl * P.roll;
  for (let j = 0; j < nv; j++) {
    const v = t.rowV[j];
    const b = rowOpen(v, e, 0.5);
    R.theta[j] = mix(t.closed.theta[j], openTheta(form, P, f, v) + lean * smoothstep(0, 0.4, v), b);
    const wOpen = t.halfMax * widthAt(form.width, v);
    // folded in the bud, a petal can only be as wide as the bud allows
    R.half[j] = mix(Math.min(wOpen, Math.max(t.closed.r[j], 0) * MAX_WRAP), wOpen, b);
    const cupOpen = mix(knots(form.cup, v) * (0.9 + 0.2 * t.rnd[4]), 3, wrap)
      // margins roll back near the tip, which draws it to a point
      - roll * Math.pow(smoothstep(0.5, 1, v), 1.5) * (1 - 0.5 * wrap);
    R.cup[j] = mix(3, cupOpen, b);
    R.twist[j] = twist * v * b;
    R.side[j] = side * v * v * b;
    R.ruff[j] = ruff * b * smoothstep(0.45, 0.85, v) * (1 - smoothstep(0.92, 1, v));
    R.groove[j] = 0.003 * (1 - smoothstep(0.1, 0.7, v));
    R.imb[j] = form.single ? mix(0.2, 0.35, b) : 0.32;
  }
  fitRing(R, nv, t.length, t.r0, t.h0, 0, 0, t.rowV);
  for (let j = 0; j < nv; j++) R.cup[j] = Math.min(R.cup[j], MAX_WRAP);
  writeBlade(pb, {
    nu, nv, length: t.length, r0: t.r0, h0: t.h0, phi: t.phi, rowV: t.rowV, edgePack: 0.8,
    ruffleFreq: 2.4 + t.rnd[5], rufflePhase: [t.rnd[6] * TAU, t.rnd[7] * TAU], grooveWidth: 0.016, flutterPow: 1.5,
  }, R, frame, mo);
}

/**
 * A rose bloom or bud: petals in a spiral, the sepals and hip below them, and
 * the stamens of a single rose. A bud has only its outer petals (the rest
 * would be hidden inside), closed, its sepals just parting.
 * o: { frame, f, form, open, index, seed, sway, phase, anchor, res, size, bud, roll }
 */
export function addRoseBloom(parts, o) {
  const { frame, f, form, index, res } = o;
  const e = o.bud ? 0 : clamp(o.open);
  const size = o.size || 1;
  const k = f.length * size;
  const rnd = (n) => hash1(o.seed * 157 + index * 31 + n, 37);
  const mo = attached(o.sway, o.phase, o.anchor);
  const N = o.bud ? Math.min(form.petals, 10) : form.petals;
  const pr = o.bud ? res.roseBud : res.rosePetal;
  const rowV = bladeRowV(pr.nv, 1.35);
  const roll = o.roll ?? 0;
  let outerClosed = null;

  for (let p = 0; p < N; p++) {
    const s = form.single ? 0 : p / (form.petals - 1);
    const P = petalShape(form, s);
    const tr = [0, 1, 2, 3, 4, 5, 6, 7].map((m) => rnd(40 + p * 8 + m));
    const length = form.length * P.length * k * (0.95 + 0.1 * tr[0]);
    const r0 = P.r0 * k, h0 = P.h0 * k;
    // folded into the bud, every petal closes over the heart: outer ones lean
    // out further and close higher, so each lies over the next
    const closed = closedFor(pr.nv, length, r0, mix(16, 5, s) * DEG, 0.28, 1.15, rowV);
    if (!p) outerClosed = closed;
    const t = {
      s, P, rnd: tr, length, r0, h0, closed, rowV,
      open: clamp(e * (1 + form.lag) - s * form.lag),
      phi: roll + (form.single ? (p * TAU) / form.petals : p * GOLDEN) + (tr[0] - 0.5) * 8 * DEG,
      halfMax: form.half * P.half * f.width * size * (0.94 + 0.12 * tr[2]),
    };
    const c = gridCounts(pr.nu, pr.nv);
    const pb = new PartBuilder({
      name: `b${index}.petal${p}`, kind: 'petal', species: 'rose', pattern: 1, bloom: index, whorl: Math.min(3, Math.floor(s * 4)),
      open: e, rand: tr[3], doubleSided: true,
    }, c.v, c.i);
    writeRosePetal(pb, t, form, f, frame, mo, pr);
    parts.push(pb.finish());
  }

  addSepals(parts, o, k, o.bud ? 0.12 * (o.swell ?? 0) : smoothstep(0, 0.45, e), outerClosed, rnd);
  addHip(parts, o, k, rnd);
  if (form.single && !o.bud) addRoseStamens(parts, o, k, e, rnd);
}

/** Five slender sepals: hugging the bud, then turning right back as it opens. */
function addSepals(parts, o, k, es, outerClosed, rnd) {
  const { frame, index, res } = o;
  const { nu, nv } = res.sepal;
  const c = gridCounts(nu, nv);
  const pb = new PartBuilder({ name: `b${index}.sepals`, kind: 'leaf', species: 'rose', pattern: 0, bloom: index, rand: rnd(1), doubleSided: true }, c.v * 5, c.i * 5);
  const mo = attached(o.sway, o.phase, o.anchor);
  const L = 0.24 * k;
  const nvc = outerClosed.theta.length;
  for (let s = 0; s < 5; s++) {
    const R = bladeRows(nv);
    const r = (n) => rnd(10 + s * 6 + n);
    const reflex = (60 + 30 * r(1)) * DEG;
    for (let j = 0; j < nv; j++) {
      const v = j / (nv - 1);
      const b = rowOpen(v, es, 0.6);
      // closed: just outside the outer petals' fold
      const closedTh = outerClosed.theta[Math.min(nvc - 1, Math.round(v * 0.75 * (nvc - 1)))] + 4 * DEG;
      R.theta[j] = mix(closedTh, (62 + 8 * r(2)) * DEG + reflex * Math.pow(v, 1.2), b);
      R.half[j] = 0.03 * k * widthAt(SEPAL_WIDTH, v);
      R.cup[j] = mix(0.9, 0.35, v);
      R.twist[j] = (r(3) - 0.5) * 0.6 * v * b;
      R.groove[j] = 0.002 * (1 - v);
    }
    writeBlade(pb, {
      nu, nv, length: L * (0.9 + 0.2 * r(4)), r0: 0.07 * k, h0: -0.012 * k, phi: (o.roll ?? 0) + (s * TAU) / 5 + 0.3,
      grooveWidth: 0.006, flutterPow: 1.6,
    }, R, frame, mo);
  }
  parts.push(pb.finish());
}
const SEPAL_WIDTH = profile(0.22, 0.75, 1.7, 0.12);

/** The hip: the rounded green swelling under the petals, carried on the stalk. */
function addHip(parts, o, k, rnd) {
  const { frame, index, res } = o;
  const prof = [[0.012, -0.11], [0.022, -0.1], [0.038, -0.08], [0.052, -0.055], [0.06, -0.03], [0.062, -0.014], [0.056, -0.008], [0.036, -0.016], [0, -0.022]];
  const n = prof.length;
  const r = new Float64Array(n), h = new Float64Array(n);
  prof.forEach(([rr, hh], j) => { r[j] = rr * k; h[j] = hh * k; });
  const c = ringCounts(res.hip.sides, n);
  const pb = new PartBuilder({ name: `b${index}.hip`, kind: 'stem', species: 'rose', bloom: index, rand: rnd(2) }, c.v, c.i);
  writeLathe(pb, r, h, n, res.hip.sides, { frame, motion: { sway: o.sway, phase: o.phase, anchor: o.anchor, flutter: 0 } });
  parts.push(pb.finish());
  if (o.bud) return;

  // where the petals rise from: a disc in the petals' own colors, so the green
  // never shows between their bases
  const nu = 25, nv = 4;
  const gc = gridCounts(nu, nv);
  const top = new PartBuilder({ name: `b${index}.heart`, kind: 'petal', species: 'rose', pattern: 2, bloom: index, whorl: 3, rand: rnd(6), doubleSided: true }, gc.v, gc.i);
  const R = 0.064 * k;
  writeDisc(top, nu, nv, (u, v, out) => {
    const a = u * Math.PI;
    out[0] = v * R * Math.cos(a); out[1] = -0.006 * k - 0.01 * k * (1 - v); out[2] = v * R * Math.sin(a); out[3] = Math.PI * v * R;
  }, { frame, length: R * 6, motion: attached(o.sway, o.phase, o.anchor), flutterPow: 6 });
  parts.push(top.finish());
}

/** A single rose's crown of stamens around the styles at its heart. */
function addRoseStamens(parts, o, k, e, rnd) {
  const { frame, index, res } = o;
  // the styles: a low, round cushion in the middle
  const nH = 6, r = new Float64Array(nH), h = new Float64Array(nH);
  for (let j = 0; j < nH; j++) {
    const a = (j / (nH - 1)) * (Math.PI / 2);
    r[j] = 0.026 * Math.cos(a) * k;
    h[j] = (0.004 + 0.014 * Math.sin(a)) * k;
  }
  const pc = ringCounts(res.hip.sides, nH);
  const pis = new PartBuilder({ name: `b${index}.pistil`, kind: 'pistil', species: 'rose', bloom: index, open: e, rand: rnd(3) }, pc.v, pc.i);
  writeLathe(pis, r, h, nH, res.hip.sides, { frame, motion: { sway: o.sway, phase: o.phase, anchor: o.anchor, flutter: 0 } });
  parts.push(pis.finish());
  if (!o.f.stamens) return;

  const S = res.roseStamens;
  const fc = ringCounts(S.sides, S.rings);
  const fil = new PartBuilder({ name: `b${index}.filaments`, kind: 'filament', species: 'rose', bloom: index, open: e, rand: rnd(4) }, fc.v * S.count, fc.i * S.count);
  const ant = new PartBuilder({ name: `b${index}.anthers`, kind: 'anther', species: 'rose', bloom: index, open: e, rand: rnd(5) }, fc.v * S.count, fc.i * S.count);
  const spread = smoothstep(0.1, 0.9, e);
  const fp = new Float64Array(S.rings * 3), fr = new Float64Array(S.rings);
  const ap = new Float64Array(S.rings * 3), ar = new Float64Array(S.rings);
  for (let i = 0; i < S.count; i++) {
    const a = i * GOLDEN + (rnd(100 + i) - 0.5) * 0.1;
    const ca = Math.cos(a), sa = Math.sin(a);
    const row = i % 3;
    const len = (0.055 + 0.025 * rnd(200 + i) + 0.008 * row) * k * mix(0.6, 1, spread);
    const lean = (mix(12, 34, spread) + 8 * row + (rnd(300 + i) - 0.5) * 10) * DEG;
    const b0 = (0.028 + 0.004 * row) * k;
    const p0 = [b0 * ca, 0.004 * k, b0 * sa];
    const p3 = [p0[0] + ca * Math.sin(lean) * len, p0[1] + Math.cos(lean) * len, p0[2] + sa * Math.sin(lean) * len];
    const p1 = [p0[0] + ca * len * 0.1, p0[1] + len * 0.4, p0[2] + sa * len * 0.1];
    const p2 = [mix(p0[0], p3[0], 0.7), mix(p0[1], p3[1], 0.75), mix(p0[2], p3[2], 0.7)];
    bezierPoints(p0, p1, p2, p3, S.rings, fp);
    for (let j = 0; j < S.rings; j++) fr[j] = (j === S.rings - 1 ? 0.0012 : 0.0016) * k;
    // the anther: a small rounded head on the tip
    let tx = p3[0] - p2[0], ty = p3[1] - p2[1], tz = p3[2] - p2[2];
    const tl = Math.hypot(tx, ty, tz) || 1;
    tx /= tl; ty /= tl; tz /= tl;
    const La = 0.011 * k, Ra = 0.0042 * k;
    for (let j = 0; j < S.rings; j++) {
      const t = j / (S.rings - 1);
      ap[j * 3] = p3[0] + tx * La * (t - 0.15); ap[j * 3 + 1] = p3[1] + ty * La * (t - 0.15); ap[j * 3 + 2] = p3[2] + tz * La * (t - 0.15);
      ar[j] = Ra * Math.pow(Math.sin(Math.PI * t), 0.5);
    }
    const m = { sway: o.sway, phase: o.phase + i * 0.37, anchor: o.anchor, flutter: 0.12 };
    writeTube(fil, fp, fr, S.sides, { frame, motion: m });
    writeTube(ant, ap, ar, S.sides, { frame, motion: { ...m, flutter: 0.14 } });
  }
  parts.push(fil.finish(), ant.finish());
}

/**
 * A compound rose leaf: a stalk (written by the plant) carrying a terminal
 * leaflet and pairs along it. Each leaflet is ovate, pointed and finely
 * serrated. o: { points: [{ frame, length, half }], rand, sway, phase, anchor, res, name }
 */
export function addRoseLeaf(parts, o) {
  const { nu, nv } = o.res.leaflet;
  const c = gridCounts(nu, nv);
  const pb = new PartBuilder({ name: o.name, kind: 'leaf', species: 'rose', pattern: 0, rand: o.rand, doubleSided: true }, c.v * o.points.length, c.i * o.points.length);
  const mo = attached(o.sway, o.phase, o.anchor);
  o.points.forEach((lp, n) => {
    const r = (m) => hash1(Math.floor(o.rand * 1e6) + n * 11 + m, 41);
    const R = bladeRows(nv);
    const teeth = 9 + Math.floor(r(1) * 4);
    const arch = (10 + 14 * r(2)) * DEG, fold = 0.35 + 0.25 * r(3);
    for (let j = 0; j < nv; j++) {
      const v = j / (nv - 1);
      // teeth point toward the tip: a sawtooth along each margin
      const saw = (v * teeth) % 1;
      const tooth = 1 + 0.07 * (saw - 0.5) * smoothstep(0.12, 0.3, v) * (1 - smoothstep(0.9, 1, v));
      R.theta[j] = arch * Math.pow(v, 1.4);
      R.half[j] = lp.half * widthAt(LEAFLET_WIDTH, v) * tooth;
      R.cup[j] = mix(fold, 0.1, v);
      R.twist[j] = (r(4) - 0.5) * 0.4 * v;
      R.groove[j] = 0.0025 * (1 - v);
    }
    writeBlade(pb, {
      nu, nv, length: lp.length, r0: 0, h0: 0, phi: -Math.PI / 2, grooveWidth: 0.004, flutterPow: 1.6,
    }, R, lp.frame, mo);
  });
  parts.push(pb.finish());
}
const LEAFLET_WIDTH = profile(0.42, 0.35, 1.15, 0.1);
