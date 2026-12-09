import { preferenceStorage } from './preferences.js';
export function setupSidebarResize(app, rail, handle, viewport = window, getStorage = () => preferenceStorage) {
  const style = app.ownerDocument?.documentElement.style || app.style;
  const key = 'ai-board-sidebar-width';
  const min = 220;
  const max = () => Math.min(480, Math.floor(viewport.innerWidth * 0.4));
  const width = () => Math.round(rail.getBoundingClientRect().width);
  const enabled = () => viewport.innerWidth > 760 && !app.classList.contains('sidebar-collapsed');
  let drag;
  function announce() {
    handle.setAttribute('aria-valuemin', min);
    handle.setAttribute('aria-valuemax', max());
    handle.setAttribute('aria-valuenow', width());
  }
  function apply(value) {
    style.setProperty('--sidebar-width', `${Math.max(min, Math.min(max(), value))}px`);
    announce();
  }
  function save() {
    try { getStorage().setItem(key, String(width())); } catch {}
  }
  try {
    const saved = Number(getStorage().getItem(key));
    if (Number.isFinite(saved) && saved >= min && saved <= 480) {
      style.setProperty('--sidebar-width', `${saved}px`);
    }
  } catch {}
  announce();
  viewport.addEventListener('resize', announce);
  handle.addEventListener('focus', announce);
  handle.addEventListener('pointerdown', event => {
    if (!enabled() || event.button !== 0 || drag) return;
    event.preventDefault();
    drag = { id: event.pointerId, x: event.clientX, width: width(), previous: style.getPropertyValue('--sidebar-width') };
    handle.setPointerCapture(event.pointerId);
    app.classList.add('sidebar-resizing');
  });
  handle.addEventListener('pointermove', event => {
    if (drag?.id === event.pointerId) apply(drag.width + event.clientX - drag.x);
  });
  function finish(event) {
    if (drag?.id !== event.pointerId) return;
    const previous = drag.previous;
    drag = undefined;
    app.classList.remove('sidebar-resizing');
    if (event.type === 'pointercancel') {
      if (previous) style.setProperty('--sidebar-width', previous);
      else style.removeProperty('--sidebar-width');
      announce();
    } else save();
    if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId);
  }
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) handle.addEventListener(type, finish);
  handle.addEventListener('keydown', event => {
    if (!enabled() || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    apply(event.key === 'Home' ? min : event.key === 'End' ? max() : width() + (event.key === 'ArrowRight' ? 10 : -10));
    save();
  });
  handle.addEventListener('dblclick', () => {
    if (!enabled()) return;
    style.removeProperty('--sidebar-width');
    try { getStorage().removeItem(key); } catch {}
    announce();
  });
}
