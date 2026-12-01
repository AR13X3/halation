// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 AR13X3 — Halation (https://github.com/AR13X3/halation)
// Sending a flower: the design codes that links carry (the whole design, note
// included, lives in the URL hash, so it never reaches a server), the Send
// panel, the recipient's view with its message card, and the bloom reveal.

import { h, toast } from '../ui/controls.js';
import { ICONS } from '../ui/icons.js';
import { track } from '../analytics.js';
import { clamp, smoothstep, easeInOutSine, easeOutCubic, hexToRgb, srgbToLinear } from './math.js';

// ── limits ──────────────────────────────────────────────────────────────────
export const NOTE_LIMITS = Object.freeze({ to: 40, message: 300, from: 40 });
/** Longest design code a link may carry. Real designs need a few hundred characters. */
export const MAX_CODE_LENGTH = 8000;
// A design is a couple of kilobytes of JSON; a code that inflates to much more
// than that isn't one (and shouldn't be allowed to eat memory).
const MAX_JSON_BYTES = 64 * 1024;
const MAX_MESSAGE_LINES = 12;
const MAX_DEPTH = 4;
const CODE_RE = /^[bzj][A-Za-z0-9_-]+$/;

// ── notes ───────────────────────────────────────────────────────────────────
// C0/C1 controls (except tab and newline) and the bidi embedding, override and
// isolate controls, which could scramble how a card reads. Joiners and the
// LRM/RLM marks stay: emoji sequences and right-to-left names need them.
const STRAY = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ufeff]/g;

/** Cuts s to at most max UTF-16 units without splitting a surrogate pair. */
export function clampText(s, max) {
  s = typeof s === 'string' ? s : '';
  if (s.length <= max) return s;
  let cut = max;
  const c = s.charCodeAt(cut - 1);
  if (c >= 0xd800 && c <= 0xdbff) cut--;
  return s.slice(0, cut);
}

/**
 * A note made safe to show and to put in a link: strings only, stray control
 * characters removed, names on one line, the message's line breaks kept (but
 * no more than one blank line in a row, and at most a dozen lines), and every
 * field cut to its length limit.
 */
export function cleanNote(note) {
  const n = note && typeof note === 'object' ? note : {};
  const name = (v, max) => clampText(str(v).replace(STRAY, '').replace(/\s+/g, ' ').trim(), max);
  let lines = str(n.message).replace(/\r\n?|[\u2028\u2029]/g, '\n').replace(STRAY, '').split('\n');
  lines = lines.map((l) => l.replace(/\t/g, ' ').replace(/\s+$/, ''));
  let message = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  lines = message.split('\n');
  if (lines.length > MAX_MESSAGE_LINES) message = [...lines.slice(0, MAX_MESSAGE_LINES - 1), lines.slice(MAX_MESSAGE_LINES - 1).join(' ')].join('\n');
  return { to: name(n.to, NOTE_LIMITS.to), message: clampText(message, NOTE_LIMITS.message).trim(), from: name(n.from, NOTE_LIMITS.from) };
}
const str = (v) => (typeof v === 'string' ? v : '');

export const noteIsEmpty = (n) => !n || (!n.to && !n.message && !n.from);

// ── design codes ────────────────────────────────────────────────────────────
// A code is 'b' + base64url(packed bits). The packing follows FIELDS below:
// the design it builds on (the defaults or a starter), which settings differ
// from it, each of those values in as few bits as its slider steps need, then
// the note's text in a compact letter code. A starter with a few changes fits
// in a dozen characters or so; the message adds about 3 for every 4 letters.
//
// Older links used 'z' + base64url(deflate-raw(JSON)) or 'j' + base64url(JSON)
// of the same differences; they still open.

