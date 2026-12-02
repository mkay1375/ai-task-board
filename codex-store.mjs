import { copyFileSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

let cacheDirectory;
const snapshots = new Map();

function fingerprint(path) {
  try {
    const stat = statSync(path, { bigint: true });
    return `${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

function snapshot(source) {
  cacheDirectory ||= mkdtempSync(join(tmpdir(), 'codex-board-'));
  const previous = snapshots.get(source);
  const wal = `${source}-wal`;
  for (let attempt = 0; attempt < 4; attempt++) {
    const mainVersion = fingerprint(source);
    if (!mainVersion) throw new Error('Codex database disappeared during sync.');
    const walVersion = fingerprint(wal);
    if (previous?.mainVersion === mainVersion && previous.walVersion === walVersion) {
      return previous.path;
    }
    const dir = mkdtempSync(join(cacheDirectory, 'snapshot-'));
    const path = join(dir, 'database.sqlite');
    let complete = false;
    try {
      copyFileSync(source, path);
      if (walVersion) copyFileSync(wal, `${path}-wal`);
      // Build the WAL index locally. The macOS writer and the Linux VM cannot share SQLite locks.
      if (fingerprint(source) !== mainVersion || fingerprint(wal) !== walVersion) continue;
      if (previous) rmSync(previous.dir, { recursive: true, force: true });
      snapshots.set(source, { dir, path, mainVersion, walVersion });
      complete = true;
      return path;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    } finally {
      if (!complete) rmSync(dir, { recursive: true, force: true });
    }
  }
  throw new Error('Codex database changed during all snapshot attempts.');
}

function findDatabase(directory, prefix) {
  const pattern = new RegExp(`^${prefix}_(\\d+)\\.sqlite$`);
  return readdirSync(directory)
    .map(name => ({ name, version: Number(name.match(pattern)?.[1]) }))
    .filter(file => Number.isInteger(file.version))
    .sort((a, b) => b.version - a.version)[0]?.name;
}

export function openCodexStore(directory) {
  const stateName = findDatabase(directory, 'state');
  const historyName = findDatabase(directory, 'thread_history');
  if (!stateName) throw new Error('No Codex state database was found in the mounted directory.');

  const state = new DatabaseSync(snapshot(join(directory, stateName)), { readOnly: true });
  let history;
  try {
    history = historyName
      ? new DatabaseSync(snapshot(join(directory, historyName)), { readOnly: true })
      : null;
    const threads = state.prepare(`
      SELECT id, cwd, name, COALESCE(NULLIF(preview, ''), first_user_message, title) AS preview,
             created_at AS createdAt, updated_at AS updatedAt, git_branch, git_origin_url
      FROM threads
      WHERE archived = 0 AND updated_at >= ? AND source IN ('cli', 'vscode', 'appServer', 'unknown')
        AND COALESCE(thread_source, 'user') = 'user'
      ORDER BY updated_at DESC
    `);
    const attachments = state.prepare(`
      SELECT identity_key AS identityKey, payload FROM thread_attachments
      WHERE thread_id = ? AND attachment_type = 'pull_request'
    `);
    const latest = history?.prepare(`
      SELECT status FROM thread_turns WHERE thread_id = ? ORDER BY rollout_ordinal DESC LIMIT 1
    `);
    const replies = history?.prepare(`
      SELECT i.item_json FROM thread_turns AS t
      LEFT JOIN thread_items AS i ON i.thread_id = t.thread_id AND i.item_id = t.final_agent_item_id
      WHERE t.thread_id = ? ORDER BY t.rollout_ordinal DESC LIMIT 3
    `);

    return {
      *threads(since) {
        for (const { git_branch, git_origin_url, ...thread } of threads.iterate(since)) {
          yield { ...thread, gitInfo: { branch: git_branch, originUrl: git_origin_url } };
        }
      },
      attachments(threadId) {
        return attachments.all(threadId).map(row => ({ ...row, payload: JSON.parse(row.payload) }));
      },
      *finalMessages(threadId) {
        for (const { item_json } of replies?.all(threadId) || []) {
          const message = item_json && JSON.parse(item_json);
          if (message?.type === 'agentMessage' && message.text) yield message.text;
        }
      },
      status(thread) {
        switch (latest?.get(thread.id)?.status) {
          case 'completed': return 'Last turn completed';
          case 'failed': return 'Last turn failed';
          case 'interrupted': return 'Last turn interrupted';
          case 'inProgress': return 'Last recorded turn is in progress';
          default: return 'Activity unavailable';
        }
      },
      close() {
        history?.close();
        state.close();
      },
    };
  } catch (error) {
    history?.close();
    state.close();
    throw error;
  }
}
