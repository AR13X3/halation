// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 AR13X3 — Halation (https://github.com/AR13X3/halation)
// Halation Flowers: boots the 3D stage, wires the inspector, the starter
// designs, sending and downloading, and opens received flowers (#g= links)
// with their bloom and message. Renders only while something moves.

import { FlowerRenderer } from './renderer.js';
import { buildPlant } from './plant.js';
import { encodeDesign, decodeDesign, parseHash, buildLink, createSendPanel, createGiftView, revealTimeline, noteIsEmpty } from './gift.js';
import { EXPORT_SIZES, exportPng, downloadBlob, createExportMenu } from './export.js';
import { FlowerStore } from './store.js';
import { DEFAULTS, viewQuat } from './schema.js';
import { STARTERS, applyVariety, applyMaterial, varietyShape, materialStyle, describe } from './presets.js';
import { backdropColorAt, backdropLuminance, toHex } from './backdrop.js';
import { createViewControl } from './view.js';
import { surpriseDesign } from './surprise.js';
import { buildFlowerPanel, buildStarterDock, FLOWER_ICONS } from './panel.js';
import { fromQuat, multiply, axisRotation, quatMultiply, quatAxisAngle, quatNormalize, clamp, smoothstep } from './math.js';
import { toast } from '../ui/controls.js';
import { ICONS } from '../ui/icons.js';
import { track } from '../analytics.js';

const $ = (s) => document.querySelector(s);
const params = new URLSearchParams(location.search);
// ?timer drives the loop with timers instead of rAF (headless capture, hidden panes).
const raf = params.has('timer') ? (f) => setTimeout(() => f(performance.now()), 16) : (f) => requestAnimationFrame(f);

const app = $('#app');
const stage = $('#stage');
const canvas = $('#flower-canvas');
const panelEl = $('#panel');
const dockEl = $('#dock');
// Phones and portrait tablets: the dock spans the bottom and settings open as
// a sheet (app.css has the same query).
const phoneQuery = matchMedia('(max-width: 720px), (max-width: 900px) and (orientation: portrait)');
const motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
const reducedMotion = () => motionQuery.matches;
// Phones and small tablets with little memory get the lighter renderer.
const lowPower = params.has('low') || (matchMedia('(pointer: coarse)').matches
  && ((navigator.deviceMemory || 8) <= 4 || (navigator.hardwareConcurrency || 8) <= 4));

const SPIN_RATE = 0.45; // rad/s at full Turn
// Frame pacing when only the design's own motion plays: the breeze needs no
// more than about 60 frames a second, even on faster screens, and Pearl's
// slow twinkle alone (nothing else moving) far fewer.
const AMBIENT_GAP = 1000 / 80;
const TWINKLE_GAP = 1000 / 20;
// Downloads are seen large and still, so they get finer meshes than the screen.
const EXPORT_DETAIL = 2;

function hideBoot() {
  const boot = $('#boot');
  if (!boot) return;
  boot.classList.add('done');
  setTimeout(() => boot.remove(), 400);
}

function fatal(msg) {
  const el = document.createElement('div');
  el.className = 'fatal';
  el.textContent = msg;
  document.body.append(el);
  hideBoot();
}

// Let the loading screen paint before shaders compile.
await new Promise((resolve) => {
  let done = false;
  const go = () => { if (!done) { done = true; resolve(); } };
  requestAnimationFrame(() => setTimeout(go, 0));
  setTimeout(go, 150);
});

let renderer;
try {
  renderer = new FlowerRenderer(canvas, { lowPower });
} catch (err) {
  console.error(err);
  fatal(/webgl ?2/i.test(err?.message || '')
    ? 'Halation Flowers needs WebGL 2, which isn’t available here.\nTry a recent Chrome, Edge, Firefox or Safari, and make sure hardware acceleration is on.'
    : 'Could not start the 3D view on this device:\n\n' + (err?.message || err));
  throw err;
}

// ── the design to open: a link, this browser's last design, or a starter ───
const store = new FlowerStore(STARTERS[0].design);
store.meta = { name: STARTERS[0].name, edited: false };
let giftOnOpen = false;
let linkError = '';

