export function columnTasks(entries, lane) {
  return entries.filter(entry => entry.kind === 'chat' && entry.lane === lane).map(entry => entry.task);
}

// Keep requests bounded and retain successful tasks for partial-failure Undo.
export async function runTaskBatch(tasks, action) {
  const succeeded = [];
  const failed = [];
  for (const task of tasks) {
    try { await action(task); succeeded.push(task); }
    catch (error) { failed.push({ task, error }); }
  }
  return { succeeded, failed };
}
