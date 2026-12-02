import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const desktopHome = join(homedir(), '.chatgpt-business', 'codex');
const codexHome = process.env.AI_BOARD_CODEX_HOME || process.env.CODEX_HOME
  || (existsSync(join(desktopHome, 'sessions')) ? desktopHome : join(homedir(), '.codex'));

export async function connectCodex() {
  const socket = process.env.AI_BOARD_CODEX_SOCKET;
  const args = socket ? ['app-server', 'proxy', '--sock', socket] : ['app-server', '--stdio'];
  const child = spawn('codex', args, {
    env: { ...process.env, CODEX_HOME: codexHome },
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const pending = new Map();
  let nextId = 0;
  let disconnected = false;
  function disconnect() {
    disconnected = true;
    for (const { reject } of pending.values()) reject(new Error('Codex App Server disconnected.'));
  }
  child.on('error', disconnect);
  child.on('close', disconnect);
  child.stdin.on('error', disconnect);
  const lines = createInterface({ input: child.stdout });
  lines.on('line', line => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    const request = pending.get(message.id);
    if (!request) return;
    if (message.error) {
      request.reject(Object.assign(new Error(message.error.message), { code: message.error.code }));
    } else {
      request.resolve(message.result);
    }
  });
  function send(message) {
    child.stdin.write(JSON.stringify(message) + '\n');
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
  function close() {
    lines.close();
    child.stdin.end();
    child.kill();
  }
  try {
    await call('initialize', { clientInfo: { name: 'ai_task_board', version: '0.1.0' } });
    send({ method: 'initialized' });
  } catch (error) {
    close();
    throw error;
  }
  return { call, close };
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

export async function chatStatus(codex, thread) {
  const { type, activeFlags } = thread.status || {};
  if (type === 'active') {
    if (activeFlags?.includes('waitingOnApproval')) return 'Waiting for approval';
    if (activeFlags?.includes('waitingOnUserInput')) return 'Waiting for input';
    return 'Codex running';
  }
  if (type === 'systemError') return 'Codex reported an error';
  try {
    const { data } = await codex.call('thread/turns/list', {
      threadId: thread.id, limit: 1, itemsView: 'notLoaded',
    });
    switch ((data[0]?.turn || data[0])?.status) {
      case 'completed': return 'Last turn completed';
      case 'failed': return 'Last turn failed';
      case 'interrupted': return 'Last turn interrupted';
      case 'inProgress': return 'Turn in progress';
      default: return 'Activity unavailable';
    }
  } catch {
    return 'Activity unavailable';
  }
}

export async function openThreadStore() {
  const storePath = process.env.AI_BOARD_CODEX_STORE;
  if (storePath) {
    const { openCodexStore } = await import('./codex-store.mjs');
    return openCodexStore(storePath);
  }
  const codex = await connectCodex();
  return {
    threads: since => recentThreads(codex, since),
    attachments: id => pullAttachments(codex, id),
    finalMessages: id => recentFinalMessages(codex, id),
    status: thread => chatStatus(codex, thread),
    close: codex.close,
  };
}