async function restore() {
  const { kind, code } = parseHash(location.hash);
  // An empty code is a broken link too: decodeDesign says so.
  if (kind) {
    try {
      const raw = await decodeDesign(code);
      if (kind === 'gift') {
        // A received flower is shown as sent; the visitor's own design stays saved.
        store.persist = false;
        store.applyDesign(raw);
        giftOnOpen = true;
        track('flowers/gift-open');
        return;
      }
      store.applyDesign({ ...raw, note: DEFAULTS.note });
      store.meta = { name: 'Shared flower', edited: false };
      history.replaceState(null, '', location.pathname + location.search);
      track('flowers/design-link');
      return;
    } catch (err) {
      console.warn('Could not open the link', err);
      linkError = err?.message || 'That link didn’t open properly.';
      history.replaceState(null, '', location.pathname + location.search);
    }
  }
  const saved = FlowerStore.loadSaved();
  if (saved) {
    store.applyDesign(saved.design);
    store.meta = saved.meta.name ? saved.meta : { name: 'Your flower', edited: true };
  }
}
await restore();
store.resetHistory();

// ── rules that tie settings together ────────────────────────────────────────
// Registered first, so every other listener already sees their result.
let lastMaterial = store.state.style.material;
const veilMemo = {};  // what Veil took over, to give back when it's left
let spinAngle = 0;    // the Turn motion's progress, on top of the view
let applying = false; // true while a whole design is being put in place
store.on((path) => {
  const s = store.state;
  // A new variety brings its shape, and its colors when the flower is natural.
  if (path === 'flower.species' || path === 'flower.lily' || path === 'flower.lotus' || path === 'flower.rose') applyVariety(s, path);
  if (path === 'style.material') applyMaterial(s, lastMaterial, veilMemo);
  lastMaterial = s.style.material;
  // Stopping the turn keeps the flower where it is.
  if (path === 'motion.spin' && s.motion.spin === 0) foldSpin();
});

function foldSpin() {
  if (!spinAngle) return;
  const q = quatNormalize(quatMultiply(viewQuat(store.state.view), quatAxisAngle([0, 1, 0], spinAngle)));
  Object.assign(store.state.view, { qx: q[0], qy: q[1], qz: q[2], qw: q[3] });
  spinAngle = 0;
}

// ── layout ──────────────────────────────────────────────────────────────────
// The canvas covers the window and the flower sits in the middle of the room
// the panels leave free. The renderer centers and fits the flower to the
// canvas, so the canvas is made larger than the window, centered on that free
// room, and the flower is scaled down to fit the room instead.
const lay = { zoom: 1, short: 1, w: 1, h: 1, dpr: 1 };
let drs = 1;          // dynamic resolution while moving (frame-rate guard)

const uiShown = () => !app.classList.contains('ui-hidden') && !app.classList.contains('gifting');

function freeArea() {
  const W = stage.clientWidth, H = stage.clientHeight;
  if (gift) {
    // Leave the message card (and, in a preview, the bar above) their own room.
    const below = gift.card ? giftView.occupiedHeight() : 0;
    const bar = gift.preview && gift.card ? giftView.el.querySelector('.gift-bar') : null;
    const top = bar && !bar.hidden ? bar.getBoundingClientRect().bottom + 6 : 0;
    const bottom = below > 0 ? Math.max(H * 0.6, H - below - 6) : H;
    return { x: 0, y: top, w: W, h: Math.max(80, bottom - top) };
  }
  if (!uiShown()) return { x: 0, y: 0, w: W, h: H };
  const phone = phoneQuery.matches;
  const gap = phone ? 4 : 10;
  const top = $('.bar-start').getBoundingClientRect().bottom + gap;
  const right = phone ? W : panelEl.getBoundingClientRect().left - gap;
  const lower = phone && app.classList.contains('editing') ? panelEl : dockEl;
  const bottom = lower.getBoundingClientRect().top - gap;
  return { x: 0, y: top, w: Math.max(80, right), h: Math.max(80, bottom - top) };
}

