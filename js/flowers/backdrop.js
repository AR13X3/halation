// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 AR13X3 — Halation (https://github.com/AR13X3/halation)
// Backdrop styles: their order (the renderer's style index), the shapes the
// backdrop shader draws, and the same shapes in plain JS, so the interface can
// tell what color sits behind a panel or the message card, and preview a
// library entry in CSS. No DOM here.
//
// Shapes are measured from the flower's frame centre on screen, in frame
// radii (half the shorter side of the image at zoom 1, y up), so they keep
// their place around the flower at any zoom, window or export size.

import { clamp, hexToRgb, rgbToHex, rad } from './math.js';

// Fixed order: the index is what the shader receives.
export const BACKDROP_STYLES = [
  { value: 'gradient', label: 'Gradient', icon: 'bdGradient' },
  { value: 'glow', label: 'Glow', icon: 'bdGlow' },
  { value: 'solid', label: 'Solid', icon: 'bdSolid' },
  { value: 'spotlight', label: 'Spotlight', icon: 'bdSpotlight' },
  { value: 'bokeh', label: 'Bokeh', icon: 'bdBokeh' },
  { value: 'horizon', label: 'Horizon', icon: 'bdHorizon' },
];

export const styleIndex = (value) => Math.max(0, BACKDROP_STYLES.findIndex((s) => s.value === value));

/** Shape constants, shared with the shader (frame radii unless noted). */
export const SHAPE = Object.freeze({
  glowRadius: 1.3,      // the glow's reach at Size 1
  glowFalloff: 1.6,     // exp(−falloff · r²): soft like light, never a hard ring
  spotRadius: 1.06,     // the pool's half-width at Size 1
  spotStretch: 1.22,    // taller than wide, like a lamp aimed down at a wall
  spotShift: 0.24,      // toward the key light
  spotEdge: 0.36,       // where the pool's edge starts to fall off (share of its radius)
  spotSpill: 0.16,      // the faint wide spill around the pool
  offset: 1.0,          // Center X / Y (and Horizon Height) at ±1
  horizonY: -0.45,      // the horizon a little below the flower's centre
  horizonWidth: 0.5,    // the glow's scale at Width 1
  horizonUp: 2.8,       // the sky clears this many widths above the horizon…
  horizonFade: 2.6,     // …fading from it like light (exp), brightest at the line
  horizonDown: 1.0,     // the ground settles sooner
});

/** The keys a library entry may set (the rest of the scene is left alone). */
export const BACKDROP_KEYS = ['backdrop', 'bgTop', 'bgBottom', 'bgAccent', 'bgAngle', 'glowSize', 'glowX', 'glowY', 'bokehAmount', 'bokehSize'];

// Which of those keys change what a style looks like.
const USES = {
  gradient: ['bgTop', 'bgBottom', 'bgAngle'],
  glow: ['bgTop', 'bgBottom', 'glowSize', 'glowX', 'glowY'],
  solid: ['bgTop'],
  spotlight: ['bgTop', 'bgBottom', 'glowSize', 'glowX', 'glowY'],
  bokeh: ['bgTop', 'bgBottom', 'bgAccent', 'bgAngle', 'bokehAmount', 'bokehSize'],
  horizon: ['bgTop', 'bgBottom', 'bgAccent', 'glowSize', 'glowY'],
};
export const usesKey = (style, key) => (USES[style] || USES.gradient).includes(key);

