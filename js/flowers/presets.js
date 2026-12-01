// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 AR13X3 — Halation (https://github.com/AR13X3/halation)
// Varieties, materials and starter designs. A variety is a shape plus the
// colors it has in nature; a material is a finish laid over any colors; a
// starter is a complete design: flower, palette, light and backdrop chosen to
// work together. Light comes from the upper left in all of them, and the
// framing suits a phone held upright, where most flowers are opened.

import { DEFAULTS, MAX_LOTUS_BLOOMS, MAX_LOTUS_BUDS, sanitize } from './schema.js';
import { hexToRgb, rgbToHex, clamp } from './math.js';
import { BACKDROP_KEYS, usesKey } from './backdrop.js';

// ── varieties ───────────────────────────────────────────────────────────────
// shape: the Flower sliders. colors: the Style values it has as a Natural flower.
export const VARIETIES = {
  lily: {
    // Open star with wavy, recurved edges and a freckled heart.
    oriental: {
      shape: { blooms: 3, buds: 2, open: 0.96, curl: 0.46, ruffle: 0.5, width: 1.04, length: 1, stem: 0.6, leaves: 0.55 },
      colors: { petal: '#f7d6df', throat: '#f2e3a6', edge: '#fff6f8', spots: 0.45, spotColor: '#ad2a50', veins: 0.26, edgeTint: 0.5, anther: '#a8482a', stemColor: '#5c7d3c', leafColor: '#4e7735' },
    },
    // Long white tube flaring wide, a golden-green throat, mild recurve.
    trumpet: {
      shape: { blooms: 3, buds: 1, open: 0.9, curl: 0.3, ruffle: 0.14, width: 0.95, length: 1.15, stem: 0.66, leaves: 0.6 },
      colors: { petal: '#fbf9f3', throat: '#d6dc7c', edge: '#fefefb', spots: 0, spotColor: '#7a3a5a', veins: 0.32, edgeTint: 0.12, anther: '#cf9436', stemColor: '#587c3b', leafColor: '#4f7b36' },
    },
    // Turk's cap: petals roll right back over dark freckles.
    tiger: {
      shape: { blooms: 4, buds: 2, open: 1, curl: 0.95, ruffle: 0.08, width: 0.84, length: 1, stem: 0.72, leaves: 0.8 },
      colors: { petal: '#f06a22', throat: '#f6a33d', edge: '#e85b1d', spots: 0.88, spotColor: '#2b110b', veins: 0.16, edgeTint: 0.25, anther: '#5a2317', stemColor: '#4e4231', leafColor: '#3f6b2d' },
    },
    // Upward-facing, flatter open bowl in bright, clear colors.
    asiatic: {
      shape: { blooms: 3, buds: 2, open: 0.94, curl: 0.16, ruffle: 0.1, width: 1.1, length: 0.92, stem: 0.56, leaves: 0.72 },
      colors: { petal: '#f8c845', throat: '#ec8a2b', edge: '#fde07c', spots: 0.36, spotColor: '#6b2911', veins: 0.16, edgeTint: 0.25, anther: '#a3401f', stemColor: '#5d7f40', leafColor: '#4d7a34' },
    },
  },
  lotus: {
    // Classic deep bowl, pink-tipped petals over a cream heart.
    bowl: {
      shape: { blooms: 1, buds: 1, open: 0.92, curl: 0.1, ruffle: 0.06, width: 1, length: 1, stem: 0.6, leaves: 0.5 },
      colors: { petal: '#f5c7d4', throat: '#fbf1e6', edge: '#dc5a82', spots: 0, spotColor: '#b03a5e', veins: 0.38, edgeTint: 0.62, anther: '#f0c64c', stemColor: '#6f8b4b', leafColor: '#5d8b58' },
    },
    // Half-open, tulip-like cup.
    cup: {
      shape: { blooms: 1, buds: 1, open: 0.9, curl: 0.04, ruffle: 0.04, width: 0.95, length: 1.05, stem: 0.62, leaves: 0.45 },
      colors: { petal: '#f7d3dd', throat: '#fdf5ec', edge: '#e0628a', spots: 0, spotColor: '#b03a5e', veins: 0.34, edgeTint: 0.68, anther: '#f0c64c', stemColor: '#6f8b4b', leafColor: '#5d8b58' },
    },
    // Fully opened, flat star.
    open: {
      shape: { blooms: 1, buds: 1, open: 0.96, curl: 0.2, ruffle: 0.08, width: 0.92, length: 1, stem: 0.55, leaves: 0.5 },
      colors: { petal: '#f3bfd0', throat: '#fbf0e3', edge: '#d44f79', spots: 0, spotColor: '#b03a5e', veins: 0.38, edgeTint: 0.6, anther: '#f0c64c', stemColor: '#6f8b4b', leafColor: '#5d8b58' },
    },
  },
  rose: {
    // Long-stemmed, high-centered, deep velvet red.
    classic: {
      shape: { blooms: 1, buds: 1, open: 0.86, curl: 0.55, ruffle: 0.18, width: 1, length: 1, stem: 0.62, leaves: 0.6 },
      colors: { petal: '#a8132f', throat: '#7c0c22', edge: '#c42343', spots: 0, spotColor: '#5a0718', veins: 0.16, edgeTint: 0.22, anther: '#d9a23c', stemColor: '#4d6b34', leafColor: '#3d6230' },
    },
    // Full, cupped blooms in soft pink with an apricot heart.
    garden: {
      shape: { blooms: 2, buds: 1, open: 0.9, curl: 0.32, ruffle: 0.28, width: 1.04, length: 1, stem: 0.56, leaves: 0.65 },
      colors: { petal: '#f2b6c6', throat: '#f6d2b2', edge: '#fde4eb', spots: 0, spotColor: '#a8324f', veins: 0.2, edgeTint: 0.42, anther: '#d9a23c', stemColor: '#55743a', leafColor: '#466d35' },
    },
    // Five pale pink petals around a crown of golden stamens.
    wild: {
      shape: { blooms: 2, buds: 2, open: 1, curl: 0.22, ruffle: 0.36, width: 1, length: 1, stem: 0.55, leaves: 0.7 },
      colors: { petal: '#f5c4d3', throat: '#fbf2e2', edge: '#e2779a', spots: 0, spotColor: '#a8324f', veins: 0.3, edgeTint: 0.5, anther: '#e8b23a', stemColor: '#55743a', leafColor: '#4a7138' },
    },
  },
};

