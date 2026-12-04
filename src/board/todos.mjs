import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { writeJson } from '../connector/bridge.mjs';

export async function loadTodos(file, instances, host, onSent, onChange = () => {}) {
  let records = new Map();
  let writes = Promise.resolve();
  try {
    const saved = JSON.parse(await readFile(file, 'utf8'));
    records = new Map(saved.map(todo => [todo.id, todo]));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  function update(change) {
    const operation = writes.then(async () => {
      const next = new Map(records);
      const result = change(next);
      await writeJson(file, [...next.values()]);
      records = next;
      onChange();
      return result;
    });
    writes = operation.catch(() => {});
    return operation;
  }
  if ([...records.values()].some(todo => todo.status === 'sending')) {
    await update(next => {
      for (const todo of next.values()) {
        if (todo.status === 'sending') {
          next.set(todo.id, { ...todo, status: 'uncertain', error: 'The board restarted during dispatch. Check Codex before retrying.' });
        }
      }
    });
  }

  async function dispatch(todo) {
    try {
      const { note, ...dispatchTask } = todo;
      const result = await host('send', { ...dispatchTask, taskId: todo.id });
      await update(next => next.set(todo.id, { ...next.get(todo.id), threadId: result.threadId,
        status: result.uncertain ? 'uncertain' : 'sent' }));
      onSent();
    } catch (error) {
      const status = /did not respond/i.test(error.message) ? 'uncertain' : 'draft';
      await update(next => next.set(todo.id, { ...next.get(todo.id), status, error: error.message }));
    }
  }

  return {
    get(id) {
      const todo = records.get(id);
      return todo ? { ...todo, skills: [...(todo.skills || [])] } : null;
    },
    list() {
      return [...records.values()].map(({ prompt, skills, ...todo }) => todo);
    },
    async create(value) {
      const { title, prompt, cwd, instanceId, skills, model, reasoningEffort } = value || {};
      if ((title != null && (typeof title !== 'string' || title.length > 240)) ||
          typeof prompt !== 'string' || !prompt.trim() || prompt.length > 32000 ||
          typeof cwd !== 'string' || cwd.length > 4096 || !isAbsolute(cwd) ||
          !instances.get(instanceId)?.enabled || !Array.isArray(skills) || skills.length > 50 ||
          skills.some(path => typeof path !== 'string' || path.length > 4096 || !isAbsolute(path)) ||
          (model != null && (typeof model !== 'string' || !model.trim() || model.length > 200)) ||
          (reasoningEffort != null && (!model || typeof reasoningEffort !== 'string' || !reasoningEffort.trim() || reasoningEffort.length > 100))) return null;
      let generatedTitle = title?.trim();
      if (!generatedTitle) {
        try {
          generatedTitle = await host('title', { instanceId, prompt });
        } catch {
          throw Object.assign(new Error('Could not generate a title. Try again or enter a title.'), { status: 502 });
        }
        if (typeof generatedTitle !== 'string' || !generatedTitle.trim()) {
          throw Object.assign(new Error('Could not generate a title. Try again or enter a title.'), { status: 502 });
        }
      }
      const todo = { id: randomUUID(), title: generatedTitle.trim().slice(0, 240), prompt, cwd, instanceId, skills: [...new Set(skills)], status: 'draft' };
      if (model) todo.model = model;
      if (reasoningEffort) todo.reasoningEffort = reasoningEffort;
      await update(next => next.set(todo.id, todo));
      return todo.id;
    },
    async setNote(id, note) {
      if (typeof note !== 'string' || note.length > 4000) return false;
      return update(next => {
        const todo = next.get(id);
        if (!todo) return false;
        next.set(id, { ...todo, note: note.trim() });
        return true;
      });
    },
    async rename(id, title) {
      if (typeof title !== 'string' || !title.trim() || title.length > 240) return false;
      return update(next => {
        const todo = next.get(id);
        if (!todo || !['draft', 'uncertain'].includes(todo.status)) return false;
        next.set(id, { ...todo, title: title.trim() });
        return true;
      });
    },
    async send(id) {
      const todo = await update(next => {
        const current = next.get(id);
        if (!current || !['draft', 'uncertain'].includes(current.status) ||
            !instances.get(current.instanceId)?.enabled) return null;
        const sending = { ...current, status: 'sending', error: null };
        next.set(id, sending);
        return sending;
      });
      if (!todo) return false;
      void dispatch(todo).catch(error => console.error('Todo dispatch:', error.message));
      return true;
    },
    async remove(id) {
      return update(next => next.get(id)?.status !== 'sending' && next.delete(id));
    },
  };
}