function layout() {
  const W = stage.clientWidth, H = stage.clientHeight;
  const f = freeArea();
  const cx = f.x + f.w / 2, cy = f.y + f.h / 2;
  const cw = Math.round(2 * Math.max(cx, W - cx)), ch = Math.round(2 * Math.max(cy, H - cy));
  canvas.style.width = cw + 'px';
  canvas.style.height = ch + 'px';
  canvas.style.left = Math.round(cx - cw / 2) + 'px';
  canvas.style.top = Math.round(cy - ch / 2) + 'px';
  lay.zoom = Math.min(f.w, f.h) / Math.min(cw, ch);
  lay.short = Math.min(f.w, f.h);
  lay.w = cw;
  lay.h = ch;
  // Pixel budget: sharp on retina, but the oversized canvas must stay light.
  let dpr = Math.min(window.devicePixelRatio || 1, lowPower ? 1.5 : 2);
  const budget = lowPower ? 2.2e6 : 4.6e6;
  if (cw * ch * dpr * dpr > budget) dpr = Math.sqrt(budget / (cw * ch));
  lay.dpr = Math.max(0.5, dpr);
  resizeBuffer();
  adaptGlass();
  requestRender();
}

/** Sizes the drawing buffer; true when it changed (and so was cleared). */
function resizeBuffer() {
  const k = lay.dpr * (moving ? drs : 1);
  const bw = Math.max(1, Math.round(lay.w * k)), bh = Math.max(1, Math.round(lay.h * k));
  if (canvas.width === bw && canvas.height === bh) return false;
  canvas.width = bw;
  canvas.height = bh;
  renderer.resize(bw, bh);
  return true;
}
new ResizeObserver(() => layout()).observe(stage);
phoneQuery.addEventListener('change', () => layout());

// Where the backdrop's shapes sit on the canvas (they follow the flower), for
// the color helpers in backdrop.js.
function backdropGeometry() {
  const v = store.state.view, z = v.zoom * lay.zoom;
  const R = (z * Math.min(lay.w, lay.h)) / 2;
  return { center: [0.5 + (v.panX * R) / lay.w, 0.5 - (v.panY * R) / lay.h], opts: { aspect: lay.w / lay.h, radius: z / 2 } };
}

// The panels darken over pale backdrops so their text keeps its contrast.
function adaptGlass() {
  const { center, opts } = backdropGeometry();
  const lum = backdropLuminance(store.state.scene, center, opts);
  app.style.setProperty('--glass-a', clamp(0.34 + 0.42 * lum, 0.38, 0.74).toFixed(3));
}

/** The backdrop's color behind the message card, low in the middle of the window. */
function cardBackdrop() {
  const { center, opts } = backdropGeometry();
  const W = stage.clientWidth, H = stage.clientHeight;
  const left = parseFloat(canvas.style.left) || 0, top = parseFloat(canvas.style.top) || 0;
  const at = (x, y) => backdropColorAt(store.state.scene, (x * W - left) / lay.w, (y * H - top) / lay.h, center, opts);
  const pts = [at(0.5, 0.8), at(0.3, 0.88), at(0.7, 0.88)];
  return toHex([0, 1, 2].map((i) => (pts[0][i] + pts[1][i] + pts[2][i]) / 3));
}

// ── geometry ────────────────────────────────────────────────────────────────
// Rebuilt only when the flower itself changes. While a slider is dragged the
// lighter mesh keeps it fluid; the full one follows when the hand rests.
let builtKey = '';
let flowerDirty = true;
let lastFlowerEdit = 0;
let fullTimer = 0;
let detailNow = 1;

function rebuild({ openK = 1, detail = 1 } = {}) {
  const f = store.state.flower;
  try {
    const scene = buildPlant(f, { open: f.open * openK, detail });
    renderer.setScene(scene);
    builtKey = JSON.stringify(f) + '|' + detail + '|' + openK;
    detailNow = detail;
  } catch (err) {
    console.error('Could not build the flower', err);
  }
}

function markFlowerChanged() {
  const now = performance.now();
  // Quick successive edits (a slider in motion) use the lighter mesh.
  detailNow = now - lastFlowerEdit < 140 ? 0.5 : 1;
  lastFlowerEdit = now;
  flowerDirty = true;
  clearTimeout(fullTimer);
  fullTimer = setTimeout(() => { if (detailNow < 1) { flowerDirty = true; detailNow = 1; requestRender(); } }, 220);
}

