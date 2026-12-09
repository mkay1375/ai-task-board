import { openBoardStore } from '../../src/storage/board-store.mjs';

export function readTasks(file) {
  const store = openBoardStore(file);
  try { return store.tasks(); } finally { store.close(); }
}

export function seedTasks(file, rows) {
  const store = openBoardStore(file);
  try {
    const previous = new Map(store.tasks().map(row => [row.id, row]));
    store.transaction(() => store.replaceTasks(previous, new Map(rows.map(row => [row.id, row]))));
  } finally { store.close(); }
}

export function readSetting(file, key) {
  const store = openBoardStore(file);
  try { return store.setting(key); } finally { store.close(); }
}

export function seedSetting(file, key, value) {
  const store = openBoardStore(file);
  try { store.saveSetting(key, value); } finally { store.close(); }
}
