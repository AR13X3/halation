// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 AR13X3 — Halation (https://github.com/AR13X3/halation)
// The Flowers inspector (tabs Flower / Style / Scene / Motion, built from the
// schema with the shared controls) and the dock of starter designs.

import { createControl, h } from '../ui/controls.js';
import { ICONS } from '../ui/icons.js';
import { PARAMS, SECTIONS } from './schema.js';
import { BACKDROPS, PETAL_PALETTES, backdropValues, matchBackdrop } from './presets.js';
import { BACKDROP_STYLES, styleIndex, backdropCss } from './backdrop.js';

const TAB_KEY = 'halation.flowers.tab';

// ── icons ───────────────────────────────────────────────────────────────────
// 20×20, stroke = currentColor, like the shared set (js/ui/icons.js).
const svg = (body) =>
  `<svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
// One pointed petal from the center up, turned to each angle.
const petals = (angles, path, extra = '') => angles.map((a) => `<path d="${path}" transform="rotate(${a} 10 10)"${extra}/>`).join('');
const PETAL = 'M10 8.6C8.5 6.9 8.5 4.4 10 2.4c1.5 2 1.5 4.5 0 6.2z';
const FRAME = '<rect x="3" y="3" width="14" height="14" rx="3.2"/>';

export const FLOWER_ICONS = {
  // tabs
  flower: svg(petals([0, 120, 240], PETAL) + petals([60, 180, 300], PETAL, ' opacity=".55"') + '<circle cx="10" cy="10" r="1.2"/>'),
  style: svg('<path d="M10 2.8a7.2 7.2 0 1 0 0 14.4c1.3 0 1.7-1 1.2-1.8-.6-1 .1-2.2 1.3-2.2h2.1a2.6 2.6 0 0 0 2.6-2.6C17.2 6 14 2.8 10 2.8z"/><g fill="currentColor" stroke="none"><circle cx="6.4" cy="9" r="1.05"/><circle cx="8.6" cy="5.9" r="1.05"/><circle cx="12.3" cy="6.1" r="1.05"/></g>'),
  scene: svg('<path d="M3 16.5h14"/><path d="M5.5 16.5C5.5 11 7.5 8 10 8s4.5 3 4.5 8.5" opacity=".55"/><circle cx="14.5" cy="4.8" r="1.9"/><path d="M14.5 1.4v.6M17.9 4.8h-.6M11.1 4.8h.6M16.9 2.4l-.4.4M12.1 2.4l.4.4"/>'),
  motion: svg('<path d="M2.5 7.5h9.2a2.5 2.5 0 1 0-2.4-3.2"/><path d="M2.5 12.5h11.7a2.5 2.5 0 1 1-2.4 3.2"/><path d="M2.5 10h6.5" opacity=".55"/>'),
  // actions
  send: svg('<path d="M17 3L8.6 11.4"/><path d="M17 3l-5.2 14-3.2-5.6L3 8.2z"/>'),
  // species
  lily: svg(petals([0, 60, 120, 180, 240, 300], PETAL) + '<circle cx="10" cy="10" r="1.1" fill="currentColor" stroke="none"/>'),
  lotus: svg('<path d="M10 3.6c2.1 2.7 2.1 7.6 0 11.4-2.1-3.8-2.1-8.7 0-11.4z"/><path d="M10 15C6.6 14.6 4.2 12.2 3.6 8.4c3 .5 5.4 2.6 6.4 6.6zM10 15c3.4-.4 5.8-2.8 6.4-6.6-3 .5-5.4 2.6-6.4 6.6z"/><path d="M4.5 16.8h11" opacity=".55"/>'),
  rose: svg('<path d="M10 3.4c3.6 0 6 2.6 6 5.8S13.4 15 10 15s-6-2.6-6-5.8 2.4-5.8 6-5.8z"/><path d="M10 6.2c1.8 0 3 1.2 3 2.8s-1.4 2.7-3 2.7-2.9-1.1-2.9-2.6c0-1.2.9-2 2-2" opacity=".6"/><path d="M10 15v2.6"/>'),
  bouquet: svg('<circle cx="7" cy="6.4" r="2.4"/><circle cx="13" cy="6.4" r="2.4"/><circle cx="10" cy="4" r="2.2" opacity=".6"/><path d="M5.6 9.4L10 17.6l4.4-8.2"/><path d="M7.4 13.2h5.2" opacity=".55"/>'),
  wrapCone: svg('<path d="M4 5.4L10 17.4l6-12"/><path d="M4 5.4c2-1.4 10-1.4 12 0" opacity=".55"/>'),
  wrapLayered: svg('<path d="M10 17.4L4.2 7.6c1.4-1.8 3-2.6 4.6-2.4zM10 17.4l5.8-9.8c-1.4-1.8-3-2.6-4.6-2.4z"/><path d="M10 17.4V4" opacity=".55"/>'),
  wrapTied: svg('<path d="M10 3v14M7.6 3.6L10 17l2.4-13.4" opacity=".55"/><path d="M10 11.6c-1.8-1.6-4.2-1.8-4.6-.4-.4 1.4 2.4 1.6 4.6.4zm0 0c1.8-1.6 4.2-1.8 4.6-.4.4 1.4-2.4 1.6-4.6.4z"/><path d="M10 11.6l-1.6 4M10 11.6l1.6 4"/>'),
  wrapNone: svg('<path d="M10 3v14M7.2 3.8L10 17l2.8-13.2" />'),
  // wrap materials
  wmMatte: svg('<path d="M4 4.5h12v11H4z"/><path d="M4 8.5l12-2" opacity=".45"/>'),
  wmSheer: svg('<path d="M3.5 6c2.2-2 4.4 2 6.5 0s4.3-2 6.5 0v8c-2.2 2-4.4-2-6.5 0s-4.3 2-6.5 0z" opacity=".55"/><path d="M3.5 10c2.2-2 4.4 2 6.5 0s4.3-2 6.5 0"/>'),
  wmMesh: svg('<path d="M4 4l12 12M8 4l8 8M4 8l8 8M12 4l4 4M4 12l4 4M16 4L4 16M12 4l-8 8M16 8l-8 8M8 4L4 8M16 12l-4 4" opacity=".7"/>'),
  wmLace: svg('<circle cx="10" cy="10" r="1.6"/><circle cx="10" cy="5.6" r="1.6"/><circle cx="10" cy="14.4" r="1.6"/><circle cx="6.2" cy="7.8" r="1.6"/><circle cx="13.8" cy="7.8" r="1.6"/><circle cx="6.2" cy="12.2" r="1.6"/><circle cx="13.8" cy="12.2" r="1.6"/>'),
  // lily varieties, seen from the side
  oriental: svg('<path d="M10 13.5C7.2 12.6 4.4 11.6 2.6 8.6c2.7.1 5.5 1.6 7.4 4.9zM10 13.5c2.8-.9 5.6-1.9 7.4-4.9-2.7.1-5.5 1.6-7.4 4.9z"/><path d="M10 13.5c-1.2-2.6-1.2-6 0-8.8 1.2 2.8 1.2 6.2 0 8.8z" opacity=".55"/><path d="M10 13.5v3.5"/>'),
  trumpet: svg('<path d="M8.8 17V12C8.8 8.6 6.6 6.4 3.4 5.6M11.2 17V12c0-3.4 2.2-5.6 5.4-6.4"/><path d="M3.4 5.6c2.6-.4 5 .5 6.6 2.4 1.6-1.9 4-2.8 6.6-2.4" opacity=".55"/>'),
  tiger: svg('<path d="M10 7.5C6.8 7.4 4 8.4 3.4 11.4c-.3 1.6 1.2 2.4 2.2 1.4M10 7.5c3.2-.1 6 .9 6.6 3.9.3 1.6-1.2 2.4-2.2 1.4"/><path d="M10 7.5v7.5M8.7 8l-1.4 6M11.3 8l1.4 6" opacity=".55"/><path d="M10 7.5V3"/>'),
  asiatic: svg('<path d="M3.6 6.6c.3 4.4 2.9 7.4 6.4 7.4s6.1-3 6.4-7.4"/><path d="M3.6 6.6c2.4.2 4.6 1.7 6.4 4.4 1.8-2.7 4-4.2 6.4-4.4" opacity=".55"/><path d="M10 14v3"/>'),
  // lotus forms
  bowl: svg('<path d="M3.2 8.6c.3 4.3 3.2 6.9 6.8 6.9s6.5-2.6 6.8-6.9"/><path d="M10 15.5C8 13 7.6 9 10 5.2c2.4 3.8 2 7.8 0 10.3z"/><path d="M7.4 15C5.6 13.4 5 10.6 5.6 8M12.6 15c1.8-1.6 2.4-4.4 1.8-7" opacity=".55"/>'),
  cup: svg('<path d="M6 6.6c-.2 5.1 1.4 8.4 4 8.4s4.2-3.3 4-8.4c-1.6.5-3 1.8-4 3.6-1-1.8-2.4-3.1-4-3.6z"/><path d="M10 10.2c-.6-2.4-.4-4.6 0-6.4.4 1.8.6 4 0 6.4z" opacity=".55"/><path d="M10 15v2.4"/>'),
  openForm: svg('<path d="M10 12.5C7 12.6 4.2 11.6 2.2 9.4c3-.4 6 .6 7.8 3.1zM10 12.5c3 .1 5.8-.9 7.8-3.1-3-.4-6 .6-7.8 3.1z"/><path d="M10 12.5c-2.2-1-3.6-3.2-3.8-6 2.3.9 3.6 3 3.8 6zM10 12.5c2.2-1 3.6-3.2 3.8-6-2.3.9-3.6 3-3.8 6z" opacity=".55"/><path d="M5 15.2h10"/>'),
  // rose forms, seen from the side
  roseClassic: svg('<path d="M5.2 8.2c-.4 3.6 1.6 6.3 4.8 6.3s5.2-2.7 4.8-6.3"/><path d="M8 13.4C7 11 7.6 6.2 10 3.6c2.4 2.6 3 7.4 2 9.8" opacity=".55"/><path d="M5.2 8.2C3.8 8 2.9 7.2 2.6 6.2M14.8 8.2c1.4-.2 2.3-1 2.6-2"/><path d="M10 14.5v2.8"/>'),
  roseGarden: svg('<path d="M3.4 8.4c.2 4 3 6.6 6.6 6.6s6.4-2.6 6.6-6.6"/><path d="M3.4 8.4c1.2-1.8 3.4-2.6 6.6-2.6s5.4.8 6.6 2.6" opacity=".55"/><path d="M6.4 9.6c1-.9 2.2-1.3 3.6-1.3s2.6.4 3.6 1.3M7.8 11.8c.6-.5 1.3-.7 2.2-.7s1.6.2 2.2.7" opacity=".55"/><path d="M10 15v2.4"/>'),
  roseWild: svg(petals([0, 72, 144, 216, 288], 'M10 8.4C7.6 7.2 7.2 3.8 10 2.6c2.8 1.2 2.4 4.6 0 5.8z') + '<circle cx="10" cy="10" r="1.9"/>'),
  // materials
  natural: svg('<path d="M4 16c0-6.7 4.7-11.6 12-12 .2 7.3-5 12-12 12z"/><path d="M4 16l6.5-6.5" opacity=".55"/>'),
  pearl: svg('<circle cx="9.2" cy="10.8" r="5.6"/><path d="M6.4 9.4a3 3 0 0 1 2.1-2.2" opacity=".55"/><path d="M15.6 2.6l.5 1.4 1.4.5-1.4.5-.5 1.4-.5-1.4-1.4-.5 1.4-.5z"/>'),
  veil: svg('<path d="M12.6 15.6c3-2.8 3.6-6.6 1.8-9.6-.8-1.3-2-2.2-3.3-2.6" opacity=".45"/><path d="M8.4 17C4.4 14.8 3 11 4.1 7.4 5 4.8 6.7 3.4 8.4 3.2c1.7.2 3.4 1.6 4.3 4.2 1.1 3.6-.3 7.4-4.3 9.6z"/><path d="M8.4 17V6M8.4 12.4l-2.3-2.6M8.4 9.8l2.1-2.4M8.4 14.4l2.5-2.3" opacity=".6"/>'),
  // backdrop styles, each in a frame
  bdGradient: svg(`${FRAME}<path d="M3 7.6h14" opacity=".8"/><path d="M3 11.2h14" opacity=".5"/><path d="M3 14.4h14" opacity=".25"/>`),
  bdGlow: svg(`${FRAME}<circle cx="10" cy="10" r="1.8" fill="currentColor" stroke="none"/><circle cx="10" cy="10" r="4" opacity=".55"/><circle cx="10" cy="10" r="6.2" opacity=".25"/>`),
  bdSolid: svg(`<rect x="3" y="3" width="14" height="14" rx="3.2" fill="currentColor" fill-opacity=".3"/>`),
  bdSpotlight: svg(`${FRAME}<path d="M8.4 3v1.6h3.2V3"/><path d="M8.4 4.6L5.6 13M11.6 4.6l2.8 8.4" opacity=".45"/><ellipse cx="10" cy="13.6" rx="4.4" ry="1.5"/>`),
  bdBokeh: svg('<circle cx="7.2" cy="7.6" r="3.6"/><circle cx="13.8" cy="12.6" r="2.6" opacity=".6"/><circle cx="13" cy="4.8" r="1.4" opacity=".55"/><circle cx="6" cy="14.6" r="1.8" opacity=".4"/>'),
  bdHorizon: svg(`${FRAME}<path d="M3 11.6h14"/><path d="M7 11.6a3 3 0 0 1 6 0" opacity=".55"/>`),
};

const TAB_ICONS = { flower: 'flower', style: 'style', scene: 'scene', motion: 'motion' };

// ── inspector ───────────────────────────────────────────────────────────────
/**
 * Builds the inspector into `root`. actions: closeEditor(), resetSection(id),
 * playBloom(), resetView(), reducedMotion().
 * Returns { sync, showTab(id), current() }.
 */
export function buildFlowerPanel(root, store, actions) {
  const syncers = [];
  const sections = [];
  const tabs = h('div', { class: 'tabs fl-tabs', role: 'tablist', 'aria-label': 'Sections' });
  const done = h('button', { class: 'btn panel-done', onclick: () => actions.closeEditor?.() }, 'Done');
  const scroll = h('div', { class: 'panel-scroll' });
  root.append(h('div', { class: 'panel-top fl-panel-top' }, tabs, done), scroll);

  let current = null;
  function setTab(id, { focus = false } = {}) {
    if (!SECTIONS.some((s) => s.id === id)) id = SECTIONS[0].id;
    current = id;
    for (const s of sections) {
      const on = s.sec.id === id;
      s.el.classList.toggle('current', on);
      s.tab.classList.toggle('active', on);
      s.tab.setAttribute('aria-selected', String(on));
      s.tab.tabIndex = on ? 0 : -1;
      if (on && focus) s.tab.focus();
    }
    scroll.scrollTop = 0;
    try { localStorage.setItem(TAB_KEY, id); } catch {}
  }
  tabs.addEventListener('keydown', (e) => {
    const k = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!k) return;
    e.preventDefault();
    const i = SECTIONS.findIndex((s) => s.id === current);
    setTab(SECTIONS[(i + k + SECTIONS.length) % SECTIONS.length].id, { focus: true });
  });

  for (const sec of SECTIONS) {
    const body = h('div', { class: 'section-body' });
    const reset = h('button', { class: 'icon-btn sm', title: `Reset ${sec.title.toLowerCase()}`, 'aria-label': `Reset ${sec.title.toLowerCase()}`, html: ICONS.reset, onclick: () => actions.resetSection(sec.id) });
    const badge = h('span', { class: 'section-badge' });
    const head = h('div', { class: 'section-head' },
      h('h2', { class: 'section-title', id: `sec-${sec.id}` }, sec.title), badge, h('div', { class: 'section-btns' }, reset));
    const el = h('section', { class: 'section', 'data-id': sec.id, role: 'tabpanel', 'aria-labelledby': `sec-${sec.id}` }, head, body);
    const tab = h('button', { class: 'tab', role: 'tab', 'data-id': sec.id, title: sec.title, 'aria-controls': `sec-${sec.id}`, onclick: () => setTab(sec.id) },
      h('span', { class: 'tab-icon', html: FLOWER_ICONS[TAB_ICONS[sec.id]] }), h('span', { class: 'tab-label' }, sec.title));
    tabs.append(tab);

    let group = null;
    const own = PARAMS.filter((p) => p.key.startsWith(sec.id + '.') && p.ui !== false);
    for (const p of own) {
      if (p.group && p.group !== group) {
        group = p.group;
        const sub = h('div', { class: 'subhead' }, p.group);
        const members = own.filter((q) => q.group === p.group);
        body.append(sub);
        syncers.push(() => { sub.hidden = !members.some((q) => !q.show || q.show(store.state)); });
        // Libraries sit at the top of their group.
        if (p.group === 'Colors') syncers.push(paletteLibrary(body, store));
        if (p.group === 'Backdrop') syncers.push(backdropLibrary(body, store));
      }
      const c = createControl(p, store);
      if (p.type === 'chips') decorateChips(c.el, p);
      body.append(c.el);
      syncers.push(c.sync);
    }

    if (sec.id === 'scene') syncers.push(viewExtras(body, actions));
    if (sec.id === 'motion') syncers.push(motionExtras(body, store, actions));

    syncers.push(() => { badge.textContent = sectionBadge(sec.id, store.state); });
    scroll.append(el);
    sections.push({ sec, el, tab });
  }

  const sync = () => { for (const s of syncers) s(); };
  setTab(loadTab());
  sync();
  return { sync, showTab: (id) => setTab(id), current: () => current };
}

function loadTab() {
  try { return localStorage.getItem(TAB_KEY) || SECTIONS[0].id; } catch { return SECTIONS[0].id; }
}

// The shared chips look for icons in the shared set; flower options bring their own.
function decorateChips(el, p) {
  for (const b of el.querySelectorAll('.chip')) {
    const o = p.options.find((x) => x.value === b.dataset.value);
    const icon = b.querySelector('.chip-icon');
    if (o && icon && FLOWER_ICONS[o.icon]) icon.innerHTML = FLOWER_ICONS[o.icon];
    if (o) b.setAttribute('aria-label', `${p.label}: ${o.label}`);
  }
  if (p.hint) el.title = p.hint;
}

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

function sectionBadge(id, s) {
  if (id === 'flower') {
    const f = s.flower;
    if (f.species === 'bouquet') return 'Bouquet';
    return f.species === 'lotus' ? `${cap(f.lotus)} lotus` : f.species === 'rose' ? `${cap(f.rose)} rose` : `${cap(f.lily)} lily`;
  }
  if (id === 'style') return cap(s.style.material);
  if (id === 'scene') return matchBackdrop(s.scene)?.name ?? BACKDROP_STYLES[styleIndex(s.scene.backdrop)].label;
  if (id === 'motion') {
    const m = s.motion;
    return m.sway + m.flutter === 0 && !m.spin ? 'Still' : m.spin ? 'Turning' : 'Breeze';
  }
  return '';
}

// ── libraries ───────────────────────────────────────────────────────────────
// Petal palettes: each swatch shows center, body and edge as a tiny bloom.
function paletteLibrary(body, store) {
  const items = PETAL_PALETTES.map((pal) => {
    const bloom = h('span', { class: 'fl-bloom', 'aria-hidden': 'true' });
    bloom.style.setProperty('--bloom', `radial-gradient(circle, ${pal.throat} 0 12%, ${pal.petal} 40% 68%, ${pal.edge} 96%)`);
    const b = h('button', {
      class: 'fl-swatch fl-palette',
      title: pal.name,
      'aria-label': `Petal colors: ${pal.name}`,
      onclick: () => {
        const st = store.state.style;
        Object.assign(st, { petal: pal.petal, throat: pal.throat, edge: pal.edge, spotColor: pal.spotColor });
        store.emit('style');
        store.commit();
      },
    }, bloom);
    return { pal, b };
  });
  const box = h('div', { class: 'fl-lib' }, items.map((i) => i.b));
  body.append(box);
  return () => {
    const st = store.state.style;
    // a bouquet's colors go kind by kind instead
    box.hidden = store.state.flower.species === 'bouquet';
    for (const { pal, b } of items) {
      const on = pal.petal === st.petal && pal.throat === st.throat && pal.edge === st.edge;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    }
  };
}

// Backdrops: each tile previews its style in CSS; a tap sets the style and
// its colors as one step.
function backdropLibrary(body, store) {
  const items = BACKDROPS.map((bd) => {
    const b = h('button', {
      class: 'fl-swatch fl-backdrop',
      title: `${bd.name} · ${bd.mood}`,
      'aria-label': `Backdrop: ${bd.name} (${bd.mood.toLowerCase()})`,
      style: { background: backdropCss(bd) },
      onclick: () => {
        Object.assign(store.state.scene, backdropValues(bd));
        store.emit('scene');
        store.commit();
      },
    });
    return { bd, b, light: 135 };
  });
  body.append(h('div', { class: 'fl-lib' }, items.map((i) => i.b)));
  return () => {
    const sc = store.state.scene;
    const match = matchBackdrop(sc);
    for (const it of items) {
      const on = it.bd === match;
      it.b.classList.toggle('active', on);
      it.b.setAttribute('aria-pressed', String(on));
      // spotlight tiles aim their pool where the light comes from
      if (it.bd.backdrop === 'spotlight' && it.light !== sc.lightAngle) {
        it.light = sc.lightAngle;
        it.b.style.background = backdropCss({ ...it.bd, lightAngle: sc.lightAngle });
      }
    }
  };
}

// ── extras ──────────────────────────────────────────────────────────────────
function viewExtras(body, actions) {
  const reset = h('button', { class: 'btn fl-wide-btn', html: `${ICONS.reset}<span>Reset view</span>`, onclick: () => actions.resetView() });
  body.append(
    h('div', { class: 'subhead' }, 'View'),
    h('p', { class: 'hint' }, 'Drag the flower to turn it. Pinch or scroll to zoom, two fingers twist it, and a double-click brings it back.'),
    reset);
  return () => {};
}

function motionExtras(body, store, actions) {
  const play = h('button', { class: 'btn fl-wide-btn', html: `${FLOWER_ICONS.flower}<span>Play the bloom</span>`, onclick: () => actions.playBloom() });
  const calm = h('p', { class: 'hint' }, 'Your device asks for less motion, so the flower holds still here. People who open your link see it move unless they ask for less motion too.');
  body.append(play, calm);
  return () => {
    calm.hidden = !actions.reducedMotion?.();
  };
}

// ── starter dock ────────────────────────────────────────────────────────────
/**
 * The row of starter designs. `thumbnail(design)` resolves to an image URL
 * (or null); thumbnails are made one at a time while the page is idle, and
 * only while `ready()` (call render() again when it becomes true).
 * Returns { setActive(id|null), render() }.
 */
export function buildStarterDock(strip, starters, { onPick, thumbnail, ready = () => true }) {
  let active = null;
  const films = starters.map((s, i) => {
    const b = h('button', {
      class: 'film fl-film',
      title: `${s.name}${i < 9 ? ` (${i + 1})` : ''}`,
      'aria-label': s.name,
      'aria-pressed': 'false',
      'data-id': s.id,
      // Until its thumbnail arrives, a starter shows its backdrop.
      style: { backgroundImage: backdropCss(s.design.scene) },
      onclick: () => onPick(s),
    });
    strip.append(b);
    return { s, b, done: false };
  });

  // Vertical wheels scroll the strip sideways.
  strip.addEventListener('wheel', (e) => {
    if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
    strip.scrollLeft += e.deltaY;
    e.preventDefault();
  }, { passive: false });

  let queued = false;
  const idle = window.requestIdleCallback ? (f) => requestIdleCallback(f, { timeout: 600 }) : (f) => setTimeout(f, 60);
  function render() {
    if (queued || !ready()) return;
    const next = films.find((f) => !f.done);
    if (!next) return;
    queued = true;
    idle(async () => {
      queued = false;
      if (!ready()) return;
      next.done = true;
      try {
        const url = await thumbnail(next.s.design);
        if (url) next.b.style.backgroundImage = `url("${url}")`;
      } catch (err) {
        console.warn('Thumbnail failed', err);
      }
      render();
    });
  }

  function setActive(id) {
    active = id;
    for (const f of films) {
      const on = f.s.id === active;
      f.b.classList.toggle('active', on);
      f.b.setAttribute('aria-pressed', String(on));
    }
  }
  return { setActive, render };
}
