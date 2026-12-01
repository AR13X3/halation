// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 AR13X3 — Halation (https://github.com/AR13X3/halation)
// GLSL for the 3D flowers: a small photo studio (one key light, a soft
// environment and a backdrop that catches the shadow) and the materials.
// Petals and leaves are thin two-sided blades shaded in one of three styles
// (natural, pearl, veil); stems, stamens and the lotus pod use a body shader.
//
// Spaces: model (the plant, y up, base at y = 0) → view (camera at the origin,
// looking down −z). Light, environment and backdrop live in view space, so the
// look holds from any angle the flower is turned to. Patterns on blades are
// measured in model units on the blade itself (the shape attribute), so veins,
// spots and gems keep their real size at every zoom and export resolution.

import { SHAPE } from './backdrop.js';

const HEADER = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DShadow;
`;

// ── shared helpers ──────────────────────────────────────────────────────────
const COMMON = /* glsl */ `
#define PI 3.14159265359
#define TAU 6.28318530718

float sat(float x) { return clamp(x, 0.0, 1.0); }
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

// Hash without sine — Dave Hoskins (MIT)
float hash11(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 hash22(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
vec4 hash42(vec2 p) { vec4 p4 = fract(vec4(p.xyxy) * vec4(0.1031, 0.1030, 0.0973, 0.1099)); p4 += dot(p4, p4.wzxy + 33.33); return fract((p4.xxyz + p4.yzzw) * p4.zywx); }

// Gradient noise, about −0.7 … 0.7.
float gnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = dot(hash22(i) * 2.0 - 1.0, f);
  float b = dot(hash22(i + vec2(1.0, 0.0)) * 2.0 - 1.0, f - vec2(1.0, 0.0));
  float c = dot(hash22(i + vec2(0.0, 1.0)) * 2.0 - 1.0, f - vec2(0.0, 1.0));
  float d = dot(hash22(i + vec2(1.0, 1.0)) * 2.0 - 1.0, f - vec2(1.0, 1.0));
  return mix(mix(a, b, w.x), mix(c, d, w.x), w.y);
}

// Box-filtered coverage of a line of half-width w at distance d by a pixel of
// size px (all in the same units). Lines thinner than a pixel fade out evenly
// instead of breaking into dashes.
float aaLine(float d, float w, float px) {
  return sat((min(d + 0.5 * px, w) - max(d - 0.5 * px, -w)) / px);
}
`;

// Output: everything is lit in linear light, tone mapped, then written as
// sRGB with a little dither. Tiles of a large export pass their offset in
// u_frameRect so vignette and dither line up across tile seams.
const FINISH = /* glsl */ `
uniform vec4 u_frameRect;  // xy: tile offset in the full image (px), zw: full image size (px)
uniform float u_vignette;  // 0..1
uniform float u_exposure;  // linear multiplier (2^EV)

vec2 frameUV() { return (gl_FragCoord.xy + u_frameRect.xy) / u_frameRect.zw; }

// Khronos PBR Neutral tone mapping (Apache-2.0): colours below ~0.76 pass
// through untouched and highlights roll off toward white without hue shifts,
// so a chosen petal colour stays that colour.
vec3 neutralTonemap(vec3 c) {
  const float start = 0.76;
  const float desat = 0.15;
  float x = min(c.r, min(c.g, c.b));
  float offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
  c -= offset;
  float peak = max(c.r, max(c.g, c.b));
  if (peak < start) return c;
  const float d = 1.0 - start;
  float newPeak = 1.0 - d * d / (peak + d - start);
  c *= newPeak / peak;
  float g = 1.0 - 1.0 / (desat * (peak - newPeak) + 1.0);
  return mix(c, vec3(newPeak), g);
}

vec3 linearToSrgb(vec3 c) {
  c = max(c, vec3(0.0));
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}
vec3 srgbToLinear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}

// Triangular noise of ±1 step of 8-bit output: smooth gradients never band.
float dither() {
  vec2 p = gl_FragCoord.xy + u_frameRect.xy;
  return (hash12(p) + hash12(p + vec2(17.31, 43.79)) - 1.0) / 255.0;
}

float vignetteAt(vec2 uv) {
  return 1.0 - u_vignette * 0.62 * smoothstep(0.3, 1.42, length((uv - 0.5) * 2.0));
}

// Lit surface (linear) → display (sRGB).
vec3 finishLit(vec3 c) {
  c = neutralTonemap(c * u_exposure) * vignetteAt(frameUV());
  return linearToSrgb(c) + dither();
}
`;

// ── motion (shared by the main and shadow passes) ───────────────────────────
// Sway bends the whole plant from its base. motion.x is how far a point moves
// with the bend (0 at the base, 1 at the top, growing like height^1.5, the
// shape of a bent stalk); motion.w is the height where it is attached. A
// vertex moves with the stem at its anchor and turns with the stem's slope
// there, so a bloom rides and nods with its stalk and never comes loose.
// Flutter sends a slow ripple from the base of each blade to its tip.
const MOTION = /* glsl */ `
uniform float u_time;
uniform vec4 u_motion;  // sway, flutter, wind, plant height

// A gentle breeze: incommensurate sines never visibly repeat.
vec2 breeze(float t) {
  float x = sin(t * 0.61) * 0.5 + sin(t * 1.23 + 1.3) * 0.3 + sin(t * 2.11 + 4.2) * 0.2;
  float z = sin(t * 0.47 + 2.1) * 0.6 + sin(t * 1.07 + 0.7) * 0.4;
  return vec2(x, z * 0.45);
}

void applyMotion(inout vec3 p, inout vec3 n, vec2 uv, vec4 m, vec4 shape, float kind) {
  float H = max(u_motion.w, 0.05);
  float t = u_time * mix(0.55, 2.3, u_motion.z);
  vec3 n0 = n;

  float A = u_motion.x * u_motion.x * mix(0.05, 0.11, u_motion.z) * H;  // displacement at the top
  if (A > 0.0) {
    vec2 g = breeze(t) * A;
    vec2 d = g * m.x;
    vec2 s = 1.5 * d / max(m.w, 0.05 * H);      // slope of the bent stem at the anchor
    vec3 om = vec3(s.y, 0.0, -s.x);             // small rotation that follows that slope
    vec3 rel = p - vec3(0.0, m.w, 0.0);
    p += cross(om, rel) + vec3(d.x, 0.0, d.y);
    n += cross(om, n);
  }

  float F = u_motion.y * mix(1.0, 1.8, u_motion.z);
  if (F > 0.0 && m.y > 0.0) {
    float wave = sin(t * 1.9 + m.z - uv.y * 2.6) * 0.65 + sin(t * 3.3 + m.z * 1.7 - uv.y * 4.4 + 1.0) * 0.35;
    if (kind < 1.5) {
      p += n0 * wave * F * 0.022 * m.y * m.y * shape.y;   // blades: scaled by their length
    } else {
      p += vec3(0.62, 0.22, 0.75) * wave * F * 0.03 * m.y;  // stamens swing a little
    }
  }
}
`;

// ── scene vertex shader (blades and bodies) ─────────────────────────────────
export const SCENE_VERT = HEADER + /* glsl */ `
layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec2 a_uv;
layout(location = 3) in vec4 a_motion;
layout(location = 4) in vec4 a_shape;
layout(location = 5) in vec4 a_info;   // kind, vein pattern, rand, open
layout(location = 6) in vec4 a_info2;  // whorl, bloom, species, 0

uniform mat4 u_model;  // model → view (rigid)
uniform mat4 u_proj;