// The packing order and value ranges. Links depend on them, so this list only
// ever grows at the end: never reorder, remove or change an entry (a setting
// whose range changes gets a new entry and the old one stays to read old links).
//   ['e', key, options]          one of a list, by index
//   ['b', key]                   on or off
//   ['n', key, min, max, step]   a number, rounded to the step
//   ['c', key]                   a #rrggbb color
//   ['t', key, maxLength]        text, carried after the other values
const FIELDS = [
  ['e', 'flower.species', ['lily', 'lotus']],
  ['e', 'flower.lily', ['oriental', 'trumpet', 'tiger', 'asiatic']],
  ['e', 'flower.lotus', ['bowl', 'cup', 'open']],
  ['n', 'flower.blooms', 0, 15, 1],
  ['n', 'flower.buds', 0, 7, 1],
  ['n', 'flower.open', 0, 1, 0.01],
  ['n', 'flower.curl', 0, 1, 0.01],
  ['n', 'flower.ruffle', 0, 1, 0.01],
  ['n', 'flower.width', 0.6, 1.4, 0.01],
  ['n', 'flower.length', 0.7, 1.3, 0.01],
  ['n', 'flower.stem', 0, 1, 0.01],
  ['n', 'flower.leaves', 0, 1, 0.01],
  ['b', 'flower.stamens'],
  ['n', 'flower.seed', 0, 9999, 1],
  ['e', 'style.material', ['natural', 'pearl', 'veil']],
  ['c', 'style.petal'],
  ['c', 'style.throat'],
  ['c', 'style.edge'],
  ['c', 'style.spotColor'],
  ['c', 'style.anther'],
  ['c', 'style.stemColor'],
  ['c', 'style.leafColor'],
  ['n', 'style.spots', 0, 1, 0.01],
  ['n', 'style.veins', 0, 1, 0.01],
  ['n', 'style.edgeTint', 0, 1, 0.01],
  ['n', 'style.translucency', 0, 1, 0.01],
  ['n', 'style.gloss', 0, 1, 0.01],
  ['n', 'style.iridescence', 0, 1, 0.01],
  ['n', 'style.sparkle', 0, 1, 0.01],
  ['e', 'scene.backdrop', ['gradient', 'glow', 'solid', 'spotlight', 'bokeh', 'horizon']],
  ['c', 'scene.bgTop'],
  ['c', 'scene.bgBottom'],
  ['c', 'scene.bgAccent'],
  ['n', 'scene.bgAngle', -180, 180, 1],
  ['n', 'scene.glowSize', 0.2, 2, 0.01],
  ['n', 'scene.glowX', -1, 1, 0.01],
  ['n', 'scene.glowY', -1, 1, 0.01],
  ['n', 'scene.bokehAmount', 0, 1, 0.01],
  ['n', 'scene.bokehSize', 0, 1, 0.01],
  ['n', 'scene.texture', 0, 1, 0.01],
  ['n', 'scene.shadow', 0, 1, 0.01],
  ['n', 'scene.softness', 0, 1, 0.01],
  ['n', 'scene.lightAngle', -180, 180, 1],
  ['n', 'scene.lightHeight', 10, 80, 1],
  ['n', 'scene.exposure', -1, 1, 0.01],
  ['n', 'scene.vignette', 0, 1, 0.01],
  ['n', 'motion.sway', 0, 1, 0.01],
  ['n', 'motion.flutter', 0, 1, 0.01],
  ['n', 'motion.wind', 0, 1, 0.01],
  ['n', 'motion.spin', -1, 1, 0.01],
  ['b', 'motion.reveal'],
  ['n', 'view.qx', -1, 1, 0.001],
  ['n', 'view.qy', -1, 1, 0.001],
  ['n', 'view.qz', -1, 1, 0.001],
  ['n', 'view.qw', -1, 1, 0.001],
  ['n', 'view.zoom', 0.5, 3, 0.001],
  ['n', 'view.panX', -1, 1, 0.001],
  ['n', 'view.panY', -1, 1, 0.001],
  ['t', 'note.to', NOTE_LIMITS.to],
  ['t', 'note.message', NOTE_LIMITS.message],
  ['t', 'note.from', NOTE_LIMITS.from],
  // 1.5: roses and bouquets. The species gets a new entry (the one above still reads old links).
  ['e', 'flower.species', ['lily', 'lotus', 'rose', 'bouquet']],
  ['e', 'flower.rose', ['classic', 'garden', 'wild']],
  ['n', 'flower.roses', 0, 15, 1],
  ['n', 'flower.lilies', 0, 7, 1],
  ['n', 'flower.lotuses', 0, 3, 1],
  ['n', 'flower.gypsophila', 0, 1, 0.01],
  ['n', 'flower.eucalyptus', 0, 1, 0.01],
  ['n', 'flower.lavender', 0, 1, 0.01],
  ['n', 'flower.berries', 0, 1, 0.01],
  ['e', 'flower.wrap', ['cone', 'layered', 'tied', 'none']],
  ['c', 'style.rosePetal'],
  ['c', 'style.roseCenter'],
  ['c', 'style.roseEdge'],
  ['c', 'style.lilyPetal'],
  ['c', 'style.lilyCenter'],
  ['c', 'style.lilyEdge'],
  ['c', 'style.lotusPetal'],
  ['c', 'style.lotusCenter'],
  ['c', 'style.lotusEdge'],
  ['c', 'style.gypsophila'],
  ['c', 'style.eucalyptusColor'],
  ['c', 'style.lavenderColor'],
  ['c', 'style.berryColor'],
  ['c', 'style.paper'],
  ['c', 'style.ribbon'],
  ['e', 'style.wrapOuter', ['matte', 'sheer', 'mesh', 'lace']],
  ['e', 'style.wrapInner', ['matte', 'sheer', 'mesh', 'lace']],
  ['c', 'style.paperInner'],
];
// A setting listed again later is packed only there; earlier entries just read old links.
const SUPERSEDED = new Set(FIELDS.map((f, i) => (FIELDS.findIndex((g, j) => j > i && g[1] === f[1]) > 0 ? i : -1)).filter((i) => i >= 0));
const INDEX_BITS = 7;   // a field's place in FIELDS (up to 127)
const BASE_BITS = 5;    // which base design a code builds on (up to 31)
const bitsFor = (n) => Math.max(1, Math.ceil(Math.log2(n + 1)));   // bits to hold 0 … n

