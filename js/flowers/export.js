// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 AR13X3 — Halation (https://github.com/AR13X3/halation)
// Downloading a flower as an image: a snapshot at a chosen size, optionally
// with the message card drawn on it as the gift view shows it, and the small
// Download menu that picks the size.

import { h, toast } from '../ui/controls.js';
import { ICONS } from '../ui/icons.js';
import { cleanNote, noteIsEmpty, popoverBehavior } from './gift.js';

export const EXPORT_SIZES = Object.freeze([
  Object.freeze({ id: 'phone', w: 1080, h: 1920, label: 'Phone' }),
  Object.freeze({ id: 'square', w: 1600, h: 1600, label: 'Square' }),
  Object.freeze({ id: 'desktop', w: 2560, h: 1440, label: 'Desktop' }),
]);

/** A size id ('phone' …) or { w, h } / { width, height } → { w, h }. */
function resolveSize(size) {
  if (typeof size === 'string') return EXPORT_SIZES.find((s) => s.id === size) || EXPORT_SIZES[0];
  const w = Math.round(size?.w ?? size?.width), ht = Math.round(size?.h ?? size?.height);
  return w > 0 && ht > 0 ? { w, h: ht } : EXPORT_SIZES[0];
}

/**
 * Renders the flower at `size` (an EXPORT_SIZES id or { w, h }) and, when
 * includeNote is on and the note isn't empty, draws the message card onto it,
 * with the flower framed in the room above the card (as the gift view does).
 * `scene` (optional) is drawn instead of the renderer's current one, e.g. a
 * finer mesh for a large image. Resolves to a PNG Blob. (The renderer may cap
 * very large sizes; the card is laid out for whatever size comes back.)
 */
export async function exportPng({ renderer, frame, size, note, includeNote = false, scene = null } = {}) {
  const { w, h: ht } = resolveSize(size);
  const n = cleanNote(note);
  const withCard = includeNote && !noteIsEmpty(n);
  let shot = frame;
  if (withCard) {
    const probe = document.createElement('canvas').getContext('2d');
    shot = frameAboveCard(frame, w, ht, placeCard(probe, n, w, ht));
  }
  const blob = await renderer.snapshot(shot, { width: w, height: ht, scene });
  if (!(blob instanceof Blob)) throw new Error('Couldn’t render the image.');
  if (!withCard) return blob;

  const img = await decodeImage(blob);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);
    drawNoteCard(ctx, img, n);
    return await new Promise((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Couldn’t encode the image.'))), 'image/png'));
  } finally {
    img.close?.();
  }
}

async function decodeImage(blob) {
  if (typeof createImageBitmap === 'function') return createImageBitmap(blob);
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Saves a Blob as a file. */
export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// ── the message card, drawn ─────────────────────────────────────────────────
// Same card as the gift view (css/gift.css): frosted glass, white over light
// backdrops and dark over the rest, "For {to}" in the display face, the
// message centered with its line breaks, "— {from}" quieter below.

const TONES = {
  dark: {
    tint: 'rgba(17, 16, 21, .5)', flat: 'rgba(17, 16, 21, .72)', edge: 'rgba(255, 255, 255, .12)', outline: null, shadow: 'rgba(0, 0, 0, .3)',
    text: '#f4f2ee', text2: 'rgba(244, 242, 238, .86)', muted: 'rgba(244, 242, 238, .6)',
  },
  light: {
    tint: 'rgba(252, 251, 249, .6)', flat: 'rgba(252, 251, 249, .84)', edge: 'rgba(255, 255, 255, .7)', outline: 'rgba(48, 34, 58, .08)', shadow: 'rgba(48, 34, 58, .16)',
    text: '#17151b', text2: 'rgba(23, 21, 27, .84)', muted: 'rgba(23, 21, 27, .56)',
  },
};
const DISPLAY = "'Segoe UI Variable Display', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";
const TEXT = "'Segoe UI Variable Text', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";
// Canvas blur (for the frosted look) is missing in some browsers; there the
// card is simply more opaque.
const CAN_BLUR = typeof CanvasRenderingContext2D !== 'undefined' && 'filter' in CanvasRenderingContext2D.prototype;
const RTL_SCRIPT = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Adlam}]/u;

