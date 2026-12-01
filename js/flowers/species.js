// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 AR13X3 — Halation (https://github.com/AR13X3/halation)
// The flowers themselves: lily tepals, stamens, pistil, buds and leaves; lotus
// petals, seed pod, stamens, buds and round leaves (roses live in rose.js). Each generator writes
// finished parts in model space through a bloom frame (local +y is the bloom's
// axis) and only moves vertices as a bloom opens, never adds or removes them.

import { clamp, mix, smoothstep, hash1 } from './math.js';
import {
  PartBuilder, gridCounts, ringCounts, bladeRows, bladeRowV, writeBlade, writeTube, writeLathe, writeDisc,
  bezierPoints, integrateCenterline, knots,
} from './geometry.js';

const DEG = Math.PI / 180;
const TAU = Math.PI * 2;

// ── shape tables ────────────────────────────────────────────────────────────
/**
 * Width along a blade: a narrow claw (`claw` of the full width, over the first
 * `clawLen` of the length), widest at `peak`, closing to the tip. tip < 1
 * rounds the tip (obovate), tip ≥ 1 sharpens it (acute).
 */
export function profile(peak, claw, tip, clawLen = 0.2) {
  const P = { peak, claw, tip, clawLen, p: Math.log(0.5) / Math.log(peak), norm: 1 };
  let m = 0;
  for (let k = 0; k <= 400; k++) m = Math.max(m, widthAt(P, k / 400));
  P.norm = 1 / m;
  return P;
}
export function widthAt(P, v) {
  const s = Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(v, P.p))), P.tip);
  // rising from the claw to the widest point, then closing to the tip
  return (v <= P.peak ? P.claw + (1 - P.claw) * s * smoothstep(0, P.clawLen, v) : s) * P.norm;
}

/**
 * Lily varieties, in model units for length = width = 1.
 *   length, half     tepal length and widest half-width; width: its profile
 *   flare            angle of the tepal from the bloom axis (degrees, six evenly
 *                    spaced knots base → tip) before it rolls back
 *   recurve          extra roll at the tip at curl = 1, starting at recurveFrom
 *   cup              cross-section curl along the tepal (radians, knots)
 *   ruffle           margin waves at ruffle = 1, and how many along the tepal
 *   groove           depth of the nectary furrow along the midrib near the base
 *   elevation        how far blooms face above the horizon (degrees)
 *   stamen           length (of the tepal), spread from the axis, upward lift
 *   leaf             size and how many per unit of stem; pedicel: stalk length
 *   whorlBase, whorlWidth, innerLean   optional per-whorl tweaks (outer, inner)
 */
export const LILY = {
  // open star, broad wavy tepals, recurved tips
  oriental: {
    length: 0.56, half: 0.114, width: profile(0.52, 0.27, 1.0, 0.24),
    flare: [18, 40, 62, 76, 82, 86], recurve: 150, recurveFrom: 0.38,
    cup: [1.0, 0.62, 0.3, 0.12, 0.04, 0.0], ruffle: 1, ruffleFreq: 6.4, groove: 0.013,
    elevation: 14, stamen: { length: 0.72, spread: 30, rise: 0.16 },
    leaf: { length: 0.44, half: 0.062, density: 5.5 }, pedicel: 0.34,
  },
  // long tube flaring into a trumpet, mild recurve
  trumpet: {
    length: 0.62, half: 0.125, width: profile(0.68, 0.32, 0.95, 0.3),
    flare: [9, 11, 15, 32, 66, 88], recurve: 120, recurveFrom: 0.6,
    cup: [1.25, 1.2, 0.95, 0.55, 0.18, 0.04], ruffle: 0.55, ruffleFreq: 3.0, groove: 0.01,
    elevation: 2, stamen: { length: 0.8, spread: 12, rise: 0.12 },
    leaf: { length: 0.4, half: 0.04, density: 7 }, pedicel: 0.32,
    // all six tepals form one tube, so the whorls stand close and alike
    whorlBase: [0.031, 0.026], whorlWidth: [1, 0.82], innerLean: -0.5, innerPin: 0,
  },
  // Turk's cap: narrow tepals rolled right back
  tiger: {
    length: 0.52, half: 0.092, width: profile(0.46, 0.28, 1.05, 0.2),
    flare: [20, 52, 80, 94, 100, 104], recurve: 120, recurveFrom: 0.2,
    cup: [0.9, 0.45, 0.16, 0.0, -0.1, -0.12], ruffle: 0.5, ruffleFreq: 3.2, groove: 0.011,
    elevation: -38, stamen: { length: 0.92, spread: 34, rise: 0.2 },
    leaf: { length: 0.34, half: 0.03, density: 11 }, pedicel: 0.44,
  },
  // upward-facing open bowl
  asiatic: {
    length: 0.55, half: 0.118, width: profile(0.55, 0.27, 0.95, 0.24),
    flare: [26, 48, 62, 70, 74, 76], recurve: 130, recurveFrom: 0.5,
    cup: [0.95, 0.55, 0.32, 0.18, 0.1, 0.06], ruffle: 0.6, ruffleFreq: 3.0, groove: 0.012,
    elevation: 52, stamen: { length: 0.66, spread: 14, rise: 0.06 },
    leaf: { length: 0.36, half: 0.042, density: 10 }, pedicel: 0.26,
  },
};

/**
 * Lotus forms. theta: lean of each whorl from the axis (outer → inner, degrees);
 * base: extra lean where a petal leaves the receptacle; incurve: how far the
 * tips turn back in; cup: spoon-shaped cross-section along the petal (radians,
 * knots); tilt: how far the front bloom leans toward the viewer (degrees).
 */
export const LOTUS = {
  bowl: { theta: [50, 36, 24, 13], incurve: 30, base: 18, cup: [0.4, 0.82, 1.06, 1.12, 0.98, 0.8], tilt: 38 },
  cup: { theta: [32, 23, 15, 8], incurve: 24, base: 14, cup: [0.42, 0.86, 1.1, 1.14, 1.0, 0.84], tilt: 30 },
  open: { theta: [88, 68, 50, 32], incurve: 18, base: 10, cup: [0.32, 0.62, 0.8, 0.84, 0.74, 0.6], tilt: 50 },
};
export const LOTUS_PETAL = { length: 0.5, half: 0.19, width: profile(0.62, 0.2, 0.55, 0.22) };
// per whorl, outer → inner: petal length and width, and when it starts to open
const LOTUS_WHORL = { length: [1, 0.95, 0.86, 0.74], half: [1, 0.97, 0.9, 0.8], open: [0, 0.07, 0.14, 0.21] };

