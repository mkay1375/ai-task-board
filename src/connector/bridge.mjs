import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { openDatabase, transaction } from '../storage/database.mjs';
import { watchFile } from '../sync/watch-file.mjs';

export const connectorResponseChunkCharacters = 1024 * 1024;
export const validConnectorResult = result => result !== null && typeof result === 'object' && !Array.isArray(result) &&
  Object.keys(result).length === 1 && (Object.hasOwn(result, 'value') || (Object.hasOwn(result, 'error') && typeof result.error === 'string'));

export const connectorDatabase = directory => join(directory, 'connector.sqlite');

// Only the board server opens this queue database. The Mac connector uses
// localhost HTTP: file locks do not cross Docker Desktop reliably. Never keep
// a transaction open while dispatching a request.
export function openConnectorStore(directory) {
  const database = openDatabase(connectorDatabase(directory));
  try {
    const version = database.prepare('PRAGMA user_version').get().user_version;
    if (version > 2) throw new Error('Unsupported connector database version.');
    database.exec(`CREATE TABLE IF NOT EXISTS connector_requests (
        id TEXT PRIMARY KEY,
        state TEXT NOT NULL CHECK (state IN ('pending', 'active', 'done')),
        expires INTEGER NOT NULL,
        request TEXT NOT NULL CHECK (json_valid(request)),
        result TEXT CHECK (result IS NULL OR json_valid(result))
      );
      CREATE INDEX IF NOT EXISTS connector_pending_expiry
        ON connector_requests(state, expires, id);
      CREATE INDEX IF NOT EXISTS connector_request_expiry ON connector_requests(expires);
      CREATE TABLE IF NOT EXISTS connector_notifications (
        name TEXT PRIMARY KEY, revision TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS connector_response_parts (
        request_id TEXT NOT NULL REFERENCES connector_requests(id) ON DELETE CASCADE,
        part INTEGER NOT NULL CHECK(part >= 0),
        data TEXT NOT NULL CHECK(json_valid(data) AND json_type(data) = 'text'),
        PRIMARY KEY(request_id, part)
      ) STRICT;`);
    if (version < 2) database.exec('PRAGMA user_version = 2');
    const enqueue = database.prepare(`INSERT INTO connector_requests (id, state, expires, request)
      VALUES (?, 'pending', ?, ?)`);
    const claim = database.prepare(`UPDATE connector_requests SET state = 'active'
      WHERE id = (SELECT id FROM connector_requests
        WHERE state = 'pending' AND expires > ? ORDER BY expires, id LIMIT 1)
        AND state = 'pending' RETURNING id, expires, request`);
    const complete = database.prepare(`UPDATE connector_requests SET state = 'done', result = ?
      WHERE id = ? AND state = 'active' AND expires > ?`);
    const result = database.prepare(`SELECT result FROM connector_requests WHERE id = ? AND state = 'done'`);
    const remove = database.prepare('DELETE FROM connector_requests WHERE id = ?');
    const cleanup = database.prepare('DELETE FROM connector_requests WHERE expires <= ?');
    const discard = database.prepare('DELETE FROM connector_requests');
    const active = database.prepare("SELECT 1 FROM connector_requests WHERE id = ? AND state = 'active' AND expires > ?");
    const nextPart = database.prepare('SELECT COALESCE(MAX(part), -1) + 1 AS next FROM connector_response_parts WHERE request_id = ?');
    const savedPart = database.prepare('SELECT data FROM connector_response_parts WHERE request_id = ? AND part = ?');
    const appendPart = database.prepare('INSERT INTO connector_response_parts VALUES (?, ?, ?)');
    const responseParts = database.prepare('SELECT data FROM connector_response_parts WHERE request_id = ? ORDER BY part');
    const deleteParts = database.prepare('DELETE FROM connector_response_parts WHERE request_id = ?');
    const invalidPart = (message, status = 409) => Object.assign(new Error(message), { status });
    const notify = database.prepare(`INSERT INTO connector_notifications VALUES ('codex', ?)
      ON CONFLICT(name) DO UPDATE SET revision = excluded.revision`);
    const revision = database.prepare(`SELECT revision FROM connector_notifications WHERE name = 'codex'`);
    return {
      enqueue(id, method, args, expires) { enqueue.run(id, expires, JSON.stringify({ method, args })); },
      claim(now = Date.now()) {
        const row = claim.get(now);
        return row ? { ...row, ...JSON.parse(row.request) } : null;
      },
      complete(id, value, now = Date.now()) {
        transaction(database, () => {
          if (complete.run(JSON.stringify(value), id, now).changes) deleteParts.run(id);
        });
      },
      completePart(id, part, data, final, now = Date.now()) {
        if (!Number.isSafeInteger(part) || part < 0 || typeof data !== 'string' ||
            data.length > connectorResponseChunkCharacters || typeof final !== 'boolean') {
          throw invalidPart('Send a valid bounded connector response part.', 400);
        }
        transaction(database, () => {
          // Late retries and abandoned callers must never allocate new chunks
          // or make a previously claimed send available for dispatch again.
          if (!active.get(id, now)) return;
          const next = nextPart.get(id).next;
          const encoded = JSON.stringify(data);
          if (part > next) throw invalidPart('Send connector response parts in order.');
          if (part < next) {
            if (savedPart.get(id, part)?.data !== encoded || (final && part !== next - 1)) {
              throw invalidPart('Connector response part does not match the saved sequence.');
            }
          } else appendPart.run(id, part, encoded);
          if (!final) return;
          // Store each chunk as a JSON string so SQLite never replaces a lone
          // surrogate when a split falls in the middle of a Unicode character.
          const serialized = responseParts.all(id).map(row => JSON.parse(row.data)).join('');
          let result;
          try { result = JSON.parse(serialized); } catch { throw invalidPart('Invalid completed connector response.', 400); }
          if (!validConnectorResult(result)) throw invalidPart('Send a connector value or error result.', 400);
          complete.run(serialized, id, now);
          deleteParts.run(id);
        });
      },
      result(id) { const row = result.get(id); return row ? JSON.parse(row.result) : null; },
      remove(id) { remove.run(id); },
      cleanup(now = Date.now()) { cleanup.run(now); },
      // Only server startup may discard requests: every caller from the previous
      // process is gone, including pending sends that must never dispatch later.
      discardOutstanding() { return discard.run().changes; },
      notify() { notify.run(randomUUID()); },
      revision() { return revision.get()?.revision ?? null; },
      close() { database.close(); },
    };
  } catch (error) {
    database.close();
    throw error;
  }
}