VARIETIES.bouquet = {
  // Red roses and white lilies with baby's breath and eucalyptus, in paper.
  mixed: {
    shape: { roses: 7, lilies: 2, lotuses: 0, gypsophila: 0.5, eucalyptus: 0.4, lavender: 0, berries: 0, wrap: 'cone', open: 0.9, curl: 0.5, ruffle: 0.3, width: 1, length: 1, stem: 0.5, leaves: 0.4 },
    colors: {
      ...VARIETIES.rose.classic.colors, spots: 0.2, spotColor: '#8a5a6a',
      ...kindColors('rose', VARIETIES.rose.classic), ...kindColors('lily', VARIETIES.lily.trumpet), ...kindColors('lotus', VARIETIES.lotus.bowl),
      gypsophila: '#f6f4ee', eucalyptusColor: '#8faaa0', lavenderColor: '#8c74c4', berryColor: '#b8283a', paper: '#ece4d8', ribbon: '#b8485f',
      wrapOuter: 'matte', wrapInner: 'sheer', paperInner: '#f8f5f0',
    },
  },
};

/** A bouquet's colors for one kind of flower, from a variety's natural ones. */
function kindColors(kind, variety) {
  const c = variety.colors;
  return { [`${kind}Petal`]: c.petal, [`${kind}Center`]: c.throat, [`${kind}Edge`]: c.edge };
}

/** The flower's variety key (lily variety, lotus form or rose form). */
const varietyKey = (flower) => (flower.species === 'bouquet' ? 'mixed' : flower[flower.species] ?? flower.lily);

export function varietyOf(flower) {
  const kinds = VARIETIES[flower.species] || VARIETIES.lily;
  return kinds[varietyKey(flower)] || Object.values(kinds)[0];
}

// ── materials ───────────────────────────────────────────────────────────────
// The finish each material starts from when it's picked.
export const MATERIAL_FINISH = {
  natural: { translucency: 0.42, gloss: 0.34, iridescence: 0, sparkle: 0 },
  pearl: { translucency: 0.32, gloss: 0.6, iridescence: 0.7, sparkle: 0.45 },
  veil: { translucency: 0.56, gloss: 0.28, iridescence: 0, sparkle: 0 },
};