// ── resolution ──────────────────────────────────────────────────────────────
const odd = (n) => (n % 2 ? n : n + 1);
/**
 * Grid sizes for a detail level (1 = full, 0.5 = light, up to 2 for large
 * still images). Above 1 only the meshes get finer; counts stay as at 1.
 */
export function resolution(detail) {
  const d = detail > 1.01 ? Math.min(2, detail) : detail >= 0.99 ? 1 : Math.max(0.35, detail);
  const r = (n, min) => Math.max(min, Math.round(n * d));
  return {
    tepal: { nu: odd(r(21, 9)), nv: r(72, 24) },
    bud: { nu: odd(r(13, 7)), nv: r(30, 14) },
    petal: { nu: odd(r(19, 9)), nv: r(48, 18) },
    leaf: { nu: odd(r(9, 5)), nv: r(24, 12) },
    disc: { nu: r(72, 32) + 1, nv: r(22, 10) },
    stem: { sides: r(12, 7), rings: r(72, 30) },
    pedicel: { sides: r(10, 6), rings: r(16, 8) },
    filament: { sides: r(6, 4), rings: r(14, 7) },
    anther: { sides: r(10, 6), rings: r(11, 7) },
    pistil: { sides: r(16, 8), rings: r(24, 13) },
    pod: { sides: r(56, 28), side: r(12, 6), top: r(18, 8) },
    lotusStamens: { count: Math.max(36, Math.round(72 * Math.min(1, d))), sides: 5, rings: r(6, 4) },
    rosePetal: { nu: odd(r(15, 7)), nv: r(36, 14) },
    roseBud: { nu: odd(r(11, 7)), nv: r(24, 12) },
    sepal: { nu: odd(r(7, 5)), nv: r(22, 10) },
    leaflet: { nu: odd(r(7, 5)), nv: r(36, 16) },
    hip: { sides: r(20, 10) },
    thorn: { sides: r(5, 4), rings: 4 },
    roseStamens: { count: Math.max(28, Math.round(56 * Math.min(1, d))), sides: r(5, 4), rings: r(6, 4) },
  };
}

// ── shared helpers ──────────────────────────────────────────────────────────
/** How far each row of a blade has opened: tips lead, the base follows. */
export const rowOpen = (v, e, lead) => smoothstep(0, 1, e * (1 + lead) - (1 - v) * lead);

/** Smooth maximum (k = blend width), so a clamp never leaves a crease. */
export function smax(a, b, k) {
  const h = clamp(0.5 + (0.5 * (a - b)) / k);
  return mix(b, a, h) + k * h * (1 - h);
}
/**
 * Near their base, lotus petals lean at least this far out, clearing the pod
 * and stamens; outer whorls lean further, so the whorls fan apart.
 */
const clearance = (whorl, v) => (40 + 4 * (3 - whorl)) * DEG * (1 - smoothstep(0.15, 0.55, v));

const CAP = { r: new Float64Array(64), h: new Float64Array(64) };
/**
 * Keeps blades in a ring from cutting through each other where they crowd
 * together (a throat, a trumpet's tube): a blade never curls tighter than the
 * ring it stands on, and where it is wider than its share of the ring (`share`
 * radians, 0 to skip) it follows the ring, so its margins tuck under its
 * neighbours instead of swinging out through them; `pin` then shingles
 * crowded neighbours of the same ring one way round (see writeBlade's imb).
 */
export function fitRing(R, nv, length, r0, h0, share, pin = 0, rowV = null) {
  if (CAP.r.length < nv) { CAP.r = new Float64Array(nv); CAP.h = new Float64Array(nv); }
  integrateCenterline(R.theta, nv, length, r0, h0, CAP, rowV);
  for (let j = 0; j < nv; j++) {
    const ring = CAP.r[j], c = Math.cos(R.theta[j]);
    // the ring only bends across a blade that rises along the axis (cos θ > 0)
    if (ring < 1e-4 || c < 0.2) continue;
    const wrap = (R.half[j] * c) / ring;
    let cup = Math.min(R.cup[j], 1.02 * wrap);
    if (share) {
      const crowd = smoothstep(0.75, 1.05, (2 * R.half[j]) / ring / share);
      cup = mix(cup, wrap, crowd);
      if (pin) R.imb[j] = Math.max(R.imb[j], pin * crowd);
    }
    R.cup[j] = cup;
  }
}

let CLOSED = { theta: new Float64Array(0), r: new Float64Array(0), h: new Float64Array(0) };
/**
 * The centerline of a blade folded into a closed bud: it leans out by `lean` at
 * the base, then turns back toward the axis (late and blunt for a lily's club,
 * early and pointed for a lotus teardrop). The inward turn is found by
 * bisection so that every blade of the whorl closes on the axis.
 * Returns fresh { theta, r } arrays (they outlive the next call).
 */
export function closedCenterline(nv, length, r0, lean, turnFrom, turnPow, rowV = null) {
  if (CLOSED.theta.length < nv) CLOSED = { theta: new Float64Array(nv), r: new Float64Array(nv), h: new Float64Array(nv) };
  const th = CLOSED.theta;
  const g = new Float64Array(nv);
  for (let j = 0; j < nv; j++) g[j] = Math.pow(smoothstep(turnFrom, 1, rowV ? rowV[j] : j / (nv - 1)), turnPow);
  let lo = 0, hi = 2.4, tipIn = 0;
  const target = 0.0025;
  for (let it = 0; it < 22; it++) {
    tipIn = (lo + hi) * 0.5;
    for (let j = 0; j < nv; j++) th[j] = lean - (lean + tipIn) * g[j];
    integrateCenterline(th, nv, length, r0, 0, CLOSED, rowV);
    if (CLOSED.r[nv - 1] > target) lo = tipIn; else hi = tipIn;
  }
  return { theta: th.slice(0, nv), r: CLOSED.r.slice(0, nv) };
}

// ── extents ─────────────────────────────────────────────────────────────────
// How far a fully open bloom reaches, from its profiles alone: `radius` across
// its axis, `front` and `back` along it (back < 0 for tips curled behind the
// base). The plant uses these to space and frame blooms without building them.