// ── rendering ───────────────────────────────────────────────────────────────
let time = 0;            // seconds of motion shown so far
let drift = 0;           // the same, weighted by sway: bokeh lights drift only while the flower sways
let needsRender = true;
let scheduled = false;
let moving = false;      // something animated on the last frame
let lastTick = performance.now();
let frameEma = 0;
let drsAt = 0;
let firstFrame = true;
let lastDraw = 0;
let giftTurn = 0;
let lastRenderError = '';

function requestRender() {
  needsRender = true;
  schedule();
}
function schedule() {
  if (scheduled || document.hidden) return;
  scheduled = true;
  raf(tick);
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) { lastTick = performance.now(); requestRender(); }
});

/** Waits about `ms` before the next frame; input still asks for one at once. */
function scheduleIn(ms) {
  if (ms < 20) schedule();
  else setTimeout(schedule, ms - 16);
}

/** The motion the renderer animates (none when the device asks for less). */
const liveMotion = (m) => (reducedMotion() ? { ...m, sway: 0, flutter: 0, spin: 0 } : m);

/** The design's own motion: 'breeze' (sway, flutter, turn), 'twinkle' (only Pearl's gems) or null. */
function ambientMotion() {
  if (reducedMotion()) return null;
  const m = store.state.motion, s = store.state.style;
  if (m.sway > 0 || m.flutter > 0 || m.spin !== 0) return 'breeze';
  return s.material === 'pearl' && s.sparkle > 0 ? 'twinkle' : null;
}

/** A renderer frame for a design (the live one by default). */
function frameFor(d, { t = time, drift: dr = drift, turn = 0, zoomK = 1 } = {}) {
  let rotation = fromQuat(viewQuat(d.view));
  if (turn) rotation = multiply(rotation, axisRotation([0, 1, 0], turn));
  return {
    time: t,
    drift: dr,
    rotation,
    zoom: d.view.zoom * zoomK,
    pan: [d.view.panX, d.view.panY],
    style: d.style,
    scene: d.scene,
    motion: liveMotion(d.motion),
  };
}
const liveFrame = () => frameFor(store.state, { turn: spinAngle + giftTurn, zoomK: lay.zoom });

function tick(now) {
  scheduled = false;
  const ambient = ambientMotion();
  if (ambient && !needsRender && !flowerDirty && !view.moving() && !(gift && !gift.done)) {
    const gap = (ambient === 'twinkle' ? TWINKLE_GAP : AMBIENT_GAP) - (now - lastDraw);
    if (gap > 0) { scheduleIn(gap); return; }
  }
  const dt = Math.min(0.1, Math.max(0, (now - lastTick) / 1000));
  lastTick = now;

  const handMoving = view.update(dt);
  if (ambient) {
    time += dt;
    drift += dt * store.state.motion.sway;
    if (store.state.motion.spin) spinAngle = (spinAngle + store.state.motion.spin * SPIN_RATE * dt) % (Math.PI * 2);
  }
  const revealing = gift ? stepGift(now) : false;
  const wasMoving = moving;
  // the twinkle alone keeps full resolution: it is slow, and drawn seldom
  moving = handMoving || ambient === 'breeze' || revealing;

  if (!revealing && flowerDirty) {
    const key = JSON.stringify(store.state.flower) + '|' + detailNow + '|1';
    if (key !== builtKey) rebuild({ detail: detailNow });
    flowerDirty = false;
    needsRender = true;
  }

  // Resolution only drops while moving; a still frame is always full quality.
  // A resized canvas is blank, so it is drawn again in this same frame.
  if (moving !== wasMoving && resizeBuffer()) needsRender = true;
  if (moving) adaptResolution(dt);

  if (needsRender || moving || ambient) {
    lastDraw = now;
    try {
      renderer.render(liveFrame());
    } catch (err) {
      // Once per distinct problem, not sixty times a second.
      const msg = String(err?.message || err);
      if (msg !== lastRenderError) { lastRenderError = msg; console.error(err); }
    }
    needsRender = false;
    if (firstFrame) {
      firstFrame = false;
      // A received bloom starts once it can be seen: compiling shaders can
      // take a moment on phones.
      if (gift) gift.start = performance.now();
      hideBoot();
      window.__flowersReady = true;
      // Thumbnails wait until the flower is up and settled.
      setTimeout(() => dock.render(), 1200);
    }
  }
  if (moving || needsRender || flowerDirty) schedule();
  else if (wasMoving) requestRender(); // one last full-resolution still
  else if (ambient) scheduleIn(TWINKLE_GAP);
}

