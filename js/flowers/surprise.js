// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 AR13X3 — Halation (https://github.com/AR13X3/halation)
// Surprise me for Flowers: a new design built from parts that work together.
// A single flower takes any kind and variety, colors from nature or a curated
// palette, and a finish; a bouquet starts from a florist's theme (what goes
// in, its colors, the wrapping) and varies it. Either way the backdrop comes
// from the library, picked to set the flower off, and the light stays a
// studio light from the upper left.

import { DEFAULTS, sanitize, LILY_VARIETIES, LOTUS_FORMS, ROSE_FORMS } from './schema.js';
import { VARIETIES, PETAL_PALETTES, BACKDROPS, MATERIAL_FINISH, varietyShape, materialStyle, applyMaterial, backdropValues, deepen } from './presets.js';
import { hexToRgb, rgbToHex, clamp } from './math.js';

// ── small helpers ───────────────────────────────────────────────────────────
const pick = (list, rnd = Math.random) => list[Math.floor(rnd() * list.length)];
/** One of a list by weight: [[value, weight], …]. */
function weighted(pairs, rnd = Math.random) {
  let t = rnd() * pairs.reduce((s, p) => s + p[1], 0);
  for (const [v, w] of pairs) if ((t -= w) <= 0) return v;
  return pairs[pairs.length - 1][0];
}
const jitter = (v, amount, lo = 0, hi = 1, rnd = Math.random) => clamp(v + (rnd() - 0.5) * 2 * amount, lo, hi);
const round2 = (v) => Math.round(v * 100) / 100;
const luminance = (hex) => {
  const [r, g, b] = hexToRgb(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** A color nudged a little in lightness and warmth, so repeats never look stamped. */
function nudge(hex, amount = 0.04, rnd = Math.random) {
  const l = (rnd() - 0.5) * 2 * amount, w = (rnd() - 0.5) * amount;
  return rgbToHex(hexToRgb(hex).map((c, i) => clamp(c + l + (i === 0 ? w : i === 2 ? -w : 0))));
}

// ── colors ──────────────────────────────────────────────────────────────────
// Petal colors for each kind: body, center and edges that belong together.
const ROSE_COLORS = [
  { name: 'red', petal: '#a8132f', center: '#7c0c22', edge: '#c42343' },
  { name: 'crimson', petal: '#c41e3a', center: '#8a1028', edge: '#d8384f' },
  { name: 'burgundy', petal: '#6e0f24', center: '#4a0716', edge: '#8a1a34' },
  { name: 'blush', petal: '#f4c0cc', center: '#f8dcc8', edge: '#fde8ee' },
  { name: 'pink', petal: '#ec93ad', center: '#f6c9b8', edge: '#f9d4df' },
  { name: 'hot pink', petal: '#e04a7c', center: '#b81e52', edge: '#f07aa0' },
  { name: 'white', petal: '#f6f1e7', center: '#efe6c8', edge: '#fbf8f0' },
  { name: 'cream', petal: '#f3e6cc', center: '#f0d49e', edge: '#fbf3e2' },
  { name: 'peach', petal: '#f6c2a0', center: '#f4d8b0', edge: '#fde6d6' },
  { name: 'coral', petal: '#f08a74', center: '#f6c79a', edge: '#fbd0c2' },
  { name: 'yellow', petal: '#f4d36a', center: '#f0b445', edge: '#fae6a0' },
  { name: 'lilac', petal: '#cdb6dd', center: '#e6dcef', edge: '#ece4f4' },
];
const LILY_COLORS = [
  { name: 'white', petal: '#fbf9f3', center: '#d6dc7c', edge: '#fefefb', spots: 0 },
  { name: 'stargazer', petal: '#e5658c', center: '#f2dc94', edge: '#fff3f6', spots: 0.6, spotColor: '#8a1636' },
  { name: 'blush', petal: '#f7cfdb', center: '#f4ecc0', edge: '#fdf2f5', spots: 0.4, spotColor: '#b0284e' },
  { name: 'pink-edged', petal: '#fbf4f2', center: '#f1e3a8', edge: '#e8779a', spots: 0.35, spotColor: '#b0284e' },
  { name: 'orange', petal: '#f28a3a', center: '#f8b84e', edge: '#f37a2a', spots: 0.7, spotColor: '#3a140a' },
  { name: 'yellow', petal: '#f8c845', center: '#ec8a2b', edge: '#fde07c', spots: 0.3, spotColor: '#6b2911' },
];
const LOTUS_COLORS = [
  { name: 'pink', petal: '#f5c7d4', center: '#fbf1e6', edge: '#dc5a82' },
  { name: 'white', petal: '#f8f4ee', center: '#fbf3df', edge: '#f2c6d4' },
  { name: 'deep pink', petal: '#ec9ab3', center: '#fbe8e0', edge: '#c8345f' },
];
// Wrapping papers and the ribbons that go with them.
const PAPERS = [
  { name: 'cream', paper: '#efe2cf', inner: '#f8f2e8' },
  { name: 'white', paper: '#f7f5f0', inner: '#ffffff' },
  { name: 'blush', paper: '#efc6cf', inner: '#fbf2f4' },
  { name: 'kraft', paper: '#c9a27a', inner: '#efe6d6' },
  { name: 'sage', paper: '#c8d3c4', inner: '#f4f6f1' },
  { name: 'dusty blue', paper: '#c5d1dd', inner: '#f3f5f8' },
  { name: 'lilac', paper: '#d9cfe6', inner: '#f7f3fa' },
  { name: 'black', paper: '#2b2a2e', inner: '#f3efe8' },
];
// The outer and inner layers florists put together.
const LAYERS = [
  [['matte', 'sheer'], 4], [['sheer', 'matte'], 3], [['matte', 'lace'], 2], [['mesh', 'matte'], 2],
  [['matte', 'matte'], 2], [['lace', 'sheer'], 1], [['sheer', 'sheer'], 1], [['mesh', 'sheer'], 1],
];

/** A library backdrop that sets off a flower of this petal color. */
function backdropFor(petal, rnd) {
  const L = luminance(petal);
  const deep = (e) => luminance(e.bgTop) < 0.3;
  const choices = BACKDROPS.filter((e) => (L < 0.18 ? !deep(e) : L > 0.75 ? true : true));
  // pale walls and soft glows most of the time, the rest now and then
  const weightOf = (e) => ({ Wall: 3, Glow: 2, Spotlight: 1.5, Bokeh: 1.2, Horizon: 1, Deep: L > 0.25 ? 1 : 0.2 })[e.mood] ?? 1;
  return weighted(choices.map((e) => [e, weightOf(e)]), rnd);
}

/** Light and finish around the flower: always from the upper left, never harsh. */
function sceneFor(petal, rnd) {
  const bd = backdropFor(petal, rnd);
  return {
    ...DEFAULTS.scene,
    ...backdropValues(bd),
    shadow: round2(0.32 + 0.22 * rnd()),
    softness: round2(0.55 + 0.3 * rnd()),
    lightAngle: Math.round(118 + 36 * rnd()),
    lightHeight: Math.round(32 + 16 * rnd()),
    exposure: round2(0.02 + 0.08 * rnd()),
    vignette: round2(0.1 + 0.08 * rnd()),
  };
}

// ── a single flower ─────────────────────────────────────────────────────────
function singleFlower(rnd) {
  const species = weighted([['lily', 3], ['rose', 3], ['lotus', 2]], rnd);
  const options = { lily: LILY_VARIETIES, lotus: LOTUS_FORMS, rose: ROSE_FORMS }[species];
  const variety = pick(options, rnd).value;
  const flower = { ...DEFAULTS.flower, species, [species]: variety };
  const shape = varietyShape(flower);
  Object.assign(flower, shape, {
    open: round2(jitter(shape.open, 0.06, 0.78, 1, rnd)),
    curl: round2(jitter(shape.curl, 0.14, 0, 1, rnd)),
    ruffle: round2(jitter(shape.ruffle, 0.12, 0, 1, rnd)),
    width: round2(jitter(shape.width, 0.08, 0.6, 1.4, rnd)),
    length: round2(jitter(shape.length, 0.06, 0.7, 1.3, rnd)),
    stem: round2(jitter(shape.stem, 0.18, 0.2, 0.9, rnd)),
    leaves: round2(jitter(shape.leaves, 0.2, 0.2, 1, rnd)),
    seed: Math.floor(rnd() * 10000),
  });

  const material = weighted([['natural', 6], ['pearl', 2.5], ['veil', 1.5]], rnd);
  const state = { flower, style: { ...DEFAULTS.style, material } };
  state.style = { ...materialStyle(state) };
  if (material === 'natural' && rnd() < 0.55) {
    // a curated palette instead of the variety's own colors
    if (species === 'rose') {
      const c = pick(ROSE_COLORS, rnd);
      Object.assign(state.style, { petal: c.petal, throat: c.center, edge: c.edge, spots: 0 });
    } else if (species === 'lily') {
      const c = pick(LILY_COLORS, rnd);
      Object.assign(state.style, { petal: c.petal, throat: c.center, edge: c.edge, spots: c.spots, ...(c.spotColor ? { spotColor: c.spotColor } : {}) });
    } else {
      const p = pick(PETAL_PALETTES, rnd);
      Object.assign(state.style, { petal: p.petal, throat: p.throat, edge: p.edge });
    }
  } else if (material === 'veil') {
    // a veil in a new hue now and then
    if (rnd() < 0.6) {
      const p = pick(PETAL_PALETTES.filter((q) => luminance(q.petal) < 0.75), rnd);
      state.style.petal = '#fbf1f3';
      state.style.edge = deepen(p.petal);
      applyMaterial(state, 'natural');
    }
  } else if (material === 'pearl' && rnd() < 0.4) {
    const p = pick(PETAL_PALETTES.slice(0, 5), rnd);
    Object.assign(state.style, { petal: p.petal, throat: p.throat });
  }
  state.style.veins = round2(jitter(state.style.veins, 0.08, 0, 1, rnd));
  state.style.edgeTint = round2(jitter(state.style.edgeTint, 0.1, 0, 1, rnd));
  const name = `${cap(variety)} ${species}`;
  return { flower, style: state.style, scene: sceneFor(state.style.petal, rnd), name };
}

// ── a bouquet ───────────────────────────────────────────────────────────────
// Themes: what goes in and in which colors. Counts are ranges; each color
// entry names a palette above (or picks one when it's a list).
const THEMES = [
  {
    name: 'Red roses', roses: [9, 12], lilies: [0, 0], lotuses: [0, 0], rose: ['classic'],
    roseColors: ['red', 'crimson'], gyp: [0.7, 1], euc: [0, 0.3], lav: [0, 0], ber: [0, 0.2],
    papers: ['cream', 'white', 'black', 'kraft'], ribbon: 'deep',
  },
  {
    name: 'Blush', roses: [5, 8], lilies: [0, 2], lotuses: [0, 0], rose: ['garden', 'classic'],
    roseColors: ['blush', 'pink', 'peach'], lilyColors: ['blush', 'stargazer', 'pink-edged'], gyp: [0.5, 0.9], euc: [0.3, 0.7], lav: [0, 0.2], ber: [0, 0],
    papers: ['blush', 'white', 'cream'], ribbon: 'flower',
  },
  {
    name: 'White and green', roses: [4, 7], lilies: [1, 3], lotuses: [0, 0], rose: ['classic', 'garden'], lily: ['trumpet', 'oriental'],
    roseColors: ['white', 'cream'], lilyColors: ['white'], gyp: [0.4, 0.8], euc: [0.6, 1], lav: [0, 0], ber: [0, 0],
    papers: ['white', 'sage', 'kraft', 'black'], ribbon: 'paper',
  },
  {
    name: 'Lilac', roses: [5, 8], lilies: [0, 1], lotuses: [0, 0], rose: ['garden', 'classic'],
    roseColors: ['lilac', 'blush', 'white'], lilyColors: ['white', 'blush'], gyp: [0.4, 0.8], euc: [0.2, 0.6], lav: [0.5, 0.9], ber: [0, 0],
    papers: ['lilac', 'white', 'dusty blue', 'kraft'], ribbon: 'flower',
  },
  {
    name: 'Sunset', roses: [4, 7], lilies: [1, 2], lotuses: [0, 0], rose: ['classic', 'garden'], lily: ['asiatic', 'tiger'],
    roseColors: ['peach', 'coral', 'yellow'], lilyColors: ['orange', 'yellow'], gyp: [0.2, 0.6], euc: [0.2, 0.6], lav: [0, 0], ber: [0.4, 0.8],
    papers: ['kraft', 'cream', 'white'], ribbon: 'deep',
  },
  {
    name: 'Stargazer', roses: [3, 6], lilies: [2, 3], lotuses: [0, 0], rose: ['garden', 'classic'], lily: ['oriental'],
    roseColors: ['pink', 'blush', 'hot pink'], lilyColors: ['stargazer', 'pink-edged'], gyp: [0.6, 1], euc: [0, 0.4], lav: [0, 0], ber: [0, 0],
    papers: ['white', 'blush', 'cream'], ribbon: 'flower',
  },
  {
    name: 'Lotus garden', roses: [3, 6], lilies: [0, 1], lotuses: [1, 2], rose: ['garden', 'wild'], lotus: ['bowl', 'cup'],
    roseColors: ['blush', 'white', 'peach'], lilyColors: ['white'], lotusColors: ['pink', 'white', 'deep pink'], gyp: [0.3, 0.7], euc: [0.4, 0.8], lav: [0, 0.3], ber: [0, 0],
    papers: ['sage', 'white', 'cream', 'dusty blue'], ribbon: 'paper',
  },
  {
    name: 'Wild', roses: [5, 9], lilies: [0, 0], lotuses: [0, 0], rose: ['wild'],
    roseColors: ['blush', 'white', 'pink'], gyp: [0.2, 0.5], euc: [0.4, 0.8], lav: [0.4, 0.8], ber: [0.2, 0.6],
    papers: ['kraft', 'cream', 'sage'], ribbon: 'paper',
  },
];

function bouquet(rnd) {
  const t = pick(THEMES, rnd);
  const int = ([a, b]) => a + Math.floor(rnd() * (b - a + 1));
  const amount = ([a, b]) => round2(a + (b - a) * rnd());
  const byName = (list, names) => list.find((c) => c.name === pick(names || [list[0].name], rnd)) || list[0];
  const flower = {
    ...DEFAULTS.flower, ...VARIETIES.bouquet.mixed.shape, species: 'bouquet',
    rose: pick(t.rose, rnd), lily: pick(t.lily || ['oriental', 'trumpet'], rnd), lotus: pick(t.lotus || ['bowl'], rnd),
    roses: int(t.roses), lilies: int(t.lilies), lotuses: int(t.lotuses),
    gypsophila: amount(t.gyp), eucalyptus: amount(t.euc), lavender: amount(t.lav), berries: amount(t.ber),
    wrap: weighted([['layered', 5], ['cone', 3], ['tied', 1.5], ['none', 0.5]], rnd),
    open: round2(0.84 + 0.14 * rnd()), curl: round2(0.35 + 0.3 * rnd()), ruffle: round2(0.15 + 0.3 * rnd()),
    stem: round2(0.35 + 0.35 * rnd()), leaves: round2(0.2 + 0.4 * rnd()), seed: Math.floor(rnd() * 10000),
  };
  if (flower.roses + flower.lilies + flower.lotuses === 0) flower.roses = 7;

  const rc = byName(ROSE_COLORS, t.roseColors), lc = byName(LILY_COLORS, t.lilyColors), oc = byName(LOTUS_COLORS, t.lotusColors);
  const paper = byName(PAPERS, t.papers);
  const [outer, inner] = weighted(LAYERS, rnd);
  const ribbon = t.ribbon === 'deep' ? deepen(rc.petal) : t.ribbon === 'flower' ? nudge(rc.petal, 0.06, rnd) : nudge(paper.paper, 0.1, rnd);
  const style = {
    ...DEFAULTS.style, ...VARIETIES.bouquet.mixed.colors, material: 'natural', ...MATERIAL_FINISH.natural,
    rosePetal: nudge(rc.petal, 0.03, rnd), roseCenter: rc.center, roseEdge: rc.edge,
    lilyPetal: nudge(lc.petal, 0.02, rnd), lilyCenter: lc.center, lilyEdge: lc.edge, spots: lc.spots, spotColor: lc.spotColor || '#8a5a6a',
    lotusPetal: oc.petal, lotusCenter: oc.center, lotusEdge: oc.edge,
    wrapOuter: outer, wrapInner: inner, paper: nudge(paper.paper, 0.02, rnd), paperInner: paper.inner, ribbon,
  };
  return { flower, style, scene: sceneFor(flower.roses ? rc.petal : lc.petal, rnd), name: `${t.name} bouquet` };
}

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * A new design, keeping what's not about the flower's look: the motion and
 * the note stay as they are. A bouquet makes another bouquet; a single
 * flower makes another single flower (of any kind).
 */
export function surpriseDesign(current, rnd = Math.random) {
  const made = current.flower.species === 'bouquet' ? bouquet(rnd) : singleFlower(rnd);
  const design = sanitize({
    flower: made.flower,
    style: made.style,
    scene: made.scene,
    motion: current.motion,
    view: DEFAULTS.view,
    note: current.note,
  });
  return { design, name: made.name };
}