/** Extent of an open lily bloom. */
export function lilyExtent(V, f, size = 1) {
  const L = V.length * f.length * size, nv = 25;
  const th = new Float64Array(nv), c = { r: new Float64Array(nv), h: new Float64Array(nv) };
  const curl = f.curl * V.recurve * DEG;
  for (let j = 0; j < nv; j++) {
    const v = j / (nv - 1);
    th[j] = knots(V.flare, v) * DEG + curl * Math.pow(smoothstep(V.recurveFrom, 1, v), 1.25);
  }
  integrateCenterline(th, nv, L, (0.03 * L) / 0.56, 0, c);
  const half = V.half * f.width * size;
  let radius = 0, front = 0, back = 0;
  for (let j = 0; j < nv; j++) {
    radius = Math.max(radius, c.r[j] + 0.5 * half * widthAt(V.width, j / (nv - 1)));
    front = Math.max(front, c.h[j]);
    back = Math.min(back, c.h[j]);
  }
  const Ls = V.stamen.length * L, sp = V.stamen.spread * DEG;
  return {
    radius,
    front: Math.max(front, Ls * Math.cos(sp) + 0.02 * L),
    back,
    stamens: Ls * Math.sin(sp) + 0.06 * L,
  };
}

/** Extent of an open lotus bloom (its widest whorl and its tallest). */
export function lotusExtent(form, f, size = 1) {
  const L0 = LOTUS_PETAL.length * f.length * size, k = L0 / LOTUS_PETAL.length, nv = 21;
  const th = new Float64Array(nv), c = { r: new Float64Array(nv), h: new Float64Array(nv) };
  const curl = f.curl * 80 * DEG;
  let radius = 0, front = 0, back = 0;
  for (let w = 0; w < 4; w++) {
    for (let j = 0; j < nv; j++) {
      const v = j / (nv - 1);
      th[j] = smax(form.theta[w] * DEG + form.base * DEG * Math.pow(1 - v, 1.6) - form.incurve * DEG * (1 - 0.22 * w) * v * v
        + curl * Math.pow(smoothstep(0.45, 1, v), 1.4), clearance(w, v), 0.12);
    }
    integrateCenterline(th, nv, L0 * LOTUS_WHORL.length[w], (0.088 - 0.006 * w) * k, 0.014 * w * k, c);
    for (let j = 0; j < nv; j++) {
      radius = Math.max(radius, c.r[j] + 0.45 * LOTUS_PETAL.half * f.width * size * widthAt(LOTUS_PETAL.width, j / (nv - 1)));
      front = Math.max(front, c.h[j]);
      back = Math.min(back, c.h[j]);
    }
  }
  return { radius, front, back };
}

/** World-up expressed in a bloom frame, minus its part along the bloom axis. */
export function upAcross(frame) {
  const ux = frame.x[1], uz = frame.z[1];
  return [ux, 0, uz];
}

/** Constant motion for a part attached at one point of the plant. */
export const attached = (sway, phase, anchor) => ({ sway, phase, anchor });

// ── lily ────────────────────────────────────────────────────────────────────
/** Where the outer and inner whorls rise from the receptacle (radius, model units). */
const WHORL_BASE = [0.032, 0.019];
/** Outer tepals are a little narrower than inner ones. */
const WHORL_WIDTH = [0.82, 1];

/**
 * One lily tepal. `t` carries the tepal's own numbers: whorl, azimuth, open
 * amount, length, half-width, closed centerline and random variation.
 */
function writeTepal(pb, t, V, f, frame, mo, res) {
  const { nu, nv } = res;
  const R = bladeRows(nv);
  const e = t.open;
  // outer tepals open and roll back a touch further, so the inner ones always lie inside them
  const curl = f.curl * V.recurve * DEG * ((t.whorl ? 0.95 : 1.03) + (t.rnd[0] - 0.5) * 0.06);
  const ruff = f.ruffle * V.ruffle * t.halfMax * 0.34;
  const recOpen = smoothstep(0.3, 1, e);
  const lean = (t.rnd[1] - 0.5) * 2 * DEG, inner = t.whorl ? (V.innerLean ?? -4) * DEG : 0;
  const twist = (t.rnd[2] - 0.5) * 0.36;
  const side = (t.rnd[3] - 0.5) * 0.07 * t.length;
  const alphaC = (Math.PI / 3) * 1.12;
  for (let j = 0; j < nv; j++) {
    const v = j / (nv - 1);
    const b = rowOpen(v, e, 0.65);
    const rec = Math.pow(smoothstep(V.recurveFrom, 1, v), 1.25);
    const thOpen = knots(V.flare, v) * DEG + (lean + inner) * smoothstep(0, 0.4, v) + curl * rec * recOpen
      - (t.whorl ? 4 * DEG * smoothstep(0.35, 0.75, v) : 0);
    R.theta[j] = mix(t.closed.theta[j], thOpen, b);
    const wOpen = t.halfMax * widthAt(V.width, v);
    const wClosed = Math.max(t.closed.r[j], 0) * alphaC;
    R.half[j] = mix(wClosed, wOpen, b);
    R.cup[j] = mix(alphaC, knots(V.cup, v) * (0.85 + 0.3 * t.rnd[4]), b);
    R.twist[j] = twist * v * v * b;
    R.side[j] = side * v * v * b;
    // waves grow toward the tip and fade right at it, so the tip stays a point
    R.ruff[j] = ruff * b * smoothstep(0.12, 0.62, v) * (1 - smoothstep(0.86, 1, v));
    R.groove[j] = V.groove * (1 - smoothstep(0.05, 0.6, v)) * mix(0.35, 1, b) * (t.length / 0.56);
    // closed: the three seams overlap one way round; open: inner tepals lie over the outer
    R.imb[j] = 0.14 * (1 - b);
    R.lift[j] = (t.whorl ? 0.14 : -0.18) * b;
  }
  // in a crowded throat the inner tepals also overlap each other; they shingle
  // where the outer whorl stands far enough behind them to leave room
  fitRing(R, nv, t.length, t.r0, t.h0, TAU / 6, t.whorl ? V.innerPin ?? 0.2 : 0);
  writeBlade(pb, {
    nu, nv, length: t.length, r0: t.r0, h0: t.h0, phi: t.phi,
    ruffleFreq: V.ruffleFreq * (0.9 + 0.2 * t.rnd[5]), rufflePhase: [t.rnd[6] * TAU, t.rnd[7] * TAU],
    grooveWidth: 0.018 * (t.length / 0.56), flutterPow: 1.6, edgePack: 0.8,
  }, R, frame, mo);
}

