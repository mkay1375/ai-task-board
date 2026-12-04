export function filterProjects(projects, query, instanceId = '') {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return projects.filter(project => (!instanceId || project.instanceId === instanceId)
    && terms.every(term => `${project.name} ${project.path} ${project.instanceName}`.toLocaleLowerCase().includes(term)));
}

export function setupProjectFinder({ getInstances, request, bindOpen, onOpen = () => {} }) {
  const $ = id => document.getElementById(id);
  const dialog = $('project-finder');
  const query = $('project-query');
  const scope = $('project-instance');
  const results = $('project-results');
  const status = $('project-status');
  const cache = new Map();
  let projects = [];
  let sequence = 0;
  let selected = 0;

  function select(index) {
    const links = [...results.querySelectorAll('a')];
    selected = links.length ? (index + links.length) % links.length : 0;
    links.forEach((link, i) => {
      link.classList.toggle('selected', i === selected);
      link.setAttribute('aria-selected', String(i === selected));
    });
    if (links[selected]) {
      query.setAttribute('aria-activedescendant', links[selected].id);
      links[selected].scrollIntoView({ block: 'nearest' });
    } else query.removeAttribute('aria-activedescendant');
  }

  function render() {
    const found = filterProjects(projects, query.value, scope.value);
    results.replaceChildren();
    $('project-count').textContent = `${found.length} ${found.length === 1 ? 'project' : 'projects'}`;
    for (const [index, project] of found.entries()) {
      const link = document.createElement('a');
      link.id = `saved-project-${index}`;
      link.className = 'saved-project';
      link.setAttribute('role', 'option');
      link.setAttribute('aria-selected', String(index === 0));
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-folder"/></svg><span class="saved-project-text"><strong></strong><small></small></span><span class="saved-project-instance"></span><svg class="icon" aria-hidden="true"><use href="#i-open"/></svg>';
      link.querySelector('strong').textContent = project.name;
      link.querySelector('small').textContent = project.path;
      link.querySelector('.saved-project-instance').textContent = project.instanceName;
      link.title = `New conversation in ${project.name} · ${project.instanceName} · ${project.path}`;
      bindOpen(link, project.projectOpenUrl, message => { status.textContent = message; });
      results.append(link);
    }
    if (!found.length) {
      const empty = document.createElement('p');
      empty.className = 'project-finder-empty';
      empty.textContent = projects.length ? 'No matching projects. Try another name, folder, or instance.'
        : 'No saved projects available. Add a project in Codex, then refresh.';
      results.append(empty);
    }
    select(0);
  }

  async function load(force = false) {
    const run = ++sequence;
    const instances = getInstances().filter(instance => instance.enabled);
    const previousScope = scope.value;
    scope.replaceChildren(new Option('All instances', ''), ...instances.map(instance => new Option(instance.name, instance.id)));
    scope.value = instances.some(instance => instance.id === previousScope) ? previousScope : '';
    projects = instances.flatMap(instance => cache.get(instance.id)?.projects || []);
    render();
    status.textContent = instances.length ? 'Loading saved projects…' : 'Enable a Codex instance in Board settings to find its projects.';
    const settled = await Promise.allSettled(instances.map(async instance => {
      let entry = cache.get(instance.id);
      if (force || !entry || Date.now() - entry.time > 60000) {
        const catalog = await request(`/api/projects?instanceId=${encodeURIComponent(instance.id)}`);
        const seen = new Set();
        const values = catalog.filter(project => {
          if (!project.projectOpenUrl || seen.has(project.path)) return false;
          seen.add(project.path);
          return true;
        }).map(project => ({ ...project, instanceId: instance.id, instanceName: instance.name }));
        entry = { projects: values, time: Date.now() };
        if (run === sequence) cache.set(instance.id, entry);
      }
      return entry.projects;
    }));
    if (run !== sequence || !dialog.open) return;
    projects = settled.flatMap((result, index) => result.status === 'fulfilled' ? result.value : cache.get(instances[index].id)?.projects || [])
      .sort((a, b) => a.name.localeCompare(b.name) || a.instanceName.localeCompare(b.instanceName) || a.path.localeCompare(b.path));
    const failed = settled.flatMap((result, index) => result.status === 'rejected' ? [instances[index].name] : []);
    status.textContent = failed.length ? `Could not refresh ${failed.join(', ')}. Showing available projects. Try Refresh.`
      : instances.length ? 'Click a project to start a new conversation in Codex.' : 'Enable a Codex instance in Board settings to find its projects.';
    render();
  }

  function open() {
    if (document.querySelector('dialog[open]')) return;
    onOpen();
    query.value = '';
    scope.value = '';
    dialog.showModal();
    query.focus();
    void load();
  }
  $('go-to-project').addEventListener('click', open);
  $('close-project-finder').addEventListener('click', () => dialog.close());
  $('refresh-projects').addEventListener('click', () => { void load(true); });
  query.addEventListener('input', render);
  scope.addEventListener('change', render);
  dialog.addEventListener('close', () => { sequence += 1; });
  query.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      select(selected + (event.key === 'ArrowDown' ? 1 : -1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      results.querySelectorAll('a')[selected]?.click();
    }
  });
  document.addEventListener('keydown', event => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      if (dialog.open) dialog.close(); else open();
    }
  });
}