// A complete Style for each material (used by Reset): natural colors come
// from the variety; Pearl and Veil have their own signature palettes.
const SIGNATURE = {
  pearl: { ...DEFAULTS.style },
  veil: {
    material: 'veil', petal: '#f7e6eb', throat: '#fdf3f5', edge: '#d42a55', spots: 0, spotColor: '#d42a55',
    veins: 0.9, edgeTint: 0.82, anther: '#ee8fa6', stemColor: '#c62b4f', leafColor: '#efb3c2', ...MATERIAL_FINISH.veil,
  },
};
// A pearl lotus keeps its golden stamens and paler, bluer greens.
const PEARL_LOTUS = { edge: '#f0d6e2', veins: 0.3, edgeTint: 0.45, anther: '#efc04c', stemColor: '#8ba57e', leafColor: '#9db79a' };

// What Veil takes over when it's picked, and gives back when it's left.
const VEIL_KEYS = ['veins', 'edgeTint', 'edge', 'anther', 'stemColor', 'leafColor'];
const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k]]));

/** The flower's shape as its variety grows it (Flower section reset). */
export function varietyShape(flower) {
  const shape = { ...varietyOf(flower).shape };
  if (flower.species !== 'lily') {
    shape.blooms = Math.min(shape.blooms, MAX_LOTUS_BLOOMS);
    shape.buds = Math.min(shape.buds, MAX_LOTUS_BUDS);
  }
  return shape;
}

/** The Style a material starts from for this flower (Style section reset). */
export function materialStyle(state) {
  const m = state.style.material;
  if (m === 'natural') return { material: m, ...varietyOf(state.flower).colors, ...MATERIAL_FINISH.natural };
  if (m === 'pearl' && state.flower.species === 'lotus') return { ...SIGNATURE.pearl, ...PEARL_LOTUS };
  return { ...SIGNATURE[m] };
}

/**
 * After a variety (or species) is picked: its shape, and — for natural
 * flowers — its colors. Edits `state` in place.
 */
export function applyVariety(state, path = 'flower.species') {
  const f = state.flower;
  if (f.species === 'bouquet' && path !== 'flower.species') {
    // a new form for one kind in a bouquet: that kind's colors, nothing else
    const kind = path.split('.')[1];
    if (state.style.material === 'natural') Object.assign(state.style, kindColors(kind, VARIETIES[kind][f[kind]]));
    if (kind === 'lily' && state.style.material === 'natural') {
      const c = VARIETIES.lily[f.lily].colors;
      Object.assign(state.style, { spots: c.spots, spotColor: c.spotColor });
    }
    return;
  }
  Object.assign(f, varietyShape(f));
  if (state.style.material === 'natural') Object.assign(state.style, varietyOf(f).colors);
}

/**
 * After a material is picked: its finish. Veil lives on its veins and
 * margins, so it brings them up, finds a color that shows when the edges
 * would vanish into the petal, and draws stems in that color with pale tissue
 * leaves. Leaving Veil gives all of that back: what the flower had before
 * (kept in `memo`, the caller's, between calls), except what was edited
 * meanwhile; without a memo (a design that arrived as Veil), the new
 * material's own margins, pollen and greens. Natural after Pearl brings
 * natural greens and pollen back.
 */
export function applyMaterial(state, from, memo = null) {
  const s = state.style;
  if (s.material === 'veil' && from !== 'veil' && memo) memo.before = pick(s, VEIL_KEYS);
  Object.assign(s, MATERIAL_FINISH[s.material]);
  if (s.material === 'veil') {
    s.veins = Math.max(s.veins, 0.85);
    s.edgeTint = Math.max(s.edgeTint, 0.78);
    if (contrast(s.edge, s.petal) < 0.22) s.edge = deepen(s.petal);
    if (from !== 'veil') Object.assign(s, { stemColor: s.edge, leafColor: tint(s.edge, 0.65) });
    if (memo) memo.after = pick(s, VEIL_KEYS);
  } else if (from === 'veil') {
    const back = memo?.before || pick(materialStyle(state), VEIL_KEYS);
    for (const k of VEIL_KEYS) if (!memo?.after || s[k] === memo.after[k]) s[k] = back[k];
    if (memo) memo.before = memo.after = null;
  }
  if (s.material === 'natural' && from === 'pearl') {
    const c = varietyOf(state.flower).colors;
    Object.assign(s, { anther: c.anther, stemColor: c.stemColor, leafColor: c.leafColor });
  }
}