export function watchHostChanges(directory, onChange, options = {}) {
  // Reopen for each change so replacing a database cannot leave a watcher on an
  // unlinked inode. Queue replies change the same file but do not refresh Codex.
  let revision = null;
  function readRevision() {
    const store = openConnectorStore(directory);
    try { return store.revision(); } finally { store.close(); }
  }
  revision = readRevision();
  return watchFile(connectorDatabase(directory), () => {
    try {
      const next = readRevision();
      if (revision === next) return;
      revision = next;
      onChange();
    } catch (error) { console.error('Connector notification:', error.message); }
  }, options);
}

export function hostClient(directory) {
  return async (method, args) => {
    const store = openConnectorStore(directory);
    const id = randomUUID();
    const expires = Date.now() + 45000;
    let wake;
    const stop = watchFile(connectorDatabase(directory), () => wake?.(), { pollMs: 25 });
    try {
      store.enqueue(id, method, args, expires);
      while (Date.now() < expires) {
        const result = store.result(id);
        if (result) {
          if (result.error) throw new Error(result.error);
          return result.value;
        }
        // A short fallback covers notifications arriving just before wake is set.
        await new Promise(resolve => {
          const timer = setTimeout(() => { wake = null; resolve(); }, 25);
          wake = () => { clearTimeout(timer); wake = null; resolve(); };
        });
      }
      throw new Error('The local Codex connector did not respond. Check the target chat before sending again.');
    } finally {
      stop();
      try { store.remove(id); } finally { store.close(); }
    }
  };
}
