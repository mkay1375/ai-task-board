import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, writeFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { openBoardStore } from '../src/storage/board-store.mjs';
import { databasePath } from '../src/storage/database.mjs';
import { createBoard } from '../src/board/board.mjs';
import { loadInstances } from '../src/integrations/instances.mjs';

async function directory(t) {
  const path = await mkdtemp(join(tmpdir(), 'board-sqlite-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}

test('imports every legacy board file atomically, preserves originals, and never resurrects deleted records', async t => {
  const root = await directory(t);
  const legacy = {
    'tasks.json': [{ id: 'chat', note: 'Keep', updatedAt: 123 }],
    'todos.json': [{ id: 'draft', instanceId: 'demo', prompt: 'Private prompt', skills: ['/skill/SKILL.md'], status: 'draft' }],
    'instances.json': { demo: { name: 'Demo', enabled: true } },
    'settings.json': { autoResolve: { enabled: false, delaySeconds: 30 } },
    'column-layout.json': { collapsedColumns: ['resolved'], revision: 5 },
  };
  for (const [name, value] of Object.entries(legacy)) await writeFile(join(root, name), JSON.stringify(value));
  const store = openBoardStore(join(root, 'tasks.json'), { legacyId: 'demo' });
  assert.equal(store.path, join(root, 'board.sqlite'));
  assert.equal((await stat(store.path)).mode & 0o777, 0o600);
  assert.equal(store.db.prepare('PRAGMA user_version').get().user_version, 1);
  assert.equal(store.db.prepare('PRAGMA journal_mode').get().journal_mode, 'delete');
  assert.deepEqual(store.tasks()[0], { ...legacy['tasks.json'][0], id: 'demo-chat', instanceId: 'demo', threadId: 'chat' });
  assert.equal(store.todos()[0].prompt, 'Private prompt');
  assert.deepEqual(store.instances(), legacy['instances.json']);
  assert.deepEqual(store.setting('settings'), legacy['settings.json']);
  assert.deepEqual(store.setting('column-layout'), legacy['column-layout.json']);
  store.transaction(() => {
    store.replaceTasks(new Map(store.tasks().map(row => [row.id, row])), new Map());
    store.replaceTodos(new Map(store.todos().map(row => [row.id, row])), new Map());
  });
  store.close();
  const restarted = openBoardStore(join(root, 'board.sqlite'));
  assert.deepEqual(restarted.tasks(), []);
  assert.deepEqual(restarted.todos(), []);
  restarted.close();
  for (const [name, value] of Object.entries(legacy)) assert.equal(await readFile(join(root, name), 'utf8'), JSON.stringify(value));
});

test('a malformed source rolls back the complete migration and can be corrected before retry', async t => {
  const root = await directory(t);
  await writeFile(join(root, 'tasks.json'), JSON.stringify([{ id: 'chat' }]));
  await writeFile(join(root, 'todos.json'), '{broken');
  assert.throws(() => openBoardStore(join(root, 'board.sqlite')), /Could not migrate todos.json/);
  const failed = new DatabaseSync(join(root, 'board.sqlite'));
  assert.equal(failed.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name='tasks'").get().n, 0);
  failed.close();
  await writeFile(join(root, 'todos.json'), '[]');
  const retried = openBoardStore(join(root, 'board.sqlite'));
  assert.equal(retried.tasks().length, 1);
  retried.close();
});

test('invalid settings do not make a partially imported database authoritative', async t => {
  const root = await directory(t);
  await writeFile(join(root, 'tasks.json'), JSON.stringify([{ id: 'chat' }]));
  await writeFile(join(root, 'settings.json'), JSON.stringify({ autoResolve: { enabled: true, delaySeconds: -1 } }));
  assert.throws(() => openBoardStore(join(root, 'board.sqlite')), /Invalid legacy settings/);
  await writeFile(join(root, 'settings.json'), JSON.stringify({ autoResolve: { enabled: true, delaySeconds: 12 } }));
  const store = openBoardStore(join(root, 'board.sqlite'));
  assert.equal(store.tasks().length, 1);
  assert.equal(store.setting('settings').autoResolve.delaySeconds, 12);
  store.close();
});

test('custom legacy task paths migrate when instances opens the database first', async t => {
  const root = await directory(t);
  const source = join(root, 'custom-state.json');
  await writeFile(source, JSON.stringify([{ id: 'chat', updatedAt: Date.now() / 1000 }]));
  const instances = await loadInstances(databasePath(source), { tasksFile: source });
  const store = openBoardStore(source, { legacyId: instances.legacyId });
  assert.equal(store.tasks()[0].id, `${instances.legacyId}-chat`);
  assert.equal(store.tasks()[0].instanceId, instances.legacyId);
  store.close();
  instances.close();
});

test('missing legacy files stay ignored after the initial migration and read-only opens do not change the database', async t => {
  const root = await directory(t);
  const file = join(root, 'board.sqlite');
  openBoardStore(file).close();
  await writeFile(join(root, 'tasks.json'), JSON.stringify([{ id: 'stale' }]));
  const before = await stat(file);
  const reopened = openBoardStore(file);
  assert.deepEqual(reopened.tasks(), []);
  reopened.close();
  const after = await stat(file);
  assert.equal(after.mtimeMs, before.mtimeMs);
  assert.equal(after.ctimeMs, before.ctimeMs);
});

test('incremental updates touch one record and snapshot queries use the history and Later indexes', async t => {
  const root = await directory(t);
  const store = openBoardStore(join(root, 'board.sqlite'));
  const rows = new Map(Array.from({ length: 10 }, (_, index) => {
    const row = { id: `demo-${index}`, instanceId: 'demo', threadId: String(index), updatedAt: index, later: index === 1 };
    return [row.id, row];
  }));
  store.transaction(() => store.replaceTasks(new Map(), rows));
  store.db.exec('CREATE TABLE touched (id TEXT); CREATE TRIGGER track_update AFTER UPDATE ON tasks BEGIN INSERT INTO touched VALUES (new.id); END;');
  const next = new Map(rows);
  next.set('demo-5', { ...rows.get('demo-5'), note: 'Changed' });
  store.transaction(() => store.replaceTasks(rows, next));
  assert.deepEqual(store.db.prepare('SELECT id FROM touched').all().map(row => row.id), ['demo-5']);
  assert.deepEqual([...store.visibleTaskIds(['demo'], 8)].sort(), ['demo-1', 'demo-8', 'demo-9']);
  const plan = store.db.prepare('EXPLAIN QUERY PLAN SELECT id FROM tasks WHERE instance_id = ? AND updated_at >= ? UNION SELECT id FROM tasks WHERE instance_id = ? AND later = 1').all('demo', 8, 'demo');
  assert.match(plan.map(row => row.detail).join('\n'), /tasks_instance_updated/);
  assert.match(plan.map(row => row.detail).join('\n'), /tasks_instance_later/);
  assert.match(store.db.prepare('EXPLAIN QUERY PLAN SELECT MAX(position) FROM tasks').all().map(row => row.detail).join('\n'), /tasks_position/);
  store.close();
});

test('settings and affected task state roll back together when SQLite rejects a write', async t => {
  const root = await directory(t);
  const file = join(root, 'tasks.json');
  const task = { id: 'demo-chat', threadId: 'chat', instanceId: 'demo', updatedAt: Date.now() / 1000,
    autoResolve: { state: 'pending', deadline: Date.now() + 30000 }, userMessageCount: 1 };
  await writeFile(file, JSON.stringify([task]));
  const instances = { legacyId: 'demo', all: () => [{ id: 'demo', enabled: true }],
    get: () => ({ enabled: true }), publicList: () => [], link: () => null };
  const board = await createBoard(file, 14, instances);
  const db = new DatabaseSync(databasePath(file));
  db.exec("CREATE TRIGGER reject_settings BEFORE INSERT ON settings WHEN new.key='settings' BEGIN SELECT RAISE(ABORT, 'fixture write failure'); END;");
  await assert.rejects(board.saveAutoResolve({ enabled: false, delaySeconds: 30 }), /fixture write failure/);
  assert.equal(board.snapshot().autoResolve.enabled, true);
  assert.equal(board.snapshot().tasks[0].autoResolve.state, 'pending');
  const disk = JSON.parse(db.prepare('SELECT payload FROM tasks WHERE id=?').get(task.id).payload);
  assert.equal(disk.autoResolve.state, 'pending');
  assert.equal(db.prepare("SELECT count(*) AS n FROM settings WHERE key='settings'").get().n, 0);
  db.close();
  board.close();
});

test('read-only connector configuration never creates or migrates board state', async t => {
  const root = await directory(t);
  const file = join(root, 'board.sqlite');
  await writeFile(join(root, 'tasks.json'), JSON.stringify([{ id: 'legacy' }]));
  const connector = await loadInstances(file, { readOnly: true });
  assert.equal(await connector.save(connector.publicList()), false);
  await assert.rejects(access(file), { code: 'ENOENT' });
  const server = await loadInstances(file);
  const before = await stat(file);
  const reloaded = await loadInstances(file, { readOnly: true });
  assert.deepEqual(reloaded.publicList(), server.publicList());
  const after = await stat(file);
  assert.equal(after.mtimeMs, before.mtimeMs);
  assert.equal(after.ctimeMs, before.ctimeMs);
  connector.close();
  reloaded.close();
  server.close();
});
