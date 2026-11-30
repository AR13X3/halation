// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 AR13X3 — Halation (https://github.com/AR13X3/halation)
// Turning the flower by hand. A drag rolls it like a trackball (any axis),
// two fingers twist it (roll), pinch or scroll zooms, a right/middle or
// Shift drag moves it, and a double-click or double-tap brings it home.
// Released with a flick, it keeps turning and slows down naturally.
//
// The view lives in the design (state.view: a rotation quaternion plus zoom
// and pan), so links open at the same angle. Moves write it continuously;
// one undo step is recorded when a gesture ends.

import { clamp, normalize, length, scale, quatAxisAngle, quatMultiply, quatNormalize, quatSlerp, easeInOutCubic, mix } from './math.js';
import { DEFAULTS, viewQuat } from './schema.js';

const ZOOM = [0.5, 3];
const TURN = 2.4;          // radians for a drag across the shorter side of the canvas
const DECAY = 3.2;         // 1/s: how fast a flick's spin dies down
const MIN_SPIN = 0.03;     // rad/s below which a flick has stopped
const RESET_MS = 650;
const TAP_MS = 300, TAP_PX = 24;

/**
 * el: the element that takes the gestures (the canvas).
 * shortSide(): the shorter side, in CSS pixels, of the room the flower is
 * fitted to (the canvas, unless the app frames it in a smaller area).
 * onGesture('start' | 'end') reports a hand on the flower; onMotion() reports
 * the view starting to move by itself (a reset or a nudge), so the app can
 * wake its render loop.
 */