// Dynamic resolution: trade sharpness for frame rate while things move.
function adaptResolution(dt) {
  if (!dt) return;
  frameEma = frameEma ? frameEma * 0.9 + dt * 0.1 : dt;
  const now = performance.now();
  if (frameEma > 1 / 40 && drs > 0.6 && now - drsAt > 500) { drs = Math.max(0.6, drs - 0.1); drsAt = now; resizeBuffer(); }
  else if (frameEma < 1 / 57 && drs < 1 && now - drsAt > 2500) { drs = Math.min(1, drs + 0.05); drsAt = now; resizeBuffer(); }
}

// ── view control ────────────────────────────────────────────────────────────
const view = createViewControl(canvas, store, {
  reducedMotion,
  shortSide: () => lay.short,
  onGesture: (phase) => { if (phase === 'start') closePops(); requestRender(); },
  onMotion: requestRender,
});

// ── store → everything ──────────────────────────────────────────────────────
let syncQueued = false;
function queueSync() {
  if (syncQueued) return;
  syncQueued = true;
  raf(() => {
    syncQueued = false;
    panel.sync();
    syncHistory();
    syncName();
  });
}
function syncHistory() {
  $('#btn-undo').disabled = !store.canUndo();
  $('#btn-redo').disabled = !store.canRedo();
}
store.onHistory(syncHistory);

store.on((path) => {
  if (path === '*' || path.startsWith('flower')) {
    if (path === '*') flowerDirty = true; else markFlowerChanged();
  }
  if (path === '*' || path.startsWith('scene')) adaptGlass();
  if (!applying && path !== 'view' && path !== 'note' && path !== '*') markEdited();
  requestRender();
  // Turning the flower and typing the message change no control.
  if (path !== 'view' && path !== 'note') queueSync();
});

// ── design name and starters ────────────────────────────────────────────────
function syncName() {
  const { name, edited } = store.meta;
  $('#design-name').textContent = name || 'Your flower';
  $('#design-edited').hidden = !edited;
  $('#design-sub').textContent = describe(store.state);
}
function markEdited() {
  if (store.meta.edited) return;
  store.meta = { ...store.meta, edited: true };
  dock.setActive(null);
}

/** Puts a whole design in place as one undo step. */
function applyDesign(design, { name, edited = false, starterId = null } = {}) {
  applying = true;
  view.stop();
  spinAngle = 0;
  store.applyDesign(design);
  store.commit();
  applying = false;
  lastMaterial = store.state.style.material;
  veilMemo.before = veilMemo.after = null;
  store.meta = { name, edited };
  dock.setActive(starterId);
  queueSync();
}

/** Surprise me: a new single flower, or a new bouquet when one is open. */
function surprise() {
  if (gift) return;
  closePops();
  const { design, name } = surpriseDesign(store.state);
  applyDesign(design, { name });
  track(`flowers/surprise/${design.flower.species === 'bouquet' ? 'bouquet' : 'flower'}`);
}

function pickStarter(s) {
  // Keep the message: it belongs to the person, not the design.
  applyDesign({ ...s.design, note: store.state.note }, { name: s.name, starterId: s.id });
  track(`flowers/starter/${s.id}`);
}

const dock = buildStarterDock($('#starters'), STARTERS, { onPick: pickStarter, thumbnail, ready: () => !gift && !firstFrame });

// Starter thumbnails come from the renderer itself, at a small size, drawn
// beside the live flower without disturbing it.
async function thumbnail(design) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const scene = buildPlant(design.flower, { detail: 0.5 });
  const blob = await renderer.snapshot(frameFor(design, { t: 0, drift: 0 }), { width: Math.round(56 * dpr), height: Math.round(74 * dpr), scene });
  return blob ? URL.createObjectURL(blob) : null;
}

