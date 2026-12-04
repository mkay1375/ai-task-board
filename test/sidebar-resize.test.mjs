import assert from 'node:assert/strict';
import test from 'node:test';
import { setupSidebarResize } from '../public/sidebar-resize.js';

function fixture(saved, unavailable = false) {
  const listeners = new Map();
  const attributes = new Map();
  const styles = new Map();
  const classes = new Set();
  const app = { style: { setProperty: (k, v) => styles.set(k, v), getPropertyValue: k => styles.get(k) || '', removeProperty: k => styles.delete(k) },
    classList: { contains: k => classes.has(k), add: k => classes.add(k), remove: k => classes.delete(k) } };
  const viewport = { innerWidth: 1200, addEventListener: () => {} };
  const rail = { getBoundingClientRect: () => ({ width: Math.max(220, Math.min(480, viewport.innerWidth * 0.4, parseFloat(styles.get('--sidebar-width')) || 280)) }) };
  const handle = { addEventListener: (k, fn) => listeners.set(k, fn), setAttribute: (k, v) => attributes.set(k, v),
    setPointerCapture() {}, hasPointerCapture: () => true, releasePointerCapture() {} };
  const storage = { getItem: () => saved, setItem: (_k, value) => { saved = value; }, removeItem: () => { saved = null; } };
  setupSidebarResize(app, rail, handle, viewport, () => { if (unavailable) throw new Error('Storage disabled'); return storage; });
  return { styles, classes, viewport, attributes, saved: () => saved,
    emit: (type, options = {}) => listeners.get(type)({ type, button: 0, pointerId: 1, clientX: 280, preventDefault() {}, ...options }) };
}

test('drag resizes live, clamps the width, and persists only on release', () => {
  const f = fixture(null);
  f.emit('pointerdown');
  f.emit('pointermove', { clientX: 360 });
  assert.equal(f.styles.get('--sidebar-width'), '360px');
  assert.equal(f.saved(), null);
  f.emit('pointermove', { clientX: 900 });
  assert.equal(f.attributes.get('aria-valuenow'), 480);
  f.emit('pointerup');
  assert.equal(f.saved(), '480');
  assert.equal(f.classes.has('sidebar-resizing'), false);
  assert.equal(fixture(f.saved()).styles.get('--sidebar-width'), '480px');
});

test('cancelled drags restore the preference and unrelated pointers do not resize', () => {
  const f = fixture('320');
  f.emit('pointerdown');
  f.emit('pointermove', { pointerId: 2, clientX: 440 });
  assert.equal(f.styles.get('--sidebar-width'), '320px');
  f.emit('pointermove', { clientX: 400 });
  f.emit('pointercancel');
  assert.equal(f.styles.get('--sidebar-width'), '320px');
  assert.equal(f.saved(), '320');
});

test('keyboard adjustments, reset, invalid storage, and unavailable storage remain usable', () => {
  for (const saved of [null, 'bad', '100', '9999']) {
    const f = fixture(saved);
    assert.equal(f.styles.size, 0);
    f.emit('keydown', { key: 'ArrowRight' });
    assert.equal(f.saved(), '290');
    f.emit('keydown', { key: 'Home' });
    assert.equal(f.saved(), '220');
    f.emit('dblclick');
    assert.equal(f.styles.size, 0);
    assert.equal(f.saved(), null);
  }
  const f = fixture(null, true);
  f.emit('keydown', { key: 'End' });
  assert.equal(f.styles.get('--sidebar-width'), '480px');
  f.classes.add('sidebar-collapsed');
  f.emit('keydown', { key: 'Home' });
  assert.equal(f.styles.get('--sidebar-width'), '480px');
  f.classes.clear();
  f.viewport.innerWidth = 390;
  f.emit('pointerdown');
  f.emit('pointermove', { clientX: 220 });
  assert.equal(f.styles.get('--sidebar-width'), '480px');
});