/** 'rtl' when a paragraph's first letter is from a right-to-left script (as dir="auto" decides). */
function textDir(s) {
  const m = /\p{L}/u.exec(s);
  return m && RTL_SCRIPT.test(m[0]) ? 'rtl' : 'ltr';
}

function cssFont(name, fallback) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

const font = (weight, px, family) => `${weight} ${px.toFixed(1)}px ${family}`;
function setFont(ctx, f) {
  ctx.font = f.replace(/px .*/, 'px sans-serif');   // a safe size first, in case the family list is refused
  ctx.font = f;
}

const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
const graphemes = (s) => (segmenter ? Array.from(segmenter.segment(s), (x) => x.segment) : Array.from(s));

/** Greedy word wrap; words wider than a line (or unspaced scripts) break between characters. */
function wrapText(ctx, text, max) {
  const lines = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width <= max) { line = next; continue; }
    if (line) lines.push(line);
    line = word;
    if (ctx.measureText(word).width > max) {
      const parts = [];
      let cur = '';
      for (const g of graphemes(word)) {
        if (cur && ctx.measureText(cur + g).width > max) { parts.push(cur); cur = g; } else cur += g;
      }
      parts.push(cur);
      lines.push(...parts.slice(0, -1));
      line = parts[parts.length - 1];
    }
  }
  if (line) lines.push(line);
  return lines;
}

/**
 * Lays the card out at unit u (1% of the image's short side, a little more on
 * portrait images, which are seen on small screens): its lines (each a list of
 * runs: text, font, color, direction), size and padding.
 */
function layoutCard(ctx, note, u, maxW, fonts) {
  const padX = 3.6 * u, padY = 2.5 * u;
  const inner = maxW - 2 * padX;
  const size = { to: 3.3 * u, msg: 2.35 * u, from: 2.05 * u };
  const lines = [];
  const measure = (run) => { setFont(ctx, run.font); return ctx.measureText(run.text).width; };
  const addWrapped = (text, f, color, lh) => {
    setFont(ctx, f);
    for (const t of wrapText(ctx, text, inner)) {
      const run = { text: t, font: f, color, dir: textDir(text) };
      lines.push({ runs: [run], lh, width: measure(run) });
    }
  };

  if (note.to) {
    const forRun = { text: 'For ', font: font(400, size.to, fonts.display), color: 'muted', dir: 'ltr' };
    const nameRun = { text: note.to, font: font(600, size.to, fonts.display), color: 'text', dir: textDir(note.to) };
    const wFor = measure(forRun), wName = measure(nameRun);
    if (wFor + wName <= inner) lines.push({ runs: [forRun, nameRun], lh: 1.25 * size.to, width: wFor + wName });
    else {
      // A long name: "For" on its own line, the name wrapped under it.
      const small = { ...forRun, text: 'For', font: font(400, size.msg, fonts.display) };
      lines.push({ runs: [small], lh: 1.4 * size.msg, width: measure(small) });
      addWrapped(note.to, nameRun.font, 'text', 1.22 * size.to);
    }
  }
  if (note.message) {
    if (lines.length) lines.push({ lh: 0.7 * u });
    const f = font(400, size.msg, fonts.text);
    for (const para of note.message.split('\n')) {
      if (para.trim()) addWrapped(para, f, 'text2', 1.5 * size.msg);
      else lines.push({ lh: 0.6 * size.msg });   // a blank line, a little shorter than a full one
    }
  }
  if (note.from) {
    if (lines.length) lines.push({ lh: 1.0 * u });
    addWrapped(`— ${note.from}`, font(400, size.from, fonts.text), 'muted', 1.4 * size.from);
  }

  const textW = Math.max(0, ...lines.map((l) => l.width || 0));
  const w = Math.min(maxW, Math.max(34 * u, textW + 2 * padX));
  const ht = lines.reduce((s, l) => s + l.lh, 0) + 2 * padY;
  return { lines, w, h: ht, padY, radius: 2.8 * u, u };
}