out vec3 v_pos;
out vec3 v_nrm;
out vec2 v_uv;
out vec4 v_shape;
out vec3 v_mpos;
flat out vec4 v_info;
flat out vec4 v_info2;
` + MOTION + /* glsl */ `
void main() {
  vec3 p = a_position, n = a_normal;
  applyMotion(p, n, a_uv, a_motion, a_shape, a_info.x);
  vec4 vp = u_model * vec4(p, 1.0);
  v_pos = vp.xyz;
  v_nrm = mat3(u_model) * n;
  v_uv = a_uv;
  v_shape = a_shape;
  v_mpos = a_position;
  v_info = a_info;
  v_info2 = a_info2;
  gl_Position = u_proj * vp;
}`;

// ── shadow map ──────────────────────────────────────────────────────────────
// Drawn twice: depth from the key light (for self-shadowing), then, in
// colour from the wall's light, how much light gets through toward the
// backdrop: opaque parts write black, see-through petals multiply in their
// tint. The colour is blurred into the soft shadow on the backdrop.
export const SHADOW_VERT = HEADER + /* glsl */ `
layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec2 a_uv;
layout(location = 3) in vec4 a_motion;
layout(location = 4) in vec4 a_shape;
layout(location = 5) in vec4 a_info;
uniform mat4 u_lightMVP;
` + MOTION + /* glsl */ `
void main() {
  vec3 p = a_position, n = a_normal;
  applyMotion(p, n, a_uv, a_motion, a_shape, a_info.x);
  gl_Position = u_lightMVP * vec4(p, 1.0);
}`;

export const SHADOW_FRAG = HEADER + /* glsl */ `
uniform vec3 u_pass;  // light let through: 0 for opaque parts, a tint for see-through ones
out vec4 fragColor;
void main() { fragColor = vec4(u_pass, 1.0); }`;

// ── lighting ────────────────────────────────────────────────────────────────
const LIGHTING = /* glsl */ `
uniform vec3 u_L;            // unit vector toward the key light (view space)
uniform float u_keyI;        // key light strength
uniform float u_boxI;        // strength of the key's soft box in reflections
uniform float u_ambient;     // strength of the surroundings
uniform vec3 u_envTop, u_envBottom, u_envWall;  // studio surroundings (linear)
uniform highp sampler2DShadow u_shadowMap;
uniform mat4 u_lightVP;      // view space → light clip space
uniform vec4 u_shadowInfo;   // x: texel (uv), y: texel (model units), z: filter radius (texels), w: depth bias

// The studio seen in direction d: a bright ceiling, a darker floor, and the
// backdrop wall behind the flower (−z) reflecting its own colour.
vec3 envBase(vec3 d) {
  vec3 c = mix(u_envBottom, u_envTop, smoothstep(-0.75, 0.85, d.y));
  return mix(c, u_envWall, (1.0 - smoothstep(-0.8, 0.2, d.z)) * 0.8);
}

// The key light's large soft box, as seen in a reflection. Rougher surfaces see
// a wider, dimmer box, so highlights stay soft and never pinpoint.
float envBox(vec3 d, float rough) {
  float s = 0.03 + rough * rough * 0.85;  // lobe width in (1 − cos) units
  return u_boxI * 0.04 / s * exp(-(1.0 - dot(d, u_L)) / s);
}

// Soft visibility of the key light at a view-space point. nl is the geometric
// normal turned toward the light: offsetting along it keeps thin two-sided
// sheets from shadowing themselves.
float shadowAt(vec3 pos, vec3 nl) {
  // (a wider filter reaches further round a curve, so it needs more offset)
  vec3 p = pos + nl * (u_shadowInfo.y * (1.0 + 0.4 * u_shadowInfo.z)) + u_L * (u_shadowInfo.y * 0.6);
  vec3 s = (u_lightVP * vec4(p, 1.0)).xyz * 0.5 + 0.5;
  if (s.x <= 0.0 || s.y <= 0.0 || s.x >= 1.0 || s.y >= 1.0 || s.z >= 1.0) return 1.0;
  float r = u_shadowInfo.x * u_shadowInfo.z;
  float z = s.z - u_shadowInfo.w;
  float sum = 0.0;
#if LOW
  for (int i = 0; i < 4; i++) {
    vec2 o = vec2(float(i & 1), float(i >> 1)) - 0.5;
    sum += texture(u_shadowMap, vec3(s.xy + o * r, z));
  }
  return sum * 0.25;
#else
  // A Poisson disc turned a different way at every pixel: a regular grid
  // would print the shadow map's texels as stair steps; this leaves only a
  // fine, even grain.
  const vec2 DISC[12] = vec2[](
    vec2(-0.326, -0.406), vec2(-0.840, -0.074), vec2(-0.696, 0.457), vec2(-0.203, 0.621),
    vec2(0.962, -0.195), vec2(0.473, -0.480), vec2(0.519, 0.767), vec2(0.185, -0.893),
    vec2(0.507, 0.064), vec2(0.896, 0.412), vec2(-0.322, -0.933), vec2(-0.792, -0.598));
  float a = TAU * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  mat2 turn = mat2(cos(a), sin(a), -sin(a), cos(a));
  for (int i = 0; i < 12; i++) sum += texture(u_shadowMap, vec3(s.xy + turn * DISC[i] * r, z));
  return sum / 12.0;
#endif
}

float fresnel(float cosT, float f0, float rough) {
  return f0 + (max(1.0 - rough, f0) - f0) * pow(1.0 - cosT, 5.0);
}

`;

// ── blades: petals and leaves ───────────────────────────────────────────────
const BLADE_FRAG = /* glsl */ `
in vec3 v_pos;
in vec3 v_nrm;
in vec2 v_uv;
in vec4 v_shape;     // half-width at this v, blade length, arc length from the base
flat in vec4 v_info;   // kind (0 petal, 1 leaf), vein pattern, rand, open
flat in vec4 v_info2;  // whorl, bloom, species, palette
out vec4 fragColor;

// Colors come in palettes: 0 is the flower's own; a bouquet gives each kind
// of flower (and each add-on) its own. Petal, throat and edge per palette.
uniform vec3 u_pal[24];
uniform vec3 u_leafPal[8];
uniform vec3 u_spotColor, u_stem;
vec3 u_petal, u_throat, u_edge, u_leaf;   // this fragment's palette (set first thing in main)
float spotsOn;
uniform float u_spots, u_veins, u_edgeTint, u_translucency, u_gloss, u_irid, u_sparkle;
uniform float u_time;

// Parallel veins (lily tepals and leaves). Evenly spaced in u, which is scaled
// by the blade's width, so they spread where the blade is wide and converge at
// the tip and the claw, as real parallel venation does.
// Returns (vein mask, midrib mask, relief slope across the blade).
vec3 veinsParallel(float u, float v, float hw, float len, float rnd, float px) {
  float n = clamp(floor(len * 16.0), 6.0, 13.0);  // veins on each side of the midrib
  float uw = u + 0.022 * sin(v * 9.0 + rnd * 40.0) * (1.0 - abs(u)) * v;
  float c = uw * n;
  float k = floor(c + 0.5);
  float d = abs(c - k) / n * hw;
  float spacing = hw / n;
  float w = 0.0009 * mix(0.65, 1.3, hash11(k * 7.13 + rnd * 91.0));
  float ends = smoothstep(0.02, 0.14, v) * (1.0 - smoothstep(0.8, 0.99, v));
  float fade = smoothstep(2.5 * px + 3.0 * w, 6.0 * px + 6.0 * w, spacing) * ends;
  float m = aaLine(d, w, px) * fade * mix(0.45, 1.0, hash11(k * 3.1 + rnd * 17.0));
  float mid = aaLine(abs(uw) * hw, 0.0016 + 0.0016 * (1.0 - v), px)
            * smoothstep(0.0, 0.04, v) * (1.0 - smoothstep(0.7, 0.98, v));
  // relief: a soft corrugation with the veins in the furrows, and the nectary
  // groove along the midrib near the base (both smooth, so they never alias).
  // Each furrow has its own depth and drifts a little, so the ridges never
  // line up like a sheet of corrugated plastic.
  float ridge = 0.35 + 0.65 * sat(0.5 + 0.9 * gnoise(vec2(c * 0.8 + rnd * 17.0, v * 2.0)));
  float slope = 0.09 * ridge * sin(TAU * c + 0.6 * gnoise(vec2(c * 0.7, v * 4.0))) * smoothstep(3.0 * px, 8.0 * px, spacing) * ends;
  float wg = 0.004 + 0.006 * (1.0 - v);
  float x = uw * hw / wg;
  slope += 0.75 * x * exp(-x * x) * (1.0 - smoothstep(0.15, 0.6, v)) * smoothstep(1.5 * px, 4.0 * px, wg);
  return vec3(max(m, mid), mid, slope);
}

// Forking veins: primaries radiate from the base (or the leaf's centre) and
// split twice on the way out. Folding the distance to the cell centre gives
// the forks without any branching code: |g − a| doubles a line into two.
// c: position across the fan in cells, cellW: cell width (model units).
float veinsForked(float c, float v, float cellW, float f1, float f2, float rnd, float px, out float primary) {
  float ci = floor(c);
  float g = abs(fract(c) - 0.5);
  float h = hash11(ci * 13.7 + rnd * 71.0);
  float v1 = f1 + 0.16 * h, v2 = f2 + 0.12 * fract(h * 7.3);
  float s1 = smoothstep(v1, v1 + 0.16, v), s2 = smoothstep(v2, v2 + 0.14, v);
  float d1 = abs(g - 0.25 * s1);
  float d2 = abs(d1 - 0.125 * s2);
  float w = 0.0011 * mix(1.0, 0.7, s1) * mix(1.0, 0.75, s2);
  float spacing = cellW * mix(1.0, 0.5, s1) * mix(1.0, 0.5, s2);
  float fade = smoothstep(2.5 * px + 3.0 * w, 6.0 * px + 6.0 * w, spacing);
  primary = aaLine(g * cellW, 0.0016 * (1.0 - s1 * 0.5), px) * smoothstep(2.0 * px, 5.0 * px, cellW);
  return aaLine(d2 * cellW, w, px) * fade;
}

