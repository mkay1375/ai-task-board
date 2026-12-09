import { isAbsolute, join } from 'node:path';
import { openDatabase, transaction } from '../storage/database.mjs';

// Only the Mac connector writes this database. The Swift link handler reads it
// on the same OS, including when the board is offline. Docker never opens it.
export function openHostCache(directory) {
  const database = openDatabase(join(directory, 'host.sqlite'));
  database.exec('CREATE TABLE IF NOT EXISTS instances (id TEXT PRIMARY KEY, payload TEXT NOT NULL CHECK(json_valid(payload))) STRICT;');
  const read = () => database.prepare('SELECT id, payload FROM instances ORDER BY id').all()
    .map(row => ({ ...JSON.parse(row.payload), id: row.id }));
  let values = read();
  const all = () => values;
  const get = id => values.find(value => value.id === id);
  return {
    all, get,
    update(next) {
      if (!Array.isArray(next) || next.some(value => typeof value?.id !== 'string')) throw new Error('Invalid connector instance configuration.');
      next = next.map(({ id, ...value }) => ({ ...value, id })).sort((a, b) => a.id.localeCompare(b.id));
      if (JSON.stringify(next) === JSON.stringify(values)) return;
      transaction(database, () => {
        database.exec('DELETE FROM instances');
        const insert = database.prepare('INSERT INTO instances VALUES (?, ?)');
        for (const { id, ...value } of next) insert.run(id, JSON.stringify(value));
      });
      values = next;
    },
    link(id, threadId) {
      const instance = get(id);
      if (instance?.custom && !instance.profile) return null;
      return id === 'local' ? `codex://threads/${threadId}` : `ai-task-board://${id}/threads/${threadId}`;
    },
    projectLink(id, folder) {
      const instance = get(id);
      if (!instance?.enabled || (instance.custom && !instance.profile) ||
          typeof folder !== 'string' || !isAbsolute(folder) || folder.includes('\0')) return null;
      return `${id === 'local' ? 'codex://' : `ai-task-board://${id}/`}new?path=${encodeURIComponent(folder)}`;
    },
    close() { database.close(); },
  };
}
