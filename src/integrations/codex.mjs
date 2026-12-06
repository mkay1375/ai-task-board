import { chatMessage, turnActivity } from './chat.mjs';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { createConnection } from 'node:net';
import WebSocket from 'ws';

const desktopHome = join(homedir(), '.chatgpt-business', 'codex');
const codexHome = process.env.AI_BOARD_CODEX_HOME || process.env.CODEX_HOME
  || (existsSync(join(desktopHome, 'sessions')) ? desktopHome : join(homedir(), '.codex'));

export function codexControlSocket(home = codexHome, socket = process.env.AI_BOARD_CODEX_SOCKET) {
  if (socket) return socket;
  const path = join(home, 'app-server-control', 'app-server-control.sock');
  return existsSync(path) ? path : null;
}

export async function connectCodex(home = codexHome, socket = process.env.AI_BOARD_CODEX_SOCKET, experimentalApi = false) {
  socket = codexControlSocket(home, socket);
  const pending = new Map();
  const listeners = new Set();
  let nextId = 0;
  let disconnected = false;
  let write;
  let close;
  function disconnect() {
    if (disconnected) return;
    disconnected = true;
    for (const { reject } of pending.values()) reject(new Error('Codex App Server disconnected.'));
    for (const listener of listeners) listener(null);
    listeners.clear();
  }
  function receive(line) {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (message.method) {
      if (message.id !== undefined) send({ id: message.id, error: {
        code: -32601, message: 'Interactive requests must be handled in Codex.',
      } });
      else for (const listener of listeners) listener(message);
      return;
    }
    const request = pending.get(message.id);
    if (!request) return;
    if (message.error) {
      request.reject(Object.assign(new Error(message.error.message), { code: message.error.code }));
    } else {
      request.resolve(message.result);
    }
  }
  function send(message) {
    write(JSON.stringify(message));
  }
  async function call(method, params) {
    if (disconnected) throw new Error('Codex App Server disconnected.');
    const id = ++nextId;
    let timer;
    try {
      return await new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        timer = setTimeout(() => reject(new Error('Codex request timed out.')), 8000);
        send({ id, method, params });
      });
    } finally {
      clearTimeout(timer);
      pending.delete(id);
    }
  }
  if (socket) {
    const websocket = new WebSocket('ws://localhost/rpc', {
      createConnection: () => createConnection(socket),
      handshakeTimeout: 8000,
      perMessageDeflate: false,
    });
    const closed = new Promise(resolve => websocket.once('close', resolve));
    websocket.on('message', data => receive(data.toString()));
    websocket.on('error', disconnect);
    websocket.on('close', disconnect);
    write = data => websocket.send(data);
    close = () => { websocket.terminate(); return closed; };
    try {
      await new Promise((resolve, reject) => {
        const cleanup = () => {
          websocket.off('open', opened);
          websocket.off('error', failed);
          websocket.off('close', ended);
        };
        const opened = () => { cleanup(); resolve(); };
        const failed = error => { cleanup(); reject(error); };
        const ended = () => failed(new Error('Codex App Server disconnected.'));
        websocket.once('open', opened);
        websocket.once('error', failed);
        websocket.once('close', ended);
      });
    } catch (error) {
      await close();
      throw new Error(`Could not connect to the shared Codex App Server: ${error.message}`, { cause: error });
    }
  } else {
    const child = spawn(process.env.AI_BOARD_CODEX_BIN || 'codex', ['app-server', '--stdio'], {
      env: { ...process.env, CODEX_HOME: home },
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    const closed = new Promise(resolve => child.once('close', resolve));
    child.on('error', disconnect);
    child.on('close', disconnect);
    child.stdin.on('error', disconnect);
    const lines = createInterface({ input: child.stdout });
    lines.on('line', receive);
    write = data => child.stdin.write(data + '\n');
    close = () => {
      lines.close();
      child.stdin.end();
      child.kill();
      return closed;
    };
  }
  try {
    await call('initialize', {
      clientInfo: { name: 'ai_task_board', version: '0.1.0' },
      ...(experimentalApi && { capabilities: { experimentalApi } }),
    });
    send({ method: 'initialized' });
  } catch (error) {
    close();
    throw error;
  }
  return { call, close, onNotification(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  } };
}

export async function* recentThreads(codex, since) {
  let cursor;
  do {
    const page = await codex.call('thread/list', {
      cursor, limit: 50, sortKey: 'updated_at', useStateDbOnly: true, modelProviders: [],
      sourceKinds: ['appServer', 'cli', 'vscode', 'unknown'],
    });
    for (const thread of page.data) {
      if (thread.updatedAt < since) return;
      if (!thread.ephemeral) yield thread;
    }
    cursor = page.nextCursor;
  } while (cursor);
}

export async function pullAttachments(codex, threadId) {
  const attachments = [];
  let cursor;
  do {
    const page = await codex.call('thread/attachment/list', { threadId, cursor, limit: 50 });
    attachments.push(...page.data);
    cursor = page.nextCursor;
  } while (cursor);
  return attachments;
}

export async function* recentFinalMessages(codex, threadId) {
  const { data } = await codex.call('thread/turns/list', {
    threadId, limit: 3, itemsView: 'full',
  });
  for (const turn of data) {
    const final = (turn.turn || turn).items?.filter(item =>
      item.type === 'agentMessage' && item.phase === 'final_answer');
    if (final?.length) yield final.map(item => item.text || '').join('\n');
  }
}

async function chatActivity(codex, thread) {
  const { type, activeFlags } = thread.status || {};
  if (type === 'active') {
    if (activeFlags?.includes('waitingOnApproval')) return { status: 'Waiting for approval', reply: null };
    if (activeFlags?.includes('waitingOnUserInput')) return { status: 'Waiting for input', reply: 'question' };
    const activity = { status: 'Codex running', reply: null };
    try {
      const { data } = await codex.call('thread/turns/list', { threadId: thread.id, limit: 1, itemsView: 'full' });
      const turn = data[0]?.turn || data[0];
      if (turn?.status === 'inProgress' && Number.isFinite(turn.startedAt)) {
        activity.turn = { id: turn.id, startedAt: turn.startedAt * 1000 };
      }
    } catch { /* Keep live status when turn timing is unavailable. */ }
    return activity;
  }
  if (type === 'systemError') return { status: 'Codex reported an error', reply: null };
  try {
    const { data } = await codex.call('thread/turns/list', {
      threadId: thread.id, limit: 1, itemsView: 'full',
    });
    const turn = data[0]?.turn || data[0];
    const message = turn?.items?.findLast(item => item.type === 'agentMessage' && item.phase === 'final_answer');
    const activity = turnActivity(turn?.status, message);
    if (turn?.status === 'completed' && message?.text?.trim() && typeof turn.id === 'string' &&
        Number.isFinite(turn.startedAt) && Number.isFinite(turn.completedAt)) {
      activity.turn = { id: turn.id, startedAt: turn.startedAt * 1000, completedAt: turn.completedAt * 1000,
            ...(Number.isFinite(turn.durationMs) ? { durationMs: turn.durationMs } : {}) };
      // The latest turn alone cannot tell whether this is a longer conversation.
      let cursor;
      let userMessageCount = 0;
      const cursors = new Set();
      do {
        const page = await codex.call('thread/turns/list', {
          threadId: thread.id, cursor, limit: 100, itemsView: 'full',
        });
        for (const entry of page.data) {
          userMessageCount += ((entry.turn || entry).items || []).filter(item => item.type === 'userMessage').length;
        }
        cursor = page.nextCursor;
        if (cursor && cursors.has(cursor)) throw new Error('Repeated turn cursor.');
        cursors.add(cursor);
      } while (cursor);
      activity.userMessageCount = userMessageCount;
    }
    return activity;
  } catch {
    return turnActivity();
  }
}

async function chatConversation(codex, threadId, cursor) {
  const page = await codex.call('thread/turns/list', {
    threadId, cursor: cursor ?? undefined, limit: 6, sortDirection: 'desc', itemsView: 'full',
  });
  const messages = page.data.slice().reverse().flatMap(turn => (turn.turn || turn).items || []);
  return {
    messages: messages.map(chatMessage).filter(Boolean),
    nextCursor: page.nextCursor ?? null,
  };
}

export async function openThreadStore({ id, store: storePath, home, socket, viaHost }, host) {
  if (viaHost || (storePath && host)) {
    let rows;
    let fallback;
    return {
      async *threads(since) {
        try {
          const data = await host('threads', { instanceId: id, since });
          rows = new Map(data.map(row => [row.thread.id, row]));
          for (const row of data) yield row.thread;
        } catch (error) {
          if (!storePath) throw error;
          const { openCodexStore } = await import('./codex-store.mjs');
          fallback = openCodexStore(storePath);
          yield* fallback.threads(since);
        }
      },
      attachments: threadId => fallback ? fallback.attachments(threadId) : rows.get(threadId).attachments,
      createdPulls: threadId => fallback ? fallback.createdPulls(threadId) : rows.get(threadId).createdPulls || [],
      finalMessages: threadId => fallback ? fallback.finalMessages(threadId) : rows.get(threadId).messages,
      activity: thread => fallback ? fallback.activity(thread) : rows.get(thread.id).activity,
      conversation: (threadId, cursor) => host('conversation', { instanceId: id, threadId, cursor }),
      close() { fallback?.close(); },
    };
  }
  if (storePath) {
    const { openCodexStore } = await import('./codex-store.mjs');
    return openCodexStore(storePath);
  }
  // Native reads avoid starting an App Server for every local status update.
  if (home && !socket) {
    try {
      const { openCodexStore } = await import('./codex-store.mjs');
      return openCodexStore(home, { live: true });
    } catch {
      // Older installations can still expose their threads through the CLI.
    }
  }
  const codex = await connectCodex(home, socket ?? null);
  return {
    threads: since => recentThreads(codex, since),
    attachments: id => pullAttachments(codex, id),
    createdPulls: () => [],
    finalMessages: id => recentFinalMessages(codex, id),
    activity: thread => chatActivity(codex, thread),
    conversation: (id, cursor) => chatConversation(codex, id, cursor),
    close: codex.close,
  };
}
