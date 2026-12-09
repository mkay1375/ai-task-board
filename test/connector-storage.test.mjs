import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { connectorDatabase, hostClient, openConnectorStore, watchHostChanges } from '../src/connector/bridge.mjs';
import { openHostCache } from '../src/connector/host-cache.mjs';
import { connectorHttpClient } from '../src/connector/http-client.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'board-queue-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = openConnectorStore(root);
  t.after(() => store.close());
  return { root, store };
}

async function until(predicate) {
  for (let tries = 0; tries < 200; tries++) {
    if (predicate()) return;
    await delay(10);
  }
  assert.fail('Timed out waiting for connector state');
}

function worker(directory, crash = false) {
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    import { openConnectorStore } from ${JSON.stringify(new URL('../src/connector/bridge.mjs', import.meta.url).href)};
    const store = openConnectorStore(process.argv[1]);
    const ids = [];
    let row;
    while ((row = store.claim())) {
      ids.push(row.id);
      if (${crash}) break;
      store.complete(row.id, { value: row.id });
    }
    console.log(JSON.stringify(ids));
    store.close();
  `, directory], { stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  let errors = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { errors += chunk; });
  return once(child, 'close').then(([code]) => {
    assert.equal(code, 0, errors);
    return JSON.parse(output);
  });
}

test('cross-process SQLite claims execute each request once and never replay a crashed active send', async t => {
  const { root, store } = fixture(t);
  for (let index = 0; index < 100; index++) store.enqueue(String(index), 'send', { title: 'Synthetic task' }, Date.now() + 45000);
  const claims = (await Promise.all([worker(root), worker(root), worker(root)])).flat();
  assert.equal(claims.length, 100);
  assert.equal(new Set(claims).size, 100);
  for (const id of claims) assert.deepEqual(store.result(id), { value: id });
  store.enqueue('crash', 'send', {}, Date.now() + 45000);
  assert.deepEqual(await worker(root, true), ['crash']);
  assert.deepEqual(await worker(root), []);
  assert.equal(store.result('crash'), null);
  store.cleanup(Date.now() + 46000);
  const db = new DatabaseSync(connectorDatabase(root), { readOnly: true });
  try { assert.equal(db.prepare('SELECT count(*) AS n FROM connector_requests').get().n, 0); } finally { db.close(); }
});

test('connector client returns SQLite replies and removes persisted prompts after success or error', async t => {
  const { root, store } = fixture(t);
  const client = hostClient(root);
  for (const result of [{ value: { threadId: 'demo' } }, { error: 'Synthetic failure' }]) {
    const response = client('send', { prompt: 'Private synthetic prompt' });
    const rejected = result.error ? assert.rejects(response, /Synthetic failure/) : null;
    const request = store.claim();
    assert.equal(request.args.prompt, 'Private synthetic prompt');
    store.complete(request.id, result);
    if (rejected) await rejected;
    else assert.deepEqual(await response, result.value);
    assert.equal(store.result(request.id), null);
  }
  assert.deepEqual(readdirSync(root), ['connector.sqlite']);
  assert.equal(statSync(connectorDatabase(root)).mode & 0o777, 0o600);
  const db = new DatabaseSync(connectorDatabase(root), { readOnly: true });
  try {
    assert.equal(db.prepare('SELECT count(*) AS n FROM connector_requests').get().n, 0);
    assert.equal(db.prepare('PRAGMA journal_mode').get().journal_mode, 'delete');
    const claims = db.prepare("EXPLAIN QUERY PLAN SELECT id FROM connector_requests WHERE state = 'pending' AND expires > ? ORDER BY expires, id LIMIT 1").all(Date.now());
    assert.match(claims.map(row => row.detail).join(' '), /connector_pending_expiry/);
    const expiry = db.prepare('EXPLAIN QUERY PLAN DELETE FROM connector_requests WHERE expires <= ?').all(Date.now());
    assert.match(expiry.map(row => row.detail).join(' '), /connector_request_expiry/);
  } finally { db.close(); }
});

test('SQLite notification polling ignores request traffic and detects repeated revisions without native events', async t => {
  const { root, store } = fixture(t);
  let changes = 0;
  const stop = watchHostChanges(root, () => changes++, { pollMs: 10,
    nativeWatch: () => { throw new Error('No native notifications'); } });
  t.after(stop);
  store.enqueue('ordinary', 'projects', {}, Date.now() + 45000);
  await delay(40);
  assert.equal(changes, 0);
  store.notify();
  await until(() => changes === 1);
  store.notify();
  await until(() => changes === 2);
  await delay(40);
  assert.equal(changes, 2);
});


test('notification watcher reopens a replaced SQLite database', async t => {
  const { root } = fixture(t);
  let changes = 0;
  const stop = watchHostChanges(root, () => changes++, { pollMs: 10,
    nativeWatch: () => { throw new Error('No native notifications'); } });
  t.after(stop);
  const replacement = join(root, 'replacement');
  const store = openConnectorStore(replacement);
  store.notify();
  store.close();
  renameSync(connectorDatabase(replacement), connectorDatabase(root));
  await until(() => changes === 1);
  const reopened = openConnectorStore(root);
  try { reopened.notify(); } finally { reopened.close(); }
  await until(() => changes === 2);
});


test('Mac instance cache persists offline links without opening server databases or rewriting identical config', t => {
  const root = mkdtempSync(join(tmpdir(), 'board-host-cache-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const values = [{ id: 'custom-demo', custom: true, name: 'Synthetic profile', enabled: true,
    home: '/workspace/demo-codex', profile: '/workspace/demo-profile' }];
  let cache = openHostCache(root);
  cache.update(values);
  const file = join(root, 'host.sqlite');
  const before = statSync(file, { bigint: true });
  cache.close();
  cache = openHostCache(root);
  try {
    cache.update(values);
    const after = statSync(file, { bigint: true });
    assert.equal(after.mtimeNs, before.mtimeNs);
    assert.equal(after.ctimeNs, before.ctimeNs);
    assert.equal(cache.get('custom-demo').profile, '/workspace/demo-profile');
    assert.equal(cache.projectLink('custom-demo', '/workspace/demo-project'),
      'ai-task-board://custom-demo/new?path=%2Fworkspace%2Fdemo-project');
    assert.throws(() => cache.update([...values, ...values]), /UNIQUE/);
    assert.equal(cache.get('custom-demo').name, 'Synthetic profile');
    assert.deepEqual(readdirSync(root), ['host.sqlite']);
    assert.equal(statSync(file).mode & 0o777, 0o600);
  } finally { cache.close(); }
  for (const port of ['4177/path', '4177@remote', 0, 65536, 'bad']) {
    assert.throws(() => connectorHttpClient(port), /Invalid board connector port/);
  }
});


test('partial connector replies cascade away on expiry, caller removal and server startup discard', t => {
  const { root, store } = fixture(t);
  const database = new DatabaseSync(connectorDatabase(root), { readOnly: true });
  t.after(() => database.close());
  const count = () => database.prepare('SELECT count(*) AS n FROM connector_response_parts').get().n;
  const enqueuePartial = (id, expires) => {
    store.enqueue(id, 'threads', {}, expires);
    assert.equal(store.claim().id, id);
    store.completePart(id, 0, '{"value":', false);
    assert.equal(count(), 1);
    assert.equal(store.claim(), null, 'partially replied request never becomes claimable again');
  };
  const expires = Date.now() + 45000;
  enqueuePartial('expiry', expires);
  store.cleanup(expires + 1);
  assert.equal(count(), 0);
  enqueuePartial('removed', expires);
  store.remove('removed');
  assert.equal(count(), 0);
  enqueuePartial('ordinary-completion', expires);
  store.complete('ordinary-completion', { value: 'normal reply' });
  assert.equal(count(), 0);
  store.remove('ordinary-completion');
  enqueuePartial('restart', expires);
  const reopened = openConnectorStore(root);
  try { reopened.discardOutstanding(); } finally { reopened.close(); }
  assert.equal(count(), 0);
  store.completePart('restart', 1, '"late"}', true);
  assert.equal(count(), 0);
  assert.equal(store.result('restart'), null);
});