// The fine net between the main veins: borders of stretched Voronoi cells.
float veinNet(vec2 p, float cell, float px) {
  vec2 q = p / cell;
  vec2 i = floor(q), f = fract(q);
  float d1 = 8.0, d2 = 8.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(float(x), float(y));
      float d = length(g + hash22(i + g) - f);
      if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) { d2 = d; }
    }
  }
  float e = (d2 - d1) * 0.5 * cell;
  return aaLine(e, 0.00042, px) * smoothstep(4.0 * px, 9.0 * px, cell);
}

// The same net as living tissue grows it: the cells are warped so their walls
// curve, and each wall has its own weight. p and the cell size are in model
// units, stretched along the blade by the caller; w is the half-width.
float veinNetOrganic(vec2 p, float cell, float w, float px) {
  vec2 q = p / cell;
  q += 0.34 * vec2(gnoise(q * 0.42 + 3.1), gnoise(q * 0.42 + 17.3));
  vec2 i = floor(q), f = fract(q);
  float d1 = 8.0, d2 = 8.0;
  vec2 c1 = vec2(0.0), c2 = vec2(0.0);
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(float(x), float(y));
      vec2 c = i + g;
      float d = length(g + hash22(c) - f);
      if (d < d1) { d2 = d1; c2 = c1; d1 = d; c1 = c; } else if (d < d2) { d2 = d; c2 = c; }
    }
  }
  float e = (d2 - d1) * 0.5 * cell;
  float weight = mix(0.55, 1.25, hash12(c1 + c2 * 1.7));   // the same along a wall, from either side
  return aaLine(e, w * weight, px) * smoothstep(4.0 * px, 9.0 * px, cell);
}

// Between parallel veins (vc: position across them, in veins): a fainter vein
// halfway between each pair (the cross-veins come from the net).
float veinsBetween(float vc, float spacing, float px) {
  float d = abs(fract(vc) - 0.5) * spacing;
  float w2 = 0.00042;
  return aaLine(d, w2, px) * smoothstep(2.5 * px + 3.0 * w2, 6.0 * px + 6.0 * w2, spacing * 0.5) * 0.7;
}

// Spots on natural petals: raised papillae near the throat with irregular
// outlines, larger toward the heart. Returns (coverage, slope across, along).
vec3 spotsRaised(vec2 bp, float v, float au, float rnd, float px) {
  float region = smoothstep(0.05, 0.13, v) * (1.0 - smoothstep(0.22, 0.62, v)) * (1.0 - smoothstep(0.45, 0.92, au));
  float cell = 0.0145;
  vec2 q = vec2(bp.x, bp.y * 0.62) / cell;
  vec2 i = floor(q), f = fract(q) - 0.5;
  vec4 h = hash42(i + rnd * 37.0);
  float present = step(h.x, region * mix(0.3, 1.0, u_spots));
  if (present < 0.5) return vec3(0.0);
  vec2 o = f - (h.yz - 0.5) * 0.4;
  o.y *= 0.62;  // undo the stretch: round in cell units, elongated on the petal
  float r = mix(0.12, 0.28, h.w * h.w) * mix(0.65, 1.0, u_spots) * mix(1.15, 0.8, smoothstep(0.1, 0.45, v));
  // the outline wobbles: no two spots quite the same shape
  r *= 1.0 + 0.2 * gnoise(o / r * 1.2 + h.yz * 31.0) + 0.08 * gnoise(o / r * 3.1 - h.zy * 17.0);
  float d = length(o) / r;
  float cov = aaLine(length(o) * cell, r * cell, px);
  // a low dome: the light catches one side of it
  vec2 g = -o / r * 0.45 * (1.0 - smoothstep(0.7, 1.15, d)) * smoothstep(1.0 * px, 3.0 * px, r * cell);
  return vec3(cov, g);
}

// Spots on the inner surface near the throat, a little elongated along the
// tepal, thinning out toward the middle and the margins.
float spotsAt(vec2 bp, float v, float au, float rnd, float px) {
  float region = smoothstep(0.05, 0.13, v) * (1.0 - smoothstep(0.22, 0.62, v)) * (1.0 - smoothstep(0.45, 0.92, au));
  float cell = 0.0145;
  vec2 q = vec2(bp.x, bp.y * 0.62) / cell;
  vec2 i = floor(q), f = fract(q) - 0.5;
  vec4 h = hash42(i + rnd * 37.0);
  float present = step(h.x, region * mix(0.3, 1.0, u_spots));
  vec2 c = (h.yz - 0.5) * 0.4;
  vec2 o = f - c;
  o.y *= 0.62;  // undo the stretch: round in cell units, elongated on the petal
  float r = mix(0.13, 0.27, h.w * h.w) * mix(0.65, 1.0, u_spots);
  return present * aaLine(length(o) * cell, r * cell, px);
}

#if MATERIAL == 1
// The foil's colours in the order the grooves spread them: rose, gold, mint,
// aqua and lilac. The gems are cut in the same colours.
vec3 foilKey(float i) {
  return i < 1.0 ? vec3(1.0, 0.3, 0.62) : i < 2.0 ? vec3(1.0, 0.75, 0.2) : i < 3.0 ? vec3(0.3, 1.0, 0.55)
       : i < 4.0 ? vec3(0.2, 0.78, 1.0) : vec3(0.62, 0.38, 1.0);
}
// A smooth turn round those colours, as a tint that keeps the brightness, so
// the colour sits in the pearl instead of darkening it.
vec3 foilHue(float t) {
  t = fract(t) * 5.0;
  float i = floor(t);
  vec3 c = mix(foilKey(i), foilKey(mod(i + 1.0, 5.0)), smoothstep(0.0, 1.0, t - i));
  return c / luma(c);
}
#endif

