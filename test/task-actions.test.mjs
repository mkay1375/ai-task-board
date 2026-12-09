import assert from 'node:assert/strict';
import test from 'node:test';
import { initializeTheme } from '../public/task-actions.js';

function fixture(t, saved = null) {
  const document = { documentElement: { dataset: {} } };
  const storage = { getItem: () => saved, setItem: (key, value) => { assert.equal(key, 'ai-board-theme'); saved = value; } };
  for (const [key, value] of Object.entries({ document, localStorage: storage })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, writable: true, configurable: true });
    t.after(() => { if (original) Object.defineProperty(globalThis, key, original); else delete globalThis[key]; });
  }
  const handlers = {};
  const select = { value: '', addEventListener: (event, handler) => { handlers[event] = handler; } };
  return { document, storage, select, handlers, saved: () => saved };
}

test('deferred theme changes apply only when saved and resetting restores the saved selection', t => {
  const f = fixture(t, 'dark');
  const theme = initializeTheme(f.select, { deferred: true, storage: f.storage });
  assert.equal(f.document.documentElement.dataset.theme, 'dark');
  f.select.value = 'light';
  assert.equal(f.document.documentElement.dataset.theme, 'dark');
  assert.equal(f.saved(), 'dark');
  theme.reset();
  assert.equal(f.select.value, 'dark');
  theme.save('light');
  assert.equal(theme.value, 'light');
  assert.equal(f.document.documentElement.dataset.theme, 'light');
  assert.equal(f.saved(), 'light');
});

test('theme defaults to System and unsuccessful saves keep the applied theme', t => {
  const f = fixture(t, 'invalid');
  const theme = initializeTheme(f.select, { deferred: true, storage: f.storage });
  assert.equal(theme.value, 'system');
  f.storage.setItem = () => { throw new Error('Storage disabled'); };
  assert.throws(() => theme.save('dark'), /Storage disabled/);
  assert.equal(theme.value, 'system');
  assert.equal(f.document.documentElement.dataset.theme, 'system');
});

test('existing immediate theme controls still apply a persisted selection', t => {
  const f = fixture(t);
  const theme = initializeTheme(f.select, { storage: f.storage });
  f.select.value = 'dark';
  f.handlers.change();
  assert.equal(theme.value, 'dark');
  assert.equal(f.document.documentElement.dataset.theme, 'dark');
  assert.equal(f.saved(), 'dark');
});
