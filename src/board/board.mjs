import { basename, dirname, join } from 'node:path';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { autoResolveDelayMs, reconcileAutoResolve, reconcileClosedPull } from './auto-resolve.mjs';
import { openThreadStore } from '../integrations/codex.mjs';
import { mainProjectFolder } from '../integrations/project-folder.mjs';
import { isDone, taskStatus, taskAutoResolveEnabled } from '../../public/board-model.js';
import { attachedPulls, findPull, localRepository, mentionedPulls, pullUrl, readPull, repoKey, repository } from '../integrations/github.mjs';

const refreshDiscoveryMs = 5 * 60 * 1000;
const localFields = ['title', 'titlePending', 'project', 'projectFolder', 'mainProjectFolder', 'repo', 'branch', 'createdAt', 'updatedAt', 'codexStatus', 'turn', 'userMessageCount', 'pullSuggestions'];
const githubFields = ['pull', 'linkSource', 'match', 'pullState', 'mergedAt', 'pullTitle', 'githubError'];
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const statusKey = task => [task.codexStatus ?? null, task.pullState ?? null, taskStatus(task).label,
  isDone(task) ? 'resolved' : task.later ? 'later' : 'open'];

async function inBatches(items, action) {
  for (let index = 0; index < items.length; index += 8) {
    await Promise.all(items.slice(index, index + 8).map(action));
  }
}

