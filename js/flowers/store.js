// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 AR13X3 — Halation (https://github.com/AR13X3/halation)
// The flower design being edited: one state object with change notifications,
// undo/redo and a saved copy in this browser. It has the shape the shared
// controls expect (state, get, set, commit), so the inspector works as-is.

import { getPath, setPath, sanitize, sanitizeNote, defaultState } from './schema.js';

const SAVE_KEY = 'halation.flowers.design';
const HISTORY_MAX = 120;

export class FlowerStore {
  constructor(design) {
    this.state = design ? sanitize(design) : defaultState();
    this.listeners = new Set();
    this.historyListeners = new Set();
    this.history = [];
    this.index = -1;
    // Off while a received flower is on show, so it never replaces the
    // visitor's own design.
    this.persist = true;
    this.saveTimer = 0;
    // Saved alongside the design: which starter it came from, and whether it
    // was changed since (the app keeps this current).
    this.meta = { name: '', edited: false };
  }

  get(path) { return getPath(this.state, path); }

  set(path, value) {
    if (getPath(this.state, path) === value) return;
    setPath(this.state, path, value);
    this.emit(path);
  }

  /** fn(path) runs after every change; path is 'section.key', a section, or '*'. */
  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  emit(path) {
    for (const fn of this.listeners) fn(path);
    this.save();
  }

  /** fn() runs when undo/redo availability may have changed. */
  onHistory(fn) { this.historyListeners.add(fn); return () => this.historyListeners.delete(fn); }
  historyChanged() { for (const fn of this.historyListeners) fn(); }

  // ── designs ──
  /** A deep copy of the whole design, message included. */
  design() { return structuredClone(this.state); }

  /** Replaces the design with a (possibly partial or untrusted) one. */
  applyDesign(design) {
    this.state = sanitize(design);
    this.emit('*');
  }

  /** Updates the message. Not an undo step: typing shouldn't fill the history. */
  setNote(note) {
    const next = sanitizeNote({ ...this.state.note, ...note });
    const cur = this.state.note;
    if (next.to === cur.to && next.message === cur.message && next.from === cur.from) return;
    this.state.note = next;
    this.emit('note');
  }

  // ── history ──
  // Snapshots leave the message out: undo walks through the flower, and
  // never erases what was written to go with it.
  snapshot() {
    const { note, ...rest } = this.state;
    return JSON.stringify(rest);
  }

  /** Records the current design as an undo step (if it changed). */
  commit() {
    const snap = this.snapshot();
    if (this.history[this.index] === snap) return;
    this.history = this.history.slice(0, this.index + 1);
    this.history.push(snap);
    if (this.history.length > HISTORY_MAX) this.history.shift();
    this.index = this.history.length - 1;
    this.historyChanged();
  }

  /** Starts a fresh history at the current design. */
  resetHistory() {
    this.history = [];
    this.index = -1;
    this.commit();
  }

  canUndo() { return this.index > 0; }
  canRedo() { return this.index < this.history.length - 1; }
  undo() { if (this.canUndo()) { this.index--; this.restore(); this.historyChanged(); } }
  redo() { if (this.canRedo()) { this.index++; this.restore(); this.historyChanged(); } }

  restore() {
    const note = this.state.note;
    this.state = sanitize({ ...JSON.parse(this.history[this.index]), note });
    this.emit('*');
  }

  // ── this browser's copy ──
  // The working design survives reloads. The message stays out of it: it
  // only ever travels inside the link it was written for.
  save() {
    if (!this.persist) return;
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.saveNow(), 400);
  }

  saveNow() {
    clearTimeout(this.saveTimer);
    if (!this.persist) return;
    try {
      const { note, ...design } = this.state;
      localStorage.setItem(SAVE_KEY, JSON.stringify({ v: 1, design, meta: this.meta }));
    } catch {}
  }

  /** The design saved in this browser as { design, meta }, or null. */
  static loadSaved() {
    try {
      const saved = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null');
      if (!saved || typeof saved.design !== 'object' || !saved.design) return null;
      const m = saved.meta && typeof saved.meta === 'object' ? saved.meta : {};
      return { design: saved.design, meta: { name: typeof m.name === 'string' ? m.name.slice(0, 60) : '', edited: !!m.edited } };
    } catch {
      return null;
    }
  }
}
