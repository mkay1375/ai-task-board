// Preserve native details semantics while keeping content visible through its exit.
export function setupSettingsSections(root) {
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const sections = [];
  for (const section of root.querySelectorAll('.settings-sections>details')) {
    const summary = section.querySelector('summary');
    const content = section.querySelector('.settings-section-body');
    const reveal = document.createElement('div');
    reveal.className = 'settings-section-reveal';
    reveal.id = section.id + '-content';
    content.before(reveal);
    reveal.append(content);
    summary.setAttribute('aria-controls', reveal.id);
    let animation = null;
    let expanded = section.open;

    function settle() {
      animation?.cancel();
      animation = null;
      section.open = expanded;
      reveal.style.removeProperty('overflow');
      reveal.style.removeProperty('height');
      reveal.inert = false;
    }

    function setExpanded(next, immediate = false) {
      const height = section.open ? reveal.getBoundingClientRect().height : 0;
      const opacity = section.open ? getComputedStyle(reveal).opacity : '0';
      expanded = next;
      section.dataset.expanded = String(next);
      summary.setAttribute('aria-expanded', String(next));
      reveal.inert = !next;
      if (!next && reveal.contains(document.activeElement)) summary.focus({ preventScroll: true });
      if (reducedMotion.matches || immediate || !reveal.animate) {
        settle();
        return;
      }
      // Keep details open through its exit so the native hide does not cut it off.
      animation?.cancel();
      section.open = true;
      const targetHeight = next ? content.getBoundingClientRect().height : 0;
      reveal.style.overflow = 'hidden';
      animation = reveal.animate([
        { height: height + 'px', opacity },
        { height: targetHeight + 'px', opacity: next ? 1 : 0 }
      ], {
        duration: next ? 260 : 200,
        easing: 'cubic-bezier(.22,1,.36,1)',
        fill: 'both'
      });
      animation.onfinish = settle;
    }

    section.addEventListener('toggle', () => {
      if (!animation && section.open !== expanded) setExpanded(section.open, true);
    });
    summary.addEventListener('click', event => {
      event.preventDefault();
      setExpanded(!expanded);
    });
    // Content can grow while opening, for example when an instance is added.
    new ResizeObserver(() => {
      if (expanded && animation) setExpanded(true);
    }).observe(content);
    sections.push({ section, setExpanded, settle });
    setExpanded(expanded, true);
  }

  reducedMotion.addEventListener('change', () => {
    if (reducedMotion.matches) sections.forEach(section => section.settle());
  });
  return {
    open(section) {
      sections.find(item => item.section === section)?.setExpanded(true, true);
    },
    settle() {
      sections.forEach(item => item.settle());
    }
  };
}