export async function createBoard(stateFile, historyDays, instances, host, { todayFirst = false } = {}) {
  const settingsFile = join(dirname(stateFile), 'settings.json');
  let autoResolve = { enabled: true, delaySeconds: autoResolveDelayMs / 1000, shortTaskSeconds: 120, maxUserMessages: 3, resolvePulls: true };
  const validAutoResolve = value => typeof value?.enabled === 'boolean' &&
    (value.resolvePulls === undefined || typeof value.resolvePulls === 'boolean') &&
    Number.isInteger(value.delaySeconds) && value.delaySeconds >= 1 && value.delaySeconds <= 3600 &&
    (value.maxUserMessages === undefined || (Number.isSafeInteger(value.maxUserMessages) && value.maxUserMessages >= 0 && value.maxUserMessages <= 1000000)) &&
    (value.shortTaskSeconds === undefined || (Number.isInteger(value.shortTaskSeconds) && value.shortTaskSeconds >= 1 && value.shortTaskSeconds <= 86400));
  try {
    const saved = JSON.parse(await readFile(settingsFile, 'utf8'));
    if (!validAutoResolve(saved.autoResolve)) throw new Error('Invalid auto-resolve settings.');
    autoResolve = { enabled: saved.autoResolve.enabled, delaySeconds: saved.autoResolve.delaySeconds, shortTaskSeconds: saved.autoResolve.shortTaskSeconds ?? 120, maxUserMessages: saved.autoResolve.maxUserMessages ?? 3, resolvePulls: saved.autoResolve.resolvePulls ?? true };
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const layoutFile = join(dirname(stateFile), 'column-layout.json');
  const validColumns = value => Array.isArray(value) && value.every(id => ['todo', 'open', 'later', 'resolved'].includes(id));
  let columnLayout = null;
  try {
    const saved = JSON.parse(await readFile(layoutFile, 'utf8'));
    if ((saved.widthMode !== undefined && !['full', 'limited'].includes(saved.widthMode)) || !validColumns(saved.collapsedColumns) || !Number.isSafeInteger(saved.revision) || saved.revision < 1) throw new Error('Invalid column layout.');
    columnLayout = saved;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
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
  let githubRefreshing = null;
  let githubAgain = false;
  const localRuns = new Map();
  const localErrors = new Map();
  let lastSync = null;
  let sources = { codex: null, github: null };
  let writes = Promise.resolve();
  const listeners = new Set();
  const emit = () => { for (const listener of listeners) listener(); };
  const nextDiscovery = new Map();
  const repoCache = new Map();
  const defaultBranches = new Map();
  let defaultBranchesExpire = 0;
  const unsupportedAttachments = new Set();

  function commit(change) {
    const operation = writes.then(async () => {
      const updated = new Map(tasks);
      await change(updated);
      // Compare the final merged state so concurrent readers and manual actions
      // share one persistent clock. Discovery alone is not a status transition.
      const now = Date.now() / 1000;
      for (const [id, task] of updated) {
        const previous = tasks.get(id);
        if (previous && !equal(statusKey(previous), statusKey(task))) {
          updated.set(id, { ...task, statusChangedAt: now });
        }
      }
      const serialized = JSON.stringify([...updated.values()]);
      if (serialized === JSON.stringify([...tasks.values()])) return;
      await mkdir(dirname(stateFile), { recursive: true, mode: 0o700 });
      const tmp = `${stateFile}.${process.pid}.tmp`;
      await writeFile(tmp, serialized, { mode: 0o600 });
      await rename(tmp, stateFile);
      tasks = updated;
      emit();
    });
    writes = operation.catch(() => {});
    return operation;
  }

  // Old chat-text matches prove a mention, not ownership. Revalidate them once
  // before serving a snapshot, including tasks outside the current history window.
  await commit(current => {
    for (const [id, task] of current) {
      if (task.linkSource !== 'chat') continue;
      const suggestions = new Map((task.pullSuggestions || []).map(pull => [`${repoKey(pull)}/${pull.number}`, pull]));
      if (task.pull) suggestions.set(`${repoKey(task.pull)}/${task.pull.number}`, task.pull);
      const migrated = { ...task, pull: null, linkSource: null, pullState: null,
        mergedAt: null, pullTitle: null, githubError: false, match: null,
        pullSuggestions: [...suggestions.values()].filter(pull => !task.repo || repoKey(pull) === repoKey(task.repo)) };
      if (['merge', 'close'].includes(task.autoResolve?.reason)) {
        migrated.autoResolve = { ...task.autoResolve, state: 'cancelled' };
        migrated.reopened = true;
      }
      current.set(id, migrated);
    }
  });

  async function getThreads(instance, updated) {
    const codex = await openThreadStore(instance, host);
    try {
      const since = historySince();
      const threads = [];
      for await (const thread of codex.threads(since)) threads.push(thread);
      const projectFolders = new Map();
      await inBatches(threads, async thread => {
        const id = `${instance.id}-${thread.id}`;
        const previous = updated.get(id);
        const remote = thread.gitInfo?.originUrl;
        if (!instance.store && !instance.viaHost && !remote && thread.cwd && !repoCache.has(thread.cwd)) {
          repoCache.set(thread.cwd, localRepository(thread.cwd));
        }
        const repo = remote ? repository(remote) : await repoCache.get(thread.cwd) || null;
        const activity = await codex.activity(thread);
        if (!instance.store && !instance.viaHost && !projectFolders.has(thread.cwd)) {
          projectFolders.set(thread.cwd, mainProjectFolder(thread.cwd));
        }
        const mainFolder = thread.mainProjectFolder || await projectFolders.get(thread.cwd) || null;
        const title = thread.name?.trim() || thread.preview?.trim();
        const task = {
          ...previous, id, threadId: thread.id, instanceId: instance.id,
          title: (title || 'Untitled Codex chat').slice(0, 240),
          titlePending: !title,
          project: basename(mainFolder || thread.cwd || '') || 'Codex',
          projectFolder: thread.cwd || null,
          mainProjectFolder: mainFolder,
          repo, branch: thread.gitInfo?.branch || null, createdAt: thread.createdAt,
          pullSuggestions: (previous?.pullSuggestions || []).filter(pull => !repo || repoKey(pull) === repoKey(repo)),
          updatedAt: thread.updatedAt,
          codexStatus: activity.status,
          turn: activity.turn || null,
          userMessageCount: activity.userMessageCount ?? null,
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
          const created = await codex.createdPulls?.(thread.id) || [];
          if (created.length === 1) {
            task.pull = created[0];
            task.linkSource = 'creation';
            return;
          }
          if (created.length > 1) task.match = 'Multiple PRs created in chat';
        } catch {
          // Older connectors may not expose creation evidence yet.
        }
        try {
          const suggestions = new Map((task.pullSuggestions || []).map(pull => [`${repoKey(pull)}/${pull.number}`, pull]));
          for await (const message of codex.finalMessages(thread.id)) {
            for (const pull of mentionedPulls(message, task.repo)) {
              suggestions.set(`${repoKey(pull)}/${pull.number}`, pull);
            }
          }
          task.pullSuggestions = [...suggestions.values()];
        } catch {
          // Older Codex versions may only support listing thread metadata.
        }
      });
    } finally {
      codex.close();
    }
  }

  async function synchronizeLocal(instance) {
    try {
      const before = new Map([...tasks].filter(([, task]) => task.instanceId === instance.id));
      const updated = new Map([...before].map(([id, task]) => [id, { ...task }]));
      await getThreads(instance, updated);
      // Commit each instance as soon as it is ready, without waiting for another
      // instance or a GitHub request. Merge only the fields this reader owns.
      await commit(current => {
        for (const [id, task] of updated) {
          if (task.instanceId !== instance.id) continue;
          const previous = before.get(id);
          const latest = current.get(id);
          if (!latest) { reconcileAutoResolve(task, undefined, Date.now(), autoResolve); current.set(id, task); continue; }
          const merged = { ...latest };
          for (const key of localFields) merged[key] = task[key];
          const active = /in progress|Codex running|Waiting for (approval|input)/;
          // Thread timestamps also change for background metadata updates. Only
          // a transition into activity or a different turn proves new work.
          const resumed =
            (active.test(task.codexStatus || '') && !active.test(previous?.codexStatus || '')) ||
            (task.turn && previous?.turn && task.turn.id !== previous.turn.id);
          // A manual action made during this read takes precedence over auto-reopening.
          if (previous && resumed && (latest.manualDone || latest.autoResolve?.state === 'resolved' || ['merged', 'closed'].includes(latest.pullState)) &&
              (latest.revision || 0) === (previous.revision || 0)) {
            merged.manualDone = false;
            merged.reopened = true;
            if (['pending', 'resolved'].includes(merged.autoResolve?.state)) merged.autoResolve = { ...merged.autoResolve, state: 'cancelled' };
          }
          if ((latest.revision || 0) === (previous?.revision || 0) && equal(latest.pull, previous?.pull)) {
            for (const key of ['pull', 'linkSource', 'match']) {
              if (!equal(task[key], previous?.[key])) merged[key] = task[key];
            }
          }
          if ((latest.revision || 0) === (previous?.revision || 0)) reconcileAutoResolve(merged, previous, Date.now(), autoResolve);
          current.set(id, merged);
        }
      });
      lastSync = new Date().toISOString();
      localErrors.delete(instance.id);
    } catch (error) {
      localErrors.set(instance.id, error);
      console.error(`Codex sync (${instance.id}):`, error.message);
    }
    updateLocalErrors();
    delete sources.board;
  }

  function updateLocalErrors() {
    const failed = instances.all().filter(instance => instance.enabled && localErrors.has(instance.id));
    sources = { ...sources, codex: failed.length
      ? `Could not sync ${failed.map(instance => instance.name).join(', ')}.` : null };
  }

  async function synchronizeGithub() {
    const before = new Map(tasks);
    const updated = new Map([...before].map(([id, task]) => [id, { ...task }]));
    const status = { github: null };
    const enabled = instances.all().filter(instance => instance.enabled);
    const enabledIds = new Set(enabled.map(instance => instance.id));
    const visible = [...updated.values()].filter(task => enabledIds.has(task.instanceId) && (task.later || task.updatedAt >= historySince()));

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
            (!sources.codex || task.repo)) {
          const recent = Date.now() - task.updatedAt * 1000 < 20 * 60 * 1000;
          nextDiscovery.set(task.id, Date.now() + (recent ? 60000 : refreshDiscoveryMs));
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
        const previous = before.get(id);
        if (!latest || (latest.revision || 0) !== (previous.revision || 0) || !equal(latest.pull, previous.pull)) continue;
        const merged = { ...latest };
        for (const key of githubFields) {
          if (!equal(task[key], previous[key])) merged[key] = task[key];
        }
        reconcileClosedPull(merged, latest, Date.now(), autoResolve);
        current.set(id, merged);
      }
    });
    sources = { ...sources, ...status };
  }

  function refreshLocal() {
    updateLocalErrors();
    const enabled = instances.all().filter(instance => instance.enabled);
    if (!enabled.length) {
      lastSync = new Date().toISOString();
      emit();
      return Promise.resolve();
    }
    return Promise.all(enabled.map(instance => {
      const active = localRuns.get(instance.id);
      if (active) { active.again = true; return active.promise; }
      const run = { again: false };
      localRuns.set(instance.id, run);
      run.promise = (async () => {
        do {
          run.again = false;
          await synchronizeLocal(instance);
        } while (run.again);
      })().catch(error => {
        console.error('Local sync:', error.message);
        sources = { ...sources, board: 'Sync failed. Check the terminal running the board.' };
      }).finally(() => { localRuns.delete(instance.id); emit(); });
      return run.promise;
    }));
  }

  function refreshGithub(discoverNow = false) {
    if (discoverNow) githubAgain = true;
    githubRefreshing ||= (async () => {
      do {
        if (githubAgain) nextDiscovery.clear();
        githubAgain = false;
        await synchronizeGithub();
      } while (githubAgain);
    })().catch(error => {
      console.error('GitHub sync:', error.message);
      sources = { ...sources, github: 'GitHub sync failed. Last confirmed PR states are shown.' };
    }).finally(() => { githubRefreshing = null; emit(); });
    return githubRefreshing;
  }

  async function refresh(discoverNow = false) {
    await refreshLocal();
    await refreshGithub(discoverNow);
  }

  return {
    refresh,
    refreshLocal,
    refreshGithub,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    async loadMore() {
      await Promise.all([...localRuns.values()].map(run => run.promise));
      loadedDays = Math.min(365, loadedDays + 7);
      await refresh();
    },
    async saveColumnLayout(value, widthMode) {
      if (!validColumns(value) || (widthMode !== undefined && !['full', 'limited'].includes(widthMode))) return false;
      const columns = [...new Set(value)];
      await commit(async () => {
        const next = { collapsedColumns: columns, revision: (columnLayout?.revision || 0) + 1 };
        const width = widthMode ?? columnLayout?.widthMode;
        if (width !== undefined) next.widthMode = width;
        await mkdir(dirname(stateFile), { recursive: true, mode: 0o700 });
        const tmp = `${layoutFile}.${process.pid}.tmp`;
        await writeFile(tmp, JSON.stringify(next), { mode: 0o600 });
        await rename(tmp, layoutFile);
        columnLayout = next;
      });
      emit();
      return true;
    },
    async saveAutoResolve(value) {
      if (!validAutoResolve(value)) return false;
      const next = { enabled: value.enabled, delaySeconds: value.delaySeconds, shortTaskSeconds: value.shortTaskSeconds ?? autoResolve.shortTaskSeconds, maxUserMessages: value.maxUserMessages ?? autoResolve.maxUserMessages, resolvePulls: value.resolvePulls ?? autoResolve.resolvePulls };
      await commit(async current => {
        await mkdir(dirname(stateFile), { recursive: true, mode: 0o700 });
        const tmp = `${settingsFile}.${process.pid}.tmp`;
        await writeFile(tmp, JSON.stringify({ autoResolve: next }), { mode: 0o600 });
        await rename(tmp, settingsFile);
        autoResolve = next;
        for (const [id, task] of current) {
          if (task.autoResolve?.state === 'pending' && (!taskAutoResolveEnabled(task, next) ||
              (!next.resolvePulls && ['merged', 'closed'].includes(task.pullState)) ||
              (['merge', 'close'].includes(task.autoResolve.reason) ? !next.resolvePulls : (!Number.isSafeInteger(task.userMessageCount) || task.userMessageCount > next.maxUserMessages)))) {
            current.set(id, { ...task, reopened: ['merge', 'close'].includes(task.autoResolve.reason) || task.reopened, autoResolve: { ...task.autoResolve, state: 'cancelled' } });
          }
        }
      });
      emit();
      return true;
    },
    snapshot() {
      return {
        serverNow: Date.now(), historySince: historySince(), hasMore: todayFirst && loadedDays < 365, loadedDays,
        lastSync, refreshing: localRuns.size > 0, githubRefreshing: Boolean(githubRefreshing), sources,
        columnLayout: columnLayout ? { ...columnLayout, collapsedColumns: [...columnLayout.collapsedColumns] } : null,
        instances: instances.publicList(), autoResolve: { ...autoResolve },
        tasks: [...tasks.values()].filter(task => instances.get(task.instanceId)?.enabled && (task.later || task.updatedAt >= historySince()))
          .map(({ repo, revision, pull, threadId, reply: _reply, ...task }) => ({
          openUrl: instances.link(task.instanceId, threadId),
          ...task, resolvePulls: autoResolve.resolvePulls, title: task.customTitle || task.title, repository: repo ? `${repo.owner}/${repo.name}` : null,
          autoResolveOverride: typeof task.autoResolveOverride === 'boolean' ? task.autoResolveOverride : null,
          autoResolveEnabled: taskAutoResolveEnabled(task, autoResolve),
          titlePending: !task.customTitle && Boolean(task.titlePending),
          repositoryUrl: repo ? `https://${repo.host}/${repo.owner}/${repo.name}` : null,
          pull: pull ? { url: pullUrl(pull), number: pull.number, repository: `${pull.owner}/${pull.name}` } : null,
          pullSuggestions: (task.pullSuggestions || []).map(pull => ({ url: pullUrl(pull), number: pull.number,
            repository: `${pull.owner}/${pull.name}` })),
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
        return { title: task.customTitle || task.title, project: task.project, instance: instance.name,
          openUrl: instances.link(instance.id, task.threadId), ...conversation };
      } finally {
        store.close();
      }
    },
    async setNote(id, note) {
      if (typeof note !== 'string' || note.length > 4000 || !tasks.has(id)) return false;
      await commit(current => {
        const task = current.get(id);
        current.set(id, { ...task, note: note.trim() });
      });
      return true;
    },
    async rename(id, title) {
      if (typeof title !== 'string' || !title.trim() || title.length > 240) return false;
      if (!instances.get(tasks.get(id)?.instanceId)?.enabled) return false;
      await commit(current => {
        const task = current.get(id);
        current.set(id, { ...task, customTitle: title.trim() });
      });
      return true;
    },
    async markDone(id, done) {
      if (!instances.get(tasks.get(id)?.instanceId)?.enabled) return false;
      await commit(current => {
        const task = current.get(id);
        current.set(id, { ...task, manualDone: done, reopened: !done, later: false,
          autoResolve: ['pending', 'resolved'].includes(task.autoResolve?.state)
            ? { ...task.autoResolve, state: 'cancelled' } : task.autoResolve, revision: (task.revision || 0) + 1 });
      });
      return true;
    },
    async markLater(id, later) {
      if (typeof later !== 'boolean' || !instances.get(tasks.get(id)?.instanceId)?.enabled) return false;
      await commit(current => {
        const task = current.get(id);
        current.set(id, { ...task, later, manualDone: false, reopened: true,
          autoResolve: ['pending', 'resolved'].includes(task.autoResolve?.state)
            ? { ...task.autoResolve, state: 'cancelled' } : task.autoResolve,
          revision: (task.revision || 0) + 1 });
      });
      return true;
    },
    async setTaskAutoResolve(id, enabled) {
      if ((enabled !== null && typeof enabled !== 'boolean') || !instances.get(tasks.get(id)?.instanceId)?.enabled) return false;
      await commit(current => {
        const task = current.get(id);
        const next = { ...task, autoResolveOverride: enabled, revision: (task.revision || 0) + 1 };
        if (!taskAutoResolveEnabled(next, autoResolve) && task.autoResolve?.state === 'pending') {
          next.autoResolve = { ...task.autoResolve, state: 'cancelled' };
          if (['merge', 'close'].includes(task.autoResolve.reason)) next.reopened = true;
        }
        current.set(id, next);
      });
      return true;
    },
    async cancelAutoResolve(id, turnId) {
      if (!instances.get(tasks.get(id)?.instanceId)?.enabled) return false;
      let cancelled = false;
      await commit(current => {
        const task = current.get(id);
        if (task.autoResolve?.turnId !== turnId || !['pending', 'resolved'].includes(task.autoResolve.state)) return;
        current.set(id, { ...task, autoResolve: { ...task.autoResolve, state: 'cancelled' },
          reopened: true, revision: (task.revision || 0) + 1 });
        cancelled = true;
      });
      return cancelled;
    },
    async link(id, pull) {
      // Validate before replacing a confirmed association.
      if (!instances.get(tasks.get(id)?.instanceId)?.enabled) return false;
      const result = pull && await readPull(pull);
      await commit(current => {
        const task = current.get(id);
        const linked = {
          ...task, pull, revision: (task.revision || 0) + 1,
          linkSource: pull ? 'manual' : null, match: null, githubError: false,
          pullState: result?.merged_at ? 'merged' : result?.state || null,
          mergedAt: result?.merged_at || null, pullTitle: result?.title || null,
        };
        reconcileClosedPull(linked, task, Date.now(), autoResolve);
        current.set(id, linked);
      });
      nextDiscovery.delete(id);
      if (!pull) {
        await Promise.all([...localRuns.values()].map(run => run.promise));
        void refresh();
      }
      return true;
    },
  };
}
