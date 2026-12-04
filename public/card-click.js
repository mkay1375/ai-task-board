const storageKey = 'ai-board-card-click';
const normalize = value => value === 'details' ? 'details' : 'codex';

export function createCardClickPreference(getStorage = () => localStorage) {
  let value = 'codex';
  try { value = normalize(getStorage().getItem(storageKey)); } catch {}
  return {
    get value() { return value; },
    save(next) {
      next = normalize(next);
      getStorage().setItem(storageKey, next);
      value = next;
    },
  };
}

export function taskClickActions(entry, preference) {
  const linked = entry.kind === 'chat' && Boolean(entry.task.openUrl);
  const primary = linked ? normalize(preference) : 'details';
  return { primary, alternate: linked ? primary === 'codex' ? 'details' : 'codex' : null };
}