const STARTER_MATCH = STARTERS.find((s) => s.name === store.meta.name);
if (STARTER_MATCH && !store.meta.edited) dock.setActive(STARTER_MATCH.id);

// ── inspector ───────────────────────────────────────────────────────────────
const panel = buildFlowerPanel(panelEl, store, {
  closeEditor: () => setEditing(false),
  resetSection,
  playBloom: () => startGift({ preview: true, card: false }),
  resetView: () => view.reset(),
  reducedMotion,
});

function resetSection(id) {
  const s = store.state;
  if (id === 'flower') Object.assign(s.flower, varietyShape(s.flower));
  else if (id === 'style') Object.assign(s.style, materialStyle(s));
  else Object.assign(s[id], structuredClone(DEFAULTS[id]));
  if (id === 'motion') foldSpin();
  store.emit(id);
  store.commit();
}

// ── bars ────────────────────────────────────────────────────────────────────
const setIcon = (sel, icon, label) => {
  const el = $(sel);
  el.innerHTML = icon + (label ? `<span>${label}</span>` : '');
  return el;
};
setIcon('#btn-undo', ICONS.undo).onclick = () => store.undo();
setIcon('#btn-redo', ICONS.redo).onclick = () => store.redo();
$('#mode-backgrounds').innerHTML = `${ICONS.silk}<span class="mode-label">Backgrounds</span>`;
$('#mode-flowers').innerHTML = `${FLOWER_ICONS.flower}<span class="mode-label">Flowers</span><span class="beta">Beta</span>`;
setIcon('#btn-hide', ICONS.eye).onclick = () => toggleUI();
setIcon('#btn-show', ICONS.eye).onclick = () => toggleUI();
setIcon('#btn-edit', ICONS.sliders, 'Edit').onclick = () => setEditing(true);
setIcon('#btn-help', ICONS.help).onclick = () => $('#help').showModal();
$('#help [data-close]').innerHTML = ICONS.close;
$('#help [data-close]').onclick = () => $('#help').close();
$('#help').addEventListener('click', (e) => { if (e.target === $('#help')) $('#help').close(); });

function toggleUI() {
  app.classList.toggle('ui-hidden');
  closePops();
  layout();
}

// Phones edit in a sheet that takes the dock's place.
function setEditing(on) {
  if (app.classList.contains('editing') === on) return;
  app.classList.toggle('editing', on);
  $('#btn-edit').setAttribute('aria-expanded', String(on));
  if (on) closePops();
  layout();
}

// ── send and download ───────────────────────────────────────────────────────
const sendBtn = setIcon('#btn-send', FLOWER_ICONS.send, 'Send');
const downloadBtn = setIcon('#btn-download', ICONS.download, 'Download');
setIcon('#btn-surprise', ICONS.dice, 'Surprise me').onclick = () => surprise();

async function giftLink() {
  return buildLink(await encodeDesign(store.design(), DEFAULTS), 'gift');
}

const sendPanel = createSendPanel({
  getNote: () => ({ ...store.state.note }),
  // Accepts the whole note, a partial one, or (field, value).
  setNote: (a, b) => store.setNote(typeof a === 'string' ? { [a]: b } : a),
  getLink: giftLink,
  // The panel closes itself and counts the preview.
  onPreview: () => startGift({ preview: true, returnFocus: sendBtn }),
});
const exportMenu = createExportMenu({ onExport: exportImage, hasNote: () => !noteIsEmpty(store.state.note) });
app.append(sendPanel.el, exportMenu.el);

// Each button opens its panel and closes the other one. (The panels close
// themselves on Esc and on clicks elsewhere, but not on their own button.)
const popButtons = [[sendBtn, sendPanel, 'flowers/send-open'], [downloadBtn, exportMenu, 'flowers/download-open']];
for (const [btn, pop, event] of popButtons) {
  btn.addEventListener('click', () => {
    if (pop.isOpen()) { pop.close(); return; }
    closePops();
    pop.open(btn);
    track(event);
  });
}
function closePops() {
  for (const [, pop] of popButtons) if (pop.isOpen()) pop.close({ restoreFocus: false });
}