function roundRectPath(ctx, x, y, w, ht, r) {
  r = Math.min(r, w / 2, ht / 2);
  if (ctx.roundRect) { ctx.roundRect(x, y, w, ht, r); return; }
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + ht, r);
  ctx.arcTo(x + w, y + ht, x, y + ht, r);
  ctx.arcTo(x, y + ht, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// sRGB byte → linear light, for judging how bright the backdrop under the card is.
const LINEAR = Float32Array.from({ length: 256 }, (_, i) => { const c = i / 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); });

function regionTone(ctx, x, y, w, ht) {
  const W = ctx.canvas.width, H = ctx.canvas.height;
  const sx = Math.max(0, Math.floor(x)), sy = Math.max(0, Math.floor(y));
  const sw = Math.max(1, Math.min(W - sx, Math.ceil(w))), sh = Math.max(1, Math.min(H - sy, Math.ceil(ht)));
  const data = ctx.getImageData(sx, sy, sw, sh).data;
  const step = 4 * Math.max(1, Math.floor(Math.sqrt((sw * sh) / 6000)));
  let sum = 0, n = 0;
  for (let i = 0; i < data.length; i += step, n++) sum += 0.2126 * LINEAR[data[i]] + 0.7152 * LINEAR[data[i + 1]] + 0.0722 * LINEAR[data[i + 2]];
  return sum / Math.max(1, n) > 0.42 ? 'light' : 'dark';
}

/**
 * Where the card goes on a W × H image: centered near the bottom, sized from
 * the image (unit u0 = 1% of the short side, a little more on portrait images,
 * which are seen on small screens). A long message gets a slightly smaller
 * card rather than climbing over the flower.
 */
function placeCard(ctx, note, W, H) {
  const portrait = H > W * 1.15;
  const u0 = (Math.min(W, H) / 100) * (portrait ? 1.35 : 1);
  const margin = (portrait ? 6.5 : 5) * u0;
  const maxW = Math.min(W - 2 * margin, 64 * u0);
  const fonts = { display: cssFont('--display', DISPLAY), text: cssFont('--font', TEXT) };
  let lay, u = u0;
  for (let k = 0; k < 6; k++) {
    lay = layoutCard(ctx, note, u, maxW, fonts);
    if (lay.h <= H * 0.42) break;
    u *= 0.92;
  }
  return { lay, x: Math.round((W - lay.w) / 2), y: Math.round(H - margin - lay.h), gap: 1.6 * u0 };
}

/**
 * The frame re-aimed so the flower sits in the room above the card: centered
 * there, and smaller when that room is shorter than the image is wide. Pan is
 * in frame radii (+y up) and a radius spans half the short side × zoom, as in
 * the renderer; the room never drops below 60% of the height.
 */
function frameAboveCard(frame, W, H, { y, gap }) {
  const room = Math.max(H * 0.6, y - gap);
  const short = Math.min(W, H);
  const zoom = (Number(frame?.zoom) || 1) * (Math.min(W, room) / short);
  const pan = frame?.pan || [0, 0];
  const lift = (H / 2 - room / 2) / ((short / 2) * zoom);
  return { ...frame, zoom, pan: [pan[0] || 0, (pan[1] || 0) + lift] };
}

