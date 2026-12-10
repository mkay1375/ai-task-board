import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openPreferences, preferenceCharacterLimit } from '../src/storage/preferences.mjs';
import { createPreferenceStorage, preferenceKeys, setPreferenceErrorHandler } from '../public/preferences.js';

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'board-preferences-'));
  const file = join(directory, 'board.sqlite');
  const store = openPreferences(file);
  t.after(() => { store.close(); return rm(directory, { recursive: true, force: true }); });
  return { file, store };
}

test('preferences migrate once, preserve existing values, and survive restarts and deletion', async t => {
  const { file, store } = await fixture(t);
  store.update({ changes: { 'ai-board-theme': 'dark' } });
  assert.deepEqual(store.update({ legacy: { 'ai-board-theme': 'light', 'ai-board-sort': 'created' } }),
    { 'ai-board-theme': 'dark', 'ai-board-sort': 'created' });
  store.update({ changes: { 'ai-board-sort': null } });
  store.update({ legacy: { 'ai-board-sort': 'created', 'ai-board-sidebar': 'expanded' } });
  assert.deepEqual(store.list(), { 'ai-board-theme': 'dark' });
  const reopened = openPreferences(file);
  try { assert.deepEqual(reopened.list(), { 'ai-board-theme': 'dark' }); } finally { reopened.close(); }
  assert.equal((await stat(file)).mode & 0o777, 0o600);
});

test('invalid preference patches never partially apply or mark migration complete', async t => {
  const { store } = await fixture(t);
  for (const body of [null, [], {}, { legacy: {}, changes: {} }, { changes: [] },
    { changes: { 'ai-board-theme': 'dark', unknown: 'bad' } }, { changes: { 'ai-board-theme': 42 } },
    { legacy: { 'ai-board-sort': null } }, { changes: { 'ai-board-theme': 'x'.repeat(preferenceCharacterLimit + 1) } }]) {
    assert.throws(() => store.update(body), error => error.status === 400);
    assert.deepEqual(store.list(), {});
  }
  assert.deepEqual(store.update({ legacy: { 'ai-board-theme': 'light' } }), { 'ai-board-theme': 'light' });
});

function client(store, options = {}) {
  const calls = [];
  const errors = [];
  let fail = false;
  const storage = createPreferenceStorage({
    onError: error => errors.push(error.message),
    fetch: async (_url, request) => {
      calls.push(request);
      if (fail) throw new Error('Offline');
      const body = request ? store.update(JSON.parse(request.body)) : store.list();
      return { ok: true, json: async () => body };
    }, ...options,
  });
  return { storage, calls, errors, fail: value => { fail = value; } };
}

test('browser storage imports only known keys without writing browser storage', async t => {
  const { store } = await fixture(t);
  const f = client(store);
  const reads = [];
  const legacy = { getItem(key) { reads.push(key); return key === 'ai-board-theme' ? 'dark' : null; },
    setItem() { assert.fail('Must never write localStorage'); }, removeItem() { assert.fail('Must never delete localStorage'); } };
  await f.storage.initialize(() => legacy);
  assert.deepEqual(reads, preferenceKeys);
  assert.equal(f.storage.getItem('ai-board-theme'), 'dark');
  f.storage.setItem('ai-board-sort', 'created');
  f.storage.setItem('ai-board-sort', 'status');
  await f.storage.whenSaved();
  assert.equal(store.list()['ai-board-sort'], 'status');
  f.storage.removeItem('ai-board-theme');
  await f.storage.whenSaved();
  assert.equal(store.list()['ai-board-theme'], undefined);
  const next = client(store);
  await next.storage.initialize(() => legacy);
  assert.equal(next.storage.getItem('ai-board-theme'), null);
});

test('failed writes are reported and all unsaved changes retry on the next change', async t => {
  const { store } = await fixture(t);
  const f = client(store);
  await f.storage.initialize(() => null);
  f.fail(true);
  f.storage.setItem('ai-board-theme', 'dark');
  await assert.rejects(f.storage.whenSaved(), /Offline/);
  assert.deepEqual(f.errors, ['Offline']);
  assert.deepEqual(store.list(), {});
  f.fail(false);
  f.storage.setItem('ai-board-sort', 'created');
  await f.storage.whenSaved();
  assert.deepEqual(store.list(), { 'ai-board-theme': 'dark', 'ai-board-sort': 'created' });
});

test('bootstrap failure disables persistence explicitly and reports the error', async t => {
  const errors = [];
  const storage = createPreferenceStorage({ fetch: async () => { throw new Error('Offline'); }, onError: error => errors.push(error.message) });
  assert.equal(await storage.initialize(() => null), false);
  assert.throws(() => storage.setItem('ai-board-theme', 'dark'), /not loaded/);
  assert.deepEqual(errors, ['Offline']);
  await assert.rejects(storage.whenSaved(), /Offline/);
});