// The Download menu shows its own progress and any error.
async function exportImage(sizeId, includeNote) {
  const size = EXPORT_SIZES.find((s) => s.id === sizeId) || EXPORT_SIZES[0];
  try {
    const frame = frameFor(store.state, { turn: spinAngle });
    const scene = buildPlant(store.state.flower, { detail: EXPORT_DETAIL });
    const blob = await exportPng({ renderer, frame, size, scene, note: store.state.note, includeNote: !!includeNote });
    downloadBlob(blob, `${slug(store.meta.name || 'flower')}-${size.w}x${size.h}.png`);
    toast(`Saved ${size.w} × ${size.h} image`);
    track(`flowers/export/${size.id}`);
  } finally {
    requestRender();
  }
}
const slug = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'flower';

// ── receiving a flower ──────────────────────────────────────────────────────
// The bloom opens from a bud, the flower settles with a small turn, then the
// message fades in. Replay starts it again; Make your own keeps the flower
// (not the message) and opens the editor.
let gift = null; // { start, preview, card, done, openK }
const giftView = createGiftView({
  onReplay: () => {
    if (!gift) return;
    Object.assign(gift, { start: performance.now(), done: false });
    requestRender();
    track('flowers/replay');
  },
  onMakeOwn: () => {
    const design = store.design();
    endGift();
    store.persist = true;
    applyDesign({ ...design, note: DEFAULTS.note }, { name: 'Shared flower' });
    store.resetHistory();
    store.saveNow();
    document.title = PAGE_TITLE;
    history.replaceState(null, '', location.pathname + location.search);
    track('flowers/make-own');
  },
  onExit: () => endGift(),
});
$('#gift-layer').append(giftView.el);
const PAGE_TITLE = document.title;

function startGift({ preview = false, card = true, returnFocus = document.activeElement } = {}) {
  closePops();
  const editing = app.classList.contains('editing');
  setEditing(false);
  view.stop();
  spinAngle = 0;
  gift = { start: performance.now(), preview, card, done: false, openK: -1, editing, returnFocus };
  app.classList.add('gifting');
  if (card) giftView.show(store.state.note, { preview, backdrop: cardBackdrop() });
  giftView.setProgress(0);
  layout();
  // The card's place is known once it is laid out (and the flower moves up for it).
  raf(() => {
    layout();
    if (gift?.card) giftView.setBackdrop(cardBackdrop());
  });
  requestRender();
}

function endGift() {
  if (!gift) return;
  // A bloom played from the phone's settings sheet returns to it.
  const back = !gift.card && gift.editing;
  // A preview gives focus back to what started it (Send, or Play the bloom).
  const focus = gift.preview ? gift.returnFocus : null;
  gift = null;
  giftTurn = 0;
  giftView.hide();
  app.classList.remove('gifting');
  if (back) setEditing(true);
  if (focus?.isConnected && focus !== document.body) focus.focus({ preventScroll: true });
  flowerDirty = true;
  layout();
  queueSync();
  dock.render();
}

/** Advances the reveal; returns true while it still moves. */
function stepGift(now) {
  if (gift.done) return false;
  const t = (now - gift.start) / 1000;
  let tl;
  if (store.state.motion.reveal) tl = revealTimeline(t, { reducedMotion: reducedMotion() });
  else {
    // No bloom: the flower is simply there, and the message follows shortly.
    const card = smoothstep(0.3, 1.2, t);
    tl = { open: 1, card, turn: 0, done: card >= 1 };
  }
  giftTurn = reducedMotion() ? 0 : tl.turn;
  if (gift.card) giftView.setProgress(tl.card);
  const openK = clamp(tl.open);
  if (Math.abs(openK - gift.openK) > 1e-4) {
    rebuild({ openK, detail: lowPower ? 0.5 : 1 });
    gift.openK = openK;
  }
  if (tl.done) {
    gift.done = true;
    giftTurn = 0;
    if (gift.openK !== 1 || detailNow !== 1) rebuild({ detail: 1 });
    // A bloom played from the editor ends back in the editor.
    if (!gift.card) endGift();
    return false;
  }
  return true;
}

