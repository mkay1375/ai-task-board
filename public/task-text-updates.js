const fields = ['.card-title-row h3', '.task-note'];
const duration = 320;

// Decorative copies live outside cards so they never affect reconciliation,
// event handlers, focus, or the accessible name of the updated controls.
export function createTaskTextUpdates({ document = globalThis.document, reducedMotion } = {}) {
  const active = new Map();
  const viewport = document.defaultView;
  function clear(card) {
    if (!card) {
      for (const current of active.keys()) clear(current);
      return;
    }
    const state = active.get(card);
    if (!state) return;
    active.delete(card);
    clearTimeout(state.timer);
    state.animations.forEach(animation => animation.cancel());
    state.ghosts.forEach(ghost => ghost.remove());
  }
  function update(card, candidate) {
    if (card.innerHTML === candidate.innerHTML) return;
    const visible = !reducedMotion?.matches && !document.hidden && typeof card.animate === 'function'
      && !card.closest('.project-collapsed, .column-collapsed, [hidden]');
    const previous = visible ? fields.flatMap(selector => {
      const field = card.querySelector(selector);
      const next = candidate.querySelector(selector);
      if (!field || !next || field.innerHTML === next.innerHTML) return [];
      if (selector === fields[0] && field.textContent === next.textContent) return [];
      const rect = field.getBoundingClientRect();
      if (!rect.width || !rect.height) return [];
      const style = viewport.getComputedStyle(field);
      const ghost = field.cloneNode(true);
      ghost.classList.add('task-text-ghost');
      ghost.setAttribute('aria-hidden', 'true');
      ghost.inert = true;
      ghost.removeAttribute('id');
      ghost.querySelectorAll('[id]').forEach(node => node.removeAttribute('id'));
      Object.assign(ghost.style, {
        left: `${rect.left + viewport.scrollX}px`, top: `${rect.top + viewport.scrollY}px`,
        width: `${rect.width}px`, height: `${rect.height}px`, display: style.display,
        font: style.font, color: style.color, letterSpacing: style.letterSpacing,
        textAlign: style.textAlign, whiteSpace: style.whiteSpace,
      });
      return [{ selector, rect, ghost }];
    }) : [];
    clear(card);
    card.replaceChildren(...candidate.childNodes);
    if (!previous.length) return;
    const state = { animations: [], ghosts: [], timer: undefined };
    active.set(card, state);
    try {
      for (const { selector, rect, ghost } of previous) {
        const field = card.querySelector(selector);
        const next = field.getBoundingClientRect();
        if (!next.width || !next.height) continue;
        state.ghosts.push(ghost);
        document.body.append(ghost);
        state.animations.push(
          ghost.animate([
            { opacity: 1, transform: 'none' },
            { opacity: 0, transform: 'translateY(-4px)' },
          ], { duration: 180, easing: 'ease-out', fill: 'forwards' }),
          field.animate([
            { opacity: 0, transform: 'translateY(5px)', height: `${rect.height}px`, overflow: 'hidden' },
            { opacity: 1, transform: 'none', height: `${next.height}px`, overflow: 'hidden' },
          ], { duration, easing: 'cubic-bezier(.2,.7,.2,1)' }),
        );
      }
      let pending = state.animations.length;
      for (const animation of state.animations) animation.onfinish = () => {
        if (!--pending && active.get(card) === state) clear(card);
      };
      // Also release copies if a target is detached or the browser suspends playback.
      state.timer = setTimeout(() => { if (active.get(card) === state) clear(card); }, duration + 80);
    } catch {
      clear(card);
    }
  }
  viewport.addEventListener('resize', () => clear());
  document.addEventListener('scroll', () => clear(), true);
  document.addEventListener('visibilitychange', () => { if (document.hidden) clear(); });
  return { update, clear };
}
