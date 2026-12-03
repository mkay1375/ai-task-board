import { readdirSync, watch } from 'node:fs';
import { join } from 'node:path';
import { openCodexStore } from '../integrations/codex-store.mjs';
import { fileVersion } from './watch-file.mjs';

const databaseFile = /^(?:state|thread_history)_\d+\.sqlite(?:-wal)?$/;

export function watchCodexHomes(onChange, { debounceMs = 35, pollMs = 1000, nativeWatch = watch } = {}) {
  const homes = new Map();
  let pending;
  let closed = false;
  function changed() {
    if (closed) return;
    // A bounded batching window, rather than a trailing debounce, also delivers
    // updates while a chat is continuously writing tokens.
    pending ||= setTimeout(() => { pending = null; onChange(); }, debounceMs);
  }
  function poll(home, entry, initial = false) {
    let databases = '';
    try {
      databases = readdirSync(home).filter(name => databaseFile.test(name)).sort()
        .map(name => `${name}:${fileVersion(join(home, name))}`).join('|');
    } catch { /* An instance can be unavailable or not created yet. */ }
    if (databases !== entry.databases) {
      entry.databases = databases;
      // Remember rollout files, including old chats resumed in an old directory.
      // Their lifecycle can change before SQLite records the new turn.
      let store;
      try {
        store = openCodexStore(home, { live: true });
        entry.rollouts = [...store.threads(0)].map(thread => thread.rolloutPath).filter(Boolean);
      } catch { /* The regular board refresh reports store errors. */ }
      finally { store?.close(); }
      if (!initial) changed();
    }
    const rollouts = entry.rollouts.map(file => `${file}:${fileVersion(file)}`).join('|');
    if (!initial && rollouts !== entry.rolloutVersion) changed();
    entry.rolloutVersion = rollouts;
    for (const [path, recursive] of [[home, false], [join(home, 'sessions'), true]]) {
      if (entry.watchers.has(path) || !fileVersion(path)) continue;
      try {
        const watcher = nativeWatch(path, { recursive, persistent: false }, (_event, name) => {
          if (!name || (recursive ? String(name).endsWith('.jsonl') : databaseFile.test(String(name)))) changed();
        });
        entry.watchers.set(path, watcher);
        watcher.on('error', () => watcher.close());
      } catch { /* Polling still detects database and rollout changes. */ }
    }
  }
  const timer = setInterval(() => {
    for (const [home, entry] of homes) poll(home, entry);
  }, pollMs);
  timer.unref();
  return {
    update(paths) {
      if (closed) return;
      const desired = new Set(paths.filter(Boolean));
      for (const [home, entry] of homes) {
        if (desired.has(home)) continue;
        for (const watcher of entry.watchers.values()) watcher.close();
        homes.delete(home);
      }
      for (const home of desired) {
        if (homes.has(home)) continue;
        const entry = { databases: null, rollouts: [], rolloutVersion: '', watchers: new Map() };
        homes.set(home, entry);
        poll(home, entry, true);
      }
    },
    close() {
      closed = true;
      clearInterval(timer);
      clearTimeout(pending);
      for (const entry of homes.values()) for (const watcher of entry.watchers.values()) watcher.close();
      homes.clear();
    },
  };
}
