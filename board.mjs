import { basename, dirname } from 'node:path';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { openThreadStore } from './codex.mjs';
import { attachedPulls, findPull, localRepository, mentionedPulls, pullUrl, readPull, repoKey, repository } from './github.mjs';

const refreshDiscoveryMs = 5 * 60 * 1000;

async function inBatches(items, action) {
  for (let index = 0; index < items.length; index += 8) {
    await Promise.all(items.slice(index, index + 8).map(action));
  }
}

export async function createBoard(stateFile, historyDays) {
  let tasks = new Map();
  try {
    const saved = JSON.parse(await readFile(stateFile, 'utf8'));
    tasks = new Map(saved.map(task => [task.id, task]));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  let refreshing = null;
  let lastSync = null;
  let sources = {};
  let writes = Promise.resolve();
  const nextDiscovery = new Map();
  const repoCache = new Map();
  let attachmentsSupported = true;

  function commit(change) {
    const operation = writes.then(async () => {
      const updated = new Map(tasks);
      change(updated);
      await mkdir(dirname(stateFile), { recursive: true, mode: 0o700 });
      const tmp = `${stateFile}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify([...updated.values()]), { mode: 0o600 });
      await rename(tmp, stateFile);
      tasks = updated;
    });
    writes = operation.catch(() => {});
    return operation;
  }

  async function getThreads(updated, reportedPulls) {
    const codex = await openThreadStore();
    try {
      const since = Math.floor(Date.now() / 1000) - historyDays * 86400;
      const threads = [];
      for await (const thread of codex.threads(since)) threads.push(thread);
      await inBatches(threads, async thread => {
        const previous = updated.get(thread.id);
        const remote = thread.gitInfo?.originUrl;
        if (!process.env.AI_BOARD_CODEX_STORE && !remote && thread.cwd && !repoCache.has(thread.cwd)) {
          repoCache.set(thread.cwd, localRepository(thread.cwd));
        }
        const repo = remote ? repository(remote) : await repoCache.get(thread.cwd) || null;
        const task = {
          ...previous, id: thread.id,
          title: (thread.name?.trim() || thread.preview?.trim() || 'Untitled Codex chat').slice(0, 240),
          project: basename(thread.cwd || '') || 'Codex',
          repo, branch: thread.gitInfo?.branch || null, createdAt: thread.createdAt,
          updatedAt: thread.updatedAt,
          codexStatus: previous?.pullState === 'merged' ? previous.codexStatus : await codex.status(thread),
        };
        updated.set(task.id, task);
        if (task.pull || Date.now() < (nextDiscovery.get(task.id) || 0)) return;
        task.match = null;
        if (attachmentsSupported) {
          try {
            const attached = attachedPulls(await codex.attachments(task.id));
            if (attached.length > 1) task.match = 'Multiple attached PRs';
            if (attached.length === 1) {
              task.pull = attached[0];
              task.linkSource = 'attachment';
            }
          } catch (error) {
            if (error.code === -32601) attachmentsSupported = false;
          }
        }
        if (task.pull || task.match) return;
        try {
          for await (const message of codex.finalMessages(task.id)) {
            const mentioned = mentionedPulls(message, task.repo);
            if (!mentioned.length) continue;
            if (mentioned.length === 1) reportedPulls.set(task.id, mentioned[0]);
            else task.match = 'Multiple PR links in chat';
            break;
          }
        } catch {
          // Older Codex versions may only support listing thread metadata.
        }
      });
    } finally {
      codex.close();
    }
  }

  async function synchronize() {
    const updated = new Map([...tasks].map(([id, task]) => [id, { ...task }]));
    const status = { codex: null, github: null };
    const reportedPulls = new Map();
    try {
      await getThreads(updated, reportedPulls);
    } catch (error) {
      console.error('Codex sync:', error.message);
      status.codex = process.env.AI_BOARD_CODEX_STORE
        ? 'Codex could not be read. Check the mounted chat store.'
        : 'Codex could not be reached. Check the Codex CLI and chat store.';
    }

    const branchCounts = new Map();
    const defaultBranches = new Map();
    for (const { repo, branch } of updated.values()) {
      if (!repo || !branch) continue;
      const key = `${repoKey(repo)}:${branch}`;
      branchCounts.set(key, (branchCounts.get(key) || 0) + 1);
    }

    const githubErrors = [];
    await inBatches([...updated.values()].filter(task => task.pullState !== 'merged'), async task => {
      try {
        let result;
        if (!task.pull && Date.now() >= (nextDiscovery.get(task.id) || 0) &&
            (!status.codex || task.repo)) {
          const recent = Date.now() - task.updatedAt * 1000 < 20 * 60 * 1000;
          nextDiscovery.set(task.id, Date.now() + (recent ? 60000 : refreshDiscoveryMs));
          const reported = reportedPulls.get(task.id);
          if (reported) {
            const candidate = await readPull(reported);
            if (candidate.state === 'open' || Date.parse(candidate.closed_at) >= task.createdAt * 1000) {
              task.pull = reported;
              task.linkSource = 'chat';
              result = candidate;
            }
          }
          if (!task.pull && !task.match && task.repo && task.branch) {
            if (branchCounts.get(`${repoKey(task.repo)}:${task.branch}`) === 1) {
              const matches = await findPull(task.repo, task.branch, task.createdAt, defaultBranches);
              if (matches.length === 1) {
                task.pull = matches[0];
                task.linkSource = 'branch';
              } else if (matches.length > 1) {
                task.match = 'Multiple PRs match this branch';
              }
            }
          }
        }
        if (!task.pull) return;
        result ||= await readPull(task.pull);
        task.pullState = result.merged_at ? 'merged' : result.state;
        task.mergedAt = result.merged_at || null;
        task.pullTitle = result.title;
        task.githubError = false;
      } catch (error) {
        task.githubError = true;
        githubErrors.push(error);
      }
    });
    if (githubErrors.length) {
      const errors = githubErrors.map(error => error.message);
      status.github = errors.some(message => /authenticate|gh auth login|bad credentials|HTTP 401/i.test(message))
        ? 'GitHub authorization failed. Run gh auth status to check your sign-in.'
        : 'Some GitHub checks failed. The board kept the last confirmed PR state.';
    }
    await commit(current => {
      for (const [id, task] of updated) {
        const latest = current.get(id);
        if ((latest?.revision || 0) === (task.revision || 0)) current.set(id, task);
      }
    });
    lastSync = new Date().toISOString();
    sources = status;
  }

  function refresh(discoverNow = false) {
    if (discoverNow && !refreshing) nextDiscovery.clear();
    refreshing ||= synchronize().catch(error => {
      console.error('Board sync:', error.message);
      sources = { ...sources, board: 'Sync failed. Check the terminal running the board.' };
    }).finally(() => { refreshing = null; });
    return refreshing;
  }

  return {
    refresh,
    snapshot() {
      return {
        lastSync, refreshing: Boolean(refreshing), sources,
        tasks: [...tasks.values()].map(({ repo, revision, pull, ...task }) => ({
          ...task, repository: repo ? `${repo.owner}/${repo.name}` : null,
          pull: pull ? { url: pullUrl(pull), number: pull.number, repository: `${pull.owner}/${pull.name}` } : null,
        })),
      };
    },
    async link(id, pull) {
      // Validate before replacing a confirmed association.
      if (!tasks.has(id)) return false;
      const result = pull && await readPull(pull);
      await commit(current => {
        const task = current.get(id);
        current.set(id, {
          ...task, pull, revision: (task.revision || 0) + 1,
          linkSource: pull ? 'manual' : null, match: null, githubError: false,
          pullState: result?.merged_at ? 'merged' : result?.state || null,
          mergedAt: result?.merged_at || null, pullTitle: result?.title || null,
        });
      });
      nextDiscovery.delete(id);
      if (!pull) {
        if (refreshing) await refreshing;
        void refresh();
      }
      return true;
    },
  };
}