// Designs a code can build on, so a starter with a few changes needs only
// those changes. Index 0 is the defaults; the rest are the starters as they
// were when this format was made, frozen as codes on the defaults (base 0):
// editing a starter later must not change links already sent. Append only.
const BASE_CODES = [
  'AYz8v-_4R_4m4KDKGgZfe_N1_vn66hUq6hUq90fTYxWn99nhWqTo4AAHm1t2UcH99PVZcWaSh4oZ',  // 1 Blush Veil Lotus
  'AYA8P__YA_5Gj5gFtnKyxnluSn_5-0ULG04djy4-nic7mr45GVIgADz6-ffzciFQETMOQFg',       // 2 Rose Oriental
  'AYJ_v-_YB9ptHhyO2E8EtD7-fPW3Hz-_vt6OlrPlDZYfDtPezZAMZIAADh6OG4xrthGmKZoQFg',    // 3 White Trumpet
  'AYq9v__4Af5Ml8QYkUAXk8Goi9qM96FsdKxELWiMXTkIxP2stsEDKY8AANNbGQPHB2gGnMyoLKA',   // 4 Tiger Lily
  'AYCcP__YBtk3WqB6i-ubq__T1sBI6sBI6sBI6oxY846KxJXqzc4AAdHR24WHmoKBxpQFgA',        // 5 Crimson Veil
  'AYXdr-zYA54SUEIG7JQA9vH0__bq8NbisDpe78BMi6V-nbeaPLaCjg5O-2vdSdNkCAsA',          // 6 Pearl Lotus
  'AYI_v__8At94gKZLOJCJofGQi9kUV_vA-NZSI0aAPrr-gJr0aJCBlUiAALs8vfU3mX8dmtCSMyAs',  // 7 Golden Asiatic
  // (Pearl Lilies is the defaults.)
];
let bases = null;
function getBases() {
  bases ??= [{}, ...BASE_CODES.map((c) => unpackDesign(fromB64(c)))];
  return bases;
}

/** A field's value as an unsigned integer (null when it can't be packed). */
function packValue(f, v) {
  switch (f[0]) {
    case 'e': { const i = f[2].indexOf(v); return i < 0 ? null : i; }
    case 'b': return typeof v === 'boolean' ? +v : null;
    case 'n': {
      if (typeof v !== 'number' || !Number.isFinite(v)) return null;
      const top = Math.round((f[3] - f[2]) / f[4]);
      return Math.min(top, Math.max(0, Math.round((v - f[2]) / f[4])));
    }
    case 'c': return typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? parseInt(v.slice(1), 16) : null;
    default: return null;
  }
}

function unpackValue(f, n) {
  switch (f[0]) {
    case 'e': return f[2][n];
    case 'b': return n === 1;
    case 'n': return Math.round((f[2] + n * f[4]) * 1e6) / 1e6;
    case 'c': return '#' + n.toString(16).padStart(6, '0');
    default: return undefined;
  }
}

function valueBits(f) {
  switch (f[0]) {
    case 'e': return bitsFor(f[2].length - 1);
    case 'b': return 1;
    case 'n': return bitsFor(Math.round((f[3] - f[2]) / f[4]));
    case 'c': return 24;
    default: return 0;
  }
}

// ── text ──
// Note text is packed with a fixed prefix code built from how often each
// character turns up in short English messages: common letters take 3–5 bits,
// rarer ones more. Anything outside printable ASCII is ESC + its code point.
// The weights decide the code, so they never change.
const TEXT_WEIGHTS = {
  ' ': 180, e: 95, t: 68, a: 62, o: 64, i: 55, n: 55, s: 50, h: 46, r: 45, d: 33, l: 34, u: 26, y: 24,
  m: 19, w: 15, c: 18, f: 14, g: 15, p: 12, b: 12, v: 9, k: 6, j: 1.5, x: 1.5, q: 1, z: 1,
  I: 6, H: 4, T: 3, M: 3, S: 3, L: 3, A: 3, Y: 2.5, W: 2.5, D: 2, B: 2, C: 2, J: 2, K: 2, N: 2, R: 2, P: 2, E: 2,
  '.': 9, ',': 8, '!': 7, "'": 4, '?': 2, '\n': 4, '-': 1.5,
};
const ESC = 96;   // symbols 0–94: ASCII 32–126, 95: newline, 96: escape
const symbolOf = (cp) => (cp >= 32 && cp <= 126 ? cp - 32 : cp === 10 ? 95 : ESC);
let textCode = null;
function getTextCode() {
  if (textCode) return textCode;
  const weight = (s) => (s === ESC ? 2 : TEXT_WEIGHTS[s === 95 ? '\n' : String.fromCharCode(s + 32)] ?? 0.5);
  // Huffman code lengths, ties broken by symbol order so every browser agrees.
  let nodes = Array.from({ length: ESC + 1 }, (_, s) => ({ w: weight(s), syms: [s], order: s }));
  const len = new Array(ESC + 1).fill(0);
  while (nodes.length > 1) {
    nodes.sort((a, b) => a.w - b.w || a.order - b.order);
    const [a, b] = nodes.splice(0, 2);
    for (const s of [...a.syms, ...b.syms]) len[s]++;
    nodes.push({ w: a.w + b.w, syms: [...a.syms, ...b.syms], order: Math.min(a.order, b.order) });
  }
  // Canonical codes from the lengths.
  const order = [...len.keys()].sort((a, b) => len[a] - len[b] || a - b);
  const codes = [], lookup = new Map();
  let code = 0, prev = len[order[0]];
  for (const s of order) {
    code <<= len[s] - prev;
    prev = len[s];
    codes[s] = [code, len[s]];
    lookup.set(`${len[s]}:${code}`, s);
    code++;
  }
  textCode = { codes, lookup };
  return textCode;
}
// Escaped code points: 2 bits for the size, then 8, 12, 16 or 21 bits.
const ESC_SIZES = [8, 12, 16, 21];

