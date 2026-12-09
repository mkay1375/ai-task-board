import { existsSync } from 'node:fs';
import { openBoardStore } from '../storage/board-store.mjs';
import { databasePath } from '../storage/database.mjs';
import { DatabaseSync } from 'node:sqlite';
import { homedir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { isAbsolute, join } from 'node:path';

export async function loadInstances(file, { tasksFile, readOnly = false } = {}) {
  const personalHome = join(homedir(), '.codex');
  const businessHome = join(homedir(), '.chatgpt-business', 'codex');
  const mountedStore = process.env.AI_BOARD_CODEX_STORE;
  const mountedPersonal = process.env.AI_BOARD_CODEX_PERSONAL_STORE;
  const override = process.env.AI_BOARD_CODEX_HOME || process.env.CODEX_HOME;
  const business = { id: 'business', name: 'ChatGPT Business', enabled: true, home: process.env.AI_BOARD_BUSINESS_HOST_HOME || businessHome };
  const personal = { id: 'personal', name: 'ChatGPT Personal', enabled: true, home: process.env.AI_BOARD_PERSONAL_HOST_HOME || personalHome };
  let available;
  let legacyId;
  if (mountedStore || mountedPersonal) {
    available = [
      ...(mountedStore ? [{ ...business, store: mountedStore }] : []),
      ...(mountedPersonal ? [{ ...personal, store: mountedPersonal }] : []),
    ];
    legacyId = mountedStore ? business.id : personal.id;
  } else if (override || process.env.AI_BOARD_CODEX_SOCKET) {
    available = [{ id: 'local', name: 'Codex', enabled: true, home: override, socket: process.env.AI_BOARD_CODEX_SOCKET }];
    legacyId = 'local';
  } else {
    available = [
      ...(existsSync(businessHome) ? [{ ...business, home: businessHome }] : []),
      { ...personal, home: personalHome },
    ];
    legacyId = available[0].id;
  }

  const store = readOnly ? null : openBoardStore(file, { kind: 'instances', legacyId, tasksFile });
  let preferences = readOnly ? readInstancePreferences(databasePath(file)) : store.instances();
  let writes = Promise.resolve();
  const firstRun = preferences === null;
  preferences ||= {};

  const all = () => [
    ...available.map(instance => ({ ...instance, ...preferences[instance.id] })),
    ...Object.entries(preferences).filter(([id, value]) => value.custom && /^[a-z0-9-]+$/.test(id))
      .map(([id, value]) => ({ ...value, id, viaHost: Boolean(mountedStore || mountedPersonal) })),
  ];
  const publicList = () => all().map(({ id, name, enabled, home, profile, socket, custom }) =>
    ({ id, name, enabled, home, profile, socket, custom: Boolean(custom) }));

  async function save(values) {
    if (readOnly || !Array.isArray(values)) return false;
    const operation = writes.then(async () => {
      const current = new Map(all().map(instance => [instance.id, instance]));
      const seen = new Set();
      const next = Object.create(null);
      for (const value of values) {
        if (typeof value?.name !== 'string' || !value.name.trim() || value.name.length > 80 ||
            typeof value.enabled !== 'boolean') return false;
        const existing = value.id && current.get(value.id);
        if (value.id && (!existing || seen.has(value.id))) return false;
        const id = existing?.id || randomUUID();
        seen.add(id);
        const entry = { name: value.name.trim(), enabled: value.enabled };
        if (!existing || existing.custom) {
          if ([value.home, value.profile, value.socket].some(path => path != null && typeof path !== 'string')) return false;
          const home = value.home?.trim();
          const profile = value.profile?.trim() || null;
          const socket = value.socket?.trim() || null;
          if (!isAbsolute(home || '') || [home, profile, socket].some(path =>
            path && (!isAbsolute(path) || path.length > 4096 || path.includes(String.fromCharCode(0))))) return false;
          Object.assign(entry, { home, profile, socket, custom: true });
        }
        next[id] = entry;
      }
      if (!available.every(instance => seen.has(instance.id))) return false;
      store.saveInstances(next);
      preferences = next;
      return true;
    });
    writes = operation.catch(() => {});
    return operation;
  }

  if (firstRun && !readOnly) await save(publicList());
  return {
    all, publicList, save, legacyId, close: () => store?.close(),
    get: id => all().find(instance => instance.id === id),
    projectLink(id, folder) {
      const instance = all().find(item => item.id === id);
      if (!instance?.enabled || (instance.custom && !instance.profile) ||
          typeof folder !== 'string' || !isAbsolute(folder) || folder.includes('\0')) return null;
      const base = id === 'local' ? 'codex://' : `ai-task-board://${id}/`;
      return `${base}new?path=${encodeURIComponent(folder)}`;
    },
    link(id, threadId) {
      const instance = all().find(item => item.id === id);
      if (instance?.custom && !instance.profile) return null;
      return id === 'local' ? `codex://threads/${threadId}` : `ai-task-board://${id}/threads/${threadId}`;
    },
  };
}

// Read-only local tools must not initialize or migrate application state.
// The Mac connector obtains configuration over HTTP and uses its own cache.
function readInstancePreferences(file) {
  if (!existsSync(file)) return {};
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='instances'").get()) return {};
    return Object.fromEntries(db.prepare('SELECT id, payload FROM instances').all().map(row => [row.id, JSON.parse(row.payload)]));
  } finally { db.close(); }
}