void main() {
  int pal = clamp(int(v_info2.w + 0.5), 0, 7);
  u_petal = u_pal[pal * 3]; u_throat = u_pal[pal * 3 + 1]; u_edge = u_pal[pal * 3 + 2]; u_leaf = u_leafPal[pal];
  // freckles belong to lilies (and to a single flower's own palette)
  spotsOn = pal == 0 || pal == 2 ? 1.0 : 0.0;
  bool leaf = v_info.x > 0.5;
  int pattern = int(v_info.y + 0.5);
  float rnd = v_info.z, open = v_info.w;
  bool inner = gl_FrontFacing;

  float u = clamp(v_uv.x, -1.0, 1.0), v = clamp(v_uv.y, 0.0, 1.0), au = abs(u);
  float hw = max(v_shape.x, 1e-4), len = max(v_shape.y, 1e-3);
  float arc = v_shape.z > 0.0 ? v_shape.z : v * len;

  // Blade-plane coordinates in model units (polar for the round lotus leaf).
  vec2 bp = pattern == 2 ? arc * vec2(cos(u * PI), sin(u * PI)) : vec2(u * hw, arc);
  vec2 fw = fwidth(bp);
  float px = max(max(fw.x, fw.y), 1e-6);

  vec3 ng = normalize(v_nrm);
  if (!inner) ng = -ng;
  vec3 V = normalize(-v_pos);
  // keep interpolated normals from facing away near silhouettes
  ng = normalize(ng + V * max(0.0, 0.08 - dot(ng, V)));

  // Surface directions of +bp.x and +bp.y (a cotangent frame from screen
  // derivatives): relief and the facets of the pearl gems tilt along them.
  vec3 dpx = dFdx(v_pos), dpy = dFdy(v_pos);
  vec2 dbx = dFdx(bp), dby = dFdy(bp);
  vec3 tA = cross(dpy, ng) * dbx.x + cross(ng, dpx) * dby.x;
  vec3 tB = cross(dpy, ng) * dbx.y + cross(ng, dpx) * dby.y;
  tA = tA / max(length(tA), 1e-12);
  tB = tB / max(length(tB), 1e-12);

  // ── pattern masks and relief ──
  // slope: gradient of a small height field over the blade plane (analytic,
  // band-limited), tilting the normal along tA / tB
  float vein = 0.0, mid = 0.0;
  vec2 slope = vec2(0.0);
  // vc: position across the main veins (in veins, a vein at each whole
  // number): margins and the throat run out a little along each vein.
  // fineV: the finest order of veins (veil), drawn fainter than the rest.
  float vc = 0.0, fineV = 0.0;
  // the net between the veins, set up per pattern and drawn once below
  vec2 netP = vec2(0.0);
  float netCell = 1.0, netW = 0.0, netK = 0.0;
  if (pattern == 0) {
    vec3 vm = veinsParallel(u, v, hw, len, rnd, px);
    vein = vm.x; mid = vm.y; slope.x = vm.z;
#if MATERIAL != 1
    float nv = clamp(floor(len * 16.0), 6.0, 13.0);
    vc = (u + 0.022 * sin(v * 9.0 + rnd * 40.0) * (1.0 - au) * v) * nv;
#if MATERIAL == 2
    float ends = smoothstep(0.04, 0.2, v) * (1.0 - smoothstep(0.78, 0.97, v));
    fineV = veinsBetween(vc, hw / nv, px) * ends;
    netP = vec2(vc * hw / nv, arc * 0.4 + rnd); netCell = hw / nv * 0.9; netW = 0.00028; netK = 0.8 * ends;
#endif
#endif
  } else if (pattern == 1) {
    float n0 = 11.0;
    float uw = u + (0.03 * sin(v * 6.0 + rnd * 30.0) + 0.012 * sin(v * 17.0 + u * 4.0)) * (1.0 - u * u);
    float c = (uw + 1.0) * 0.5 * n0, cellW = 2.0 / n0 * hw, prim;
    vein = veinsForked(c, v, cellW, 0.3, 0.6, rnd, px, prim);
    vein = max(vein, prim);
    mid = prim * (1.0 - smoothstep(0.5, 1.5, abs(uw) * n0 * 0.5));
    slope.x = 0.1 * sin(TAU * c) * smoothstep(3.0 * px, 8.0 * px, cellW) * smoothstep(0.03, 0.2, v);
    vc = c - 0.5;
#if !LOW
#if MATERIAL == 1
    vein = max(vein, veinNet(vec2(bp.x, bp.y * 0.55), 0.018, px) * 0.6 * smoothstep(0.08, 0.3, v));
#endif
#endif
    netP = vec2(bp.x, bp.y * 0.55) + rnd;
#if MATERIAL == 2
    netCell = 0.011; netW = 0.0003; netK = smoothstep(0.06, 0.25, v);
#else
    netCell = 0.016; netW = 0.00042; netK = 0.6 * smoothstep(0.08, 0.3, v);
#endif
  } else {
    float n0 = 21.0;
    float c = (u + 1.0) * 0.5 * n0 + 0.08 * sin(v * 9.0 + rnd * 20.0), cellW = TAU / n0 * arc, prim;
    vein = veinsForked(c, v, cellW, 0.38, 0.68, rnd, px, prim);
    vein = max(vein, prim * smoothstep(0.02, 0.06, v));
    mid = prim;
    // radial ribs: the slope runs around the leaf
    float th = u * PI;
    slope = vec2(-sin(th), cos(th)) * 0.035 * sin(TAU * c) * smoothstep(3.0 * px, 8.0 * px, cellW);
#if !LOW
#if MATERIAL == 1
    vein = max(vein, veinNet(bp, 0.028, px) * 0.55 * smoothstep(0.1, 0.35, v));
#endif
#endif
    netP = bp + rnd;
#if MATERIAL == 2
    netCell = 0.016; netW = 0.0004; netK = smoothstep(0.08, 0.3, v);
#else
    netCell = 0.028; netW = 0.00042; netK = 0.55 * smoothstep(0.1, 0.35, v);
#endif
  }
#if MATERIAL != 1 && !LOW
  if (netK > 0.0) {
    float net = veinNetOrganic(netP, netCell, netW, px) * netK;
#if MATERIAL == 2
    fineV = max(fineV, net);
#else
    vein = max(vein, net);
#endif
  }
#endif
  vein *= sat(u_veins * 1.4);
  fineV *= sat(u_veins * 1.4);
  slope *= u_veins;

  // distance to the outline (model units): margins, and the rim of round leaves
  float dEdge = pattern == 2 ? (1.0 - v) * len : (1.0 - au) * hw;
  // lily margins colour all along the edge; lotus colour gathers toward the tip
  float tipness = pattern == 2 ? v
                : pattern == 1 ? sat(v * 0.82 + au * au * v * 0.3)
                : max(au, smoothstep(0.55, 1.0, v));
  float band = mix(0.12, 0.7, u_edgeTint);
#if MATERIAL == 1
  float edgeGrad = smoothstep(1.0 - band, 1.0, tipness);
  float spot = (!leaf && inner && u_spots * spotsOn > 0.0) ? spotsAt(bp, v, au, rnd, px) * step(0.15, open) : 0.0;
#else
  // A clean boundary where the margin colour begins, as on a real petal: it
  // runs out a little along each vein and wanders gently, so it reads as
  // grown, not airbrushed. Lotus colour still deepens softly toward the tip.
  if (pattern == 0) tipness = 1.0 - (1.0 - au) * (1.0 - smoothstep(0.6, 1.0, v));
  float streak = pattern == 2 ? 0.0 : pow(0.5 + 0.5 * cos(TAU * vc), 4.0);
  float wander = gnoise(vec2(vc * 0.55 + rnd * 11.0, v * 4.0));
  float b0 = 1.0 - band * 0.55 * (1.0 - 0.25 * streak - 0.25 * wander);
  float tw = pattern == 0 ? band * 0.09 : band * 0.4;
  tw = max(tw, fwidth(tipness) * 0.75);
  float edgeGrad = smoothstep(b0 - tw, b0 + tw, tipness);
  float spot = 0.0;
  if (!leaf && inner && u_spots * spotsOn > 0.0 && open > 0.15) {
    vec3 sr = spotsRaised(bp, v, au, rnd, px);
    spot = sr.x;
    slope += sr.yz;
  }
#endif

#if MATERIAL == 1
  // Nacre: slow fields vary the foil's colour and decide where it rests;
  // fine irregular streaks along the grain give it its brushed texture.
  vec2 sp = bp + rnd * 3.1;
  float warp = gnoise(sp * vec2(6.0, 2.0));
  float filmField = gnoise(vec2(sp.x * 10.0 + warp * 0.5, sp.y * 3.0));
  float patchN = gnoise(vec2(sp.x * 6.0 - warp * 0.4, sp.y * 2.0 + 3.7));
  // three octaves of streaks, each fading out before it gets finer than a few pixels
  float sx = sp.x + warp * 0.015;
  float fadeA = smoothstep(2.0 * px, 5.0 * px, 1.0 / 360.0), fadeB = smoothstep(2.0 * px, 5.0 * px, 1.0 / 150.0);
  float fine = gnoise(vec2(sx * 360.0, sp.y * 30.0)) * 0.4 * fadeA
             + gnoise(vec2(sx * 150.0, sp.y * 20.0 + 1.3)) * 0.35 * fadeB
             + gnoise(vec2(sx * 60.0, sp.y * 12.0 + 4.1)) * 0.25;
  fine /= 0.25 + 0.35 * fadeB + 0.4 * fadeA;   // the same contrast at any distance
  float fineDetail = 0.3 + 0.7 * fadeB;   // how much streak detail this pixel can show
  // nacre is smooth: its grain shows in the sheen, not as ridges in the shading
  slope *= 0.45;
#endif

  vec3 N = normalize(ng - slope.x * tA - slope.y * tB);
#if MATERIAL == 1
  N = normalize(N - tA * fine * 0.03 * fineDetail);
#endif

  // ── colour ──
  vec3 body = leaf ? u_leaf : u_petal;
  float starLen = mix(0.24, 0.46, exp(-au * au * 9.0));       // the throat runs further along the midrib
#if MATERIAL == 0
  // The throat colour fills a star round the heart and runs out along the
  // veins, the way nectar guides do, fading over a short distance.
  float tf = (pattern == 0 ? 0.3 * streak : 0.0) + 0.12 * wander;
  float throatM = 1.0 - smoothstep(starLen * (0.45 + tf), starLen * (0.95 + tf), v);
  if (!inner && !leaf) throatM *= 0.35;   // seen from outside, only a hint shows through
#else
  float throatM = 1.0 - smoothstep(0.0, starLen, v);
  throatM *= throatM * (3.0 - 2.0 * throatM);
#endif
  vec3 throatC = leaf ? u_leaf * vec3(1.12, 1.18, 0.82) + 0.01 : u_throat;
  vec3 col = mix(body, throatC, throatM * (leaf ? 0.5 : 1.0));

  if (!leaf) {
#if MATERIAL != 2
    col = mix(col, u_edge, edgeGrad * sat(u_edgeTint * 1.6));
#endif
    // young buds are greener toward the base
    col = mix(col, u_stem * 1.4 + 0.02, (1.0 - smoothstep(0.0, 0.7, v)) * (1.0 - smoothstep(0.05, 0.4, open)) * 0.55);
    if (!inner) {
      // the outer surface is a little paler, with a greenish midrib near the base
      col = mix(col, vec3(luma(col)), 0.12) * 1.02;
      col = mix(col, u_stem * 1.5 + 0.03, mid * (1.0 - smoothstep(0.05, 0.5, v)) * 0.35);
#if MATERIAL == 0
      // and a fresh green flush where the tepal leaves the stalk
      col = mix(col, mix(col, u_stem * 1.6 + 0.04, 0.6), (1.0 - smoothstep(0.0, 0.12, v)) * 0.6);
#endif
    }
  } else if (!inner) {
    col = mix(col, vec3(luma(col)), 0.25) * 1.15 + 0.01;  // leaf undersides are paler
  }

  // the throat is shaded by the tepals around it (less so in luminous nacre)
  float ao = inner ? mix(MATERIAL == 1 ? 0.74 : 0.5, 1.0, smoothstep(0.0, 0.42, v)) : mix(0.78, 1.0, smoothstep(0.0, 0.3, v));
  if (leaf || pattern == 2) ao = 1.0;

  // ── light ──
  float NdL = dot(N, u_L);
  float NdV = max(dot(N, V), 0.02);
  vec3 nl = dot(ng, u_L) >= 0.0 ? ng : -ng;
  float vis = shadowAt(v_pos, nl);
  vec3 R = reflect(-V, N);

#if MATERIAL == 2
  // ── veil: pale tissue you see through, lit from within; veins in three
  // orders (main veins, their forks, the net between) and a fine, crisp
  // margin, all in the edge colour ──
  float mw = mix(0.0011, 0.0019, u_edgeTint);                 // half-width of the margin line
  float margin = aaLine(dEdge, mw, px);
  // a narrow flush of colour just inside it
  float flush = exp(-max(dEdge - mw, 0.0) / mix(0.0028, 0.0085, u_edgeTint)) * (1.0 - margin);
  // and a soft blush toward the tips, strongest on lotus petals
  float tip = smoothstep(1.0 - band, 1.0, tipness) * mix(0.22, 0.8, u_edgeTint) * (pattern == 1 ? 1.0 : 0.55);
  float veinMix = max(vein, fineV * 0.55);
  float veinA = max(vein * mix(0.55, 0.95, u_veins), fineV * mix(0.22, 0.5, u_veins));

  vec3 tissue = mix(col, vec3(luma(col)), 0.15);   // the body: pale, a little quieter than the petal colour
  tissue = mix(tissue, u_edge, tip);
  tissue = mix(tissue, u_edge, flush * 0.85);
  tissue = mix(tissue, u_edge, veinMix);
  tissue = mix(tissue, u_edge, margin);
  tissue = mix(tissue, u_spotColor, spot);

  float a = mix(0.46, 0.18, u_translucency);
  a = 1.0 - pow(1.0 - a, 1.0 / max(abs(dot(ng, V)), 0.25));  // a longer path through the tissue at grazing angles
  a = max(a, tip * 0.85);
  a = max(a, flush * mix(0.4, 0.8, u_edgeTint));
  a = max(a, veinA);
  a = max(a, margin * 0.95);
  a = max(a, spot * 0.9);

  float sh = mix(1.0, vis, 0.5);
  float diffuse = (abs(NdL) * 0.55 + 0.45) * sh;               // lit through from either side
  vec3 lit = tissue * (envBase(N) * u_ambient * 1.25 + u_keyI * 0.62 * diffuse);
  float rough = mix(0.42, 0.18, u_gloss);   // from dry tissue to a dewy sheen
  lit += (envBase(R) * u_ambient + envBox(R, rough) * sh) * fresnel(NdV, 0.03, rough) * mix(0.4, 1.1, u_gloss);
  // Light scattered inside the tissue: the body glows without hiding what is
  // behind it. It shows most against a darker ground, as it would.
  float bodyness = (1.0 - max(max(veinMix, margin), max(flush, spot)));
  float glow = mix(0.04, 0.24, u_translucency) * (1.0 - 0.75 * luma(u_envWall)) * bodyness * (1.0 - a);
  fragColor = vec4(finishLit(lit) * (a + glow), a);
#else
#if MATERIAL == 1
  if (spot > 0.0) col = mix(col, u_spotColor, spot);
  float veinShade = leaf ? 1.0 + vein * 0.28 * u_veins : 1.0 - vein * 0.16 * u_veins;
  col *= veinShade;
#else
  if (spot > 0.0) col = mix(col, u_spotColor, spot);
  // Petal veins carry a little more pigment: a deeper, clearer shade of the
  // colour they cross, never grey. Leaf veins are paler than the blade.
  if (leaf) col *= 1.0 + vein * 0.28 * u_veins;
  else col = mix(col, col * mix(vec3(1.0), col, 0.55) * 0.92, vein * mix(0.25, 0.7, u_veins));
#endif
  // a little natural unevenness in the tissue
  col *= 1.0 + 0.05 * gnoise(bp * 9.0 + rnd * 13.0) + 0.03 * gnoise(bp * 31.0 - rnd * 7.0);

  vec3 albedo = col;
  // Shadows from thin petals still let some light through, tinted by the
  // petal, so shade on a bloom stays luminous rather than grey. Nacre passes
  // more of it, and its shade takes the cool colour of the room.
#if MATERIAL == 1
  float sh = mix(1.0, vis, 0.6);
  vec3 shc = mix(mix(u_envWall * 1.15, albedo, 0.45) * 0.74, vec3(1.0), vis);
#else
  // In the shade of another petal the light that remains has come through
  // it, so it takes the petal's colour; thin margins pass the most of it.
  float sh = mix(1.0, vis, 0.7);
  float thinEdge = pattern == 2 ? 0.0 : smoothstep(0.6, 1.0, max(au, v * v));
  vec3 through = albedo * mix(vec3(1.0), albedo, 0.5);
  vec3 shc = mix(through * mix(0.6, 0.75, thinEdge) + mix(0.08, 0.16, thinEdge), vec3(1.0), vis);
#endif
  float trans = u_translucency * (leaf ? 0.45 : 1.0);
  float thin = mix(0.8, 1.25, smoothstep(0.4, 1.0, au)) * (1.0 - vein * 0.25);
  // light through a thin sheet is filtered by it: deeper and more saturated
  vec3 tcol = albedo * mix(vec3(1.0), albedo, 0.6);

  // wrapped diffuse: thin petals scatter light softly past the terminator
  float wrap = 0.3;
  float diff = max(NdL + wrap, 0.0) / ((1.0 + wrap) * (1.0 + wrap));
  vec3 lit = albedo * u_keyI * diff * shc;
  lit += tcol * u_keyI * max(-NdL, 0.0) * 0.85 * trans * thin * shc;
  lit += albedo * envBase(N) * u_ambient * ao;
  lit += tcol * envBase(-N) * u_ambient * trans * 0.45 * ao;

#if MATERIAL == 1
  // ── pearl: glossy nacre with a holographic foil sheen ──
  float rough = mix(0.5, 0.26, u_gloss);
  float F = fresnel(NdV, 0.05, rough);
  vec3 env = envBase(R) * u_ambient + envBox(R, rough) * sh;
  // a pearly sheen everywhere, warmer facing you and cooler at grazing angles
  vec3 nacre = mix(vec3(0.95, 0.98, 1.0), vec3(1.0, 0.96, 0.97), smoothstep(0.2, 0.9, NdV));
  float luster = pow(sat(dot(R, u_L) * 0.5 + 0.5), 6.0) * u_keyI * sh;
  lit += (env * F * mix(0.7, 1.4, u_gloss) + luster * 0.14 * mix(0.5, 1.0, u_gloss)) * nacre;
  // light scattered inside the nacre keeps its shaded side luminous, cool like
  // the room; light gathered between the tepals warms the throat
  lit += mix(u_envWall, albedo, 0.4) * (1.0 - diff) * u_keyI * 0.12 * ao;
  if (!leaf) lit += u_throat * throatM * u_keyI * 0.12 * (0.5 + 0.5 * u_translucency) * (inner ? 1.0 : 0.4);

  // Holographic foil: fine grooves along the grain (tB) diffract the light. A
  // groove sends colour to the eye where the half vector is square to it, and
  // the angle picks the colour, so bands of colour cross each petal where its
  // curve catches the light, and glide as it moves. The key light makes one
  // set of bands; the big soft light above the camera, a second.
  const vec3 SKY = normalize(vec3(-0.2, 0.55, 0.81));
  float jit = fine * 0.12 + 0.07 * filmField;          // each streak tilts a little: brushed band edges
  float bw = mix(0.38, 0.24, u_gloss);
  vec3 Hk = u_L + V, Hs = SKY + V;
  float ak = dot(normalize(Hk), tB) + jit, aS = dot(normalize(Hs), tB) + jit;
  float rest = smoothstep(-0.08, 0.25, patchN);        // white nacre rests between bands
  // crisp dashes, kept a pixel soft so they never shimmer
  float fwf = fwidth(fine) + 0.015;
  float brushed = mix(0.4, 1.0, smoothstep(0.02 - fwf, 0.02 + fwf, fine)) * rest;
  float kAmt = exp(-ak * ak / (bw * bw)) * sat(dot(N, u_L) + 0.35) * mix(0.35, 1.0, sh) * brushed;
  float sAmt = exp(-aS * aS / (bw * bw)) * sat(dot(N, SKY) + 0.2) * 0.55 * brushed;
  float tint = rnd + 0.15 * filmField + 0.2 * fine;   // each petal and each streak a little different
  vec3 hk = foilHue(0.6 * abs(ak) + 0.35 * abs(dot(Hk, tA)) + tint);
  vec3 hs = foilHue(0.6 * abs(aS) + 0.35 * abs(dot(Hs, tA)) + tint + 0.3);
  float holo = leaf ? 0.0 : sat((kAmt + sAmt) * u_irid * 2.4) * (0.75 + 0.25 * open);
  // where the bands meet, the stronger one shows its own colour (an average would grey them)
  vec3 hue = mix(vec3(1.0), mix(hs, hk, smoothstep(-0.15, 0.15, kAmt - sAmt)), 0.95);
  lit = mix(lit, lit * hue, holo * 0.85);
  lit += hue * holo * 0.06 * u_keyI;
  // and a faint film everywhere, so the body is never plain white
  lit *= mix(vec3(1.0), foilHue(0.8 * filmField + 0.6 * NdV), leaf ? 0.0 : u_irid * 0.05);

  // Gems near the heart of the petal: glass beads, each one jewel colour,
  // lying in loose rows along the veins. A bead gathers the petal's own light,
  // so it is never darker than the petal under it.
  if (inner && !leaf && u_sparkle > 0.0) {
    float dens = smoothstep(0.06, 0.14, v) * (1.0 - smoothstep(0.32, 0.7, v)) * (1.0 - smoothstep(0.25, 0.75, au));
    vec2 cell = vec2(0.02), q = bp / cell;
    if (pattern == 0) {
      // cells two veins wide, centred on a vein (as in veinsParallel)
      float nv = clamp(floor(len * 16.0), 6.0, 13.0);
      float uw = u + 0.022 * sin(v * 9.0 + rnd * 40.0) * (1.0 - au) * v;
      cell.x = 2.0 * hw / nv;
      q = vec2(uw * nv * 0.5 + 0.5, arc / cell.y);
    } else {
      dens *= 0.6;   // broad lotus petals: fewer, so they stay a scatter
    }
    vec2 gi = floor(q), gf = fract(q) - 0.5;
    vec4 h = hash42(gi + 7.0 + rnd * 53.0);
    if (h.x < dens * mix(0.15, 0.55, u_sparkle)) {
      float rr = min(mix(0.003, 0.0054, h.w * h.w), 0.42 * cell.x);      // radius (model units)
      vec2 o = (gf - vec2(h.y - 0.5, h.z - 0.5) * vec2(0.15, 0.4)) * cell;
      float d = length(o) / rr;
      float cov = aaLine(length(o), rr, px) * smoothstep(0.9 * px, 1.9 * px, rr);
      vec3 bn = normalize(ng + (tA * o.x + tB * o.y) / rr * 1.1);   // a tiny dome
      vec3 gr = reflect(-V, bn);
      float tw = 0.35 + 0.65 * pow(0.5 + 0.5 * sin(u_time * (0.8 + 1.4 * h.y) + h.z * TAU), 4.0);
      float ji = floor(fract(h.w * 7.0) * 5.0);
      vec3 jc = mix(foilKey(ji), foilKey(mod(ji + 1.0, 5.0)), 0.25 * sat(dot(bn, u_L)));
      vec3 gem = lit * mix(vec3(1.0), jc, 0.75) * (0.95 + 0.2 * (1.0 - d * d));
      gem *= 1.0 - 0.45 * smoothstep(0.55, 1.0, d);          // a refracting rim gives the bead an edge
      // light passing through the bead gathers on the side away from the light
      vec2 oo = o / rr + 0.45 * normalize(vec2(dot(u_L, tA), dot(u_L, tB)) + 1e-4);
      gem += jc * exp(-dot(oo, oo) * 9.0) * 0.3 * u_keyI * sh;
      float gl = max(dot(gr, u_L), 0.0);
      gem += (vec3(pow(gl, 40.0) * 3.0) + pow(gl, 10.0) * 0.45 * jc) * u_keyI * sh * tw;
      lit = mix(lit, gem, cov);
    }
  }
#else
  // ── natural: satin sheen ──
  float rough = leaf ? mix(0.55, 0.3, u_gloss) : mix(0.7, 0.32, u_gloss);
  float F = fresnel(NdV, 0.035, rough);
  vec3 env = envBase(R) * u_ambient + envBox(R, rough) * sh;
  lit += env * F * mix(0.5, 1.1, u_gloss) * mix(0.7, 1.0, ao);
#endif
  fragColor = vec4(finishLit(lit), 1.0);
#endif
}
`;

/** Blade fragment shader for a material: 'natural' | 'pearl' | 'veil'. */
export function bladeFrag(material, { low = false } = {}) {
  const m = { natural: 0, pearl: 1, veil: 2 }[material] ?? 0;
  return HEADER + `#define MATERIAL ${m}\n#define LOW ${low ? 1 : 0}\n` + COMMON + FINISH + LIGHTING + BLADE_FRAG;
}