function writeText(w, text, maxLength) {
  const { codes } = getTextCode();
  // A lone surrogate isn't a character: send U+FFFD (as UTF-8 would).
  const cps = [...text].map((c) => c.codePointAt(0)).map((cp) => (cp >= 0xd800 && cp <= 0xdfff ? 0xfffd : cp));
  w.write(cps.length, bitsFor(maxLength));
  for (const cp of cps) {
    const s = symbolOf(cp);
    w.write(...codes[s]);
    if (s === ESC) {
      const size = ESC_SIZES.findIndex((b) => cp < 2 ** b);
      w.write(size, 2);
      w.write(cp, ESC_SIZES[size]);
    }
  }
}

function readText(r, maxLength) {
  const { lookup } = getTextCode();
  const count = r.read(bitsFor(maxLength));
  let out = '';
  for (let i = 0; i < count; i++) {
    let code = 0, s;
    for (let n = 1; s === undefined; n++) {
      if (n > 24) throw codeError('damaged');
      code = code * 2 + r.read(1);
      s = lookup.get(`${n}:${code}`);
    }
    if (s === ESC) {
      const cp = r.read(ESC_SIZES[r.read(2)]);
      if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) throw codeError('damaged');
      out += String.fromCodePoint(cp);
    } else out += s === 95 ? '\n' : String.fromCharCode(s + 32);
  }
  return out;
}

class BitWriter {
  bytes = [];
  n = 0;
  write(value, bits) {
    for (let i = bits - 1; i >= 0; i--) {
      if (this.n % 8 === 0) this.bytes.push(0);
      if (Math.floor(value / 2 ** i) % 2) this.bytes[this.bytes.length - 1] |= 0x80 >> (this.n % 8);
      this.n++;
    }
  }
}

class BitReader {
  constructor(bytes) { this.bytes = bytes; this.n = 0; }
  read(bits) {
    let v = 0;
    for (let i = 0; i < bits; i++) {
      const byte = this.bytes[this.n >> 3];
      if (byte === undefined) throw codeError('damaged');
      v = v * 2 + ((byte >> (7 - (this.n & 7))) & 1);
      this.n++;
    }
    return v;
  }
}

// Layout: base (5 bits) · which fields follow, as a mask (0, 7-bit count, one
// bit per field) or a list (1, 7-bit count, 7-bit indices), whichever is
// shorter · their values in FIELDS order · the texts.
function packOn(design, defaults, baseIndex) {
  const base = getBases()[baseIndex];
  const note = cleanNote(design?.note);
  const present = [];
  FIELDS.forEach((f, i) => {
    const [sec, key] = f[1].split('.');
    if (f[0] === 't') { if (note[key]) present.push([i, f, note[key]]); return; }
    if (SUPERSEDED.has(i)) return;
    const n = packValue(f, design?.[sec]?.[key]);
    if (n === null || n === packValue(f, base[sec]?.[key] ?? defaults?.[sec]?.[key])) return;
    present.push([i, f, n]);
  });
  const w = new BitWriter();
  w.write(baseIndex, BASE_BITS);
  const span = present.length ? present[present.length - 1][0] + 1 : 0;
  if (span <= present.length * INDEX_BITS) {
    w.write(0, 1);
    w.write(span, INDEX_BITS);
    const on = new Set(present.map((p) => p[0]));
    for (let i = 0; i < span; i++) w.write(+on.has(i), 1);
  } else {
    w.write(1, 1);
    w.write(present.length, INDEX_BITS);
    for (const [i] of present) w.write(i, INDEX_BITS);
  }
  for (const [, f, n] of present) if (f[0] !== 't') w.write(n, valueBits(f));
  for (const [, f, text] of present) if (f[0] === 't') writeText(w, text, f[2]);
  return new Uint8Array(w.bytes);
}

/** The design packed on whichever base gives the shortest result. */
function packDesign(design, defaults) {
  let best = null;
  for (let b = 0; b < getBases().length; b++) {
    const bytes = packOn(design, defaults, b);
    if (!best || bytes.length < best.length) best = bytes;
  }
  return best;
}

function unpackDesign(bytes) {
  const r = new BitReader(bytes);
  const baseIndex = r.read(BASE_BITS);
  // Base codes themselves are built on base 0 (and bases don't exist yet while they load).
  if (baseIndex && (!bases || baseIndex >= bases.length)) throw codeError('damaged');
  const out = baseIndex ? structuredClone(bases[baseIndex]) : {};
  const present = [];
  if (r.read(1) === 0) {
    const span = r.read(INDEX_BITS);
    if (span > FIELDS.length) throw codeError('damaged');
    for (let i = 0; i < span; i++) if (r.read(1)) present.push(FIELDS[i]);
  } else {
    const count = r.read(INDEX_BITS);
    for (let k = 0; k < count; k++) {
      const f = FIELDS[r.read(INDEX_BITS)];
      if (!f) throw codeError('damaged');
      present.push(f);
    }
    present.sort((a, b) => FIELDS.indexOf(a) - FIELDS.indexOf(b));
  }
  const put = (f, v) => { const [sec, key] = f[1].split('.'); (out[sec] ??= {})[key] = v; };
  for (const f of present) if (f[0] !== 't') put(f, unpackValue(f, r.read(valueBits(f))));
  for (const f of present) if (f[0] === 't') put(f, readText(r, f[2]));
  return out;
}

