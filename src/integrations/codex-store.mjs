import { closeSync, openSync, readSync, copyFileSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { chatMessage, replyStatus, turnActivity } from './chat.mjs';
import { readRolloutPulls } from './rollout-pulls.mjs';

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
  if (!cacheDirectory) {
    if (process.env.AI_BOARD_CONTAINER === '1') {
      // A restarted container may have left a snapshot in its private writable layer.
      for (const entry of readdirSync(tmpdir(), { withFileTypes: true })) {
        if (entry.isDirectory() && /^codex-board-[A-Za-z0-9]{6}$/.test(entry.name)) {
          rmSync(join(tmpdir(), entry.name), { recursive: true, force: true });
        }
      }
    }
    cacheDirectory = mkdtempSync(join(tmpdir(), 'codex-board-'));
  }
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

const rolloutActivity = new Map();
const rolloutUserMessages = new Map();

// Count canonical user events, not response-item copies or injected instructions.
// Read only appended bytes after the first scan of a session.
function rolloutUserMessageCount(path) {
  if (!path) return null;
  let fd;
  try {
    const info = statSync(path);
    const previous = rolloutUserMessages.get(path);
    if (previous?.ino === info.ino && previous.size === info.size && previous.mtime === info.mtimeMs) return previous.count;
    const cached = previous?.ino === info.ino && info.size > previous.size ? previous : null;
    let offset = cached?.size ?? 0;
    let suffix = cached?.suffix ?? Buffer.alloc(0);
    let count = cached?.count ?? 0;
    fd = openSync(path, 'r');
    while (offset < info.size) {
      const buffer = Buffer.alloc(Math.min(65536, info.size - offset));
      const length = readSync(fd, buffer, 0, buffer.length, offset);
      if (!length) return null;
      offset += length;
      const data = Buffer.concat([suffix, buffer.subarray(0, length)]);
      let start = 0;
      for (let end = data.indexOf(10); end !== -1; end = data.indexOf(10, start)) {
        try {
          const event = JSON.parse(data.subarray(start, end).toString('utf8'));
          if (event.type === 'event_msg' && event.payload?.type === 'user_message') count++;
        } catch { /* Ignore unrelated or malformed records. */ }
        start = end + 1;
      }
      suffix = data.subarray(start);
    }
    rolloutUserMessages.set(path, { ino: info.ino, size: offset, mtime: info.mtimeMs, suffix, count });
    return count;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function finalStillNeedsInput(text) {
  if (!text || replyStatus({ text }) === 'question') return true;
  // An imperative prompt can end in a period, e.g. "Please choose a branch."
  return /^(?:please\s+)?(?:choose|select|confirm|provide|specify|tell me)\b/i.test(text.split(/\n\s*\n/).at(-1));
}

function currentRolloutStatus(path) {
  if (!path) return null;
  let fd;
  try {
    const info = statSync(path);
    const cached = rolloutActivity.get(path);
    if (cached?.size === info.size && cached.mtime === info.mtimeMs) return cached.activity;
    fd = openSync(path, 'r');
    let end = info.size;
    let suffix = '';
    let status = null;
    let completedAt;
    let startedAt;
    let turnId;
    let hasFinalAnswer = false;
    let finalText = '';
    let foundStart = false;
    let hasQuestion = false;
    let hasUserReply = false;
    const answeredCalls = new Set();
    while (end > 0 && !foundStart) {
      const start = Math.max(0, end - 65536);
      const buffer = Buffer.alloc(end - start);
      readSync(fd, buffer, 0, buffer.length, start);
      const lines = (buffer.toString('utf8') + suffix).split('\n');
      suffix = start ? lines.shift() : '';
      for (let index = lines.length - 1; index >= 0; index--) {
        let event;
        try { event = JSON.parse(lines[index]); } catch { continue; }
        const item = event.payload;
        if (event.type === 'response_item') {
          if (item?.type === 'message' && item.role === 'user') hasUserReply = true;
          if (item?.type === 'function_call_output') {
            // Async questions return an acknowledgement immediately; it is not an answer.
            let accepted = false;
            try { accepted = JSON.parse(item.output)?.accepted === true; } catch { /* Plain tool output. */ }
            if (!accepted) answeredCalls.add(item.call_id);
          }
          if (item?.type === 'function_call' &&
              /^(?:functions\.)?request_user_input(?:_async)?$/.test(item.name) &&
              !hasUserReply && !answeredCalls.has(item.call_id) &&
              (status !== 'completed' || finalStillNeedsInput(finalText))) hasQuestion = true;
          if (item?.role === 'assistant' && item.phase === 'final_answer') {
            hasFinalAnswer = true;
            if (Array.isArray(item.content)) finalText ||= item.content.map(part => part.text).join('\n').trim();
          }
        }
        if (event.type !== 'event_msg') continue;
        const type = event.payload?.type;
        if (type === 'user_message') hasUserReply = true;
        if (!status) {
          status = { task_started: 'inProgress', task_complete: 'completed', turn_aborted: 'interrupted' }[type];
          if (status === 'inProgress') {
            startedAt = Date.parse(event.timestamp);
            turnId = event.payload.turn_id;
          }
          if (status && status !== 'completed') break;
          if (status === 'completed') {
            completedAt = Date.parse(event.timestamp);
            turnId = event.payload.turn_id;
            finalText = event.payload.last_agent_message?.trim() || '';
            hasFinalAnswer ||= Boolean(finalText);
          }
        }
        if (status === 'completed' && type === 'task_started') {
          foundStart = true;
          startedAt = Date.parse(event.timestamp);
          turnId ||= event.payload.turn_id;
          break;
        }
      }
      end = start;
      if (status && status !== 'completed') break;
    }
    if (hasQuestion && (status === 'inProgress' || status === 'completed')) status = 'waitingForInput';
    const activity = { status, ...(status === 'inProgress' && Number.isFinite(startedAt)
      ? { turn: { id: turnId || String(startedAt), startedAt } }
      : status === 'completed' && Number.isFinite(startedAt) && Number.isFinite(completedAt) && hasFinalAnswer
        ? { turn: { id: turnId || String(startedAt), startedAt, completedAt } } : {}) };
    rolloutActivity.set(path, { size: info.size, mtime: info.mtimeMs, activity });
    return activity;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function findDatabase(directory, prefix) {
  const pattern = new RegExp(`^${prefix}_(\\d+)\\.sqlite$`);
  return readdirSync(directory)
    .map(name => ({ name, version: Number(name.match(pattern)?.[1]) }))
    .filter(file => Number.isInteger(file.version))
    .sort((a, b) => b.version - a.version)[0]?.name;
}

export function openCodexStore(directory, { live = false } = {}) {
  const stateName = findDatabase(directory, 'state');
  const historyName = findDatabase(directory, 'thread_history');
  if (!stateName) throw new Error('No Codex state database was found in the mounted directory.');

  const database = name => new DatabaseSync(live ? join(directory, name) : snapshot(join(directory, name)), { readOnly: true });
  const state = database(stateName);
  const columns = new Set(state.prepare('PRAGMA table_info(threads)').all().map(column => column.name));
  const hasRollout = columns.has('rollout_path');
  let history;
  try {
    history = historyName
      ? database(historyName)
      : null;
    const threads = state.prepare(`
      SELECT id, cwd, name, COALESCE(NULLIF(preview, ''), first_user_message, title) AS preview,
             created_at AS createdAt, updated_at AS updatedAt, git_branch, git_origin_url,
             ${hasRollout ? "rollout_path" : "NULL"} AS rolloutPath,
             ${columns.has('attached_thread_parent_id') ? 'attached_thread_parent_id' : 'NULL'} AS attachedThreadParentId
      FROM threads
      WHERE archived = 0 AND updated_at >= ? AND source IN ('cli', 'vscode', 'appServer', 'unknown')
        AND COALESCE(thread_source, 'user') = 'user'
      ORDER BY updated_at DESC
    `);
    const rollout = hasRollout ? state.prepare('SELECT rollout_path FROM threads WHERE id = ?') : null;
    const threadRollout = threadId => rollout?.get(threadId)?.rollout_path;
    const attachments = state.prepare(`
      SELECT identity_key AS identityKey, payload FROM thread_attachments
      WHERE thread_id = ? AND attachment_type = 'pull_request'
    `);
    const latest = history?.prepare(`
      SELECT t.*, i.item_json FROM thread_turns AS t
      LEFT JOIN thread_items AS i ON i.thread_id = t.thread_id AND i.item_id = t.final_agent_item_id
      WHERE t.thread_id = ? ORDER BY t.rollout_ordinal DESC LIMIT 1
    `);
    const replies = history?.prepare(`
      SELECT i.item_json FROM thread_turns AS t
      LEFT JOIN thread_items AS i ON i.thread_id = t.thread_id AND i.item_id = t.final_agent_item_id
      WHERE t.thread_id = ? ORDER BY t.rollout_ordinal DESC LIMIT 3
    `);

    const messages = history?.prepare(`
      SELECT rollout_ordinal, item_json FROM thread_items
      WHERE thread_id = ? AND rollout_ordinal < ? AND item_type IN ('userMessage', 'agentMessage')
      ORDER BY rollout_ordinal DESC LIMIT 51
    `);
    const userMessages = history?.prepare(`
      SELECT COUNT(*) AS count FROM thread_items WHERE thread_id = ? AND item_type = 'userMessage'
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
      async createdPulls(threadId) {
        return (await readRolloutPulls(threadRollout(threadId))).pulls;
      },
      async *finalMessages(threadId) {
        let found = false;
        for (const { item_json } of replies?.all(threadId) || []) {
          const message = item_json && JSON.parse(item_json);
          if (message?.type === 'agentMessage' && message.text) { found = true; yield message.text; }
        }
        if (!found) yield* (await readRolloutPulls(threadRollout(threadId))).messages;
      },
      activity(thread) {
        const turn = latest?.get(thread.id);
        const rollout = live && currentRolloutStatus(thread.rolloutPath);
        const message = turn?.item_json && JSON.parse(turn.item_json);
        const activity = turnActivity(rollout?.status || turn?.status,
          rollout?.status && rollout.status !== 'completed' ? null : message);
        const rolloutCount = rolloutUserMessageCount(thread.rolloutPath);
        const historyCount = userMessages?.get(thread.id).count;
        activity.userMessageCount = rolloutCount === null ? historyCount ?? null : Math.max(rolloutCount, historyCount ?? 0);
        // Lifecycle events override stale history rows, including their timing.
        if (rollout?.status) return { ...activity, ...(rollout.turn ? { turn: rollout.turn } : {}) };
        if (turn?.status === 'inProgress' && Number.isFinite(turn.started_at)) {
          activity.turn = { id: turn.turn_id || String(turn.rollout_ordinal), startedAt: turn.started_at * 1000 };
        }
        if (turn?.status === 'completed' && message?.text?.trim() &&
            Number.isFinite(turn.started_at) && Number.isFinite(turn.completed_at)) {
          activity.turn = { id: turn.turn_id || String(turn.rollout_ordinal),
            startedAt: turn.started_at * 1000, completedAt: turn.completed_at * 1000,
            ...(Number.isFinite(turn.duration_ms) ? { durationMs: turn.duration_ms } : {}) };
        }
        return activity;
      },
      conversation(threadId, cursor) {
        const before = cursor === null ? Number.MAX_SAFE_INTEGER : Number(cursor);
        if (!Number.isSafeInteger(before) || before < 0) return { messages: [], nextCursor: null };
        const items = messages?.all(threadId, before) || [];
        const page = items.slice(0, 50);
        return {
          messages: page.map(row => chatMessage(JSON.parse(row.item_json))).filter(Boolean).reverse(),
          nextCursor: items.length > 50 ? String(page.at(-1).rollout_ordinal) : null,
        };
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