/**
 * A lily bloom: six tepals in two whorls, six stamens and the pistil.
 * o: { frame, f, V, open, index, seed, sway, phase, anchor, res, size, roll }
 */
export function addLilyBloom(parts, o) {
  const { frame, f, V, index, res } = o;
  const e = clamp(o.open);
  const L = V.length * f.length * (o.size || 1);
  const rnd = (k) => hash1(o.seed * 131 + index * 17 + k, 7);
  const roll = o.roll ?? 0;
  const mo = attached(o.sway, o.phase, o.anchor);

  const [rOut, rIn] = V.whorlBase || WHORL_BASE;
  // folded into the bud each whorl closes exactly on the axis; the inner one,
  // shorter and leaning less, nests inside (tepals vary in length only as they open)
  const closed = [
    closedCenterline(res.tepal.nv, L, rOut * (L / 0.56), 11 * DEG, 0.3, 1.6),
    closedCenterline(res.tepal.nv, L * 0.94, rIn * (L / 0.56), 8.5 * DEG, 0.3, 1.6),
  ];

  for (let k = 0; k < 6; k++) {
    const whorl = k % 2; // outer, inner, outer… alternating around the bloom
    const tr = [0, 1, 2, 3, 4, 5, 6, 7].map((n) => rnd(20 + k * 8 + n));
    const t = {
      whorl, rnd: tr,
      phi: roll + (k * TAU) / 6 + (tr[0] - 0.5) * 6 * DEG,
      open: whorl ? clamp((e - 0.04) / 0.96) : e,
      length: L * (whorl ? 0.94 : 1) * (1 + (tr[1] - 0.5) * 0.06 * e),
      halfMax: V.half * f.width * (V.whorlWidth || WHORL_WIDTH)[whorl] * (L / V.length / f.length) * (0.96 + 0.08 * tr[2]),
      r0: (whorl ? rIn : rOut) * (L / 0.56), h0: whorl ? 0.006 * (L / 0.56) : 0,
      closed: closed[whorl],
    };
    const c = gridCounts(res.tepal.nu, res.tepal.nv);
    const pb = new PartBuilder({
      name: `b${index}.tepal${k}`, kind: 'petal', species: 'lily', pattern: 0, bloom: index, whorl,
      open: e, rand: tr[3], doubleSided: true,
    }, c.v, c.i);
    writeTepal(pb, t, V, f, frame, mo, res.tepal);
    parts.push(pb.finish());
  }
  addLilyCenter(parts, o, L, e, roll);
}

