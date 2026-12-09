let active = null;
export function cancelTaskEdit() { if (active?.pending) return false; active?.cancel(); return true; }
export const isTaskEditing = () => Boolean(active);

export function editTaskField({ entry, field, target, request, apply, refresh, trigger }) {
  if (active) {
    if (field === 'note' && active.field === field && trigger && active.trigger === trigger && !active.pending) active.cancel();
    else active.input.focus();
    return;
  }
  const original = target;
  const style = getComputedStyle(target);
  const form = document.createElement('form');
  form.className = `task-inline-editor ${field === 'title' ? 'task-title-editor' : ''}`;
  const input = document.createElement('textarea');
  input.value = entry.task[field] || '';
  input.maxLength = field === 'title' ? 240 : 4000;
  input.rows = field === 'title' ? 1 : 3;
  input.setAttribute('aria-label', field === 'title' ? 'Task title' : 'Task note');
  for (const property of ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'color']) input.style[property] = style[property];
  const actions = document.createElement('div');
  actions.className = 'task-editor-actions';
  const button = (label, icon, type) => {
    const node = document.createElement('button');
    node.type = type; node.className = 'icon-btn'; node.title = label; node.setAttribute('aria-label', label);
    node.innerHTML = `<svg class="icon" aria-hidden="true"><use href="#i-${icon}"/></svg>`;
    return node;
  };
  const save = button(field === 'title' ? 'Save title' : 'Save note', 'check', 'submit');
  const cancel = button('Cancel editing', 'close', 'button');
  const error = document.createElement('p');
  error.className = 'task-editor-error'; error.setAttribute('role', 'alert'); error.hidden = true;
  actions.append(save, cancel); form.append(input, actions, error);
  const inDetail = Boolean(target.closest('.drawer'));
  const focusControl = () => {
    const host = inDetail ? document.querySelector('#detail-body') : [...document.querySelectorAll('.task-card')].find(card => card.dataset.highlightKey === `${entry.kind}:${entry.task.id}`);
    const control = !inDetail && host?.querySelector('.card-more-trigger');
    (control || host?.querySelector(field === 'title' ? '[data-rename], #detail-rename' : '[data-note], .task-note'))?.focus({ preventScroll: true });
  };
  target.replaceWith(form);
  const state = { input, field, trigger, pending: false }; active = state;
  const finish = () => { active = null; form.replaceWith(original); refresh(); focusControl(); };
  state.cancel = finish;
  cancel.addEventListener('click', finish);
  const grow = () => { if (field === 'title') { input.style.height = 'auto'; input.style.height = `${input.scrollHeight + 2}px`; } };
  input.addEventListener('input', grow);
  input.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (!state.pending) finish(); }
    if (event.key === 'Enter' && (field === 'title' || event.ctrlKey || event.metaKey)) { event.preventDefault(); form.requestSubmit(); }
  });
  form.addEventListener('submit', async event => {
    event.preventDefault(); if (state.pending) return;
    const value = input.value.trim();
    if (field === 'title' && !value) { error.textContent = 'Enter a task title.'; error.hidden = false; input.focus(); return; }
    state.pending = true; save.disabled = cancel.disabled = input.disabled = true; error.hidden = true;
    form.setAttribute('aria-busy', 'true');
    try {
      const data = await request(`/api/${entry.kind === 'todo' ? 'todos' : 'tasks'}/${encodeURIComponent(entry.task.id)}/${field === 'title' ? 'rename' : 'note'}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ [field]: value }) });
      active = null; apply(data); refresh(); focusControl();
    } catch (failure) { error.textContent = failure.message; error.hidden = false; }
    finally { state.pending = false; save.disabled = cancel.disabled = input.disabled = false; form.removeAttribute('aria-busy'); if (active === state) input.focus(); }
  });
  grow(); input.focus(); if (field === 'title') input.select();
}
