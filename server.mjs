import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBoard } from './board.mjs';
import { parsePullUrl } from './github.mjs';

function numericSetting(name, fallback, min, max) {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}.`);
  }
  return value;
}

const port = numericSetting('AI_BOARD_PORT', 4177, 1024, 65535);
const listenHost = process.env.AI_BOARD_LISTEN_HOST || '127.0.0.1';
const pollSeconds = numericSetting('AI_BOARD_POLL_SECONDS', 60, 10, 3600);
const days = numericSetting('AI_BOARD_HISTORY_DAYS', 14, 1, 365);
const stateFile = process.env.AI_BOARD_STATE
  ? resolve(process.env.AI_BOARD_STATE)
  : fileURLToPath(new URL('./.board/tasks.json', import.meta.url));
const board = await createBoard(stateFile, days);
const files = {
  '/': ['index.html', 'text/html'],
  '/board.js': ['board.js', 'text/javascript'],
  '/board.css': ['board.css', 'text/css'],
};
const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);

function json(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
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
    if (method === 'GET' && path === '/api/board') {
      return json(res, 200, { ...board.snapshot(), pollSeconds });
    }
    if (method === 'POST' && path === '/api/refresh') {
      void board.refresh(true);
      return json(res, 202, { refreshing: true });
    }
    const match = path?.match(/^\/api\/tasks\/([\w-]+)\/pull$/);
    if (method === 'POST' && match) {
      if (req.headers['content-type']?.split(';')[0] !== 'application/json') {
        return json(res, 415, { error: 'Send a JSON request.' });
      }
      let raw = '';
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 4096) return json(res, 413, { error: 'PR link is too long.' });
      }
      let url;
      try { url = JSON.parse(raw)?.url; } catch { return json(res, 400, { error: 'Invalid request.' }); }
      const pull = parsePullUrl(url);
      if (url !== null && !pull) return json(res, 400, { error: 'Enter a GitHub pull request URL.' });
      try {
        if (!await board.link(match[1], pull)) return json(res, 404, { error: 'Chat was not found.' });
      } catch {
        return json(res, 502, { error: 'Could not verify the PR. Check the link and your GitHub access.' });
      }
      return json(res, 200, board.snapshot());
    }

    const file = method === 'GET' && Object.hasOwn(files, path) && files[path];
    if (file) {
      const [name, type] = file;
      const body = await readFile(new URL(`./public/${name}`, import.meta.url));
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` });
      return res.end(body);
    }
    return json(res, 404, { error: 'Page not found.' });
  } catch (error) {
    console.error(error.message);
    return json(res, 500, { error: 'The board could not complete this request.' });
  }
});
server.listen(port, listenHost, () => {
  console.log(`AI Task Board is running at http://127.0.0.1:${port}`);
  void board.refresh();
});
setInterval(() => { void board.refresh(); }, pollSeconds * 1000).unref();