/** Stamens (filaments + anthers, merged per bloom) and the pistil. */
function addLilyCenter(parts, o, L, e, roll) {
  const { frame, f, V, index, res } = o;
  const rnd = (k) => hash1(o.seed * 131 + index * 17 + k, 11);
  const k = L / 0.56;
  const up = upAcross(frame);
  const S = V.stamen;
  // stamens lengthen and spread once the tepals have made room, and the
  // anthers, lying along their filaments in the bud, swing out crosswise last
  const open = smoothstep(0.3, 1, e), swing = smoothstep(0.45, 1, e);
  const Ls = S.length * L * mix(0.5, 1, smoothstep(0.05, 0.9, e));
  const phase = o.phase;

  if (f.stamens) {
    const fr = res.filament, ar = res.anther;
    const fc = ringCounts(fr.sides, fr.rings), ac = ringCounts(ar.sides, ar.rings);
    const fil = new PartBuilder({ name: `b${index}.filaments`, kind: 'filament', species: 'lily', bloom: index, open: e, rand: rnd(1) }, fc.v * 6, fc.i * 6);
    const ant = new PartBuilder({ name: `b${index}.anthers`, kind: 'anther', species: 'lily', bloom: index, open: e, rand: rnd(2) }, ac.v * 6, ac.i * 6);
    const pts = new Float64Array(fr.rings * 3), radii = new Float64Array(fr.rings);
    const apts = new Float64Array(ar.rings * 3), aradii = new Float64Array(ar.rings);
    for (let s = 0; s < 6; s++) {
      const phi = roll + (s * TAU) / 6 + (rnd(10 + s) - 0.5) * 16 * DEG + 8 * DEG;
      const cp = Math.cos(phi), sp = Math.sin(phi);
      const spread = mix(5 * DEG, S.spread * DEG * (0.85 + 0.3 * rnd(20 + s)), open);
      const len = Ls * (0.94 + 0.1 * rnd(30 + s));
      const rise = S.rise * len * open;
      const rad = Math.sin(spread) * len, ax = Math.cos(spread) * len;
      // base in the throat, out along the axis, then arcing out and lifting a little
      const p0 = [0.0145 * k * cp, 0.012 * k, 0.0145 * k * sp];
      const p1 = [p0[0] + rad * 0.08 * cp, ax * 0.38, p0[2] + rad * 0.08 * sp];
      const p2 = [rad * 0.62 * cp + up[0] * rise * 0.4, ax * 0.78, rad * 0.62 * sp + up[2] * rise * 0.4];
      const p3 = [rad * cp + up[0] * rise, ax + rise * 0.15, rad * sp + up[2] * rise];
      bezierPoints(p0, p1, p2, p3, fr.rings, pts);
      for (let j = 0; j < fr.rings; j++) {
        const v = j / (fr.rings - 1);
        radii[j] = mix(0.0042, 0.0032, v) * k * (j === fr.rings - 1 ? 0.6 : 1);
      }
      const fl = new Float64Array(fr.rings).map((_, j) => 0.15 * (j / (fr.rings - 1)));
      writeTube(fil, pts, radii, fr.sides, { frame, motion: { sway: o.sway, phase: phase + s, anchor: o.anchor, flutter: fl } });

      // versatile anther: a slim capsule balanced across the filament tip
      const n = pts.length / 3 - 1;
      let tx = pts[n * 3] - pts[n * 3 - 3], ty = pts[n * 3 + 1] - pts[n * 3 - 2], tz = pts[n * 3 + 2] - pts[n * 3 - 1];
      const tl = Math.hypot(tx, ty, tz) || 1;
      tx /= tl; ty /= tl; tz /= tl;
      // across: the tangential direction, swung by a random angle about the tip
      let bx = -sp, by = 0, bz = cp;
      const d = bx * tx + by * ty + bz * tz;
      bx -= tx * d; by -= ty * d; bz -= tz * d;
      const bl = Math.hypot(bx, by, bz) || 1;
      bx /= bl; by /= bl; bz /= bl;
      const cx2 = ty * bz - tz * by, cy2 = tz * bx - tx * bz, cz2 = tx * by - ty * bx;
      const sw = (rnd(40 + s) - 0.5) * 80 * DEG + (s % 2 ? 0.25 : -0.25);
      const ca = Math.cos(sw), sa = Math.sin(sw);
      // the anther's axis turns from along the filament (bud) to across it (open)
      let axx = mix(tx, bx * ca + cx2 * sa, swing), axy = mix(ty, by * ca + cy2 * sa, swing), axz = mix(tz, bz * ca + cz2 * sa, swing);
      const al = Math.hypot(axx, axy, axz) || 1;
      axx /= al; axy /= al; axz /= al;
      // bend away from the filament, perpendicular to the anther
      let qx = tx - axx * (tx * axx + ty * axy + tz * axz), qy = ty - axy * (tx * axx + ty * axy + tz * axz), qz = tz - axz * (tx * axx + ty * axy + tz * axz);
      const ql = Math.hypot(qx, qy, qz);
      if (ql < 0.2) { qx = bx; qy = by; qz = bz; } else { qx /= ql; qy /= ql; qz /= ql; }
      const La = 0.1 * k * mix(0.8, 1, open), Ra = 0.0092 * k;
      const off = Ra * 0.75 + (1 - swing) * La * 0.46, shift = (rnd(50 + s) - 0.5) * 0.3 * La * swing;
      const ox = p3[0] + tx * off, oy = p3[1] + ty * off, oz = p3[2] + tz * off;
      for (let j = 0; j < ar.rings; j++) {
        // rings gather toward the ends, which round off bluntly
        const t = 0.5 - 0.5 * Math.cos((Math.PI * j) / (ar.rings - 1));
        const a = (t - 0.5) * La + shift;
        const bend = (1 - 4 * (t - 0.5) * (t - 0.5)) * Ra * 0.5 * swing;
        apts[j * 3] = ox + axx * a + qx * bend;
        apts[j * 3 + 1] = oy + axy * a + qy * bend;
        apts[j * 3 + 2] = oz + axz * a + qz * bend;
        aradii[j] = Ra * Math.pow(Math.sin(Math.PI * t), 0.4);
      }
      writeTube(ant, apts, aradii, ar.sides, { frame, normal0: [qx, qy, qz], motion: { sway: o.sway, phase: phase + s, anchor: o.anchor, flutter: 0.16 } });
    }
    parts.push(fil.finish(), ant.finish());
  }

  // pistil: ovary swelling into the style, ending in a three-lobed stigma
  const pr = res.pistil;
  const pc = ringCounts(pr.sides, pr.rings);
  const pis = new PartBuilder({ name: `b${index}.pistil`, kind: 'pistil', species: 'lily', bloom: index, open: e, rand: rnd(3) }, pc.v, pc.i);
  const Lp = S.length * 1.06 * L * mix(0.74, 1, open);
  const rise = S.rise * 1.3 * Lp * open;
  const knob = 6;
  const styleRings = pr.rings - knob;
  const lean = 4 * DEG * open, lp = roll + rnd(4) * TAU;
  const q0 = [0, 0, 0], q1 = [0, Lp * 0.35, 0];
  const q2 = [up[0] * rise * 0.4 + Math.cos(lp) * lean * Lp * 0.5, Lp * 0.75, up[2] * rise * 0.4 + Math.sin(lp) * lean * Lp * 0.5];
  const q3 = [up[0] * rise + Math.cos(lp) * lean * Lp, Lp + rise * 0.1, up[2] * rise + Math.sin(lp) * lean * Lp];
  const style = bezierPoints(q0, q1, q2, q3, styleRings);
  const pts = new Float64Array(pr.rings * 3), radii = new Float64Array(pr.rings);
  pts.set(style);
  const n = styleRings - 1;
  let tx = style[n * 3] - style[n * 3 - 3], ty = style[n * 3 + 1] - style[n * 3 - 2], tz = style[n * 3 + 2] - style[n * 3 - 1];
  const tl = Math.hypot(tx, ty, tz) || 1;
  tx /= tl; ty /= tl; tz /= tl;
  for (let j = 0; j < styleRings; j++) {
    const v = j / (styleRings - 1);
    radii[j] = (mix(0.0098, 0.0074, smoothstep(0, 0.2, v)) + 0.0016 * smoothstep(0.75, 1, v)) * k;
  }
  // the stigma: a rounded cap (half an ellipse) swelling out of the style tip
  for (let j = 0; j < knob; j++) {
    const th = (j / (knob - 1)) * (Math.PI / 2);
    const kd = 0.006 + 0.013 * Math.sin(th), m = (styleRings + j) * 3;
    pts[m] = style[n * 3] + tx * kd * k; pts[m + 1] = style[n * 3 + 1] + ty * kd * k; pts[m + 2] = style[n * 3 + 2] + tz * kd * k;
    radii[styleRings + j] = 0.0175 * Math.cos(th) * k;
  }
  const lobePhase = rnd(5) * TAU;
  writeTube(pis, pts, radii, pr.sides, {
    frame,
    // three soft lobes, easing in at the style tip
    lobe: (j, a) => (j >= styleRings - 1 ? 1 + (j === styleRings - 1 ? 0.09 : 0.22) * Math.cos(3 * a + lobePhase) : 1),
    motion: { sway: o.sway, phase, anchor: o.anchor, flutter: new Float64Array(pr.rings).map((_, j) => 0.1 * (j / (pr.rings - 1))) },
  });
  parts.push(pis.finish());
}

/**
 * A lily bud: three outer tepals closed into a club, with three shallow seams
 * (the inner whorl would be hidden inside). `swell` fattens it a little.
 */