const ERRORS = {
  empty: 'This link has no flower in it.',
  long: 'This link is too long to be a flower.',
  damaged: 'This link is damaged or incomplete. Ask for it to be sent again.',
  large: 'This link holds more than a flower design.',
  browser: 'This browser can’t open flower links. Try a recent Chrome, Edge, Safari or Firefox.',
};
function codeError(kind) {
  const err = new Error(ERRORS[kind]);
  err.code = kind;
  return err;
}

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The design as a short code for a link: its differences from `defaults`. */
export async function encodeDesign(design, defaults = {}) {
  const code = 'b' + toB64(packDesign(design, defaults));
  if (code.length > MAX_CODE_LENGTH) throw new Error('This design is too large to fit in a link.');
  return code;
}

/**
 * The raw design object a code holds (the app sanitizes values and ranges).
 * Throws an Error with a readable message (and `code`: empty | long | damaged |
 * large | browser) for anything that isn't a well-formed design code.
 */
export async function decodeDesign(code) {
  if (typeof code !== 'string') throw codeError('empty');
  code = code.replace(/\s+/g, '');
  if (!code) throw codeError('empty');
  if (code.length > MAX_CODE_LENGTH) throw codeError('long');
  if (!CODE_RE.test(code)) throw codeError('damaged');
  let bytes;
  try { bytes = fromB64(code.slice(1)); } catch { throw codeError('damaged'); }
  if (code[0] === 'j' && bytes.length > MAX_JSON_BYTES) throw codeError('large');
  const kind = code[0];
  const raw = kind === 'z' ? await inflate(bytes, MAX_JSON_BYTES) : bytes;
  let out;
  if (kind === 'b') {
    getBases();
    out = unpackDesign(raw);
  } else {
    let data;
    try {
      data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));
    } catch {
      throw codeError('damaged');
    }
    if (!isPlainObject(data)) throw codeError('damaged');
    out = plainData(data, 0);
  }
  if ('note' in out) {
    if (isPlainObject(out.note)) out.note = cleanNote(out.note);
    else delete out.note;
  }
  return out;
}

// Rebuilds parsed JSON as ordinary objects, dropping keys that could reach an
// object's prototype if the app ever merges with Object.assign, and anything
// nested deeper than a design ever is.
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
function plainData(v, depth) {
  if (Array.isArray(v)) return depth >= MAX_DEPTH ? [] : v.map((x) => plainData(x, depth + 1));
  if (!isPlainObject(v)) return v;
  const out = {};
  if (depth >= MAX_DEPTH) return out;
  for (const [k, x] of Object.entries(v)) if (!UNSAFE_KEYS.has(k)) out[k] = plainData(x, depth + 1);
  return out;
}

// Inflates with a size cap, so a tiny code can't expand into megabytes.
async function inflate(bytes, limit) {
  let ds;
  try { ds = new DecompressionStream('deflate-raw'); } catch { throw codeError('browser'); }
  const reader = new Blob([bytes]).stream().pipeThrough(ds).getReader();
  const parts = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) throw codeError('large');
      parts.push(value);
    }
  } catch (err) {
    reader.cancel().catch(() => {});
    throw err?.code === 'large' ? err : codeError('damaged');
  }
  const out = new Uint8Array(size);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