export function createViewControl(el, store, { reducedMotion = () => false, shortSide, onGesture, onMotion } = {}) {
  const pointers = new Map(); // id → { x, y, type, button }
  let gesture = null;         // what the current pointers are doing
  let omega = [0, 0, 0];      // camera-space angular velocity (axis × rad/s)
  let lastMove = 0;
  let tween = null;           // animated reset
  let wheelTimer = 0;
  let lastTap = null;
  let changedSinceCommit = false;

  const view = () => store.state.view;
  const short = () => Math.max(1, shortSide ? shortSide() : Math.min(el.clientWidth, el.clientHeight));

  function writeQuat(q) {
    const v = view();
    q = quatNormalize(q);
    // q and -q are the same turn; keeping w ≥ 0 lets the home view match the
    // defaults exactly (shorter links, no false edits).
    const s = q[3] < 0 ? -1 : 1;
    v.qx = q[0] * s; v.qy = q[1] * s; v.qz = q[2] * s; v.qw = q[3] * s;
  }
  function changed() {
    changedSinceCommit = true;
    store.emit('view');
  }
  function commit() {
    if (!changedSinceCommit) return;
    changedSinceCommit = false;
    store.commit();
  }

  /** Turns the flower by `angle` around a camera-space axis. */
  function rotate(axis, angle) {
    if (!angle) return;
    writeQuat(quatMultiply(quatAxisAngle(axis, angle), viewQuat(view())));
  }

  function zoomTo(z) {
    view().zoom = +clamp(z, ZOOM[0], ZOOM[1]).toFixed(4);
  }

  // Pan is measured in flower radii, which fill half the shorter side at zoom 1.
  function panBy(dx, dy) {
    const v = view();
    const k = 1 / ((short() / 2) * v.zoom);
    v.panX = +clamp(v.panX + dx * k, -1, 1).toFixed(4);
    v.panY = +clamp(v.panY - dy * k, -1, 1).toFixed(4);
  }

  // ── pointers ──
  function centroid() {
    let x = 0, y = 0;
    for (const p of pointers.values()) { x += p.x; y += p.y; }
    return [x / pointers.size, y / pointers.size];
  }
  function pair() {
    const [a, b] = [...pointers.values()];
    return { d: Math.hypot(b.x - a.x, b.y - a.y), a: Math.atan2(b.y - a.y, b.x - a.x) };
  }

  // A new baseline whenever fingers are added or lifted, so nothing jumps.
  function begin(e) {
    const [cx, cy] = centroid();
    if (pointers.size >= 2) {
      const p = pair();
      gesture = { kind: 'multi', cx, cy, d: p.d, a: p.a };
    } else {
      const p = pointers.values().next().value;
      const pan = p.type === 'mouse' && (p.button === 1 || p.button === 2 || e?.shiftKey);
      gesture = { kind: pan ? 'pan' : 'turn', x: cx, y: cy, t: performance.now(), moved: false, sx: cx, sy: cy };
    }
  }

  el.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button > 2) return;
    try { el.setPointerCapture(e.pointerId); } catch {}
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType, button: e.button });
    omega = [0, 0, 0];
    tween = null;
    begin(e);
    el.classList.add('grabbing');
    onGesture?.('start');
  });

  el.addEventListener('pointermove', (e) => {
    const p = pointers.get(e.pointerId);
    if (!p || !gesture) return;
    p.x = e.clientX;
    p.y = e.clientY;
    const now = performance.now();

    if (gesture.kind === 'multi' && pointers.size >= 2) {
      const [cx, cy] = centroid();
      const q = pair();
      // twist: fingers turning clockwise on screen turn the flower clockwise
      let da = q.a - gesture.a;
      if (da > Math.PI) da -= 2 * Math.PI;
      if (da < -Math.PI) da += 2 * Math.PI;
      rotate([0, 0, 1], -da);
      if (gesture.d > 8 && q.d > 8) zoomTo(view().zoom * (q.d / gesture.d));
      panBy(cx - gesture.cx, cy - gesture.cy);
      Object.assign(gesture, { cx, cy, d: q.d, a: q.a });
      changed();
      return;
    }

    const [cx, cy] = centroid();
    const dx = cx - gesture.x, dy = cy - gesture.y;
    if (!dx && !dy) return;
    if (Math.hypot(cx - gesture.sx, cy - gesture.sy) > 3) gesture.moved = true;
    if (gesture.kind === 'pan') {
      panBy(dx, dy);
    } else {
      const d = Math.hypot(dx, dy);
      // Drag right turns the front to the right (+y); drag down tips it down (+x).
      const axis = [dy / d, dx / d, 0];
      const angle = (d / short()) * TURN;
      rotate(axis, angle);
      // The flick speed is a smoothed copy of the last few moves.
      const dt = Math.max(0.008, (now - gesture.t) / 1000);
      const w = scale(axis, angle / dt);
      omega = omega.map((o, i) => mix(o, w[i], 0.45));
      gesture.t = now;
    }
    gesture.x = cx;
    gesture.y = cy;
    lastMove = now;
    changed();
  });

  function end(e) {
    if (!pointers.has(e.pointerId)) return;
    const wasTap = gesture?.kind === 'turn' && !gesture.moved && pointers.size === 1;
    pointers.delete(e.pointerId);
    if (pointers.size) { begin(e); omega = [0, 0, 0]; return; }
    el.classList.remove('grabbing');
    gesture = null;
    // A drag that stopped before release doesn't fling.
    if (performance.now() - lastMove > 90 || reducedMotion()) omega = [0, 0, 0];
    if (length(omega) < MIN_SPIN * 4) { omega = [0, 0, 0]; commit(); }
    onGesture?.('end');
    if (wasTap && e.pointerType !== 'mouse') detectDoubleTap(e);
  }
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener('lostpointercapture', end);
  el.addEventListener('contextmenu', (e) => e.preventDefault());

  function detectDoubleTap(e) {
    const now = performance.now();
    if (lastTap && now - lastTap.t < TAP_MS && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < TAP_PX) {
      lastTap = null;
      reset();
    } else lastTap = { t: now, x: e.clientX, y: e.clientY };
  }
  el.addEventListener('dblclick', () => reset());

  el.addEventListener('wheel', (e) => {
    e.preventDefault();
    tween = null;
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    // ctrl+wheel is a trackpad pinch: small deltas, so a stronger factor.
    const k = Math.exp(-e.deltaY * unit * (e.ctrlKey ? 0.01 : 0.0015));
    zoomTo(view().zoom * k);
    changed();
    clearTimeout(wheelTimer);
    wheelTimer = setTimeout(commit, 300);
  }, { passive: false });

  // ── animation ──
  /** Brings the flower back to its home angle and size. */
  function reset({ animate = !reducedMotion() } = {}) {
    omega = [0, 0, 0];
    const v = view(), home = DEFAULTS.view;
    if (!animate) {
      Object.assign(v, home);
      changed();
      commit();
      return;
    }
    tween = { t0: performance.now(), q0: viewQuat(v), z0: v.zoom, x0: v.panX, y0: v.panY, q1: viewQuat(home), z1: home.zoom, x1: home.panX, y1: home.panY };
    onMotion?.();
  }

  /** A gentle push (arrow keys): turns by about `angle`, easing out. */
  function nudge(axis, angle) {
    tween = null;
    if (reducedMotion()) { rotate(normalize(axis), angle); changed(); commit(); return; }
    omega = omega.map((o, i) => o + normalize(axis)[i] * angle * DECAY);
    onMotion?.();
  }

  function zoomBy(k) {
    zoomTo(view().zoom * k);
    changed();
    clearTimeout(wheelTimer);
    wheelTimer = setTimeout(commit, 300);
  }

  /** Advances flicks and resets. Returns true while the view is still moving. */
  function update(dt) {
    if (tween) {
      const t = clamp((performance.now() - tween.t0) / RESET_MS);
      const e = easeInOutCubic(t);
      const v = view();
      writeQuat(quatSlerp(tween.q0, tween.q1, e));
      v.zoom = mix(tween.z0, tween.z1, e);
      v.panX = mix(tween.x0, tween.x1, e);
      v.panY = mix(tween.y0, tween.y1, e);
      changed();
      if (t >= 1) { tween = null; commit(); }
      return true;
    }
    if (gesture) return true;
    const w = length(omega);
    if (w > 0) {
      rotate(scale(omega, 1 / w), w * dt);
      omega = scale(omega, Math.exp(-DECAY * dt));
      changed();
      if (w < MIN_SPIN) { omega = [0, 0, 0]; commit(); return false; }
      return true;
    }
    return false;
  }

  return {
    update,
    reset,
    nudge,
    zoomBy,
    /** True while a hand, a flick or a reset is moving the flower. */
    moving: () => !!gesture || !!tween || length(omega) > 0,
    /** Stops any flick (e.g. when another design is applied). */
    stop() { omega = [0, 0, 0]; tween = null; },
  };
}
