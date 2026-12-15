import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { post, request } from '../lib/api.ts';
import type { BoardSnapshot, Task } from '../lib/types.ts';
import { Icon } from './icon.tsx';
import { Button } from './ui/button.tsx';

type Project = { name: string; path: string };
type Skill = { name: string; path: string; description: string };
type Model = {
  model: string;
  displayName: string;
  supportedReasoningEfforts?: { reasoningEffort: string }[];
};
interface Props {
  board: BoardSnapshot;
  instance?: string;
  folder?: string | null;
  reload: () => Promise<unknown>;
}

function Composer({
  board,
  instance,
  folder,
  save,
  busy,
}: Props & { save: (body: object) => void; busy: boolean }) {
  const profiles = board.instances.filter((p) => p.enabled);
  const [instanceId, setInstance] = useState(
    profiles.find((p) => p.id === instance)?.id || profiles[0]?.id || '',
  );
  const [cwd, setCwd] = useState(folder || '');
  const [title, setTitle] = useState('');
  const [prompt, setPrompt] = useState('');
  const [model, setModel] = useState('');
  const [effort, setEffort] = useState('');
  const [skills, setSkills] = useState<string[]>([]);
  const profile = profiles.find((p) => p.id === instanceId);
  const options = {
    enabled: Boolean(profile),
    retry: false,
    refetchOnWindowFocus: false,
    gcTime: 0,
  };
  const projects = useQuery({
    ...options,
    queryKey: ['todo-projects', profile],
    queryFn: () =>
      request<Project[]>(
        '/api/projects?instanceId=' + encodeURIComponent(instanceId),
      ),
  });
  const models = useQuery({
    ...options,
    queryKey: ['todo-models', profile],
    queryFn: () =>
      request<Model[]>(
        '/api/models?instanceId=' + encodeURIComponent(instanceId),
      ),
  });
  const available = useQuery({
    ...options,
    enabled: false,
    queryKey: ['todo-skills', profile, cwd],
    queryFn: () => request<Skill[]>('/api/skills', post({ instanceId, cwd })),
  });
  const efforts =
    models.data?.find((m) => m.model === model)?.supportedReasoningEfforts ||
    [];
  const ready = Boolean(
    profile && prompt.trim() && cwd.startsWith('/') && !busy,
  );
  const submit = (send: boolean) =>
    save({
      title,
      prompt,
      instanceId,
      cwd,
      model: model || undefined,
      reasoningEffort: effort || undefined,
      skills,
      send,
    });
  function changeFolder(path: string) {
    setCwd(path);
    setSkills([]);
  }
  return (
    <>
      <div className="dialog-body">
        <div className="form-grid">
          <label className="form-field">
            Codex profile
            <select
              value={instanceId}
              onChange={(e) => {
                setInstance(e.target.value);
                changeFolder('');
                setModel('');
                setEffort('');
              }}
            >
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="form-field">
            Saved project
            <select
              disabled={!projects.data?.length}
              value={projects.data?.some((p) => p.path === cwd) ? cwd : ''}
              onChange={(e) => changeFolder(e.target.value)}
            >
              <option value="">
                {projects.isFetching ? 'Loading…' : 'Custom folder'}
              </option>
              {projects.data?.map((p, i) => (
                <option key={i} value={p.path}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        {!profile && (
          <div role="alert">Enable a Codex profile in Settings.</div>
        )}
        {projects.error && (
          <div role="alert">{projects.error.message} Enter a folder below.</div>
        )}
        <label className="form-field">
          Project folder
          <input
            placeholder="/workspace/demo-project"
            value={cwd}
            maxLength={4096}
            onChange={(e) => changeFolder(e.target.value)}
          />
        </label>
        <label className="form-field">
          Title{' '}
          <small>Leave blank to generate with Codex, even for drafts.</small>
          <input
            value={title}
            maxLength={240}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <label className="form-field">
          Prompt
          <textarea
            placeholder="What should Codex do?"
            maxLength={32000}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
          />
        </label>
        <div className="form-grid">
          <label className="form-field">
            Model
            <select
              value={model}
              onChange={(e) => {
                setModel(e.target.value);
                setEffort('');
              }}
            >
              <option value="">Codex default</option>
              {models.data?.map((m) => (
                <option key={m.model} value={m.model}>
                  {m.displayName || m.model}
                </option>
              ))}
            </select>
          </label>
          <label className="form-field">
            Reasoning effort
            <select
              disabled={!efforts.length}
              value={effort}
              onChange={(e) => setEffort(e.target.value)}
            >
              <option value="">Default</option>
              {efforts.map((e) => (
                <option key={e.reasoningEffort} value={e.reasoningEffort}>
                  {e.reasoningEffort}
                </option>
              ))}
            </select>
          </label>
        </div>
        {models.error && (
          <div role="alert">
            {models.error.message} You can use Codex defaults.
          </div>
        )}
        {available.error && <div role="alert">{available.error.message}</div>}
        {available.data ? (
          <div className="todo-skills">
            {available.data.length
              ? available.data.map((s) => (
                  <label key={s.path} title={s.description}>
                    <input
                      type="checkbox"
                      checked={skills.includes(s.path)}
                      disabled={skills.length >= 50 && !skills.includes(s.path)}
                      onChange={(e) =>
                        setSkills(
                          e.target.checked
                            ? [...skills, s.path]
                            : skills.filter((i) => i !== s.path),
                        )
                      }
                    />
                    {s.name}
                  </label>
                ))
              : 'No enabled skills for this project.'}
          </div>
        ) : (
          <Button
            disabled={!profile || !cwd.startsWith('/') || available.isFetching}
            onClick={() => void available.refetch()}
          >
            <Icon name="plus" />
            {available.isFetching ? 'Loading…' : 'Choose skills'}
          </Button>
        )}
      </div>
      <div className="dialog-footer">
        <Button disabled={!ready} onClick={() => submit(false)}>
          Save draft
        </Button>
        <Button
          variant="primary"
          disabled={!ready}
          onClick={() => submit(true)}
        >
          <Icon name="send" />
          Send to Codex
        </Button>
      </div>
    </>
  );
}

function Preview({ task }: { task: Task }) {
  const { data, error } = useQuery({
    queryKey: ['todo-detail', task.id],
    queryFn: () => request<Task>('/api/todos/' + encodeURIComponent(task.id)),
    gcTime: 0,
    retry: false,
  });
  return (
    <div className="todo-preview">
      {error?.message || data?.prompt || 'Loading…'}
      {data?.skills?.map((path) => (
        <small key={path}>{path}</small>
      ))}
    </div>
  );
}

export function TodoPanel(props: Props) {
  const { board, reload } = props;
  const queue = board.todos.filter((t) => t.status !== 'sent');
  const dialog = useRef<HTMLDialogElement>(null);
  const [view, setView] = useState<'compose' | 'queue'>();
  const [expanded, setExpanded] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  function show(next: 'queue' | 'compose') {
    setError('');
    setExpanded('');
    setConfirmation('');
    setView(next);
    dialog.current?.showModal();
  }
  async function run(path: string, body?: object) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await request(path, post(body));
      await reload();
      setConfirmation('');
      setView('queue');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update task.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        className="nav-item"
        title="Add task"
        onClick={() => show('compose')}
      >
        <Icon name="plus" />
        Add task
      </button>
      {queue.length > 0 && (
        <button
          className="nav-item"
          title="Outbox"
          onClick={() => show('queue')}
        >
          <Icon name="note" />
          Outbox<span className="count">{queue.length}</span>
        </button>
      )}
      <dialog
        ref={dialog}
        aria-labelledby="todo-heading"
        className="todo-panel"
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
        onClose={() => setView(undefined)}
      >
        <div className="dialog-head">
          <h2 id="todo-heading">
            {view === 'compose' ? 'Add task' : 'Outbox'}
          </h2>
          <Button
            variant="icon"
            disabled={busy}
            aria-label="Close"
            onClick={() => dialog.current?.close()}
          >
            <Icon name="close" />
          </Button>
        </div>
        {error && <div role="alert">{error}</div>}
        <fieldset disabled={busy} aria-busy={busy}>
          {view === 'compose' ? (
            <Composer
              {...props}
              busy={busy}
              save={(body) => void run('/api/todos', body)}
            />
          ) : (
            view === 'queue' && (
              <div className="dialog-body">
                {!queue.length && <p role="status">No pending tasks.</p>}
                {queue.map((t) => {
                  const uncertain = t.status === 'uncertain';
                  const sending = t.status === 'sending';
                  const profile = board.instances.find(
                    (p) => p.id === t.instanceId,
                  );
                  const change = (action: string) =>
                    void run(
                      '/api/todos/' + encodeURIComponent(t.id) + '/' + action,
                    );
                  return (
                    <article key={t.id}>
                      <button
                        className="todo-summary"
                        aria-expanded={expanded === t.id}
                        onClick={() =>
                          setExpanded(expanded === t.id ? '' : t.id)
                        }
                      >
                        <Icon name="chevron" />
                        {t.title}
                      </button>
                      <small>
                        {profile?.name || 'Profile unavailable'} · {t.cwd}{' '}
                        {t.model && ' · ' + t.model}
                      </small>
                      {expanded === t.id && <Preview task={t} />}
                      {t.error && <div role="alert">{t.error}</div>}
                      {uncertain && (
                        <div role="alert">
                          Delivery is uncertain. Check Codex before sending
                          again to avoid duplicate work.
                        </div>
                      )}
                      <div className="todo-actions">
                        {sending ? (
                          <span role="status">Sending…</span>
                        ) : confirmation === 'remove' + t.id ? (
                          <>
                            <span>Remove this task?</span>
                            <Button onClick={() => setConfirmation('')}>
                              Cancel
                            </Button>
                            <Button
                              className="warning"
                              onClick={() => change('remove')}
                            >
                              Confirm removal
                            </Button>
                          </>
                        ) : confirmation === 'retry' + t.id ? (
                          <>
                            <Button onClick={() => setConfirmation('')}>
                              Cancel
                            </Button>
                            <Button
                              className="warning"
                              onClick={() => change('send')}
                            >
                              I checked Codex. Send again
                            </Button>
                          </>
                        ) : (
                          <>
                            <Button
                              variant="quiet"
                              onClick={() => setConfirmation('remove' + t.id)}
                            >
                              Remove
                            </Button>
                            <Button
                              disabled={!profile?.enabled}
                              onClick={() =>
                                uncertain
                                  ? setConfirmation('retry' + t.id)
                                  : change('send')
                              }
                            >
                              <Icon name="send" />
                              {uncertain ? 'Retry' : 'Send to Codex'}
                            </Button>
                          </>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )
          )}
        </fieldset>
      </dialog>
    </>
  );
}