function drawNoteCard(ctx, img, note) {
  const W = ctx.canvas.width, H = ctx.canvas.height;
  const { lay, x, y } = placeCard(ctx, note, W, H);
  const u = lay.u;
  const t = TONES[regionTone(ctx, x, y, lay.w, lay.h)];
  const r = lay.radius;

  // Soft shadow, drawn only outside the card: the shape sits off-canvas and
  // the shadow offset brings its shadow back under the card.
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, W, H);
  roundRectPath(ctx, x, y, lay.w, lay.h, r);
  ctx.clip('evenodd');
  const far = W + lay.w + 100;
  ctx.shadowColor = t.shadow;
  ctx.shadowBlur = 5 * u;
  ctx.shadowOffsetX = far;
  ctx.shadowOffsetY = 1.4 * u;
  ctx.beginPath();
  roundRectPath(ctx, x - far, y, lay.w, lay.h, r);
  ctx.fillStyle = '#000';
  ctx.fill();
  ctx.restore();

  // Frosted body: what's behind the card, blurred, under a tint.
  ctx.save();
  ctx.beginPath();
  roundRectPath(ctx, x, y, lay.w, lay.h, r);
  ctx.clip();
  if (CAN_BLUR) {
    const blur = 2.4 * u, m = 3 * blur;
    const sx = Math.max(0, x - m), sy = Math.max(0, y - m);
    const sw = Math.min(W, x + lay.w + m) - sx, sh = Math.min(H, y + lay.h + m) - sy;
    ctx.filter = `blur(${blur.toFixed(1)}px) saturate(160%)`;
    ctx.drawImage(img, sx, sy, sw, sh, sx, sy, sw, sh);
    ctx.filter = 'none';
  }
  ctx.fillStyle = CAN_BLUR ? t.tint : t.flat;
  ctx.fillRect(x, y, lay.w, lay.h);
  ctx.restore();

  // Hairline edge, as on the glass panels (plus a faint outline on light
  // cards, which would otherwise melt into a near-white backdrop).
  const lw = Math.max(1, 0.12 * u);
  ctx.save();
  if (t.outline) {
    ctx.beginPath();
    roundRectPath(ctx, x - lw / 2, y - lw / 2, lay.w + lw, lay.h + lw, r + lw / 2);
    ctx.strokeStyle = t.outline;
    ctx.lineWidth = lw;
    ctx.stroke();
  }
  ctx.beginPath();
  roundRectPath(ctx, x + lw / 2, y + lw / 2, lay.w - lw, lay.h - lw, r - lw / 2);
  ctx.strokeStyle = t.edge;
  ctx.lineWidth = lw;
  ctx.stroke();
  ctx.restore();

  // Text, centered line by line.
  ctx.save();
  ctx.textBaseline = 'middle';
  const cx = x + lay.w / 2;
  let ty = y + lay.padY;
  for (const line of lay.lines) {
    if (line.runs) {
      const mid = ty + line.lh / 2;
      let rx = cx - line.width / 2;
      for (const run of line.runs) {
        setFont(ctx, run.font);
        ctx.fillStyle = t[run.color];
        ctx.direction = run.dir;
        if (line.runs.length === 1) {
          ctx.textAlign = 'center';
          ctx.fillText(run.text, cx, mid);
        } else {
          ctx.textAlign = 'left';
          ctx.fillText(run.text, rx, mid);
          rx += ctx.measureText(run.text).width;
        }
      }
    }
    ty += line.lh;
  }
  ctx.restore();
}

// ── Download menu ───────────────────────────────────────────────────────────
const STORE_KEY = 'halation.flowers.export';
let uid = 0;

function loadPrefs() {
  try { return JSON.parse(localStorage.getItem(STORE_KEY) || '{}') || {}; } catch { return {}; }
}
function savePrefs(p) {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(p)); } catch {}
}

/**
 * The Download menu: the image size, an "Add the message to the image" switch
 * and the Download button, which calls onExport(sizeId, includeNote) and
 * stays busy until the returned promise settles (a rejection's message is
 * shown). hasNote (optional) turns the switch off while there's no message.
 * The last choices are remembered.
 */