export function addLilyBud(parts, o) {
  const { frame, f, V, index, res } = o;
  const L = V.length * f.length * (o.size || 0.7);
  const rnd = (k) => hash1(o.seed * 197 + index * 23 + k, 13);
  const mo = attached(o.sway, o.phase, o.anchor);
  const swell = o.swell ?? 0;
  const closed = closedCenterline(res.bud.nv, L, 0.022 * (L / 0.4), (10 + 3 * swell) * DEG, 0.32, 1.7);
  for (let k = 0; k < 3; k++) {
    const tr = [0, 1, 2, 3, 4, 5, 6, 7].map((n) => rnd(k * 8 + n));
    const t = {
      whorl: 0, rnd: tr, phi: (o.roll ?? 0) + (k * TAU) / 3,
      open: 0, length: L, halfMax: V.half * f.width, r0: 0.022 * (L / 0.4), h0: 0, closed,
    };
    const c = gridCounts(res.bud.nu, res.bud.nv);
    const pb = new PartBuilder({
      name: `b${index}.tepal${k}`, kind: 'petal', species: 'lily', pattern: 0, bloom: index, whorl: 0,
      open: 0, rand: tr[3], doubleSided: true,
    }, c.v, c.i);
    writeTepal(pb, t, V, f, frame, mo, res.bud);
    parts.push(pb.finish());
  }
}

/**
 * A narrow lanceolate lily leaf, sessile on the stem and arching out.
 * o: { frame (origin on the stem axis, +y along the stem), phi, length, half,
 *      stemRadius, rand, sway, phase, anchor, res, name }
 */
export function addLilyLeaf(parts, o) {
  const { nu, nv } = o.res.leaf;
  const c = gridCounts(nu, nv);
  const pb = new PartBuilder({ name: o.name, kind: 'leaf', species: 'lily', pattern: 0, rand: o.rand, doubleSided: true }, c.v, c.i);
  const R = bladeRows(nv);
  const r = (k) => hash1(Math.floor(o.rand * 1e6) + k, 3);
  const lean = (22 + 16 * r(1)) * DEG, arch = (55 + 45 * r(2) + 30 * (o.droop || 0)) * DEG;
  const twist = (r(3) - 0.5) * 0.9, side = (r(4) - 0.5) * 0.12 * o.length;
  const P = LEAF_WIDTH;
  for (let j = 0; j < nv; j++) {
    const v = j / (nv - 1);
    R.theta[j] = lean + arch * Math.pow(v, 1.6);
    R.half[j] = o.half * widthAt(P, v);
    R.cup[j] = mix(0.55, 0.12, v) * (0.8 + 0.4 * r(5));
    R.twist[j] = twist * v;
    R.side[j] = side * v * v;
    R.groove[j] = 0.004 * (1 - v);
    R.imb[j] = 0;
  }
  writeBlade(pb, {
    nu, nv, length: o.length, r0: o.stemRadius * 0.7, h0: 0, phi: o.phi,
    grooveWidth: 0.008, flutterPow: 1.8,
  }, R, o.frame, attached(o.sway, o.phase, o.anchor));
  parts.push(pb.finish());
}
const LEAF_WIDTH = profile(0.36, 0.5, 1.25, 0.15);

// ── lotus ───────────────────────────────────────────────────────────────────
/** Petal counts per whorl (outer → inner), 16–22 in all, from the seed. */
function lotusWhorls(seed, index) {
  const r = hash1(seed * 71 + index * 5, 19);
  return [[5, 5, 5, 4], [6, 5, 5, 4], [5, 5, 4, 4], [6, 6, 5, 5], [6, 5, 4, 3]][Math.floor(r * 5)];
}

function writeLotusPetal(pb, t, form, f, frame, mo, res) {
  const { nu, nv } = res;
  const R = bladeRows(nv);
  const e = t.open;
  const curl = f.curl * 80 * DEG;
  const ruff = f.ruffle * t.halfMax * 0.075;
  const alphaC = (Math.PI / t.count) * 1.32;
  const twist = (t.rnd[2] - 0.5) * 0.3;
  const side = (t.rnd[3] - 0.5) * 0.06 * t.length;
  const lean = t.theta + (t.rnd[1] - 0.5) * 7 * DEG;
  for (let j = 0; j < nv; j++) {
    const v = t.rowV[j];
    const b = rowOpen(v, e, 0.45);
    // out from the receptacle, then up and in like a spoon; curl rolls the tip back
    let thOpen = lean + form.base * DEG * Math.pow(1 - v, 1.6) - form.incurve * DEG * (1 - 0.22 * t.whorl) * v * v
      + curl * Math.pow(smoothstep(0.45, 1, v), 1.4);
    // near the base every petal leans out far enough to clear the pod and stamens
    thOpen = smax(thOpen, clearance(t.whorl, v), 0.12);
    R.theta[j] = mix(t.closed.theta[j], thOpen, b);
    const wOpen = t.halfMax * widthAt(LOTUS_PETAL.width, v);
    const wClosed = Math.max(t.closed.r[j], 0) * alphaC;
    R.half[j] = mix(Math.min(wClosed, wOpen * 1.15), wOpen, b);
    R.cup[j] = mix(alphaC, knots(form.cup, v) * (0.9 + 0.2 * t.rnd[4]), b);
    R.twist[j] = twist * v * b;
    R.side[j] = side * v * v * b;
    R.ruff[j] = ruff * b * smoothstep(0.3, 0.8, v) * (1 - smoothstep(0.88, 1, v));
    R.groove[j] = 0.004 * (1 - smoothstep(0.1, 0.8, v));
    R.imb[j] = mix(0.2, 0.45 - 0.07 * t.whorl, b);
  }
  fitRing(R, nv, t.length, t.r0, t.h0, 0, 0, t.rowV);
  writeBlade(pb, {
    nu, nv, length: t.length, r0: t.r0, h0: t.h0, phi: t.phi, rowV: t.rowV, edgePack: 0.8,
    ruffleFreq: 2.2 + t.rnd[5], rufflePhase: [t.rnd[6] * TAU, t.rnd[7] * TAU], grooveWidth: 0.02, flutterPow: 1.5,
  }, R, frame, mo);
}

/**
 * A lotus bloom: broad spoon petals in four whorls offset like a pine cone,
 * around the seed pod and its ring of stamens. Buds use the two outer whorls.
 * o: { frame, f, form, open, index, seed, sway, phase, anchor, res, size, bud }
 */