// ── keyboard ────────────────────────────────────────────────────────────────
const typing = (t) => (t instanceof HTMLInputElement && !['range', 'checkbox', 'color', 'button'].includes(t.type))
  || t instanceof HTMLSelectElement || t instanceof HTMLTextAreaElement || t?.isContentEditable;

window.addEventListener('keydown', (e) => {
  const t = e.target;
  const mod = e.ctrlKey || e.metaKey;
  if ($('#help').open) return;
  if (mod && e.key.toLowerCase() === 'z' && !typing(t) && !gift) { e.preventDefault(); e.shiftKey ? store.redo() : store.undo(); return; }
  if (mod && e.key.toLowerCase() === 'y' && !typing(t) && !gift) { e.preventDefault(); store.redo(); return; }
  if (typing(t) || mod || e.altKey) return;
  // Arrows turn the flower unless a control is using them.
  const free = t === document.body || t === canvas || t === stage || t === app || t?.classList?.contains('film');
  switch (e.key) {
    case 'Escape':
      if (sendPanel.isOpen() || exportMenu.isOpen()) { closePops(); break; }
      if (gift?.preview) { endGift(); break; }
      if (app.classList.contains('editing')) setEditing(false);
      break;
    case 'h': case 'H': if (!gift) toggleUI(); break;
    case 'f': case 'F':
      if (document.fullscreenElement) document.exitFullscreen();
      else app.requestFullscreen?.()?.catch?.(() => {});
      break;
    case '?': if (!gift) $('#help').showModal(); break;
    case 'r': case 'R': surprise(); break;
    case '0': view.reset(); break;
    case '+': case '=': view.zoomBy(1.12); break;
    case '-': case '_': view.zoomBy(1 / 1.12); break;
    case 'ArrowLeft': case 'ArrowRight': case 'ArrowUp': case 'ArrowDown': {
      if (!free) break;
      e.preventDefault();
      const step = e.shiftKey ? 0.6 : 0.26;
      if (e.key === 'ArrowLeft') view.nudge([0, 1, 0], -step);
      if (e.key === 'ArrowRight') view.nudge([0, 1, 0], step);
      if (e.key === 'ArrowUp') view.nudge([1, 0, 0], -step);
      if (e.key === 'ArrowDown') view.nudge([1, 0, 0], step);
      requestRender();
      break;
    }
    default:
      if (!gift && /^[1-9]$/.test(e.key) && STARTERS[+e.key - 1]) pickStarter(STARTERS[+e.key - 1]);
  }
});

// The last edit is saved even when the tab closes right after it.
window.addEventListener('pagehide', () => store.saveNow());

// A flower link pasted into this tab only changes the hash: open it properly.
window.addEventListener('hashchange', () => { if (parseHash(location.hash).kind) location.reload(); });

canvas.addEventListener('webglcontextlost', () => { needsRender = true; });
canvas.addEventListener('webglcontextrestored', () => { builtKey = ''; flowerDirty = true; requestRender(); });
motionQuery.addEventListener('change', () => { queueSync(); requestRender(); });

// ── go ──────────────────────────────────────────────────────────────────────
adaptGlass();
syncName();
layout();
if (giftOnOpen) {
  const to = store.state.note.to.trim();
  document.title = to ? `A flower for ${to}` : 'A flower for you';
  startGift({ preview: false });
} else if (linkError) {
  toast(linkError, { type: 'error', duration: 5000 });
}
queueSync();
requestRender();

// For the console and test tools.
window.flowers = {
  store, renderer, buildPlant, view, panel, dock, sendPanel, exportMenu, giftView,
  starters: STARTERS,
  frame: liveFrame,
  applyDesign: (d, name = 'Your flower') => applyDesign(d, { name }),
  pickStarter: (id) => pickStarter(STARTERS.find((s) => s.id === id) || STARTERS[0]),
  startGift,
  endGift,
  layout: () => ({ ...lay, drs }),
  status: () => ({ gift: gift && { ...gift, t: (performance.now() - gift.start) / 1000 }, moving, time, spinAngle }),
  render: requestRender,
};
