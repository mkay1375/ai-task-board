import { openDatabase } from './database.mjs';
import { preferenceKeys } from '../../public/preferences.js';

const invalid = () => Object.assign(new Error('Send known preference keys with text values or null.'), { status: 400 });

export function openPreferences(file) {
  const db = openDatabase(file);
  db.exec(`
    CREATE TABLE IF NOT EXISTS browser_preferences (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS browser_preferences_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `);
  const all = db.prepare('SELECT key, value FROM browser_preferences');
  const put = db.prepare('INSERT INTO browser_preferences (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
  const seed = db.prepare('INSERT OR IGNORE INTO browser_preferences (key,value) VALUES (?,?)');
  const remove = db.prepare('DELETE FROM browser_preferences WHERE key=?');
  const migrated = db.prepare("SELECT value FROM browser_preferences_meta WHERE key='legacy-imported'");
  const mark = db.prepare("INSERT INTO browser_preferences_meta (key,value) VALUES ('legacy-imported','1')");
  const list = () => Object.fromEntries(all.all().map(row => [row.key, row.value]));
  return {
    list,
    update(body) {
      if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 1) throw invalid();
      const importing = Object.hasOwn(body, 'legacy');
      if (!importing && !Object.hasOwn(body, 'changes')) throw invalid();
      const values = importing ? body.legacy : body.changes;
      if (!values || typeof values !== 'object' || Array.isArray(values)) throw invalid();
      for (const [key, value] of Object.entries(values)) {
        if (!preferenceKeys.includes(key) || (typeof value !== 'string' && (value !== null || importing)) ||
            (typeof value === 'string' && value.length > 65536)) throw invalid();
      }
      db.exec('BEGIN IMMEDIATE');
      try {
        if (!importing || !migrated.get()) {
          for (const [key, value] of Object.entries(values)) {
            if (value === null) remove.run(key);
            else (importing ? seed : put).run(key, value);
          }
          if (importing) mark.run();
        }
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      return list();
    },
    close() { db.close(); },
  };
}