export function createExportMenu({ onExport, hasNote } = {}) {
  const id = `flower-export-${++uid}`;
  const prefs = loadPrefs();
  let sizeId = EXPORT_SIZES.some((s) => s.id === prefs.size) ? prefs.size : 'phone';
  let includeNote = prefs.note === true;
  let busy = false;

  const tiles = EXPORT_SIZES.map((s) => {
    const k = 22 / Math.max(s.w, s.h);
    return h('button', { class: 'export-size', type: 'button', 'data-size': s.id, 'aria-pressed': 'false', title: `${s.label}: ${s.w} × ${s.h} pixels`, onclick: () => choose(s.id) },
      h('span', { class: 'export-glyph-box', 'aria-hidden': 'true' },
        h('span', { class: 'export-glyph', style: { width: `${Math.round(s.w * k)}px`, height: `${Math.round(s.h * k)}px` } })),
      h('span', { class: 'export-name' }, s.label),
      h('span', { class: 'export-dims' }, `${s.w} × ${s.h}`));
  });
  const noteInput = h('input', { type: 'checkbox', class: 'switch-input', id: `${id}-note` });
  const noteRow = h('label', { class: 'share-check export-note' }, h('span', { class: 'switch glassy' }, noteInput, h('span', { class: 'switch-track' })), 'Add the message to the image');
  const noteHint = h('p', { class: 'export-hint', id: `${id}-hint`, hidden: true }, 'Write a message in Send to add it here.');
  noteInput.setAttribute('aria-describedby', noteHint.id);
  const go = h('button', { class: 'btn primary wide', type: 'button', html: `${ICONS.download}<span>Download</span>`, onclick: run });
  const closeBtn = h('button', { class: 'icon-btn sm', type: 'button', 'aria-label': 'Close', html: ICONS.close, onclick: () => pop.close() });

  const el = h('section', { class: 'export-pop glass', role: 'dialog', 'aria-labelledby': `${id}-title`, tabindex: '-1', hidden: true },
    h('div', { class: 'pop-head' }, h('b', { id: `${id}-title` }, 'Download image'), closeBtn),
    h('div', { class: 'export-sizes', role: 'group', 'aria-label': 'Size' }, tiles),
    noteRow,
    noteHint,
    go,
  );

  noteInput.addEventListener('change', () => {
    includeNote = noteInput.checked;
    savePrefs({ size: sizeId, note: includeNote });
  });

  function choose(sid) {
    sizeId = sid;
    savePrefs({ size: sizeId, note: includeNote });
    sync();
  }

  function sync() {
    for (const b of tiles) b.setAttribute('aria-pressed', String(b.dataset.size === sizeId));
    const noteOk = hasNote ? !!hasNote() : true;
    noteInput.disabled = !noteOk;
    noteInput.checked = noteOk && includeNote;
    noteRow.classList.toggle('disabled', !noteOk);
    noteHint.hidden = noteOk;
    go.disabled = busy;
    go.innerHTML = busy ? '<span class="export-spin" aria-hidden="true"></span><span>Rendering…</span>' : `${ICONS.download}<span>Download</span>`;
    el.setAttribute('aria-busy', String(busy));
  }

  async function run() {
    if (busy) return;
    busy = true;
    sync();
    try {
      await onExport?.(sizeId, noteInput.checked);
      busy = false;
      pop.close();
    } catch (err) {
      console.warn('Export failed', err);
      toast(err?.message || 'Couldn’t save the image.', { type: 'error', duration: 6000 });
    } finally {
      busy = false;
      sync();
    }
  }

  const pop = popoverBehavior(el, {
    onOpen: sync,
    focusTarget: () => tiles.find((b) => b.dataset.size === sizeId),
  });

  return { el, open: pop.open, close: pop.close, isOpen: pop.isOpen };
}
