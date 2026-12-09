import { createServer } from 'node:http';
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadInstances } from './integrations/instances.mjs';
import { connectorResponseChunkCharacters, hostClient, openConnectorStore, validConnectorResult } from './connector/bridge.mjs';
import { databasePath } from './storage/database.mjs';
import { openPreferences } from './storage/preferences.mjs';
import { loadTodos } from './board/todos.mjs';
import { createBoard } from './board/board.mjs';
import { parsePullUrl } from './integrations/github.mjs';
import { watchCodexHomes } from './sync/local-changes.mjs';
import { createBoardStream } from './board/board-stream.mjs';

function numericSetting(name, fallback, min, max) {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}.`);
  }
  return value;
}

process.env.TZ ||= 'Asia/Tehran';

const port = numericSetting('AI_BOARD_PORT', 4177, 1024, 65535);
const listenHost = process.env.AI_BOARD_LISTEN_HOST || '127.0.0.1';
const pollSeconds = numericSetting('AI_BOARD_POLL_SECONDS', 60, 10, 3600);
const days = numericSetting('AI_BOARD_HISTORY_DAYS', 14, 1, 365);
const stateFile = process.env.AI_BOARD_STATE
  ? resolve(process.env.AI_BOARD_STATE)
  : fileURLToPath(new URL('../.board/board.sqlite', import.meta.url));
await mkdir(dirname(stateFile), { recursive: true, mode: 0o700 });
const dbFile = databasePath(stateFile);
const instances = await loadInstances(dbFile, { tasksFile: stateFile });
const preferences = openPreferences(dbFile);
// The server owns both databases; the Mac connector uses the HTTP bridge so
// SQLite locks never cross the Docker Desktop filesystem boundary.
const connectorDirectory = join(dirname(stateFile), 'connector');
const connector = openConnectorStore(connectorDirectory);
// Queued IPC belongs to the previous server process. Discard it before the
// connector can claim work; interrupted Todos are recovered as uncertain below.
connector.discardOutstanding();
const host = hostClient(connectorDirectory);
const board = await createBoard(stateFile, days, instances, host, { todayFirst: true });
let publish = () => {};
const todos = await loadTodos(dbFile, instances, host, () => {
  void board.refreshLocal();
}, () => publish());
function snapshot() {
  const state = board.snapshot();
  const savedTodos = todos.list();
  const todoNotes = new Map();
  for (const todo of savedTodos) {
    const id = `${todo.instanceId}-${todo.threadId}`;
    if (!todoNotes.has(id)) todoNotes.set(id, todo.note ?? '');
  }
  state.tasks = state.tasks.map(task => ({ ...task, note: task.note ?? todoNotes.get(task.id) ?? '' }));
  const imported = new Set(state.tasks.map(task => task.id));
  return { ...state, tasks: state.tasks.map(task => ({ ...task,
    projectOpenUrl: instances.projectLink(task.instanceId, task.mainProjectFolder || task.projectFolder || task.cwd),
  })), pollSeconds, todos: savedTodos.filter(todo =>
    todo.status !== 'sent' || !imported.has(`${todo.instanceId}-${todo.threadId}`)).map(todo => ({
      ...todo, openUrl: todo.threadId ? instances.link(todo.instanceId, todo.threadId) : null,
      projectOpenUrl: instances.projectLink(todo.instanceId, todo.projectFolder || todo.cwd),
    })) };
}
const events = createBoardStream(snapshot);
publish = events.publish;
board.subscribe(publish);
const localChanges = watchCodexHomes(() => { void board.refreshLocal(); });
function updateWatches() {
  localChanges.update(instances.all().filter(instance => instance.enabled && !instance.viaHost && !instance.store)
    .map(instance => instance.home));
}
updateWatches();
const files = {
  '/': ['index.html', 'text/html'],
  '/preferences.js': ['preferences.js', 'text/javascript'],
  '/skill-autocomplete.js': ['skill-autocomplete.js', 'text/javascript'],
  '/task-actions.js': ['task-actions.js', 'text/javascript'],
  '/bulk-done.js': ['bulk-done.js', 'text/javascript'],
  '/todos.js': ['todos.js', 'text/javascript'],
  '/project-finder.js': ['project-finder.js', 'text/javascript'],
  '/task-markdown.js': ['task-markdown.js', 'text/javascript'],
  '/board.js': ['board.js', 'text/javascript'],
  '/card-click.js': ['card-click.js', 'text/javascript'],
  '/card-drag.js': ['card-drag.js', 'text/javascript'],
  '/card-more-actions.js': ['card-more-actions.js', 'text/javascript'],
  '/task-auto-resolve.js': ['task-auto-resolve.js', 'text/javascript'],
  '/inline-task-editor.js': ['inline-task-editor.js', 'text/javascript'],
  '/board-model.js': ['board-model.js', 'text/javascript'],
  '/pull-suggestions.js': ['pull-suggestions.js', 'text/javascript'],
  '/status-filter.js': ['status-filter.js', 'text/javascript'],
  '/sidebar-resize.js': ['sidebar-resize.js', 'text/javascript'],
  '/sync-status.js': ['sync-status.js', 'text/javascript'],
  '/board-feed.js': ['board-feed.js', 'text/javascript'],
  '/reconcile-task-list.js': ['reconcile-task-list.js', 'text/javascript'],
  '/task-text-updates.js': ['task-text-updates.js', 'text/javascript'],
  '/column-collapse.js': ['column-collapse.js', 'text/javascript'],
  '/settings-sections.js': ['settings-sections.js', 'text/javascript'],
  '/project-collapse.js': ['project-collapse.js', 'text/javascript'],
  '/board.css': ['board.css', 'text/css'],
  '/dialog-dismiss.js': ['dialog-dismiss.js', 'text/javascript'],
  '/markdown-it.js': ['../node_modules/markdown-it/dist/browser/markdown-it.esm.min.mjs', 'text/javascript'],
  '/open-codex': ['open-codex.html', 'text/html'],
  '/launch-codex.js': ['launch-codex.js', 'text/javascript'],
  '/open-codex.js': ['open-codex.js', 'text/javascript'],
  '/chat.js': ['chat.js', 'text/javascript'],
  '/favicon.svg': ['favicon.svg', 'image/svg+xml'],
  '/selection-check.svg': ['selection-check.svg', 'image/svg+xml'],
};
const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);

function json(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

async function readJson(req, limit) {
  function invalid(status, message) {
    return Object.assign(new Error(message), { status });
  }
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') {
    throw invalid(415, 'Send a JSON request.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw invalid(413, 'Request is too large.');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw invalid(400, 'Invalid request.');
  }
}

const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  if (!allowedHosts.has(req.headers.host)) return json(res, 403, { error: 'Use the local board URL.' });
  const path = req.url?.split('?')[0];
  const method = req.method;
  if (method === 'POST' && req.headers.origin !== `http://${req.headers.host}`) {
    return json(res, 403, { error: 'Use the board to change its settings.' });
  }

  try {
    if (method === 'GET' && path === '/api/connector/instances') {
      return json(res, 200, { instances: instances.publicList() });
    }
    if (method === 'POST' && ['/api/connector/claim', '/api/connector/notify'].includes(path)) {
      const value = await readJson(req, 4096);
      if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length) {
        return json(res, 400, { error: 'Send an empty connector request.' });
      }
      if (path === '/api/connector/claim') {
        connector.cleanup();
        return json(res, 200, { request: connector.claim() });
      }
      connector.notify();
      void board.refreshLocal();
      return json(res, 200, { ok: true });
    }
    if (method === 'POST' && path === '/api/connector/complete-part') {
      const value = await readJson(req, 8 * 1024 * 1024);
      if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 4 ||
          !['id', 'part', 'data', 'final'].every(key => Object.hasOwn(value, key)) ||
          typeof value.id !== 'string' || !/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(value.id) ||
          !Number.isSafeInteger(value.part) || value.part < 0 || typeof value.data !== 'string' ||
          value.data.length > connectorResponseChunkCharacters || typeof value.final !== 'boolean') {
        return json(res, 400, { error: 'Send a request ID and a bounded connector response part.' });
      }
      connector.completePart(value.id, value.part, value.data, value.final);
      return json(res, 200, { ok: true });
    }
    if (method === 'POST' && path === '/api/connector/complete') {
      const value = await readJson(req, 32 * 1024 * 1024);
      const result = value?.result;
      if (!value || typeof value !== 'object' || Array.isArray(value) ||
          Object.keys(value).length !== 2 || !Object.hasOwn(value, 'id') || !Object.hasOwn(value, 'result') ||
          typeof value.id !== 'string' || !/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(value.id) ||
          !validConnectorResult(result)) {
        return json(res, 400, { error: 'Send a connector request ID and a value or error result.' });
      }
      // A repeated reply or a client that has already timed out is a harmless
      // acknowledgement. Completing a request never makes it claimable again.
      connector.complete(value.id, result);
      return json(res, 200, { ok: true });
    }
    if (method === 'GET' && path === '/api/events') {
      return events.connect(req, res);
    }
    if (method === 'GET' && path === '/api/preferences') {
      return json(res, 200, preferences.list());
    }
    if (method === 'POST' && path === '/api/preferences') {
      return json(res, 200, preferences.update(await readJson(req, 32 * 1024 * 1024)));
    }
    if (method === 'GET' && path === '/api/board') {
      return json(res, 200, snapshot());
    }
    if (method === 'POST' && path === '/api/column-layout') {
      const value = await readJson(req, 4096);
      if (!await board.saveColumnLayout(value?.collapsedColumns, value?.widthMode)) {
        return json(res, 400, { error: 'Choose valid board columns and width.' });
      }
      return json(res, 200, { columnLayout: board.snapshot().columnLayout });
    }
    if (method === 'POST' && path === '/api/settings') {
      const value = await readJson(req, 4096);
      if (!await board.saveAutoResolve(value?.autoResolve)) {
        return json(res, 400, { error: 'Choose an auto-resolve delay between 1 and 3600 seconds, a short-task limit between 1 and 86400 seconds, a maximum user-message count between 0 and 1000000, and boolean enabled and PR auto-resolve states.' });
      }
      return json(res, 200, snapshot());
    }
    if (method === 'POST' && path === '/api/instances') {
      const values = await readJson(req, 1024 * 1024);
      if (!await instances.save(values)) return json(res, 400, { error: 'Enter a name and absolute host paths for each added instance.' });
      updateWatches();
      publish();
      void board.refresh(true);
      return json(res, 200, { instances: instances.publicList() });
    }
    if (method === 'POST' && path === '/api/open-codex') {
      const { url } = await readJson(req, 32768) || {};
      if (typeof url !== 'string') return json(res, 400, { error: 'Choose a chat to open.' });
      try {
        return json(res, 200, await host('open', { url }));
      } catch (error) {
        return json(res, 502, { error: error.message.startsWith('The local Codex connector did not respond')
          ? 'The local Codex connector did not respond.' : error.message });
      }
    }
    if (method === 'GET' && path === '/api/projects') {
      const instanceId = new URLSearchParams(req.url.split('?')[1]).get('instanceId');
      if (!instances.get(instanceId)?.enabled) return json(res, 400, { error: 'Choose an enabled Codex instance.' });
      try {
        const projects = await host('projects', { instanceId });
        return json(res, 200, projects.map(project => ({ ...project,
          projectOpenUrl: instances.projectLink(instanceId, project.path),
        })));
      } catch {
        return json(res, 502, { error: 'Could not load projects for this Codex instance.' });
      }
    }
    if (method === 'GET' && path === '/api/models') {
      const instanceId = new URLSearchParams(req.url.split('?')[1]).get('instanceId');
      if (!instances.get(instanceId)?.enabled) return json(res, 400, { error: 'Choose an enabled Codex instance.' });
      try {
        return json(res, 200, await host('models', { instanceId }));
      } catch {
        return json(res, 502, { error: 'Could not load models. Codex defaults are still available.' });
      }
    }
    if (method === 'POST' && path === '/api/skills') {
      const { instanceId, cwd } = await readJson(req, 8192) || {};
      if (!instances.get(instanceId)?.enabled || typeof cwd !== 'string' || !isAbsolute(cwd) || cwd.length > 4096) {
        return json(res, 400, { error: 'Choose a Codex instance and enter an absolute project folder.' });
      }
      try {
        return json(res, 200, await host('skills', { instanceId, cwd }));
      } catch (error) {
        return json(res, 502, { error: error.message });
      }
    }
    if (method === 'POST' && path === '/api/todos') {
      const value = await readJson(req, 262144);
      if (value?.send != null && typeof value.send !== 'boolean') return json(res, 400, { error: 'Invalid send option.' });
      const id = await todos.create(value);
      if (id && value.send) await todos.send(id);
      return id ? json(res, 201, { id }) : json(res, 400, { error: 'Enter a task title, prompt, project folder, and enabled Codex instance.' });
    }
    const terminal = method === 'POST' && path?.match(/^\/api\/(tasks|todos)\/([\w-]+)\/open-terminal$/);
    if (terminal) {
      const task = terminal[1] === 'todos' ? todos.get(terminal[2])
        : board.snapshot().tasks.find(task => task.id === terminal[2]);
      if (!task) return json(res, 404, { error: 'Task was not found.' });
      const cwd = task.cwd || task.projectFolder;
      if (!instances.get(task.instanceId)?.enabled || !cwd) {
        return json(res, 409, { error: 'This task has no available working directory.' });
      }
      try {
        return json(res, 200, await host('terminal', { instanceId: task.instanceId, cwd }));
      } catch (error) {
        return json(res, 502, { error: error.message.startsWith('The local Codex connector did not respond')
          ? 'The local Codex connector did not respond.' : error.message });
      }
    }
    const noting = method === 'POST' && path?.match(/^\/api\/(tasks|todos)\/([\w-]+)\/note$/);
    if (noting) {
      const { note } = await readJson(req, 20000) || {};
      if (typeof note !== 'string' || note.length > 4000) return json(res, 400, { error: 'Notes must be text of at most 4000 characters.' });
      const store = noting[1] === 'todos' ? todos : board;
      if (!await store.setNote(noting[2], note)) return json(res, 404, { error: 'Task was not found.' });
      return json(res, 200, snapshot());
    }
    const renaming = method === 'POST' && path?.match(/^\/api\/(tasks|todos)\/([\w-]+)\/rename$/);
    if (renaming) {
      const { title } = await readJson(req, 4096) || {};
      if (typeof title !== 'string' || !title.trim() || title.length > 240) {
        return json(res, 400, { error: 'Enter a task title between 1 and 240 characters.' });
      }
      const store = renaming[1] === 'todos' ? todos : board;
      if (!await store.rename(renaming[2], title)) {
        return json(res, 409, { error: 'This task cannot be renamed right now. Refresh the board and try again.' });
      }
      return json(res, 200, snapshot());
    }
    const todoDetail = method === 'GET' && path?.match(/^\/api\/todos\/([a-f0-9-]+)$/);
    if (todoDetail) {
      const saved = todos.get(todoDetail[1]);
      return saved ? json(res, 200, saved) : json(res, 404, { error: 'Task was not found.' });
    }
    const todo = method === 'POST' && path?.match(/^\/api\/todos\/([a-f0-9-]+)\/(send|remove)$/);
    if (todo) {
      const action = todo[2] === 'send' ? todos.send : todos.remove;
      if (!await action(todo[1])) return json(res, 409, { error: 'This action is unavailable. Check the Todo status and Codex settings.' });
      return json(res, 200, snapshot());
    }
    const autoResolvePreference = method === 'POST' && path?.match(/^\/api\/tasks\/([\w-]+)\/auto-resolve$/);
    if (autoResolvePreference) {
      const { enabled } = await readJson(req, 128) || {};
      if (enabled !== null && typeof enabled !== 'boolean') return json(res, 400, { error: 'Choose On, Off, or null to follow Settings.' });
      if (!await board.setTaskAutoResolve(autoResolvePreference[1], enabled)) return json(res, 404, { error: 'Chat was not found.' });
      return json(res, 200, snapshot());
    }
    const cancellation = method === 'POST' && path?.match(/^\/api\/tasks\/([\w-]+)\/cancel-auto-resolve$/);
    if (cancellation) {
      const { turnId } = await readJson(req, 4096) || {};
      if (typeof turnId !== 'string' || !turnId || turnId.length > 2048) return json(res, 400, { error: 'Choose an answer countdown to cancel.' });
      if (!await board.cancelAutoResolve(cancellation[1], turnId)) return json(res, 409, { error: 'This countdown is no longer available. Refresh the board.' });
      return json(res, 200, snapshot());
    }
    const deferral = method === 'POST' && path?.match(/^\/api\/tasks\/([\w-]+)\/later$/);
    if (deferral) {
      const { later } = await readJson(req, 128) || {};
      if (typeof later !== 'boolean') return json(res, 400, { error: 'Provide the task’s Later state.' });
      if (!await board.markLater(deferral[1], later)) return json(res, 404, { error: 'Chat was not found.' });
      return json(res, 200, snapshot());
    }
    const completion = method === 'POST' && path?.match(/^\/api\/tasks\/([\w-]+)\/done$/);
    if (completion) {
      const { done } = await readJson(req, 128) || {};
      if (typeof done !== 'boolean') return json(res, 400, { error: 'Provide the chat’s resolved state.' });
      if (!await board.markDone(completion[1], done)) return json(res, 404, { error: 'Chat was not found.' });
      return json(res, 200, snapshot());
    }
    const chat = method === 'GET' && path?.match(/^\/api\/chats\/([\w-]+)$/);
    if (chat) {
      const cursor = new URLSearchParams(req.url.split('?')[1]).get('before');
      if (cursor && cursor.length > 2048) return json(res, 400, { error: 'Invalid chat cursor.' });
      const conversation = await board.conversation(chat[1], cursor);
      return conversation ? json(res, 200, conversation) : json(res, 404, { error: 'Chat was not found on this board.' });
    }
    if (method === 'POST' && path === '/api/history/more') {
      await board.loadMore();
      return json(res, 200, snapshot());
    }
    if (method === 'POST' && path === '/api/refresh') {
      void board.refresh(true);
      return json(res, 202, { refreshing: true });
    }
    const match = path?.match(/^\/api\/tasks\/([\w-]+)\/pull$/);
    if (method === 'POST' && match) {
      const { url } = await readJson(req, 4096) || {};
      const pull = parsePullUrl(url);
      if (url !== null && !pull) return json(res, 400, { error: 'Enter a GitHub pull request URL.' });
      try {
        if (!await board.link(match[1], pull)) return json(res, 404, { error: 'Chat was not found.' });
      } catch {
        return json(res, 502, { error: 'Could not verify the PR. Check the link and your GitHub access.' });
      }
      return json(res, 200, board.snapshot());
    }

    const file = method === 'GET' && (path?.match(/^\/chats\/[\w-]+$/)
      ? ['chat.html', 'text/html'] : Object.hasOwn(files, path) && files[path]);
    if (file) {
      const [name, type] = file;
      const body = await readFile(new URL(`../public/${name}`, import.meta.url));
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` });
      return res.end(body);
    }
    return json(res, 404, { error: 'Page not found.' });
  } catch (error) {
    if (error.status) return json(res, error.status, { error: error.message });
    console.error(error.message);
    return json(res, 500, { error: 'The board could not complete this request.' });
  }
});
server.listen(port, listenHost, () => {
  console.log(`AI Task Board is running at http://127.0.0.1:${port}`);
  void board.refresh();
});
setInterval(() => { void board.refreshGithub(); }, pollSeconds * 1000).unref();
// Local recovery is independent of the slower GitHub schedule.
setInterval(() => { void board.refreshLocal(); }, 1000).unref();