test('retrying the same preference selection waits for durable storage after a failed save', async t => {
  const { store } = await fixture(t);
  let release;
  let online = false;
  const storage = createPreferenceStorage({
    onError: () => {},
    fetch: async (_url, request) => {
      const body = JSON.parse(request.body);
      if (body.changes) {
        if (!online) throw new Error('Offline');
        await new Promise(resolve => { release = resolve; });
      }
      return { ok: true, json: async () => store.update(body) };
    },
  });
  await storage.initialize(() => null);
  storage.setItem('ai-board-theme', 'dark');
  await assert.rejects(storage.whenSaved(), /Offline/);
  online = true;
  storage.setItem('ai-board-theme', 'dark');
  let finished = false;
  const saving = storage.whenSaved().then(() => { finished = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(finished, false);
  assert.equal(store.list()['ai-board-theme'], undefined);
  release();
  await saving;
  assert.equal(finished, true);
  assert.equal(store.list()['ai-board-theme'], 'dark');
});


test('large legacy preferences import completely, survive restart, and remain editable', async t => {
  const { file, store } = await fixture(t);
  const original = JSON.stringify(Array.from({ length: 4000 }, (_, index) => `/workspace/demo-project-${index}`));
  assert.ok(original.length > 65536);
  const f = client(store);
  assert.equal(await f.storage.initialize(() => ({ getItem: key => key === 'ai-board-collapsed-projects' ? original : null })), true);
  assert.equal(f.storage.getItem('ai-board-collapsed-projects'), original);
  const reopened = openPreferences(file);
  try { assert.equal(reopened.list()['ai-board-collapsed-projects'], original); } finally { reopened.close(); }
  const changed = original.slice(0, -1) + ',"/workspace/another-demo-project"]';
  f.storage.setItem('ai-board-collapsed-projects', changed);
  await f.storage.whenSaved();
  assert.equal(store.list()['ai-board-collapsed-projects'], changed);
  assert.equal(f.calls[0].keepalive, false);
});

test('aggregate preference limits reject import and merged changes atomically', async t => {
  const { store } = await fixture(t);
  const half = 'x'.repeat(Math.floor(preferenceCharacterLimit / 2) + 1);
  assert.throws(() => store.update({ legacy: {
    'ai-board-collapsed-projects': half, 'ai-board-task-preferences': half,
  } }), error => error.status === 400);
  assert.deepEqual(store.list(), {});
  store.update({ changes: { 'ai-board-collapsed-projects': half } });
  assert.throws(() => store.update({ changes: { 'ai-board-task-preferences': half, 'ai-board-theme': 'dark' } }),
    error => error.status === 400);
  assert.deepEqual(store.list(), { 'ai-board-collapsed-projects': half });
  store.update({ legacy: { 'ai-board-theme': 'light' } });
  assert.equal(store.list()['ai-board-theme'], 'light');
});


test('reverting after a lost response reasserts the acknowledged value and waits for persistence', async t => {
  const { store } = await fixture(t);
  store.update({ changes: { 'ai-board-theme': 'light' } });
  let release;
  let attempts = 0;
  const patches = [];
  const storage = createPreferenceStorage({
    onError: () => {},
    fetch: async (_url, request) => {
      const body = JSON.parse(request.body);
      if (body.changes) {
        patches.push(body.changes);
        attempts++;
        if (attempts === 1) {
          store.update(body);
          return { ok: true, json: async () => { throw new Error('Response lost'); } };
        }
        await new Promise(resolve => { release = resolve; });
      }
      return { ok: true, json: async () => store.update(body) };
    },
  });
  await storage.initialize(() => null);
  storage.setItem('ai-board-theme', 'dark');
  await assert.rejects(storage.whenSaved(), /Response lost/);
  assert.equal(store.list()['ai-board-theme'], 'dark');
  storage.setItem('ai-board-theme', 'light');
  let finished = false;
  const saving = storage.whenSaved().then(() => { finished = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(finished, false);
  assert.equal(store.list()['ai-board-theme'], 'dark');
  assert.deepEqual(patches, [{ 'ai-board-theme': 'dark' }, { 'ai-board-theme': 'light' }]);
  release();
  await saving;
  assert.equal(finished, true);
  assert.equal(store.list()['ai-board-theme'], 'light');
  // Re-saving the same selection is a successful no-op after acknowledgement.
  storage.setItem('ai-board-theme', 'light');
  await storage.whenSaved();
  assert.equal(attempts, 2);
});


test('React preference status receives bootstrap, failure and retry without mutating its DOM', async t => {
  const statuses = [];
  let offline = false;
  let domReads = 0;
  const original = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {
    getElementById() { domReads++; return null; },
  } });
  t.mock.method(console, 'error', () => {});
  setPreferenceErrorHandler((error, message) => statuses.push({ error, message }));
  t.after(() => {
    setPreferenceErrorHandler(undefined);
    if (original) Object.defineProperty(globalThis, 'document', original);
    else delete globalThis.document;
  });
  const storage = createPreferenceStorage({ fetch: async () => {
    if (offline) throw new Error('Offline');
    return { ok: true, json: async () => ({}) };
  } });
  assert.equal(await storage.initialize(() => null), true);
  assert.deepEqual(statuses.at(-1), { error: null, message: '' });
  offline = true;
  storage.setItem('ai-board-theme', 'dark');
  await assert.rejects(storage.whenSaved(), /Offline/);
  assert.equal(statuses.at(-1).error.message, 'Offline');
  assert.match(statuses.at(-1).message, /Could not persist board preferences/);
  offline = false;
  storage.setItem('ai-board-theme', 'dark');
  await storage.whenSaved();
  assert.deepEqual(statuses.at(-1), { error: null, message: '' });
  assert.equal(domReads, 0);
});