// ── bodies: stems, filaments, anthers, pistil, lotus pod ────────────────────
const BODY = /* glsl */ `
in vec3 v_pos;
in vec3 v_nrm;
in vec2 v_uv;
in vec4 v_shape;      // w: the top of a bloom's stalk (stems), how deep in a seed pit (pod)
in vec3 v_mpos;
flat in vec4 v_info;   // kind (2 stem, 3 filament, 4 anther, 5 pistil, 6 pod, 7 paper, 8 ribbon, 9 berry), pattern, …
flat in vec4 v_info2;  // whorl, bloom, species, palette
out vec4 fragColor;

uniform vec3 u_stem, u_paper, u_paper2, u_ribbon;
uniform vec2 u_paperMat;   // the outer and inner wrap layers: 0 matte, 1 sheer, 2 mesh, 3 lace

// Wrap materials with holes: the share of a point that is thread (1) or open
// (0), from a pattern in the sheet's own plane, fading to its average where
// the pattern is finer than a pixel.
float meshMask(vec2 p, float px) {
  float f = 26.0;
  vec2 q = vec2(p.x + p.y, p.x - p.y) * 0.7071 * f;       // a diagonal net
  vec2 g = abs(fract(q) - 0.5);
  float w = 0.11, aa = max(px * f, 1e-4);
  float thread = smoothstep(0.5 - w - aa, 0.5 - w + aa, max(g.x, g.y));
  return mix(thread, 0.42, smoothstep(0.08, 0.3, px * f));
}
float laceMask(vec2 p, float px) {
  float f = 9.0;
  vec2 q = p * f;
  vec2 c = fract(q + vec2(0.5 * mod(floor(q.y), 2.0), 0.0)) - 0.5;   // rows offset like a weave
  float aa = max(px * f, 1e-4);
  // a flower in each cell: an open heart and six petal-shaped openings round it
  float open = 1.0 - smoothstep(0.08 - aa, 0.08 + aa, length(c));
  float a = atan(c.y, c.x), r = length(c);
  float petal = abs(fract(a / TAU * 6.0) - 0.5) * 2.0;     // 0 between petals, 1 mid-petal
  float pr = 0.16 + 0.1 * (1.0 - petal * petal);
  open = max(open, (1.0 - smoothstep(pr - aa, pr + aa, r)) * smoothstep(0.13 - aa, 0.13 + aa, r) * smoothstep(0.2, 0.5, 1.0 - petal));
  // and a fine net between the flowers
  vec2 g = abs(fract(q * 5.0) - 0.5);
  float net = smoothstep(0.32, 0.38, min(g.x, g.y)) * smoothstep(0.36, 0.42, r);
  open = max(open, net * 0.9);
  return mix(1.0 - open, 0.6, smoothstep(0.1, 0.35, px * f * 5.0));
}
uniform vec3 u_filamentPal[8], u_antherPal[8], u_pistilPal[8], u_stigmaPal[8], u_podPal[8];
uniform float u_bodyGloss;

void main() {
  int kind = int(v_info.x + 0.5);
  int pal = clamp(int(v_info2.w + 0.5), 0, 7);
  vec3 u_filament = u_filamentPal[pal], u_anther = u_antherPal[pal], u_pistil = u_pistilPal[pal];
  vec3 u_stigma = u_stigmaPal[pal], u_pod = u_podPal[pal];
  vec3 N = normalize(v_nrm);
  // paper and ribbon are sheets, seen from either side
  if ((kind == 7 || kind == 8) && !gl_FrontFacing) N = -N;
  vec3 V = normalize(-v_pos);
  N = normalize(N + V * max(0.0, 0.05 - dot(N, V)));
  float u = v_uv.x, v = v_uv.y;

  // pixel footprint, so fine texture fades out instead of shimmering when small
  float px = length(fwidth(v_mpos));
  float du = fwidth(u);

  vec3 albedo = u_stem;
  float rough = 0.5, trans = 0.0, sheen = 0.0, ao = 1.0, f0 = 0.035, alpha = 1.0;
  if (kind == 2) {
    // stem: faint lengthwise ridges, a waxy sheen
    float r = sin(u * TAU * 16.0) * (1.0 - smoothstep(0.12, 0.35, du * 16.0));
    albedo = u_stem * (0.94 + 0.06 * r);
    // where a bloom's stalk ends inside the flower, it is the ovary at the
    // foot of the pistil, and takes its colour where you look into the bloom
    // (seen from the side, past the tepal bases, it stays green)
    albedo = mix(albedo, u_pistil, smoothstep(0.0, 0.4, v_shape.w) * smoothstep(0.35, 0.75, dot(N, V)));
    rough = mix(0.5, 0.26, u_bodyGloss); trans = 0.15;
  } else if (kind == 3) {
    albedo = u_filament;
    rough = 0.45; trans = 0.8;
    ao = mix(0.85, 1.0, smoothstep(0.0, 0.3, v));
  } else if (kind == 4) {
    // anther: velvety pollen, a dry granular surface with a soft, dusty rim,
    // and the seam between its two halves running down each side
    float g = gnoise(v_mpos.xy * 240.0 + v_mpos.z * 37.0) * 0.6 * smoothstep(1.5 * px, 4.0 * px, 1.0 / 240.0)
            + gnoise(v_mpos.yz * 620.0) * 0.4 * smoothstep(1.5 * px, 4.0 * px, 1.0 / 620.0);
    float seam = exp(-pow((fract(u * 2.0) - 0.5) / 0.07, 2.0)) * (1.0 - smoothstep(0.5, 1.5, fwidth(u) * 2.0 / 0.07));
    albedo = u_anther * (0.82 + 0.45 * g) * (1.0 - 0.3 * seam);
    rough = 1.0; sheen = 0.9; f0 = 0.0;
  } else if (kind == 5) {
    float tip = smoothstep(0.9, 0.97, v);
    albedo = mix(u_pistil, u_stigma, tip);
    rough = mix(0.45, 0.3, tip); trans = 0.35;
    ao = mix(0.85, 1.0, smoothstep(0.0, 0.3, v));
  } else if (kind == 7) {
    // wrapping: matte florist paper, sheer organza, a mesh net or lace
    bool inner = v_info.y > 0.5;
    int mat = int((inner ? u_paperMat.y : u_paperMat.x) + 0.5);
    albedo = inner ? u_paper2 : u_paper;
    // the pattern lies in the sheet's own plane
    vec3 nm = abs(normalize(cross(dFdx(v_mpos), dFdy(v_mpos))));
    vec2 sp = nm.x > nm.y && nm.x > nm.z ? v_mpos.yz : nm.y > nm.z ? v_mpos.xz : v_mpos.xy;
    if (mat == 0) {
      float g = gnoise(v_mpos.xy * 70.0 + v_mpos.z * 23.0) * smoothstep(1.5 * px, 4.0 * px, 1.0 / 70.0)
              + 0.5 * gnoise(v_mpos.yz * 260.0) * smoothstep(1.5 * px, 4.0 * px, 1.0 / 260.0);
      albedo *= 0.97 + 0.05 * g;
      rough = 0.9; trans = 0.5; f0 = 0.025;
    } else if (mat == 1) {
      // organza: see-through, brighter where it turns away and folds
      alpha = mix(0.3, 0.75, pow(1.0 - abs(dot(N, V)), 2.0));
      rough = 0.35; trans = 0.8; sheen = 0.35; f0 = 0.04;
    } else {
      alpha = mat == 2 ? meshMask(sp, px) : laceMask(sp, px);
      rough = 0.7; trans = 0.6; f0 = 0.03;
    }
    ao = mix(0.8, 1.0, smoothstep(0.0, 0.35, v));
  } else if (kind == 8) {
    // satin ribbon: a fine weave along it and a soft sheen
    float w = sin(v_mpos.y * 2400.0 + v_mpos.x * 900.0) * (1.0 - smoothstep(0.2, 0.6, px * 2400.0 / TAU));
    albedo = u_ribbon * (0.97 + 0.03 * w);
    rough = 0.24; trans = 0.25; sheen = 0.2; f0 = 0.04;
  } else if (kind == 9) {
    // berries: glossy, a little translucent
    albedo = u_anther;
    rough = 0.16; trans = 0.35; f0 = 0.045;
  } else {
    // lotus pod: greener down the side, the flat top a little paler, its seed
    // pits (in the geometry) a little deeper in tone; satin
    albedo = mix(u_pod * vec3(0.75, 0.9, 0.7), u_pod, smoothstep(0.5, 0.8, v));
    albedo *= 1.0 - 0.22 * v_shape.w;
    rough = mix(0.5, 0.35, smoothstep(0.6, 0.8, v)); trans = 0.1;
  }

  float NdL = dot(N, u_L), NdV = max(dot(N, V), 0.02);
  vec3 nl = dot(N, u_L) >= 0.0 ? N : -N;
  float sh = mix(1.0, shadowAt(v_pos, nl), 0.75);
  vec3 R = reflect(-V, N);
  float wrap = 0.3;
  float diff = max(NdL + wrap, 0.0) / ((1.0 + wrap) * (1.0 + wrap));
  vec3 lit = albedo * (u_keyI * diff * sh + envBase(N) * u_ambient * ao);
  lit += albedo * albedo * u_keyI * max(-NdL, 0.0) * trans * sh;
  float F = fresnel(NdV, f0, rough);
  lit += (envBase(R) * u_ambient + envBox(R, rough) * sh) * F * (1.0 - sheen) * ao;
  lit += mix(albedo, albedo * 1.25 + 0.08, 0.5) * pow(1.0 - NdV, 2.5) * sheen * (envBase(N) * u_ambient + u_keyI * 0.5 * diff * sh);
  // velvet: a deeper core where the pile faces you, a lighter dusty rim
  if (kind == 4) lit *= mix(0.72, 1.12, pow(1.0 - NdV, 1.3));
  // see-through wrapping: alpha sets how many of the pixel's samples it covers
  if (alpha < 0.02) discard;
  fragColor = vec4(finishLit(lit), alpha);
}
`;

