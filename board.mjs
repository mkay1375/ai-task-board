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

export async function createBoard(stateFile, historyDays, instances, host, { todayFirst = false } = {}) {
  let tasks = new Map();
  try {
    const saved = JSON.parse(await readFile(stateFile, 'utf8'));
    for (const task of saved) {
      const instanceId = task.instanceId || instances.legacyId;
      const threadId = task.threadId || task.id;
      const id = `${instanceId}-${threadId}`;
      tasks.set(id, { ...task, id, threadId, instanceId });
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  let loadedDays = todayFirst ? 0 : historyDays;
  function historySince() {
    if (!todayFirst) return Math.floor(Date.now() / 1000) - historyDays * 86400;
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - loadedDays);
    return Math.floor(start.getTime() / 1000);
  }
  let refreshing = null;
  let lastSync = null;
  let sources = {};
  let writes = Promise.resolve();
  const nextDiscovery = new Map();
  const repoCache = new Map();
  const defaultBranches = new Map();
  let defaultBranchesExpire = 0;
  const unsupportedAttachments = new Set();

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

  async function getThreads(instance, updated, reportedPulls) {
    const codex = await openThreadStore(instance, host);
    try {
      const since = historySince();
      const threads = [];
      for await (const thread of codex.threads(since)) threads.push(thread);
      await inBatches(threads, async thread => {
        const id = `${instance.id}-${thread.id}`;
        const previous = updated.get(id);
        const remote = thread.gitInfo?.originUrl;
        if (!instance.store && !instance.viaHost && !remote && thread.cwd && !repoCache.has(thread.cwd)) {
          repoCache.set(thread.cwd, localRepository(thread.cwd));
        }
        const repo = remote ? repository(remote) : await repoCache.get(thread.cwd) || null;
        const activity = await codex.activity(thread);
        const task = {
          ...previous, id, threadId: thread.id, instanceId: instance.id,
          title: (thread.name?.trim() || thread.preview?.trim() || 'Untitled Codex chat').slice(0, 240),
          project: basename(thread.cwd || '') || 'Codex',
          projectFolder: thread.cwd || null,
          repo, branch: thread.gitInfo?.branch || null, createdAt: thread.createdAt,
          updatedAt: thread.updatedAt,
          codexStatus: activity.status,
        };
        updated.set(task.id, task);
        if (task.pull || Date.now() < (nextDiscovery.get(task.id) || 0)) return;
        task.match = null;
        if (!unsupportedAttachments.has(instance.id)) {
          try {
            const attached = attachedPulls(await codex.attachments(thread.id));
            if (attached.length > 1) task.match = 'Multiple attached PRs';
            if (attached.length === 1) {
              task.pull = attached[0];
              task.linkSource = 'attachment';
            }
          } catch (error) {
            if (error.code === -32601) unsupportedAttachments.add(instance.id);
          }
        }
        if (task.pull || task.match) return;
        try {
          for await (const message of codex.finalMessages(thread.id)) {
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
    const enabled = instances.all().filter(instance => instance.enabled);
    const results = await Promise.allSettled(enabled.map(instance => getThreads(instance, updated, reportedPulls)));
    const unavailable = enabled.filter((instance, index) => {
      const result = results[index];
      if (result.status === 'fulfilled') return false;
      console.error(`Codex sync (${instance.id}):`, result.reason.message);
      return true;
    });
    if (unavailable.length) status.codex = `Could not sync ${unavailable.map(instance => instance.name).join(', ')}.`;
    const enabledIds = new Set(enabled.map(instance => instance.id));
    const visible = [...updated.values()].filter(task => enabledIds.has(task.instanceId) && task.updatedAt >= historySince());

    const branchCounts = new Map();
    if (Date.now() >= defaultBranchesExpire) {
      defaultBranches.clear();
      defaultBranchesExpire = Date.now() + refreshDiscoveryMs;
    }
    for (const { repo, branch } of visible) {
      if (!repo || !branch) continue;
      const key = `${repoKey(repo)}:${branch}`;
      branchCounts.set(key, (branchCounts.get(key) || 0) + 1);
    }

    const githubErrors = [];
    await inBatches(visible.filter(task => task.pullState !== 'merged'), async task => {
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
          task.githubError = false;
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
      defaultBranches.clear();
      const errors = githubErrors.map(error => error.message);
      if (errors.some(message => /authenticate|gh auth login|bad credentials|HTTP 401/i.test(message))) {
        status.github = 'GitHub authorization failed. Run gh auth status to check your sign-in.';
      } else if (githubErrors.some(error => error.cause?.rateLimited)) {
        status.github = 'GitHub rate limited the board. It will check again on a later sync.';
      } else if (githubErrors.every(error => [403, 404].includes(error.cause?.status)) ||
          errors.every(message => /HTTP (403|404)/.test(message))) {
        status.github = 'GitHub could not access some repositories or PRs with the current credentials.';
      } else {
        status.github = 'Some GitHub checks could not finish. Last confirmed PR states are shown.';
      }
      console.warn('GitHub sync:', [...new Set(errors)].join(' '));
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
    async loadMore() {
      if (refreshing) await refreshing;
      loadedDays = Math.min(365, loadedDays + 7);
      await refresh();
    },
    snapshot() {
      return {
        historySince: historySince(), hasMore: todayFirst && loadedDays < 365, loadedDays,
        lastSync, refreshing: Boolean(refreshing), sources,
        instances: instances.publicList(),
        tasks: [...tasks.values()].filter(task => instances.get(task.instanceId)?.enabled && task.updatedAt >= historySince())
          .map(({ repo, revision, pull, threadId, reply: _reply, ...task }) => ({
          openUrl: instances.link(task.instanceId, threadId),
          ...task, repository: repo ? `${repo.owner}/${repo.name}` : null,
          pull: pull ? { url: pullUrl(pull), number: pull.number, repository: `${pull.owner}/${pull.name}` } : null,
        })),
      };
    },
    async conversation(id, cursor) {
      const task = tasks.get(id) || tasks.get(`${instances.legacyId}-${id}`);
      const instance = task && instances.get(task.instanceId);
      if (!instance?.enabled) return null;
      const store = await openThreadStore(instance, host);
      try {
        const conversation = await store.conversation(task.threadId, cursor);
        return { title: task.title, project: task.project, instance: instance.name,
          openUrl: instances.link(instance.id, task.threadId), ...conversation };
      } finally {
        store.close();
      }
    },
    async markDone(id, done) {
      if (!instances.get(tasks.get(id)?.instanceId)?.enabled) return false;
      await commit(current => {
        const task = current.get(id);
        current.set(id, { ...task, manualDone: done, revision: (task.revision || 0) + 1 });
      });
      return true;
    },
    async link(id, pull) {
      // Validate before replacing a confirmed association.
      if (!instances.get(tasks.get(id)?.instanceId)?.enabled) return false;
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