function toB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64(str) {
  const s = atob(str.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

// ── links ───────────────────────────────────────────────────────────────────
const LINK_KEYS = { gift: 'g', design: 'd' };
// Resolved from this module, so links point at the flowers page wherever the
// site is hosted, whichever page builds them.
const PAGE = new URL('../../flowers.html', import.meta.url);
// Gifts go through f/, a short address that forwards to the flowers page.
const SHORT_PAGE = new URL('../../f/', import.meta.url);

/**
 * What a location hash asks for: '#CODE' or '#g=CODE' opens a gift, '#d=CODE' the editor
 * with a design. A key with an empty value still counts (the app then reports a
 * broken link); anything else gives { kind: null, code: null }.
 */
export function parseHash(hash) {
  const body = String(hash ?? '').replace(/^#/, '');
  if (!body) return { kind: null, code: null };
  // Gift links are just the code: '#CODE'.
  if (!body.includes('=') && CODE_RE.test(body)) return { kind: 'gift', code: body };
  const params = new URLSearchParams(body);
  for (const [kind, key] of Object.entries(LINK_KEYS)) {
    if (params.has(key)) return { kind, code: (params.get(key) || '').replace(/\s+/g, '') };
  }
  return { kind: null, code: null };
}

/** The absolute link for a code (gifts use the short f/ address); the design rides in the hash only. */
export function buildLink(code, kind = 'gift') {
  if (!(kind in LINK_KEYS)) throw new Error(`Unknown link kind: ${kind}`);
  if (typeof code !== 'string' || !CODE_RE.test(code)) throw new Error('Not a design code.');
  if (kind === 'gift') return `${SHORT_PAGE.origin}${SHORT_PAGE.pathname}#${code}`;
  return `${PAGE.origin}${PAGE.pathname}#${LINK_KEYS[kind]}=${code}`;
}

// ── popover plumbing ────────────────────────────────────────────────────────
let uid = 0;
const nextId = (p) => `${p}-${++uid}`;
const coarse = () => matchMedia('(pointer: coarse)').matches;
const sideMargin = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--m')) || 12;

/**
 * Hangs a fixed popover off its button: under it (over it when the button sits
 * low on the screen), lined up with the button's nearer edge, inside the
 * window's margins.
 */
export function placePopover(el, anchor) {
  const m = sideMargin();
  const vw = document.documentElement.clientWidth, vh = innerHeight;
  const w = el.offsetWidth;
  const r = anchor?.isConnected ? anchor.getBoundingClientRect() : null;
  if (!r) {
    el.style.left = Math.max(m, (vw - w) / 2) + 'px';
    el.style.top = m + 'px';
    el.style.maxHeight = vh - 2 * m + 'px';
    return;
  }
  const left = r.left + r.width / 2 > vw / 2 ? r.right - w : r.left;
  el.style.left = Math.round(Math.max(m, Math.min(left, vw - w - m))) + 'px';
  const below = r.top + r.height / 2 < vh / 2;
  const room = below ? vh - r.bottom - 8 - m : r.top - 8 - m;
  el.style.maxHeight = Math.max(160, room) + 'px';
  const top = below ? r.bottom + 8 : r.top - 8 - Math.min(el.offsetHeight, room);
  el.style.top = Math.round(Math.max(m, top)) + 'px';
}

/**
 * Shared behavior for the Send panel and the Download menu: opening under a
 * button, closing on Esc or a click elsewhere, and handing focus back.
 */
export function popoverBehavior(el, { onOpen, focusTarget } = {}) {
  let anchor = null;
  const isOpen = () => !el.hidden;
  const place = () => isOpen() && placePopover(el, anchor);
  const onKey = (e) => {
    if (e.key !== 'Escape' || !isOpen()) return;
    e.preventDefault();
    e.stopImmediatePropagation();   // the topmost panel takes Esc, not the app
    close();
  };
  const onPointer = (e) => {
    if (el.contains(e.target) || anchor?.contains(e.target)) return;
    close({ restoreFocus: false });
  };
  function open(anchorEl) {
    if (isOpen()) { place(); return; }
    anchor = anchorEl || null;
    if (!el.isConnected) document.body.append(el);
    onOpen?.();
    el.hidden = false;
    anchor?.setAttribute('aria-expanded', 'true');
    placePopover(el, anchor);
    (focusTarget?.() || el).focus({ preventScroll: true });
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onPointer, true);
    window.addEventListener('resize', place);
  }
  function close({ restoreFocus = true } = {}) {
    if (!isOpen()) return;
    const hadFocus = el.contains(document.activeElement);
    el.hidden = true;
    anchor?.setAttribute('aria-expanded', 'false');
    window.removeEventListener('keydown', onKey, true);
    document.removeEventListener('pointerdown', onPointer, true);
    window.removeEventListener('resize', place);
    if (restoreFocus && hadFocus && anchor?.isConnected) anchor.focus({ preventScroll: true });
  }
  return { open, close, isOpen, place };
}

const LOCK = '<svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4.5" y="9" width="11" height="8" rx="2"/><path d="M7 9V6.8a3 3 0 0 1 6 0V9"/></svg>';
const iconLabel = (icon, label) => `${ICONS[icon]}<span>${label}</span>`;

// ── Send panel ──────────────────────────────────────────────────────────────
/**
 * The Send panel: To, Message and From, then Preview, Copy link and (where the
 * device can) Share…. Every keystroke goes straight to setNote; getLink builds
 * the link for the design as it is now, note included.
 */
export function createSendPanel({ getNote, setNote, getLink, onPreview } = {}) {
  const id = nextId('gift-send');
  const input = (key, placeholder, hint) => h('input', {
    class: 'gift-input', id: `${id}-${key}`, type: 'text', maxlength: NOTE_LIMITS[key], placeholder,
    autocomplete: 'off', autocapitalize: 'words', spellcheck: 'false', enterkeyhint: 'next', 'aria-describedby': hint,
  });
  const to = input('to', 'Their name');
  const from = input('from', 'Your name');
  const message = h('textarea', {
    class: 'gift-input gift-textarea', id: `${id}-message`, maxlength: NOTE_LIMITS.message, rows: 4,
    placeholder: 'A few words, if you like', autocapitalize: 'sentences', 'aria-describedby': `${id}-count ${id}-privacy`,
  });
  const count = h('span', { class: 'gift-count', id: `${id}-count` });
  const label = (forId, text, extra) => h('div', { class: 'gift-label' }, h('label', { for: forId }, text), extra);

  const linkBox = h('input', { class: 'gift-input gift-link', type: 'text', readonly: true, 'aria-label': 'Link to your flower', onfocus: (e) => e.target.select() });
  const linkRow = h('div', { class: 'gift-field', hidden: true }, h('div', { class: 'gift-label' }, 'Copy this link'), linkBox);

  const canShare = typeof navigator.share === 'function';
  const shareFirst = canShare && coarse();   // phones: the share sheet is the natural way out
  const previewBtn = h('button', { class: 'btn', type: 'button', title: 'See it as they will', html: iconLabel('eye', 'Preview'), onclick: preview });
  const copyBtn = h('button', { class: shareFirst ? 'btn' : 'btn primary', type: 'button', title: 'Copy a link to this flower', html: iconLabel('link', 'Copy link'), onclick: () => copy() });
  const shareBtn = canShare ? h('button', { class: shareFirst ? 'btn primary' : 'btn', type: 'button', title: 'Send with another app', html: iconLabel('upload', 'Share…'), onclick: share }) : null;
  const buttons = [previewBtn, copyBtn, shareBtn].filter(Boolean);

  const closeBtn = h('button', { class: 'icon-btn sm', type: 'button', 'aria-label': 'Close', html: ICONS.close, onclick: () => pop.close() });
  const title = h('b', { id: `${id}-title` }, 'Send this flower');
  const el = h('section', { class: 'gift-pop glass', role: 'dialog', 'aria-labelledby': `${id}-title`, tabindex: '-1', hidden: true },
    h('div', { class: 'pop-head' }, title, closeBtn),
    h('p', { class: 'pop-hint gift-hint' }, 'Add a note if you like. It appears once the flower opens.'),
    h('div', { class: 'gift-field' }, label(to.id, 'To'), to),
    h('div', { class: 'gift-field' }, label(message.id, 'Message', count), message),
    h('div', { class: 'gift-field' }, label(from.id, 'From'), from),
    h('p', { class: 'gift-privacy', id: `${id}-privacy` }, h('span', { class: 'gift-privacy-icon', html: LOCK }), 'Your message travels inside the link. It isn’t stored anywhere.'),
    linkRow,
    h('div', { class: 'gift-row' }, buttons),
  );

  const note = () => ({ to: to.value, message: message.value, from: from.value });
  const syncCount = () => {
    const n = message.value.length;
    count.textContent = `${n}/${NOTE_LIMITS.message}`;
    count.classList.toggle('near', n >= NOTE_LIMITS.message - 20);
  };
  for (const f of [to, message, from]) {
    f.addEventListener('input', () => {
      syncCount();
      linkRow.hidden = true;   // an old link no longer matches the note
      setNote?.(note());
    });
  }
  // Enter in a name moves on, as on a form.
  to.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); message.focus(); } });
  from.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); (shareFirst ? shareBtn : copyBtn).focus(); } });

  const pop = popoverBehavior(el, {
    onOpen() {
      const n = getNote?.() || {};
      to.value = clampText(str(n.to), NOTE_LIMITS.to);
      message.value = clampText(str(n.message), NOTE_LIMITS.message);
      from.value = clampText(str(n.from), NOTE_LIMITS.from);
      syncCount();
      linkRow.hidden = true;
      setBusy(false);
    },
    // On touch screens, focusing a field would throw up the keyboard over the
    // panel straight away; the panel itself takes focus instead.
    focusTarget: () => (coarse() ? el : [to, message, from].find((f) => !f.value) || copyBtn),
  });

  function setBusy(on) {
    for (const b of buttons) b.disabled = on;
    el.setAttribute('aria-busy', String(on));
  }

  async function link() {
    setBusy(true);
    try {
      return await getLink();
    } catch (err) {
      console.warn('Could not build the link', err);
      toast(err?.message || 'Couldn’t make the link.', { type: 'error', duration: 5000 });
      return null;
    } finally {
      setBusy(false);
    }
  }

  let flashTimer = 0;
  function flashCopied() {
    copyBtn.innerHTML = iconLabel('check', 'Copied');
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => { copyBtn.innerHTML = iconLabel('link', 'Copy link'); }, 1800);
  }

  async function copy(url) {
    url ??= await link();
    if (!url) return;
    track('flowers/copy-link', 'Copy flower link');
    try {
      await navigator.clipboard.writeText(url);
      flashCopied();
      toast('Link copied. Paste it into a message.');
    } catch {
      // No clipboard (an insecure page, or permission refused): show the link to copy by hand.
      linkBox.value = url;
      linkRow.hidden = false;
      pop.place();
      linkBox.focus();
      linkBox.select();
      toast('Couldn’t copy by itself. Copy the link below.');
    }
  }

  async function share() {
    const url = await link();
    if (!url) return;
    const n = cleanNote(note());
    try {
      await navigator.share({ title: n.to ? `A flower for ${n.to}` : 'A flower for you', text: 'I made you a flower.', url });
      track('flowers/share-link', 'Share flower link');
    } catch (err) {
      if (err?.name !== 'AbortError') copy(url);   // cancelled share sheets are fine
    }
  }

  function preview() {
    track('flowers/preview', 'Preview gift');
    pop.close({ restoreFocus: false });
    onPreview?.();
  }

  return { el, open: pop.open, close: pop.close, isOpen: pop.isOpen };
}