export function addLotusBloom(parts, o) {
  const { frame, f, form, index, res } = o;
  const e = clamp(o.open);
  const size = o.size || 1;
  const L = LOTUS_PETAL.length * f.length * size;
  const rnd = (k) => hash1(o.seed * 113 + index * 29 + k, 17);
  const mo = attached(o.sway, o.phase, o.anchor);
  const counts = lotusWhorls(o.seed, index);
  const whorls = o.bud ? 2 : 4;
  const pr = o.bud ? res.bud : res.petal;
  const k = L / LOTUS_PETAL.length;
  const golden = Math.PI * (3 - Math.sqrt(5));
  // rows gather toward the broad, rounded tips, so their outline stays a curve
  const rowV = bladeRowV(pr.nv, 1.35);
  let p = 0;
  for (let w = 0; w < whorls; w++) {
    const n = counts[w];
    const Lw = L * LOTUS_WHORL.length[w];
    // petals rise from a receptacle below the pod, inner whorls higher up, all outside the stamens
    const r0 = (0.088 - 0.006 * w) * k, h0 = 0.014 * w * k;
    const ew = o.bud ? 0 : clamp((e - LOTUS_WHORL.open[w]) / (1 - LOTUS_WHORL.open[3]));
    // folded in the bud, inner whorls are shorter still, so each nests inside
    // the one before; petals reach full and varied length as they open
    const Lc = Lw * (1 - 0.07 * w);
    const closed = closedCenterline(pr.nv, Lc, r0, (36 - 2 * w) * DEG, 0.0, 0.85, rowV);
    for (let i = 0; i < n; i++) {
      const tr = [0, 1, 2, 3, 4, 5, 6, 7].map((m) => rnd(40 + p * 8 + m));
      const t = {
        rnd: tr, count: n, whorl: w, open: ew,
        phi: (o.roll ?? 0) + (i * TAU) / n + w * golden + (tr[0] - 0.5) * 9 * DEG,
        theta: form.theta[w] * DEG,
        length: mix(Lc, Lw * (0.95 + 0.1 * tr[1]), ew),
        halfMax: LOTUS_PETAL.half * f.width * size * LOTUS_WHORL.half[w] * (0.94 + 0.12 * tr[2]),
        r0, h0, closed, rowV,
      };
      const c = gridCounts(pr.nu, pr.nv);
      const pb = new PartBuilder({
        name: `b${index}.petal${p}`, kind: 'petal', species: 'lotus', pattern: 1, bloom: index, whorl: w,
        open: o.bud ? 0 : e, rand: tr[3], doubleSided: true,
      }, c.v, c.i);
      writeLotusPetal(pb, t, form, f, frame, mo, pr);
      parts.push(pb.finish());
      p++;
    }
  }
  if (!o.bud) addLotusCenter(parts, o, k, e);
}

