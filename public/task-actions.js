import { preferenceStorage } from './preferences.js';
const svgNamespace = 'http://www.w3.org/2000/svg';
const pendingControls = new WeakMap();
const pendingStatuses = new WeakMap();
const pendingFocus = new WeakMap();

export function blockPendingTaskAction(event) {
  if (event.type === 'keydown' && !['Enter', ' '].includes(event.key)) return;
  if (!event.target.closest('[data-task-pending]')) return;
  event.preventDefault();
  event.stopImmediatePropagation();
}

// Remember the actual control nodes: reconciliation can move them into a retained
// card, and an editor on another task can temporarily defer a full board render.
export function renderTaskPending(root, pending, now = Date.now()) {
  if (!pending && !root.hasAttribute('data-task-pending')) return;
  if (pending) {
    root.setAttribute('data-task-pending', pending.lane);
    root.setAttribute('aria-busy', 'true');
    for (const menu of root.querySelectorAll('[popover]')) if (menu.matches(':popover-open')) menu.hidePopover();
    if (root.contains(root.ownerDocument.activeElement) && !pendingFocus.has(root)) {
      pendingFocus.set(root, root.getAttribute('tabindex'));
      root.tabIndex = -1;
      root.focus({ preventScroll: true });
    }
  } else {
    root.removeAttribute('data-task-pending');
    root.removeAttribute('aria-busy');
    if (pendingFocus.has(root)) {
      const tabIndex = pendingFocus.get(root);
      if (tabIndex === null) root.removeAttribute('tabindex');
      else root.setAttribute('tabindex', tabIndex);
      pendingFocus.delete(root);
    }
  }
  for (const control of root.querySelectorAll('button, input, textarea, select, a, [role="button"], [tabindex]')) {
    const native = control.matches('button, input, textarea, select');
    if (pending) {
      if (!pendingControls.has(control)) pendingControls.set(control, {
        disabled: control.disabled,
        attributes: ['href', 'tabindex', 'aria-disabled'].map(name => [name, control.getAttribute(name)]),
      });
      if (!native) {
        if (control.tagName === 'A') control.removeAttribute('href');
        control.tabIndex = -1;
        control.setAttribute('aria-disabled', 'true');
      } else control.disabled = true;
    } else if (pendingControls.has(control)) {
      const saved = pendingControls.get(control);
      if (native) control.disabled = saved.disabled;
      for (const [name, value] of saved.attributes) {
        if (value === null) control.removeAttribute(name);
        else control.setAttribute(name, value);
      }
      pendingControls.delete(control);
    }
  }
  const status = root.querySelector('.status');
  const slow = pending && now - pending.startedAt >= 6000;
  if (status && pending) {
    if (!pendingStatuses.has(status)) pendingStatuses.set(status, {
      className: status.className, title: status.getAttribute('title'), children: [...status.childNodes],
    });
    const label = pending.lane === 'resolved' ? `${slow ? 'Still resolving' : 'Resolving'}…`
      : slow ? 'Still moving…' : `Moving to ${pending.lane === 'later' ? 'On Hold' : 'Open'}…`;
    if (status.querySelector('.task-pending-label')?.textContent !== label) {
      status.className = 'status task-pending-status';
      status.removeAttribute('title');
      const spinner = root.ownerDocument.createElement('span');
      spinner.className = 'task-pending-spinner';
      spinner.setAttribute('aria-hidden', 'true');
      const caption = root.ownerDocument.createElement('span');
      caption.className = 'task-pending-label';
      caption.textContent = label;
      status.replaceChildren(spinner, caption);
    }
  } else if (status && pendingStatuses.has(status)) {
    const saved = pendingStatuses.get(status);
    status.className = saved.className;
    if (saved.title === null) status.removeAttribute('title');
    else status.setAttribute('title', saved.title);
    status.replaceChildren(...saved.children);
    pendingStatuses.delete(status);
  }
  const decoration = (className, show, text) => {
    let node = root.querySelector(`.${className}`);
    if (show && !node) {
      node = root.ownerDocument.createElement('div');
      node.className = className;
      if (text) node.textContent = text;
      else node.setAttribute('aria-hidden', 'true');
      root.append(node);
    } else if (!show) node?.remove();
  };
  decoration('task-pending-rail', pending && root.matches('.task-card, .list-entry'));
  decoration('task-pending-message', slow && Boolean(status), 'Taking longer than usual. Your task is still here.');
}

export function setTaskAction(element, icon, label, taskTitle) {
  const svg = document.createElementNS(svgNamespace, 'svg');
  const use = document.createElementNS(svgNamespace, 'use');
  svg.setAttribute('aria-hidden', 'true');
  use.setAttribute('href', `#task-icon-${icon}`);
  svg.append(use);
  element.replaceChildren(svg);
  element.title = label;
  element.setAttribute('aria-label', `${label}: ${taskTitle}`);
}

export function initializeTheme(select, { deferred = false, storage = preferenceStorage } = {}) {
  let theme = 'system';
  try { theme = storage.getItem('ai-board-theme') || 'system'; } catch {}
  if (!['system', 'light', 'dark'].includes(theme)) theme = 'system';
  document.documentElement.dataset.theme = theme;
  if (select) {
    select.value = theme;
    if (!deferred) select.addEventListener('change', () => {
      try { controller.save(select.value); } catch {}
    });
  }
  const controller = {
    get value() { return theme; },
    reset() { if (select) select.value = theme; },
    save(value) {
      if (!['system', 'light', 'dark'].includes(value)) value = 'system';
      storage.setItem('ai-board-theme', value);
      theme = value;
      document.documentElement.dataset.theme = theme;
      if (select) select.value = theme;
    },
  };
  return controller;
}