// ── recipient view ──────────────────────────────────────────────────────────
/** Relative luminance (0..1) of a '#rrggbb' color. */
export function luminance(hex) {
  const [r, g, b] = srgbToLinear(hexToRgb(hex));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** Which card suits a backdrop: frosted white over light colors, dark glass otherwise. */
export const toneFor = (hex) => (luminance(hex) > 0.42 ? 'light' : 'dark');

/**
 * The recipient's overlay: a glass card low on the screen ("For {to}", the
 * message, "— {from}") with Replay and Make your own under it. The app drives
 * its fade with setProgress (revealTimeline().card). In preview, a bar at the
 * top says so and leads back to editing (Esc too); Make your own also returns
 * to editing there, since the sender is already in the editor.
 */
export function createGiftView({ onReplay, onMakeOwn, onExit } = {}) {
  const name = h('span', { class: 'gift-name' });
  const toLine = h('h2', { class: 'gift-to', dir: 'auto' }, h('span', { class: 'gift-for' }, 'For '), name);
  const msg = h('div', { class: 'gift-msg' });
  const fromLine = h('p', { class: 'gift-from', dir: 'auto' });
  const card = h('section', { class: 'gift-card', 'aria-label': 'Message' }, toLine, msg, fromLine);

  const replayBtn = h('button', { class: 'btn', type: 'button', html: iconLabel('reset', 'Replay'), onclick: () => onReplay?.() });
  const ownBtn = h('button', { class: 'btn primary', type: 'button', html: iconLabel('sparkle', 'Make your own'), onclick: () => (preview ? onExit : onMakeOwn)?.() });
  const actions = h('div', { class: 'gift-actions' }, replayBtn, ownBtn);
  const exitBtn = h('button', { class: 'btn primary', type: 'button', onclick: () => onExit?.() }, 'Back to editing');
  const bar = h('div', { class: 'gift-bar', role: 'group', 'aria-label': 'Preview' }, h('span', { class: 'gift-bar-label' }, 'This is what they’ll see'), exitBtn);
  const stack = h('div', { class: 'gift-stack' }, card, actions);
  const el = h('div', { class: 'gift-view', hidden: true }, bar, stack);

  let preview = false;
  const onKey = (e) => {
    if (e.key !== 'Escape' || el.hidden || !preview) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    onExit?.();
  };

  /**
   * Shows the overlay for a note ({ to, message, from }); an empty note shows
   * only the buttons. `backdrop` ('#rrggbb', the color behind the card)
   * picks a light or dark card so it reads on any backdrop.
   */
  function show(note, { preview: isPreview = false, backdrop } = {}) {
    const n = cleanNote(note);
    preview = !!isPreview;
    name.textContent = n.to;
    toLine.hidden = !n.to;
    // One block per line, each finding its own direction, so a right-to-left
    // line sits correctly beside a left-to-right one.
    msg.replaceChildren(...(n.message ? n.message.split('\n') : []).map((line) =>
      line ? h('p', { dir: 'auto' }, line) : h('p', { class: 'gift-gap', 'aria-hidden': 'true' })));
    msg.hidden = !n.message;
    fromLine.textContent = n.from ? `— ${n.from}` : '';
    fromLine.hidden = !n.from;
    card.hidden = noteIsEmpty(n);
    stack.classList.toggle('no-card', card.hidden);
    setBackdrop(backdrop);
    bar.hidden = !preview;
    if (!el.isConnected) document.body.append(el);
    el.hidden = false;
    setProgress(0);
    window.removeEventListener('keydown', onKey, true);
    window.addEventListener('keydown', onKey, true);
    if (preview) exitBtn.focus({ preventScroll: true });
  }

  /** The color behind the card changed (e.g. once the flower has moved up for it). */
  function setBackdrop(backdrop) {
    el.dataset.tone = /^#[0-9a-f]{6}$/i.test(backdrop || '') ? toneFor(backdrop) : 'dark';
  }

  function hide() {
    el.hidden = true;
    window.removeEventListener('keydown', onKey, true);
    setProgress(0);
  }

  /** card01: the card's fade (0 hidden → 1 shown); the buttons follow a beat later. */
  function setProgress(card01) {
    const p = clamp(Number(card01) || 0);
    const q = card.hidden ? p : smoothstep(0.4, 1, p);
    el.style.setProperty('--gift-card', p.toFixed(3));
    el.style.setProperty('--gift-actions', q.toFixed(3));
    // Invisible buttons shouldn't take clicks or keyboard focus.
    actions.style.visibility = q > 0.02 ? '' : 'hidden';
    card.classList.toggle('shown', p > 0.5);
  }

  /** CSS pixels the card and buttons take up from the bottom of the window (0 when hidden), so the app can lift the flower clear of them. */
  function occupiedHeight() {
    if (el.hidden) return 0;
    return Math.max(0, innerHeight - stack.getBoundingClientRect().top);
  }

  return { el, show, hide, setBackdrop, setProgress, occupiedHeight, isShown: () => !el.hidden };
}

// ── reveal timeline ─────────────────────────────────────────────────────────
/** Seconds the gift reveal takes (with full motion). */
export const REVEAL_SECONDS = 4.4;
const TURN = 0.38;   // radians the flower turns while it settles

/**
 * The gift reveal at t seconds after opening. open multiplies flower.open (the
 * bud unfolds over ~0.25–3.6 s: a gentle start and a long settle), card is the
 * message fade (2.6–3.6 s, as the last petals settle), turn is a small turn
 * (radians, about the vertical axis) easing to 0, and done says it's over.
 * With reduced motion the flower is open at once and only the card fades.
 */
export function revealTimeline(t, { reducedMotion = false } = {}) {
  t = Number.isFinite(t) && t > 0 ? t : 0;
  if (reducedMotion) {
    return { open: 1, card: easeInOutSine(clamp((t - 0.1) / 0.8)), turn: 0, done: t >= 0.9 };
  }
  const x = clamp((t - 0.25) / 3.35);
  const open = 0.6 * easeInOutSine(x) + 0.4 * easeOutCubic(x);
  const card = easeInOutSine(clamp((t - 2.6) / 1.0));
  const turn = TURN * (1 - easeInOutSine(clamp(t / REVEAL_SECONDS)));
  return { open, card, turn, done: t >= REVEAL_SECONDS };
}