export function bodyFrag({ low = false } = {}) {
  return HEADER + `#define LOW ${low ? 1 : 0}\n` + COMMON + FINISH + LIGHTING + BODY;
}

// ── backdrop and post ───────────────────────────────────────────────────────
// A full-frame triangle; fragments work in full-image coordinates.
export const QUAD_VERT = HEADER + /* glsl */ `
layout(location = 0) in vec2 a_pos;
void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }`;

// The backdrop: a camera-facing wall behind the flower in one of six styles
// (BACKDROP_STYLES in backdrop.js, which mirrors these shapes in JS), with a
// soft shadow and the vignette over every style. Colours mix in sRGB, as in
// CSS, so where nothing covers them the chosen colours show exactly; it is
// not tone mapped. Shapes are measured from the flower's frame centre in frame
// radii, so they sit the same way around it on screen and in any export.
const glf = (x) => (Number.isInteger(x) ? x.toFixed(1) : String(x));   // a JS number as a GLSL float
export const BACKDROP_FRAG = HEADER + `#define LOW 0\n` + COMMON + FINISH + /* glsl */ `
uniform vec3 u_bgTop, u_bgBottom, u_bgAccent;  // sRGB 0..1
uniform int u_backdrop;            // 0 gradient, 1 glow, 2 solid, 3 spotlight, 4 bokeh, 5 horizon
uniform float u_bgAngle;           // gradient direction (radians, clockwise; 0 = top colour at the top)
uniform vec3 u_bdFrame;            // the flower's frame centre (px of the full image) and frame radius (px)
uniform vec3 u_bdShape;            // size, centre offset x and y (frame radii)
uniform vec2 u_bdLight;            // spotlight: unit vector toward the key light on screen
uniform vec2 u_bokeh;              // amount, size (0..1)
uniform float u_bgTime;            // bokeh drift clock (s, runs only while the flower sways)
uniform float u_texture;           // paper grain, 0..1
uniform vec2 u_tanHalf;            // tan of the half field of view, x and y
uniform float u_wallZ;             // distance from the camera to the wall
uniform mat4 u_wallVP;             // view space → the wall light's clip space
uniform sampler2D u_mask;          // light reaching the wall (blurred)
uniform float u_shadow;            // 0..1
out vec4 fragColor;

// 0 at the bottom colour, 1 at the top; at an angle the gradient line spans
// the frame corner to corner, as in CSS.
float gradientT(vec2 uv) {
  if (u_bgAngle == 0.0) return uv.y;
  vec2 d = vec2(sin(u_bgAngle), cos(u_bgAngle));
  vec2 P = (uv - 0.5) * u_frameRect.zw;
  return clamp(0.5 + dot(P, d) / (abs(u_frameRect.z * d.x) + abs(u_frameRect.w * d.y)), 0.0, 1.0);
}

// One layer of out-of-focus lights. Each grid cell may hold one disc no
// larger than half a cell with its centre inside the cell, so a pixel only
// needs the 2×2 cells around its nearest corner: a fixed, small cost.
// q: frame radii; cell: cell size (frame radii); soft: edge blur (share of
// the radius). Returns the lights' colour and how much they cover.
vec4 bokehLayer(vec2 q, float cell, float seed, float density, float soft) {
  vec2 g = q / cell;
  vec2 base = floor(g + 0.5) - 1.0;
  float px = 1.0 / (u_bdFrame.z * cell);     // one pixel, in cells
  vec3 acc = vec3(0.0);
  float cover = 0.0;
  vec3 pale = mix(u_bgAccent, vec3(1.0), 0.4);
  for (int j = 0; j < 4; j++) {
    vec2 id = base + vec2(float(j & 1), float(j >> 1));
    vec4 h = hash42(id + seed);
    if (h.x > density) continue;
    float r = mix(0.16, 0.48, h.y * h.y);
    vec2 ctr = id + 0.5 + (h.zw - 0.5) * (1.0 - 2.0 * r);
    float d = length(g - ctr);
    float disc = 1.0 - smoothstep(r * (1.0 - soft) - px, r + px, d);
    // a real out-of-focus highlight is a touch brighter toward its rim;
    // most are dim, a few bright
    float b = fract(h.x * 17.13 + h.w * 5.71);
    float k = disc * mix(0.86, 1.0, smoothstep(r * 0.4, r, d)) * (0.22 + 0.78 * b * b);
    acc += mix(u_bgAccent, pale, fract(h.w * 3.7)) * k;
    cover += k;
  }
  return vec4(acc / max(cover, 1e-4), min(cover, 1.0));
}

// A fine, still paper grain (about ±1), with a softer mottle under it.
float paperGrain(vec2 q) {
  vec2 p = q * 150.0;
  float tooth = gnoise(p) * 0.65 + gnoise(p * 2.13 + 7.7) * 0.35;
  float mottle = gnoise(q * 7.0 + 3.1) * 0.7 + gnoise(q * 19.0 - 1.7) * 0.3;
  // tooth finer than about two pixels would only shimmer: let it fade
  float fine = smoothstep(1.2, 2.4, u_bdFrame.z / 150.0);
  return tooth * 1.3 * fine + mottle * 0.8;
}

void main() {
  vec2 uv = frameUV();
  vec2 px = gl_FragCoord.xy + u_frameRect.xy;
  vec2 q = (px - u_bdFrame.xy) / u_bdFrame.z;   // frame radii from the flower's centre, y up
  float size = u_bdShape.x;
  vec2 off = u_bdShape.yz * ${glf(SHAPE.offset)};
  vec3 wall;   // sRGB
  if (u_backdrop == 1) {
    float r = length(q - off) / (${glf(SHAPE.glowRadius)} * size);
    wall = mix(u_bgBottom, u_bgTop, exp(-${glf(SHAPE.glowFalloff)} * r * r));
  } else if (u_backdrop == 2) {
    wall = u_bgTop;
  } else if (u_backdrop == 3) {
    vec2 d = q - off - u_bdLight * ${glf(SHAPE.spotShift)};
    d.y /= ${glf(SHAPE.spotStretch)};
    float r = length(d) / (${glf(SHAPE.spotRadius)} * size);
    float pool = 1.0 - smoothstep(${glf(SHAPE.spotEdge)}, 1.0, r);
    wall = mix(u_bgBottom, u_bgTop, pool + (1.0 - pool) * ${glf(SHAPE.spotSpill)} * exp(-0.7 * r * r));
  } else if (u_backdrop == 5) {
    // brightest at the horizon line, fading up into the sky like light; the
    // ground below settles sooner
    float t = (q.y - (${glf(SHAPE.horizonY)} + off.y)) / (${glf(SHAPE.horizonWidth)} * size);
    if (t < 0.0) {
      wall = mix(u_bgAccent, u_bgBottom, smoothstep(0.0, 1.0, -t / ${glf(SHAPE.horizonDown)}));
    } else {
      const float K = ${glf(SHAPE.horizonFade)};
      float x = min(t / ${glf(SHAPE.horizonUp)}, 1.0);
      wall = mix(u_bgAccent, u_bgTop, 1.0 - (exp(-K * x) - exp(-K)) / (1.0 - exp(-K)));
    }
  } else {
    wall = mix(u_bgBottom, u_bgTop, gradientT(uv));
  }
  // Grain sits on the wall (under the out-of-focus lights), in sRGB so it
  // reads about as well on deep colours as on pale ones.
  if (u_texture > 0.0) {
    float g = paperGrain(q) * u_texture * 0.06;
    wall = clamp(wall * (1.0 + g) + g * 0.3, 0.0, 1.0);
  }
  if (u_backdrop == 4 && u_bokeh.x > 0.0) {
    // A softly mottled field (defocused leaves and light) under two layers of
    // lights: far ones small and crisper, near ones large, faint and soft,
    // drifting a little faster, like depth.
    wall = mix(wall, mix(wall, u_bgAccent, 0.5), max(gnoise(q * 0.8 + 5.3), 0.0) * 0.22 * u_bokeh.x);
    float cell = mix(0.16, 0.38, u_bokeh.y);
    vec2 drift = vec2(u_bgTime * 0.03, sin(u_bgTime * 0.21) * 0.05);
    vec4 far = bokehLayer(q - drift, cell, 3.1, mix(0.1, 0.62, u_bokeh.x), 0.22);
    vec4 near = bokehLayer(q - drift * 1.7, cell * 2.4, 11.7, mix(0.04, 0.32, u_bokeh.x), 0.6);
    wall = mix(wall, far.rgb, far.a * 0.6);
    wall = mix(wall, near.rgb, near.a * 0.4);
  }
  vec3 c = srgbToLinear(wall);
  if (u_shadow > 0.0) {
    vec3 P = vec3((uv * 2.0 - 1.0) * u_tanHalf, -1.0) * u_wallZ;
    vec2 s = (u_wallVP * vec4(P, 1.0)).xy * 0.5 + 0.5;
    vec3 pass = (s.x > 0.0 && s.y > 0.0 && s.x < 1.0 && s.y < 1.0) ? texture(u_mask, s).rgb : vec3(1.0);
    // the wall keeps its ambient light in the shadow
    c *= mix(vec3(1.0), pass, u_shadow * 0.72);
  }
  c *= vignetteAt(uv);
  fragColor = vec4(linearToSrgb(c) + dither(), 1.0);
}`;

// Separable Gaussian for the backdrop shadow. The first pass reads the light
// transmittance from a mip level whose size matches the mask.
export const BLUR_FRAG = HEADER + /* glsl */ `
uniform sampler2D u_src;
uniform vec2 u_size;    // output size (px)
uniform vec2 u_step;    // one texel along the blur direction (uv)
uniform float u_sigma;  // in texels
uniform float u_lod;
uniform int u_zero;
out vec4 fragColor;
void main() {
  vec2 uv = gl_FragCoord.xy / u_size;
  float R = min(ceil(u_sigma * 2.6), 40.0);
  vec3 acc = textureLod(u_src, uv, u_lod).rgb;
  float ws = 1.0;
  for (int i = 1; i <= 40 + u_zero; i++) {
    float fi = float(i);
    if (fi > R) break;
    float w = exp(-0.5 * fi * fi / (u_sigma * u_sigma));
    acc += (textureLod(u_src, uv + u_step * fi, u_lod).rgb + textureLod(u_src, uv - u_step * fi, u_lod).rgb) * w;
    ws += 2.0 * w;
  }
  fragColor = vec4(acc / ws, 1.0);
}`;
