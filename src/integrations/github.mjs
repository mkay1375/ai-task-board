import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';

const exec = promisify(execFile);
const allowedHosts = new Set(['github.com', ...(process.env.AI_BOARD_GITHUB_HOSTS || '')
  .toLowerCase().split(',').map(host => host.trim()).filter(Boolean)]);
const slug = /^[A-Za-z0-9_.-]+$/;

export function repository(remote) {
  if (typeof remote !== 'string') return null;
  try {
    const ssh = remote.match(/^[\w-]+@([\w.-]+):([^/]+\/[^/]+)$/);
    const url = new URL(ssh ? `ssh://${ssh[1]}/${ssh[2]}` : remote);
    const [owner, name, extra] = url.pathname.replace(/^\//, '').replace(/\/$/, '').replace(/\.git$/, '').split('/');
    if (!allowedHosts.has(url.host) || extra !== undefined || !slug.test(owner ?? '') ||
      !slug.test(name ?? '') || [owner, name].some(part => part === '.' || part === '..')) return null;
    return { host: url.host, owner, name };
  } catch {
    return null;
  }
}

export function parsePullUrl(input) {
  if (typeof input !== 'string') return null;
  try {
    const url = new URL(input.trim());
    const match = url.pathname.match(/^\/([^/]+)\/([^/]+)\/pull\/([1-9]\d*)\/?$/);
    if (url.protocol !== 'https:' || url.username || url.password || !match) return null;
    const repo = repository(`https://${url.host}/${match[1]}/${match[2]}`);
    const number = Number(match[3]);
    return repo && Number.isSafeInteger(number) ? { ...repo, number } : null;
  } catch {
    return null;
  }
}

export function pullUrl({ host, owner, name, number }) {
  return `https://${host}/${owner}/${name}/pull/${number}`;
}

export function repoKey({ host, owner, name }) {
  return `${host}/${owner}/${name}`.toLowerCase();
}

export function attachedPulls(attachments) {
  const pulls = new Map();
  const inspect = value => {
    if (typeof value === 'string') {
      const pull = parsePullUrl(value);
      if (pull) pulls.set(`${repoKey(pull)}/${pull.number}`, pull);
    } else if (value && typeof value === 'object') {
      for (const field of Object.values(value)) inspect(field);
    }
  };
  for (const attachment of attachments) {
    inspect(attachment.identityKey);
    inspect(attachment.payload);
  }
  return [...pulls.values()];
}

export function mentionedPulls(text, repo) {
  const matches = text.match(/https:\/\/[^\s<>()\[\]"'`]+/g) || [];
  const pulls = new Map();
  for (const match of matches) {
    const pull = parsePullUrl(match.replace(/[.,;:!?]+$/, ''));
    if (pull && (!repo || repoKey(repo) === repoKey(pull))) {
      pulls.set(`${repoKey(pull)}/${pull.number}`, pull);
    }
  }
  return [...pulls.values()];
}

async function fetchPage(url, headers) {
  function request() {
    return fetch(url, { headers, signal: AbortSignal.timeout(10000) });
  }
  let response;
  try {
    response = await request();
  } catch {
    await delay(400);
    return request();
  }
  if (![429, 500, 502, 503, 504].includes(response.status)) return response;
  const retryAfter = response.headers.get('retry-after');
  const retryDelay = retryAfter === null ? 400
    : /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - Date.now();
  if (!Number.isFinite(retryDelay) || retryDelay > 2000 ||
      response.headers.get('x-ratelimit-remaining') === '0') return response;
  await response.body?.cancel();
  await delay(Math.max(0, retryDelay));
  return request();
}

async function githubFetch(repo, path, paginate) {
  if (repo.host !== 'github.com') throw new Error('The Docker GitHub credential is scoped to github.com.');
  const token = (await readFile(process.env.AI_BOARD_GITHUB_TOKEN_FILE, 'utf8')).trim();
  if (!token) throw new Error('GitHub authentication is missing.');
  const origin = 'https://api.github.com';
  let url = new URL(path, origin + '/');
  const pages = [];
  while (url && url.origin === origin) {
    const response = await fetchPage(url, {
      Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`,
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`GitHub API returned HTTP ${response.status}.`, {
        cause: { status: response.status, rateLimited: response.status === 429 ||
          response.headers.get('x-ratelimit-remaining') === '0' || response.headers.has('retry-after') },
      });
    }
    const data = await response.json();
    if (!paginate) return data;
    pages.push(data);
    const next = response.headers.get('link')?.match(/<([^>]+)>; rel="next"/)?.[1];
    url = next ? new URL(next, origin) : null;
  }
  if (url) throw new Error('GitHub returned an unexpected pagination URL.');
  return pages;
}

async function github(repo, endpoint, options = []) {
  const path = `repos/${repo.owner}/${repo.name}${endpoint}`;
  if (process.env.AI_BOARD_GITHUB_TOKEN_FILE) return githubFetch(repo, path, options.includes('--paginate'));
  const { stdout } = await exec('gh', ['api', '--hostname', repo.host, '--method', 'GET', path, ...options], {
    timeout: 10000, maxBuffer: 8 * 1024 * 1024,
    env: { ...process.env, GH_PROMPT_DISABLED: '1' },
  });
  return JSON.parse(stdout);
}

export async function localRepository(cwd) {
  if (!cwd) return null;
  try {
    const { stdout } = await exec('git', ['-C', cwd, 'config', '--get', 'remote.origin.url'], { timeout: 2000 });
    return repository(stdout.trim());
  } catch {
    return null;
  }
}

export async function readPull(pull) {
  return github(pull, `/pulls/${pull.number}`);
}

export async function findPull(repo, branch, createdAt, defaultBranches) {
  if (!defaultBranches.has(repoKey(repo))) {
    defaultBranches.set(repoKey(repo), github(repo, '').then(result => result.default_branch));
  }
  if (branch === await defaultBranches.get(repoKey(repo))) return [];
  const query = new URLSearchParams({ state: 'all', head: `${repo.owner}:${branch}`, per_page: '100' });
  const pages = await github(repo, `/pulls?${query}`, ['--paginate', '--slurp']);
  const pulls = pages.flat();
  const candidates = pulls.filter(pull => pull.head?.ref === branch &&
    pull.head?.repo?.full_name?.toLowerCase() === `${repo.owner}/${repo.name}`.toLowerCase() &&
    (pull.state === 'open' || Date.parse(pull.closed_at) >= createdAt * 1000));
  return candidates.map(pull => ({ ...repo, number: pull.number }));
}
