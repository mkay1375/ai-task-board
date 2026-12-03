// Isolated screenshot fixture. It never opens a Codex store, board state, or credentials.
import { createServer } from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const publicDirectory = process.argv[3] ? resolve(process.argv[3]) : resolve(root, 'public');
const port = Number(process.argv[2] || 4189);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Choose a valid preview port.');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const files = new Map((await readdir(publicDirectory)).filter(name => types[extname(name)])
  .map(name => [`/${name}`, resolve(publicDirectory, name)]));
files.set('/', resolve(publicDirectory, 'index.html'));
files.set('/markdown-it.js', resolve(root, 'node_modules/markdown-it/dist/browser/markdown-it.esm.min.mjs'));

const projects = [
  { name: 'Demo Notes', path: '/workspace/demo-notes' },
  { name: 'Demo Weather', path: '/workspace/demo-weather' },
  { name: 'Demo Library', path: '/workspace/demo-library' },
];
const instances = [
  { id: 'example', name: 'Example Work', enabled: true, home: '/workspace/example-codex' },
  { id: 'sample', name: 'Example Personal', enabled: true, home: '/workspace/sample-codex' },
];
function snapshot(scenario) {
  const now = Date.now();
  function task(number, title, project, status, extra = {}) {
    return { id: `example-chat-${number}`, instanceId: 'example', title, project: project.name,
      projectFolder: project.path, createdAt: Math.floor(now / 1000) - number * 300,
      updatedAt: Math.floor(now / 1000) - number * 60, codexStatus: status,
      branch: `demo/feature-${number}`, repository: null, pull: null,
      openUrl: `ai-task-board://example/threads/00000000-0000-4000-8000-${String(number).padStart(12, '0')}`,
      ...extra };
  }
  const tasks = [
    task(1, 'Add a reading progress indicator', projects[0], 'Codex running'),
    task(2, 'Improve the empty collection message', projects[0], 'Waiting for approval'),
    task(3, 'Document keyboard navigation', projects[0], 'Last turn completed'),
    task(4, 'Polish the forecast legend', projects[1], 'Last turn completed', {
      pullState: 'open', pull: { number: 42, url: 'https://example.invalid/demo-weather/pull/42' } }),
    task(5, 'Add a friendly loading message', projects[0], 'Last turn completed', { manualDone: true }),
    task(6, 'Group books by reading status', projects[2], 'Last turn completed', {
      pullState: 'merged', pull: { number: 18, url: 'https://example.invalid/demo-library/pull/18' } }),
  ];
  if (scenario === 'hold') tasks.push(task(7, 'Explore a compact calendar layout', projects[2], 'Last turn completed', { later: true }));
  if (['countdown', 'resolved'].includes(scenario)) {
    const short = task(8, 'Explain the demo keyboard shortcuts', projects[0], 'Last turn completed', {
      autoResolve: { state: scenario === 'resolved' ? 'resolved' : 'pending', turnId: 'demo-turn', deadline: now + 25000 },
    });
    tasks.splice(0, tasks.length, short,
      task(9, 'Create a sample color palette', projects[1], 'Codex running'),
      task(10, 'Outline a sample release note', projects[2], 'Last turn completed', { manualDone: true }));
  }
  const todos = ['countdown', 'resolved'].includes(scenario) ? [] : [
    { id: 'example-todo-1', title: 'Add a sample welcome card', instanceId: 'example', cwd: projects[0].path, status: 'draft' },
    { id: 'example-todo-2', title: 'Try a compact weather summary', instanceId: 'sample', cwd: projects[1].path, status: 'draft' },
  ];
  return { serverNow: now, lastSync: new Date(now).toISOString(), refreshing: false, githubRefreshing: false,
    sources: { codex: null, github: null }, hasMore: true, loadedDays: 0, pollSeconds: 60,
    instances, tasks, todos };
}
function json(response, value, status = 200) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(value));
}
const server = createServer(async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  const url = new URL(request.url, 'http://127.0.0.1');
  const scenario = new URL(request.headers.referer || url, 'http://127.0.0.1').searchParams.get('scenario') || 'board';
  try {
    if (request.method !== 'GET') return json(response, { error: 'Screenshot preview: integrations and changes are disabled.' }, 405);
    if (url.pathname === '/api/events') {
      response.writeHead(200, { 'Content-Type': 'text/event-stream', Connection: 'keep-alive' });
      response.write(`event: board\ndata: ${JSON.stringify(snapshot(scenario))}\n\n`);
      return;
    }
    if (url.pathname === '/api/board') return json(response, snapshot(scenario));
    if (url.pathname === '/api/projects') return json(response, projects);
    if (url.pathname === '/api/models') return json(response, [{ model: 'example-model', displayName: 'Example model',
      defaultReasoningEffort: 'medium', supportedReasoningEfforts: [
        { reasoningEffort: 'medium', description: 'Balanced' }, { reasoningEffort: 'high', description: 'Thorough' },
      ] }]);
    if (url.pathname.startsWith('/api/chats/')) return json(response, { messages: [
      { role: 'You', text: 'Create a friendly loading state for this demo project. Keep the text short and accessible.' },
      { role: 'Codex', text: 'The sample loading message is ready in light and dark themes. This conversation is entirely fictional.' },
    ], nextCursor: null });
    if (url.pathname.startsWith('/api/todos/')) return json(response, {
      prompt: 'Create a welcoming sample card with a short introduction and one clear next step.', skills: [],
    });
    const file = files.get(url.pathname);
    if (!file) return json(response, { error: 'Not found in the screenshot fixture.' }, 404);
    const type = url.pathname === '/markdown-it.js' ? 'text/javascript' : types[extname(file)];
    response.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` });
    response.end(await readFile(file));
  } catch {
    if (!response.headersSent) return json(response, { error: 'The screenshot preview could not serve this file.' }, 500);
    response.end();
  }
});
server.listen(port, '127.0.0.1', () => console.log(`Synthetic screenshot preview: http://127.0.0.1:${port}`));
