import { readFileSync } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import { databasePath, openDatabase, transaction } from './database.mjs';

const parseRows = rows => rows.map(row => JSON.parse(row.payload));
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const records = value => Array.isArray(value) && value.every(row => object(row) && typeof row.id === 'string' && row.id);

export function openBoardStore(file, { legacyId = 'local', kind = 'tasks', tasksFile } = {}) {
  const path = databasePath(file);
  const db = openDatabase(path);
  try {
    const version = db.prepare('PRAGMA user_version').get().user_version;
    if (version > 1) throw new Error('The board database was created by a newer version.');
    transaction(db, () => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY) STRICT;
        CREATE TABLE IF NOT EXISTS tasks (
          id TEXT PRIMARY KEY, payload TEXT NOT NULL CHECK(json_valid(payload)),
          instance_id TEXT NOT NULL, thread_id TEXT NOT NULL, updated_at REAL NOT NULL,
          later INTEGER NOT NULL, position INTEGER NOT NULL
        ) STRICT;
        CREATE INDEX IF NOT EXISTS tasks_position ON tasks(position);
        CREATE INDEX IF NOT EXISTS tasks_instance_updated ON tasks(instance_id, updated_at);
        CREATE INDEX IF NOT EXISTS tasks_instance_later ON tasks(instance_id, later);
        CREATE TABLE IF NOT EXISTS todos (
          id TEXT PRIMARY KEY, payload TEXT NOT NULL CHECK(json_valid(payload)),
          instance_id TEXT, thread_id TEXT, status TEXT, position INTEGER NOT NULL
        ) STRICT;
        CREATE INDEX IF NOT EXISTS todos_position ON todos(position);
        CREATE INDEX IF NOT EXISTS todos_thread ON todos(instance_id, thread_id, position);
        CREATE TABLE IF NOT EXISTS instances (id TEXT PRIMARY KEY, payload TEXT NOT NULL CHECK(json_valid(payload))) STRICT;
        CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, payload TEXT NOT NULL CHECK(json_valid(payload))) STRICT;
      `);
      if (version === 0) db.exec('PRAGMA user_version = 1');
      const directory = dirname(path);
      const legacy = {
        tasks: join(directory, 'tasks.json'), todos: join(directory, 'todos.json'),
        instances: join(directory, 'instances.json'), settings: join(directory, 'settings.json'),
        'column-layout': join(directory, 'column-layout.json'),
      };
      if (extname(file) === '.json') legacy[kind] = file;
      if (tasksFile && extname(tasksFile) === '.json') legacy.tasks = tasksFile;
      for (const [name, source] of Object.entries(legacy)) {
        // Missing files are recorded too: an old backup must never resurrect
        // records deleted after the database became authoritative.
        if (db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(name)) continue;
        let saved;
        try { saved = JSON.parse(readFileSync(source, 'utf8')); }
        catch (error) { if (error.code !== 'ENOENT') throw new Error(`Could not migrate ${basename(source)}: ${error.message}`, { cause: error }); }
        if (saved !== undefined) {
          if (['tasks', 'todos'].includes(name)) {
            if (!records(saved)) throw new Error(`Invalid legacy ${name} data.`);
            let position = 0;
            const ids = new Set();
            for (const row of saved) {
              const value = name === 'tasks' ? normalizeTask(row, legacyId) : row;
              if (ids.has(value.id)) throw new Error(`Duplicate legacy ${name} ID.`);
              ids.add(value.id);
              put(name, value, position++);
            }
          } else if (name === 'instances') {
            if (!object(saved) || !Object.values(saved).every(object)) throw new Error('Invalid legacy instances data.');
            for (const [id, value] of Object.entries(saved)) db.prepare('INSERT INTO instances VALUES (?, ?)').run(id, JSON.stringify(value));
            db.prepare('INSERT INTO settings VALUES (?, ?)').run('instances-initialized', 'true');
          } else {
            if (!object(saved) || !validSetting(name, saved)) throw new Error(`Invalid legacy ${name} data.`);
            db.prepare('INSERT INTO settings VALUES (?, ?)').run(name, JSON.stringify(saved));
          }
        }
        db.prepare('INSERT INTO migrations VALUES (?)').run(name);
      }
    });

    function put(table, value, position) {
      if (table === 'tasks') {
        db.prepare(`INSERT INTO tasks VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET payload=excluded.payload, instance_id=excluded.instance_id,
          thread_id=excluded.thread_id, updated_at=excluded.updated_at, later=excluded.later, position=excluded.position`)
          .run(value.id, JSON.stringify(value), value.instanceId || legacyId, value.threadId || value.id,
            Number.isFinite(value.updatedAt) ? value.updatedAt : 0, value.later ? 1 : 0, position);
      } else {
        db.prepare(`INSERT INTO todos VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET payload=excluded.payload, instance_id=excluded.instance_id,
          thread_id=excluded.thread_id, status=excluded.status, position=excluded.position`)
          .run(value.id, JSON.stringify(value), value.instanceId ?? null, value.threadId ?? null, value.status ?? null, position);
      }
    }
    function replace(table, previous, next) {
      let changed = false;
      let position = db.prepare(`SELECT COALESCE(MAX(position), -1) + 1 AS position FROM ${table}`).get().position;
      const existingPosition = db.prepare(`SELECT position FROM ${table} WHERE id = ?`);
      for (const [id, value] of next) {
        const before = previous.get(id);
        // Existing records retain their insertion order; only changed records
        // are serialized and written, instead of rewriting the full collection.
        if (before !== value && JSON.stringify(before) !== JSON.stringify(value)) {
          put(table, value, existingPosition.get(id)?.position ?? position++);
          changed = true;
        }
      }
      const remove = db.prepare(`DELETE FROM ${table} WHERE id = ?`);
      for (const id of previous.keys()) if (!next.has(id)) { remove.run(id); changed = true; }
      return changed;
    }
    return {
      db, path, close: () => db.close(),
      transaction: action => transaction(db, action),
      tasks: () => parseRows(db.prepare('SELECT payload FROM tasks ORDER BY position').all()),
      todos: () => parseRows(db.prepare('SELECT payload FROM todos ORDER BY position').all()),
      todoForThread(instanceId, threadId) {
        const row = db.prepare('SELECT payload FROM todos WHERE instance_id = ? AND thread_id = ? ORDER BY position LIMIT 1').get(instanceId, threadId);
        return row ? JSON.parse(row.payload) : null;
      },
      instances() {
        if (!this.setting('instances-initialized')) return null;
        return Object.fromEntries(db.prepare('SELECT id, payload FROM instances').all().map(row => [row.id, JSON.parse(row.payload)]));
      },
      setting(key) {
        const row = db.prepare('SELECT payload FROM settings WHERE key = ?').get(key);
        return row ? JSON.parse(row.payload) : null;
      },
      saveSetting(key, value) {
        db.prepare('INSERT INTO settings VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET payload=excluded.payload').run(key, JSON.stringify(value));
      },
      replaceTasks: (previous, next) => replace('tasks', previous, next),
      replaceTodos: (previous, next) => replace('todos', previous, next),
      saveInstances(value) {
        transaction(db, () => {
          db.exec('DELETE FROM instances');
          const insert = db.prepare('INSERT INTO instances VALUES (?, ?)');
          for (const [id, entry] of Object.entries(value)) insert.run(id, JSON.stringify(entry));
          this.saveSetting('instances-initialized', true);
        });
      },
      visibleTaskIds(instanceIds, since) {
        const query = db.prepare(`SELECT id FROM tasks WHERE instance_id = ? AND updated_at >= ?
          UNION SELECT id FROM tasks WHERE instance_id = ? AND later = 1`);
        return new Set(instanceIds.flatMap(id => query.all(id, since, id).map(row => row.id)));
      },
    };
  } catch (error) { db.close(); throw error; }
}

function normalizeTask(task, legacyId) {
  const instanceId = task.instanceId || legacyId;
  const threadId = task.threadId || task.id;
  return { ...task, id: `${instanceId}-${threadId}`, threadId, instanceId };
}

function validSetting(name, saved) {
  if (name === 'settings') {
    const value = saved.autoResolve;
    return typeof value?.enabled === 'boolean' &&
      (value.resolvePulls === undefined || typeof value.resolvePulls === 'boolean') &&
      Number.isInteger(value.delaySeconds) && value.delaySeconds >= 1 && value.delaySeconds <= 3600 &&
      (value.maxUserMessages === undefined || (Number.isSafeInteger(value.maxUserMessages) && value.maxUserMessages >= 0 && value.maxUserMessages <= 1000000)) &&
      (value.shortTaskSeconds === undefined || (Number.isInteger(value.shortTaskSeconds) && value.shortTaskSeconds >= 1 && value.shortTaskSeconds <= 86400));
  }
  return (saved.widthMode === undefined || ['full', 'limited'].includes(saved.widthMode)) &&
    Array.isArray(saved.collapsedColumns) && saved.collapsedColumns.every(id => ['todo', 'open', 'later', 'resolved'].includes(id)) &&
    Number.isSafeInteger(saved.revision) && saved.revision >= 1;
}