// ── color helpers ───────────────────────────────────────────────────────────
const luminance = (hex) => {
  const [r, g, b] = hexToRgb(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => Math.abs(luminance(a) - luminance(b));

function rgbToHsl([r, g, b]) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min, s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}
function hslToRgb([h, s, l]) {
  if (!s) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const f = (t) => {
    t = (t + 1) % 1;
    return t < 1 / 6 ? p + (q - p) * 6 * t : t < 0.5 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p;
  };
  return [f(h + 1 / 3), f(h), f(h - 1 / 3)];
}

/**
 * A deep, clear version of a color's hue. Near-whites and greys have no
 * hue to speak of (HSL invents one), so they get rose red.
 */
export function deepen(hex) {
  const rgb = hexToRgb(hex);
  if (Math.max(...rgb) - Math.min(...rgb) < 0.08) return '#d0284f';
  const [h, s] = rgbToHsl(rgb);
  return rgbToHex(hslToRgb([h, clamp(Math.max(s, 0.68)), 0.44]));
}

/** A color mixed toward white by k (0..1). */
function tint(hex, k) {
  return rgbToHex(hexToRgb(hex).map((c) => c + (1 - c) * k));
}

// ── libraries ───────────────────────────────────────────────────────────────
// Backdrops, a row per mood in the six-wide grid: soft walls, then glows,
// spotlights, out-of-focus lights, horizons and a few deep walls for bright
// flowers. Each sets the backdrop's style and colors; what an entry leaves
// out returns to its default, so a tile always looks like its preview.
const wall = (name, bgTop, bgBottom) => ({ name, mood: 'Wall', backdrop: 'gradient', bgTop, bgBottom });
export const BACKDROPS = [
  wall('Pearl grey', '#efe9ee', '#dacfd8'),
  wall('Paper', '#f7f6f2', '#e4e2dc'),
  wall('Ivory', '#f5efe6', '#e0d5c4'),
  wall('Blush', '#f4e6e5', '#dcc0c3'),
  wall('Apricot', '#f6e4d3', '#e0bb98'),
  wall('Sage', '#e1e8e1', '#b8c6bb'),
  wall('Sky', '#dde8f0', '#a8c0d2'),
  wall('Dusk', '#e0e4ef', '#b6bdd4'),
  wall('Mauve', '#d8c6cf', '#9a7686'),
  { name: 'Candlelight', mood: 'Glow', backdrop: 'glow', bgTop: '#fbf1e3', bgBottom: '#d3c1ae', glowSize: 1.1 },
  { name: 'Rosewater', mood: 'Glow', backdrop: 'glow', bgTop: '#f8e8ea', bgBottom: '#c9a2ad' },
  { name: 'Moonlight', mood: 'Glow', backdrop: 'glow', bgTop: '#5a5874', bgBottom: '#13121d', glowSize: 0.9 },
  { name: 'Gallery', mood: 'Spotlight', backdrop: 'spotlight', bgTop: '#efe9e1', bgBottom: '#8c847b' },
  { name: 'Greenhouse', mood: 'Spotlight', backdrop: 'spotlight', bgTop: '#4d6c64', bgBottom: '#0f1c1d' },
  { name: 'Velvet', mood: 'Spotlight', backdrop: 'spotlight', bgTop: '#74495c', bgBottom: '#1b0e15' },
  { name: 'Garden', mood: 'Bokeh', backdrop: 'bokeh', bgTop: '#b9cdb0', bgBottom: '#6d8a69', bgAccent: '#fff3d6', bokehSize: 0.6 },
  { name: 'Blossom', mood: 'Bokeh', backdrop: 'bokeh', bgTop: '#f0dbe1', bgBottom: '#cfa5b3', bgAccent: '#fffaf6', bokehAmount: 0.6 },
  { name: 'Fairy lights', mood: 'Bokeh', backdrop: 'bokeh', bgTop: '#2f2c3d', bgBottom: '#0e0d15', bgAccent: '#f4cd8c', bokehAmount: 0.55, bokehSize: 0.4 },
  { name: 'Dawn', mood: 'Horizon', backdrop: 'horizon', bgTop: '#dfe2f0', bgBottom: '#c6b6c7', bgAccent: '#f9dcc6' },
  { name: 'Sea mist', mood: 'Horizon', backdrop: 'horizon', bgTop: '#e0e9ee', bgBottom: '#a8bec4', bgAccent: '#f7f4eb' },
  { name: 'Evening', mood: 'Horizon', backdrop: 'horizon', bgTop: '#353a5d', bgBottom: '#211c2c', bgAccent: '#e3a07c', glowSize: 0.9 },
  { ...wall('Moss', '#35504b', '#17282a'), mood: 'Deep' },
  { ...wall('Wine', '#4c2632', '#1e0d13'), mood: 'Deep' },
  { ...wall('Ink', '#2c2a35', '#0f0e13'), mood: 'Deep' },
];

/** The scene values a library entry sets (every backdrop key, defaults for the rest). */
export function backdropValues(entry) {
  return Object.fromEntries(BACKDROP_KEYS.map((k) => [k, entry[k] ?? DEFAULTS.scene[k]]));
}

/** The library entry a scene shows, if any (only what its style uses has to match). */
export function matchBackdrop(scene) {
  return BACKDROPS.find((e) => e.backdrop === scene.backdrop
    && BACKDROP_KEYS.every((k) => k === 'backdrop' || !usesKey(e.backdrop, k) || (e[k] ?? DEFAULTS.scene[k]) === scene[k])) || null;
}

// Petal palettes: body, center, edges and freckles that belong together.
export const PETAL_PALETTES = [
  { name: 'Pearl', petal: '#f6f2f1', throat: '#f6d3bd', edge: '#f7eef6', spotColor: '#a8324f' },
  { name: 'Snow', petal: '#fbfaf5', throat: '#dfe39a', edge: '#ffffff', spotColor: '#8a5a6a' },
  { name: 'Ivory green', petal: '#f3f1dc', throat: '#b9d27a', edge: '#fdfdf6', spotColor: '#6b7a3a' },
  { name: 'Blush', petal: '#f7d2dc', throat: '#f6e6b4', edge: '#fff5f7', spotColor: '#b0284e' },
  { name: 'Peach', petal: '#f9caa8', throat: '#f7e2b0', edge: '#fff0e4', spotColor: '#b0482a' },
  { name: 'Rose', petal: '#e5658c', throat: '#f2dc94', edge: '#fff3f6', spotColor: '#8a1636' },
  { name: 'Coral', petal: '#f5856a', throat: '#fbd38a', edge: '#ffe3d6', spotColor: '#8c2a1c' },
  { name: 'Ember', petal: '#f06a22', throat: '#f6a33d', edge: '#e85b1d', spotColor: '#2b110b' },
  { name: 'Lemon', petal: '#f8dc56', throat: '#f2a33a', edge: '#fff1a8', spotColor: '#7a3a12' },
  { name: 'Crimson', petal: '#b8173f', throat: '#efc06a', edge: '#e04a6e', spotColor: '#4a0716' },
  { name: 'Plum', petal: '#8e3a73', throat: '#f0d0a0', edge: '#c96fa8', spotColor: '#3a0a2a' },
  { name: 'Lilac', petal: '#cfb8e6', throat: '#f3ecc0', edge: '#f2eafb', spotColor: '#6a3d8a' },
];

// ── starter designs ─────────────────────────────────────────────────────────
const QUIET = { sway: 0.32, flutter: 0.22, wind: 0.3, spin: 0, reveal: true };

function starter(id, name, { species = 'lily', variety, material, flower = {}, style = {}, scene, motion = {}, view = {} }) {
  const f = { ...DEFAULTS.flower, species, [species]: variety };
  Object.assign(f, varietyShape(f), flower);
  const st = { ...DEFAULTS.style, material, ...varietyOf(f).colors, ...MATERIAL_FINISH[material], ...style };
  const design = sanitize({
    flower: f,
    style: st,
    scene: { ...DEFAULTS.scene, ...scene },
    motion: { ...QUIET, ...motion },
    view: { ...DEFAULTS.view, ...view },
    note: DEFAULTS.note,
  });
  return { id, name, design };
}

export const STARTERS = [
  starter('pearl-lilies', 'Pearl Lilies', {
    variety: 'oriental', material: 'pearl',
    flower: { seed: 2417 },
    style: { ...SIGNATURE.pearl },
    scene: { bgTop: '#efe9ee', bgBottom: '#dacfd8', shadow: 0.5, softness: 0.6, lightAngle: 135, lightHeight: 40, exposure: 0.08, vignette: 0.12 },
    motion: { sway: 0.35, flutter: 0.25, wind: 0.3 },
  }),
  starter('blush-veil-lotus', 'Blush Veil Lotus', {
    species: 'lotus', variety: 'bowl', material: 'veil',
    flower: { leaves: 0.52, seed: 815 },
    style: { ...SIGNATURE.veil, translucency: 0.58 },
    // a soft glow behind the bloom
    scene: { backdrop: 'glow', bgTop: '#e6d6dd', bgBottom: '#94707f', glowY: 0.25, shadow: 0.3, softness: 0.85, lightAngle: 122, lightHeight: 32, exposure: 0.05, vignette: 0.2 },
    motion: { sway: 0.3, flutter: 0.2, wind: 0.25 },
  }),
  starter('rose-oriental', 'Rose Oriental', {
    variety: 'oriental', material: 'natural',
    flower: { open: 1, curl: 0.52, ruffle: 0.62, width: 1.08, seed: 731 },
    style: { petal: '#e5658c', throat: '#f2dc94', edge: '#fff3f6', spots: 0.62, spotColor: '#8a1636', veins: 0.28, edgeTint: 0.7, anther: '#9c3b1e' },
    scene: { bgTop: '#f3ebe7', bgBottom: '#dfcdc8', shadow: 0.5, softness: 0.66, lightAngle: 140, lightHeight: 44, exposure: 0.02, vignette: 0.14 },
  }),
  starter('white-trumpet', 'White Trumpet', {
    variety: 'trumpet', material: 'natural',
    flower: { seed: 1204 },
    style: { translucency: 0.5, gloss: 0.32 },
    scene: { bgTop: '#e1e8e1', bgBottom: '#b8c6bb', shadow: 0.48, softness: 0.7, lightAngle: 125, lightHeight: 48, exposure: 0.04, vignette: 0.12 },
  }),
  starter('tiger-lily', 'Tiger Lily', {
    variety: 'tiger', material: 'natural',
    flower: { seed: 377 },
    style: { translucency: 0.38, gloss: 0.3 },
    // a pool of light on a deep green wall
    scene: { backdrop: 'spotlight', bgTop: '#4d6c64', bgBottom: '#0f1c1d', shadow: 0.5, softness: 0.6, lightAngle: 140, lightHeight: 36, exposure: 0.15, vignette: 0.25 },
    motion: { sway: 0.4, wind: 0.4 },
  }),
  starter('crimson-veil', 'Crimson Veil', {
    variety: 'oriental', material: 'veil',
    flower: { blooms: 2, curl: 0.55, ruffle: 0.45, width: 1, seed: 1960 },
    style: { petal: '#fae6ea', throat: '#fff4f5', edge: '#b0123a', spots: 0.18, spotColor: '#b0123a', veins: 0.94, edgeTint: 0.86, anther: '#b0123a', stemColor: '#a3163c', leafColor: '#e3a2b1', translucency: 0.55 },
    scene: { bgTop: '#e8e8ed', bgBottom: '#c2c3cd', shadow: 0.32, softness: 0.8, lightAngle: 135, lightHeight: 38, exposure: 0.05, vignette: 0.12 },
  }),
  starter('pearl-lotus', 'Pearl Lotus', {
    species: 'lotus', variety: 'open', material: 'pearl',
    flower: { seed: 5120 },
    style: { petal: '#f6f1f4', throat: '#fff6ea', edge: '#f0d6e2', spots: 0, veins: 0.3, edgeTint: 0.45, iridescence: 0.8, sparkle: 0.4, anther: '#efc04c', stemColor: '#8ba57e', leafColor: '#9db79a' },
    scene: { bgTop: '#e0e4ef', bgBottom: '#b6bdd4', shadow: 0.5, softness: 0.78, lightAngle: 130, lightHeight: 42, exposure: 0.08, vignette: 0.12 },
  }),
  starter('golden-asiatic', 'Golden Asiatic', {
    variety: 'asiatic', material: 'natural',
    flower: { seed: 4404 },
    // a pale summer sky over the sea
    scene: { backdrop: 'horizon', bgTop: '#d9e5ef', bgBottom: '#a9bccb', bgAccent: '#f8ecd6', shadow: 0.5, softness: 0.66, lightAngle: 135, lightHeight: 46, exposure: 0.02, vignette: 0.12 },
  }),
  starter('red-rose', 'Red Rose', {
    species: 'rose', variety: 'classic', material: 'natural',
    flower: { seed: 1402 },
    style: { translucency: 0.3, gloss: 0.26 },
    // a warm pool of light on a pale wall
    scene: { backdrop: 'spotlight', bgTop: '#f3ece4', bgBottom: '#a39a90', shadow: 0.5, softness: 0.65, lightAngle: 138, lightHeight: 42, exposure: 0.06, vignette: 0.16 },
  }),
  starter('garden-rose', 'Garden Rose', {
    species: 'rose', variety: 'garden', material: 'natural',
    flower: { seed: 2690 },
    style: { translucency: 0.46 },
    // soft lights through blossom
    scene: { backdrop: 'bokeh', bgTop: '#f0dbe1', bgBottom: '#cfa5b3', bgAccent: '#fffaf6', bokehAmount: 0.6, shadow: 0.42, softness: 0.75, lightAngle: 130, lightHeight: 44, exposure: 0.04, vignette: 0.12 },
  }),
  starter('dozen-red-roses', 'Dozen Red Roses', {
    species: 'bouquet', variety: 'mixed', material: 'natural',
    flower: { roses: 12, lilies: 0, lotuses: 0, gypsophila: 0.9, eucalyptus: 0, lavender: 0, berries: 0, wrap: 'layered', leaves: 0.3, seed: 1214 },
    style: { wrapOuter: 'sheer', paper: '#efe2cf', wrapInner: 'matte', paperInner: '#f3eadc', ribbon: '#8e1022' },
    // warm light across a pale wall
    scene: { backdrop: 'spotlight', bgTop: '#f4ebe1', bgBottom: '#b5a596', shadow: 0.5, softness: 0.6, lightAngle: 150, lightHeight: 38, exposure: 0.06, vignette: 0.16 },
  }),
  starter('blush-bouquet', 'Blush Bouquet', {
    species: 'bouquet', variety: 'mixed', material: 'natural',
    flower: { rose: 'garden', lily: 'oriental', roses: 6, lilies: 1, gypsophila: 0.7, eucalyptus: 0.5, lavender: 0, wrap: 'layered', seed: 3301 },
    style: {
      rosePetal: '#f4c0cc', roseCenter: '#f8dcc8', roseEdge: '#fde8ee', lilyPetal: '#f7cfdb', lilyCenter: '#f4ecc0', lilyEdge: '#fdf2f5', spots: 0.4, spotColor: '#b0284e',
      wrapOuter: 'matte', paper: '#efc6cf', wrapInner: 'lace', paperInner: '#fbf7f4', ribbon: '#f2b6c4',
    },
    scene: { backdrop: 'glow', bgTop: '#f8eef0', bgBottom: '#d8bcc5', shadow: 0.4, softness: 0.75, lightAngle: 130, lightHeight: 44, exposure: 0.05, vignette: 0.12 },
  }),
];

/** A short description of a design, e.g. "Oriental lily · Pearl". */
export function describe(design) {
  const f = design.flower;
  const kind = f.species === 'lotus'
    ? `${cap(f.lotus)} lotus`
    : f.species === 'rose'
    ? `${cap(f.rose)} ${f.blooms > 1 ? 'roses' : 'rose'}`
    : f.species === 'bouquet'
    ? 'Bouquet'
    : `${cap(f.lily)} lil${f.blooms > 1 ? 'ies' : 'y'}`;
  return `${kind} · ${cap(design.style.material)}`;
}
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