const num = (v, d) => (Number.isFinite(+v) && v !== null && v !== '' ? +v : d);
const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const color = (hex, fb) => hexToRgb(/^#[0-9a-f]{6}$/i.test(hex || '') ? hex : fb);

/**
 * Where the gradient is at (x, y) (0..1, y up) on a W × H frame: 0 at the
 * bottom color, 1 at the top. The gradient line spans the frame corner to
 * corner at any angle, as in CSS; at 0° it is simply y.
 */
export function gradientT(x, y, W, H, angleDeg) {
  if (!angleDeg) return y;
  const a = rad(angleDeg), dx = Math.sin(a), dy = Math.cos(a);
  return 0.5 + ((x - 0.5) * W * dx + (y - 0.5) * H * dy) / (Math.abs(W * dx) + Math.abs(H * dy));
}

/** How much of the top (glow / pool) color shows, from frame-radius coords q. */
export function glowAmount(q, size, offX, offY) {
  const dx = q[0] - offX * SHAPE.offset, dy = q[1] - offY * SHAPE.offset;
  const r = Math.hypot(dx, dy) / (SHAPE.glowRadius * size);
  return Math.exp(-SHAPE.glowFalloff * r * r);
}

export function spotAmount(q, size, offX, offY, lightDeg) {
  const la = rad(lightDeg);
  const dx = q[0] - offX * SHAPE.offset - Math.cos(la) * SHAPE.spotShift;
  const dy = (q[1] - offY * SHAPE.offset - Math.sin(la) * SHAPE.spotShift) / SHAPE.spotStretch;
  const r = Math.hypot(dx, dy) / (SHAPE.spotRadius * size);
  const pool = 1 - smooth(SHAPE.spotEdge, 1, r);
  return pool + (1 - pool) * SHAPE.spotSpill * Math.exp(-0.7 * r * r);
}

/** Horizon: the color at height qy (frame radii): sky, the glow along the horizon, below. */
export function horizonColor(qy, size, offY, sky, band, below) {
  const t = (qy - (SHAPE.horizonY + offY * SHAPE.offset)) / (SHAPE.horizonWidth * size);
  if (t < 0) return mix3(band, below, smooth(0, 1, -t / SHAPE.horizonDown));
  const k = SHAPE.horizonFade, x = Math.min(t / SHAPE.horizonUp, 1);
  return mix3(band, sky, 1 - (Math.exp(-k * x) - Math.exp(-k)) / (1 - Math.exp(-k)));
}

/**
 * The backdrop's own color (sRGB 0..1) at (x, y) of the frame, x and y in
 * 0..1 with y down, as the renderer draws it before shadow, vignette, grain
 * and bokeh lights (bokeh shows its base gradient).
 * center: the flower's frame centre (same units). aspect: width / height.
 * radius: the frame radius as a share of the shorter side (zoom / 2).
 */
export function backdropColorAt(scene, x, y, center = [0.5, 0.5], { aspect = 1, radius = 0.5 } = {}) {
  const sc = scene || {};
  const top = color(sc.bgTop, '#efe9ee'), bottom = color(sc.bgBottom, '#dacfd8'), accent = color(sc.bgAccent, '#fff4e0');
  const W = aspect >= 1 ? aspect : 1, H = aspect >= 1 ? 1 : 1 / aspect;   // shorter side = 1
  const q = [((x - center[0]) * W) / radius, ((center[1] - y) * H) / radius];
  const size = Math.max(0.05, num(sc.glowSize, 1)), gx = num(sc.glowX, 0), gy = num(sc.glowY, 0);
  switch (sc.backdrop) {
    case 'solid': return top;
    case 'glow': return mix3(bottom, top, glowAmount(q, size, gx, gy));
    case 'spotlight': return mix3(bottom, top, spotAmount(q, size, gx, gy, num(sc.lightAngle, 135)));
    case 'horizon': return horizonColor(q[1], size, gy, top, accent, bottom);
    default: return mix3(bottom, top, clamp(gradientT(x, 1 - y, W, H, num(sc.bgAngle, 0))));
  }
}

/**
 * A middle tone of the backdrop (sRGB 0..1): what the flower's surroundings
 * reflect. The gradient's is its midpoint, as before.
 */
export function backdropTone(scene) {
  const sc = scene || {};
  const top = color(sc.bgTop, '#efedf1'), bottom = color(sc.bgBottom, '#dcd8de'), accent = color(sc.bgAccent, '#fff4e0');
  switch (sc.backdrop) {
    case 'solid': return top;
    // most of the frame is wall; the light sits behind the flower
    case 'glow': return mix3(bottom, top, 0.4);
    case 'spotlight': return mix3(bottom, top, 0.3);
    case 'horizon': return mix3(mix3(top, bottom, 0.5), accent, 0.3);
    case 'bokeh': return mix3(mix3(top, bottom, 0.5), accent, 0.12);
    default: return mix3(top, bottom, 0.5);
  }
}

const lum = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/**
 * Relative brightness (0..1, of the sRGB values) of the backdrop around the
 * edges of the frame, where the panels sit. Points come in mirrored pairs, so
 * a straight gradient gives the mean of its two colors.
 */
export function backdropLuminance(scene, center, opts) {
  const P = [0.12, 0.5, 0.88];
  let sum = 0, n = 0;
  for (const x of P) for (const y of P) {
    if (x === 0.5 && y === 0.5) continue;   // the flower is there, not a panel
    sum += lum(backdropColorAt(scene, x, y, center, opts));
    n++;
  }
  return sum / n;
}

/** '#rrggbb' of an sRGB 0..1 triple. */
export const toHex = (rgb) => rgbToHex(rgb.map((c) => clamp(c)));

// ── CSS previews ────────────────────────────────────────────────────────────
// For library tiles and starter placeholders: each style drawn with CSS
// gradients on a small square (the flower's centre in the middle).
const css = (rgb) => toHex(rgb);
const hexOr = (v, fb) => (/^#[0-9a-f]{6}$/i.test(v || '') ? v : fb);

/** A CSS background image (gradients only) previewing a scene or a library entry. */
export function backdropCss(entry) {
  const e = entry || {};
  const top = hexOr(e.bgTop, '#efe9ee'), bottom = hexOr(e.bgBottom, '#dacfd8'), accent = hexOr(e.bgAccent, '#fff4e0');
  const size = Math.max(0.2, num(e.glowSize, 1)), gx = num(e.glowX, 0), gy = num(e.glowY, 0);
  // A tile shows three frame radii across; U is one radius in % of the tile.
  // Radial stops are placed along an ellipse as wide as the shape itself.
  const U = 100 / 3;
  const at = (ox, oy) => `${(50 + ox * U).toFixed(1)}% ${(50 - oy * U).toFixed(1)}%`;
  const T = hexToRgb(top), B = hexToRgb(bottom);
  switch (e.backdrop) {
    case 'solid': return `linear-gradient(${top}, ${top})`;
    case 'glow': {
      const R = SHAPE.glowRadius * size * U;
      const stops = [0, 0.3, 0.55, 0.8, 1.1, 1.6, 2.2].map((r) => `${css(mix3(B, T, Math.exp(-SHAPE.glowFalloff * r * r)))} ${(r * 100).toFixed(0)}%`);
      return `radial-gradient(${R.toFixed(1)}% ${R.toFixed(1)}% at ${at(gx * SHAPE.offset, gy * SHAPE.offset)}, ${stops.join(', ')})`;
    }
    case 'spotlight': {
      const la = rad(num(e.lightAngle, 135));
      const cx = gx * SHAPE.offset + Math.cos(la) * SHAPE.spotShift, cy = gy * SHAPE.offset + Math.sin(la) * SHAPE.spotShift;
      const rx = SHAPE.spotRadius * size * U, ry = rx * SHAPE.spotStretch;
      const pool = (r) => { const p = 1 - smooth(SHAPE.spotEdge, 1, r); return p + (1 - p) * SHAPE.spotSpill * Math.exp(-0.7 * r * r); };
      const stops = [0, SHAPE.spotEdge, 0.75, 1, 1.6, 2.6].map((r) => `${css(mix3(B, T, pool(r)))} ${(r * 100).toFixed(0)}%`);
      return `radial-gradient(${rx.toFixed(1)}% ${ry.toFixed(1)}% at ${at(cx, cy)}, ${stops.join(', ')})`;
    }
    case 'horizon': {
      // y in the tile (0 top … 100 bottom) of the band centre, sky and ground ends
      const c = 50 - (SHAPE.horizonY + gy * SHAPE.offset) * U, w = SHAPE.horizonWidth * size * U;
      const A = hexToRgb(accent);
      const stops = [-1, -0.5, 0, 0.6, 1.4, 2.8].map((t) => {
        const qy = SHAPE.horizonY + gy * SHAPE.offset + t * SHAPE.horizonWidth * size;
        return `${css(horizonColor(qy, size, gy, T, A, B))} ${(c - t * w).toFixed(1)}%`;
      });
      return `linear-gradient(${stops.reverse().join(', ')})`;
    }
    case 'bokeh': {
      const angle = num(e.bgAngle, 0);
      const base = `linear-gradient(${angle}deg, ${bottom}, ${top})`;
      const k = num(e.bokehSize, 0.5), amt = num(e.bokehAmount, 0.5);
      const lights = [[22, 30, 1], [70, 22, 0.7], [58, 64, 1.2], [30, 74, 0.8], [84, 58, 0.9], [44, 40, 0.6]]
        .slice(0, 3 + Math.round(amt * 3))
        .map(([x, y, s]) => {
          const r = (6 + 9 * k) * s;
          return `radial-gradient(circle at ${x}% ${y}%, ${accent}cc 0, ${accent}99 ${(r * 0.8).toFixed(1)}%, transparent ${r.toFixed(1)}%)`;
        });
      return [...lights, base].join(', ');
    }
    default: {
      const angle = num(e.bgAngle, 0);
      return angle ? `linear-gradient(${angle}deg, ${bottom}, ${top})` : `linear-gradient(${top}, ${bottom})`;
    }
  }
}
