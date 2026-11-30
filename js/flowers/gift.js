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
const CODE_RE = /^[zj][A-Za-z0-9_-]+$/;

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
// A code is 'z' + base64url(deflate-raw(JSON)), or 'j' + base64url(JSON) where
// the browser can't compress. Only values that differ from the defaults are
// stored, with numbers rounded to 4 decimals (finer than any slider step), so
// links stay short.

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

function round(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v * 1e4) / 1e4 : v;
  if (Array.isArray(v)) return v.map(round);
  if (isPlainObject(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, round(x)]));
  return v;
}

/** The design as a short code for a link: its differences from `defaults`. */
export async function encodeDesign(design, defaults = {}) {
  const diff = {};
  for (const [section, values] of Object.entries(design || {})) {
    if (!isPlainObject(values)) continue;
    const base = isPlainObject(defaults?.[section]) ? defaults[section] : {};
    const src = section === 'note' ? cleanNote(values) : values;
    for (const [key, val] of Object.entries(src)) {
      const v = round(val);
      if (v === undefined || JSON.stringify(v) === JSON.stringify(round(base[key]))) continue;
      (diff[section] ??= {})[key] = v;
    }
  }
  const bytes = new TextEncoder().encode(JSON.stringify(diff));
  let code;
  try {
    code = 'z' + toB64(await deflate(bytes));
  } catch {
    code = 'j' + toB64(bytes);   // no deflate-raw in this browser
  }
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
  const raw = code[0] === 'z' ? await inflate(bytes, MAX_JSON_BYTES) : bytes;
  let data;
  try {
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));
  } catch {
    throw codeError('damaged');
  }
  if (!isPlainObject(data)) throw codeError('damaged');
  const out = plainData(data, 0);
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

async function deflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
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

/**
 * What a location hash asks for: '#g=CODE' opens a gift, '#d=CODE' the editor
 * with a design. A key with an empty value still counts (the app then reports a
 * broken link); anything else gives { kind: null, code: null }.
 */
export function parseHash(hash) {
  const body = String(hash ?? '').replace(/^#/, '');
  if (!body) return { kind: null, code: null };
  const params = new URLSearchParams(body);
  for (const [kind, key] of Object.entries(LINK_KEYS)) {
    if (params.has(key)) return { kind, code: (params.get(key) || '').replace(/\s+/g, '') };
  }
  return { kind: null, code: null };
}

/** The absolute link to flowers.html for a code; the design rides in the hash only. */
export function buildLink(code, kind = 'gift') {
  if (!(kind in LINK_KEYS)) throw new Error(`Unknown link kind: ${kind}`);
  if (typeof code !== 'string' || !CODE_RE.test(code)) throw new Error('Not a design code.');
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