/** The seed pod (flat-topped inverted cone with seed dimples) and stamens. */
function addLotusCenter(parts, o, k, e) {
  const { frame, f, index, res } = o;
  const rnd = (n) => hash1(o.seed * 113 + index * 29 + n, 23);
  const grow = mix(0.5, 1, smoothstep(0.0, 0.8, e)) * k;
  const R = res.pod;
  // profile, bottom up: the receptacle cup the petals rise from (full size from
  // the start), then the pod (growing as the bloom opens): narrow foot widening
  // to a rounded rim, and the flat top in to the center
  const RECEPTACLE = [[0, -0.034], [0.03, -0.032], [0.062, -0.019], [0.082, -0.004], [0.07, 0.007]];
  const nb = RECEPTACLE.length, nv = nb + R.side + R.top;
  const r = new Float64Array(nv), h = new Float64Array(nv);
  RECEPTACLE.forEach(([rr, hh], j) => { r[j] = rr * k; h[j] = hh * k; });
  const rb = 0.034, rt = 0.08, hb = 0.02, ht = 0.112, rim = 0.011;
  for (let j = 0; j < R.side; j++) {
    const t = j / (R.side - 1);
    r[nb + j] = (mix(rb, rt, Math.pow(t, 0.85)) - (t > 0.8 ? rim * 0.5 * Math.pow((t - 0.8) / 0.2, 2) : 0)) * grow;
    h[nb + j] = mix(hb, ht - rim * 0.4, t) * grow;
  }
  for (let j = 0; j < R.top; j++) {
    const t = (j + 1) / R.top;
    r[nb + R.side + j] = (rt - rim * 0.5) * (1 - t) * grow;
    // rounded rim, then a nearly flat, very slightly domed top
    h[nb + R.side + j] = (ht - rim * 0.4 * Math.pow(1 - smoothstep(0, 0.25, t), 2) + 0.004 * smoothstep(0.2, 1, t)) * grow;
  }

  // seeds: one in the middle and two rings, each a dimple holding a small dome
  const seeds = [];
  const ring1 = 5 + Math.floor(rnd(1) * 3), ring2 = 10 + Math.floor(rnd(2) * 3);
  seeds.push([0, 0]);
  const o1 = rnd(3) * TAU, o2 = rnd(4) * TAU;
  for (let i = 0; i < ring1; i++) { const a = o1 + (i * TAU) / ring1; seeds.push([Math.cos(a) * 0.029, Math.sin(a) * 0.029]); }
  for (let i = 0; i < ring2; i++) { const a = o2 + (i * TAU) / ring2; seeds.push([Math.cos(a) * 0.055, Math.sin(a) * 0.055]); }
  for (const s of seeds) { s[0] *= grow; s[1] *= grow; }
  const sh = 0.0105 * grow, dome = 0.0064 * grow, depth = 0.0055 * grow;
  const topStart = nb + R.side;
  const bump = (x, z, j) => {
    if (j < topStart) return 0;
    let d = 0;
    for (let i = 0; i < seeds.length; i++) {
      const dx = x - seeds[i][0], dz = z + seeds[i][1];
      const q = (dx * dx + dz * dz) / (sh * sh);
      if (q < 2.5) d += -depth * Math.exp(-q * 1.6) + depth * 0.75 * Math.exp(-(dx * dx + dz * dz) / (dome * dome) * 1.8);
    }
    return d;
  };
  const pc = ringCounts(R.sides, nv);
  const pod = new PartBuilder({ name: `b${index}.pod`, kind: 'pod', species: 'lotus', bloom: index, open: e, rand: rnd(5) }, pc.v, pc.i);
  const first = writeLathe(pod, r, h, nv, R.sides, { frame, bump, motion: { sway: o.sway, phase: o.phase, anchor: o.anchor, flutter: 0 } });
  // the shader darkens the hollow around each seed: mark how deep in it each point lies
  const nu = R.sides + 1, shape = pod.part.shape;
  for (let j = topStart; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const a = (TAU * (i % R.sides)) / R.sides, x = r[j] * Math.cos(a), z = -r[j] * Math.sin(a);
      let hollow = 0;
      for (const [sx, sz] of seeds) {
        const d2 = (x - sx) * (x - sx) + (z + sz) * (z + sz);
        if (d2 < 2.5 * sh * sh) hollow += Math.exp((-d2 / (sh * sh)) * 1.6) - 1.2 * Math.exp((-d2 / (dome * dome)) * 1.8);
      }
      shape[(first + j * nu + i) * 4 + 3] = clamp(hollow * 2);
    }
  }
  parts.push(pod.finish());

  if (!f.stamens) return;
  // stamens: short pale filaments carrying long yellow anthers, in a ring
  const S = res.lotusStamens;
  const fc = ringCounts(S.sides, S.rings);
  const fil = new PartBuilder({ name: `b${index}.filaments`, kind: 'filament', species: 'lotus', bloom: index, open: e, rand: rnd(6) }, fc.v * S.count, fc.i * S.count);
  const ant = new PartBuilder({ name: `b${index}.anthers`, kind: 'anther', species: 'lotus', bloom: index, open: e, rand: rnd(7) }, fc.v * S.count, fc.i * S.count);
  const spread = mix(0.25, 1, smoothstep(0.1, 0.9, e));
  const fp = new Float64Array(S.rings * 3), fr = new Float64Array(S.rings);
  const ap = new Float64Array(S.rings * 3), ar = new Float64Array(S.rings);
  for (let i = 0; i < S.count; i++) {
    const a = (i * TAU) / S.count + (rnd(100 + i) - 0.5) * 0.06;
    const ca = Math.cos(a), sa = Math.sin(a);
    const ring = i % 3; // three loose rows
    const len = (0.07 + 0.034 * rnd(300 + i) + 0.008 * ring) * grow * mix(0.85, 1, spread);
    // leaning out between the pod (≈30°) and the petal bases (≥40°), tips lifting
    const a0 = (mix(31, 35, spread) + 1.5 * ring) * DEG;
    const lean = (mix(28, 31, spread) + 2 * ring + (rnd(200 + i) - 0.5) * 8) * DEG;
    const b0 = (0.043 + 0.003 * ring) * grow, hb0 = (0.018 + 0.003 * ring) * grow;
    // a gentle arc out from the receptacle, the tip lifting a little
    const p0 = [b0 * ca, hb0, b0 * sa];
    const s0 = Math.sin(a0), c0 = Math.cos(a0), s1 = Math.sin(lean), c1 = Math.cos(lean);
    const p1 = [p0[0] + ca * s0 * len * 0.4, hb0 + c0 * len * 0.4, p0[2] + sa * s0 * len * 0.4];
    const rr = (s0 * 0.45 + s1 * 0.55) * len, hh = (c0 * 0.45 + c1 * 0.55) * len;
    const p3 = [p0[0] + ca * rr, hb0 + hh, p0[2] + sa * rr];
    // each one curls a little to the side, so the ring reads as a soft fringe
    const curl = (rnd(400 + i) - 0.5) * 0.5 * len;
    const p2 = [p3[0] - ca * s1 * len * 0.3 - sa * curl, p3[1] - c1 * len * 0.3, p3[2] - sa * s1 * len * 0.3 + ca * curl];
    const all = bezierPoints(p0, p1, p2, p3, S.rings * 2 - 1);
    // the first half is the filament, the second the anther (sharing a ring)
    for (let j = 0; j < S.rings; j++) {
      fp[j * 3] = all[j * 3]; fp[j * 3 + 1] = all[j * 3 + 1]; fp[j * 3 + 2] = all[j * 3 + 2];
      const q = (S.rings - 1 + j) * 3;
      ap[j * 3] = all[q]; ap[j * 3 + 1] = all[q + 1]; ap[j * 3 + 2] = all[q + 2];
      fr[j] = 0.0024 * k;
      const t = j / (S.rings - 1);
      ar[j] = (j === S.rings - 1 ? 0 : 0.0027 * Math.pow(Math.sin(Math.PI * (0.12 + 0.88 * t)), 0.4)) * k;
    }
    fr[0] = 0.003 * k;
    const mo = { sway: o.sway, phase: o.phase + i * 0.37, anchor: o.anchor, flutter: 0.12 };
    writeTube(fil, fp, fr, S.sides, { frame, motion: mo });
    writeTube(ant, ap, ar, S.sides, { frame, motion: { ...mo, flutter: 0.15 } });
  }
  parts.push(fil.finish(), ant.finish());
}

/**
 * A round, peltate lotus leaf: a shallow bowl with a soft wavy rim, its stalk
 * joining the center from below. Polar uv: u = angle/π, v = radius.
 * o: { frame (origin at the leaf center, +y = up through the leaf), radius,
 *      rand, sway, phase, anchor, res, name }
 */
export function addLotusLeaf(parts, o) {
  const { nu, nv } = o.res.disc;
  const c = gridCounts(nu, nv);
  const pb = new PartBuilder({ name: o.name, kind: 'leaf', species: 'lotus', pattern: 2, rand: o.rand, doubleSided: true }, c.v, c.i);
  const R = o.radius;
  const r = (k) => hash1(Math.floor(o.rand * 1e6) + k, 29);
  const p = [0, 1, 2, 3, 4, 5].map((k) => r(k) * TAU);
  const w1 = 5 + Math.floor(r(6) * 3), w2 = 11 + Math.floor(r(7) * 4);
  const cupK = 0.15 + 0.06 * r(8), droop = 0.06 + 0.05 * r(9);
  const point = (u, v, out) => {
    const a = u * Math.PI;
    const rimR = R * (1 + 0.03 * Math.sin(3 * a + p[0]) + 0.018 * Math.sin(5 * a + p[1]));
    const rho = v * rimR;
    // bowl rising from the navel, rolling down a little at the rim, with waves
    let y = R * (cupK * Math.pow(v, 1.7) - droop * Math.pow(v, 5));
    y += R * Math.pow(v, 2.6) * (0.045 * Math.sin(w1 * a + p[2]) + 0.022 * Math.sin(w2 * a + p[3]) + 0.012 * Math.sin(23 * a + p[4]));
    y -= R * 0.012 * Math.exp(-v * v * 400);
    out[0] = rho * Math.cos(a);
    out[1] = y;
    out[2] = rho * Math.sin(a);
    out[3] = Math.PI * rho;
  };
  writeDisc(pb, nu, nv, point, { frame: o.frame, length: R, motion: attached(o.sway, o.phase, o.anchor), flutterPow: 1.6 });
  parts.push(pb.finish());
}

