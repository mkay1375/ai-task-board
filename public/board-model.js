const acronyms = new Set(['ai', 'api', 'ui', 'ux', 'dns', 'sql', 'css', 'html', 'http', 'https', 'url', 'pr', 'sdk', 'cli', 'ci', 'cd', 'id', 'ip']);

export function projectName(value = '') {
  return String(value).replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1 $2').split(/[\s_\p{Pd}]+/u).filter(Boolean)
    .map(word => acronyms.has(word.toLowerCase()) ? word.toUpperCase()
      : word[0].toLocaleUpperCase() + word.slice(1).toLocaleLowerCase()).join(' ');
}

export const isDone = task => Boolean(task.manualDone || (task.pullState === 'merged' && !task.reopened));
export const projectKey = task => task.repository || task.projectFolder || task.cwd || task.project || 'Codex';
export const projectLabel = task => projectName(task.project || (task.projectFolder || task.cwd || '').split('/').filter(Boolean).at(-1) || 'Codex');

export function taskStatus(task) {
  if (task.manualDone) return { kind: 'complete', label: 'Marked resolved', icon: 'check' };
  if (task.pullState === 'merged' && !task.reopened) return { kind: 'complete', label: 'PR merged', icon: 'check' };
  if (/in progress|Codex running/.test(task.codexStatus || '')) return { kind: 'progress', label: 'Codex running', icon: 'clock' };
  if (/Waiting for (approval|input)/.test(task.codexStatus || '')) return { kind: 'warning', label: task.codexStatus, icon: 'clock', attention: true };
  let warning = task.githubError ? 'GitHub check failed'
    : task.pullState === 'closed' ? 'PR closed without merging'
    : task.match || (/failed|interrupted|error/.test(task.codexStatus || '') && task.codexStatus);
  if (warning) return { kind: 'warning', label: warning, icon: 'attention', attention: true };
  if (task.pullState === 'open') return { kind: 'open', label: 'PR open', icon: 'pr' };
  if (task.codexStatus === 'Last turn completed') return { kind: 'complete', label: 'Turn completed', icon: 'check' };
  return { kind: 'unknown', label: task.codexStatus || 'Activity unavailable', icon: 'clock' };
}

export function todoStatus(todo) {
  return { kind: todo.error || todo.status === 'uncertain' ? 'warning' : todo.status === 'sending' ? 'progress' : 'unknown',
    label: todo.error || ({ draft: 'Ready when you are', sending: 'Sending…', sent: 'Sent to Codex',
      uncertain: 'Check the chat before retrying.' })[todo.status] || todo.status,
    icon: todo.error || todo.status === 'uncertain' ? 'attention' : 'clock',
    attention: Boolean(todo.error || todo.status === 'uncertain') };
}

export function boardEntries(board) {
  const repositories = new Map((board.tasks || []).filter(task => task.repository && task.projectFolder)
    .map(task => [task.projectFolder, task.repository]));
  // Newly dispatched chats may sync before their Git metadata. Keep their project
  // alongside existing chats and Todos from that same folder during discovery.
  const withProject = task => ({ ...task, repository: task.repository || repositories.get(task.projectFolder || task.cwd) });
  return [...(board.todos || []).map((task, index) => ({ task: withProject(task), kind: 'todo', lane: 'todo', status: todoStatus(task), order: index })),
    ...(board.tasks || []).map(task => ({ task: withProject(task), kind: 'chat', lane: isDone(task) ? 'resolved' : 'open', status: taskStatus(task) }))];
}

export function filterEntries(entries, { project = '', instance = '', today = true, search = '', attention = false } = {}, now = new Date()) {
  const day = date => new Date(date).toDateString();
  const query = search.trim().toLocaleLowerCase();
  return entries.filter(({ task, kind, status }) => (!project || projectKey(task) === project)
    && (!instance || task.instanceId === instance)
    && (!attention || status.attention)
    // Saved Todos have no activity timestamp and remain available on every day.
    && (!today || kind === 'todo' || (Number.isFinite(task.updatedAt ?? task.createdAt)
      && day((task.updatedAt ?? task.createdAt) * 1000) === day(now)))
    && (!query || [task.title, task.branch, task.project, projectLabel(task), task.projectFolder, task.cwd, status.label]
      .filter(Boolean).join(' ').toLocaleLowerCase().includes(query)))
    .sort((a, b) => a.kind === 'todo' && b.kind === 'todo' ? b.order - a.order
      : (b.task.createdAt ?? b.task.updatedAt ?? 0) - (a.task.createdAt ?? a.task.updatedAt ?? 0));
}

export function groupProjects(entries) {
  const groups = new Map();
  for (const entry of entries) {
    const key = projectKey(entry.task);
    if (!groups.has(key)) groups.set(key, { key, name: projectLabel(entry.task), entries: [] });
    groups.get(key).entries.push(entry);
  }
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }) || a.key.localeCompare(b.key));
}
