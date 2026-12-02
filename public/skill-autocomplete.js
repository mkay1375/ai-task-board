const mentionStart = /(?:^|[^\p{L}\p{N}_$])\$([\p{L}\p{N}_:-]*)$/u;
const mentionEnd = /^[\p{L}\p{N}_:-]*/u;
const mentions = /(?:^|[^\p{L}\p{N}_$])\$([\p{L}\p{N}_:-]+)/gu;

export function setupSkillAutocomplete(prompt, menu, options, status, loadSkills) {
  const selected = new Map();
  let context = {};
  let matches = [];
  let active = 0;

  function token() {
    if (prompt.selectionStart !== prompt.selectionEnd) return null;
    const caret = prompt.selectionStart;
    const match = mentionStart.exec(prompt.value.slice(0, caret));
    return match && {
      query: match[1].toLowerCase(),
      start: caret - match[1].length - 1,
      end: caret + mentionEnd.exec(prompt.value.slice(caret))[0].length,
    };
  }

  function close() {
    menu.hidden = true;
    prompt.removeAttribute('aria-activedescendant');
  }

  function pick(skill) {
    const current = token();
    if (!current) return;
    const suffix = prompt.value.slice(current.end);
    const space = !suffix || /^[\p{L}\p{N}_$]/u.test(suffix) ? ' ' : '';
    const replacement = `$${skill.name}${space}`;
    if (prompt.value.length - (current.end - current.start) + replacement.length > prompt.maxLength) return;
    prompt.setRangeText(replacement, current.start, current.end, 'end');
    selected.set(skill.name, skill.path);
    close();
    prompt.focus();
  }

  function highlight(index, scroll = false) {
    active = index;
    [...options.children].forEach((option, i) => option.setAttribute('aria-selected', String(i === index)));
    const option = options.children[index];
    prompt.setAttribute('aria-activedescendant', option.id);
    if (scroll) option.scrollIntoView({ block: 'nearest' });
  }

  function render() {
    const current = token();
    if (document.activeElement !== prompt || !current) {
      close();
      return;
    }
    const { instanceId, cwd, skills, error } = context;
    matches = (skills || []).filter(skill => skill.name.toLowerCase().includes(current.query))
      .sort((a, b) => Number(b.name.toLowerCase().startsWith(current.query)) -
        Number(a.name.toLowerCase().startsWith(current.query)));
    menu.hidden = false;
    options.replaceChildren(...matches.map((skill, i) => {
      const option = document.createElement('li');
      option.id = `skill-option-${i}`;
      option.setAttribute('role', 'option');
      option.textContent = `$${skill.name}`;
      if (skill.description) {
        const description = document.createElement('small');
        description.textContent = skill.description;
        option.append(description);
      }
      option.addEventListener('mousedown', event => event.preventDefault());
      option.addEventListener('click', () => pick(skill));
      return option;
    }));
    options.hidden = !matches.length;
    status.hidden = Boolean(matches.length);
    if (matches.length) {
      options.scrollTop = 0;
      highlight(0);
    } else {
      prompt.removeAttribute('aria-activedescendant');
      status.textContent = !cwd ? 'Choose a project to see skills.'
        : error || (skills ? 'No matching skills.' : 'Loading skills…');
    }

    if (cwd && !context.request) {
      const owner = context;
      owner.request = loadSkills(instanceId, cwd).then(available => {
        owner.skills = available;
      }, failure => {
        owner.error = failure.message || 'Could not load skills.';
      }).then(() => {
        if (context === owner && !menu.hidden) render();
      });
    }
  }

  prompt.addEventListener('input', event => {
    if (!event.isComposing) render();
  });
  prompt.addEventListener('compositionend', render);
  prompt.addEventListener('click', render);
  prompt.addEventListener('blur', close);
  prompt.addEventListener('keyup', event => {
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) render();
  });
  prompt.addEventListener('keydown', event => {
    if (menu.hidden || event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    } else if (matches.length && ['Enter', 'ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault();
      if (event.key === 'Enter') pick(matches[active]);
      else highlight((active + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length, true);
    }
  });

  return {
    setContext(instanceId, cwd) {
      context = { instanceId, cwd };
      selected.clear();
      close();
    },
    paths() {
      const names = new Set([...prompt.value.matchAll(mentions)].map(match => match[1]));
      return [...selected].filter(([name]) => names.has(name)).map(([, path]) => path);
    },
  };
}
