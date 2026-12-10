import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { taskClickActions } from '../../../public/card-click.js';
import { useTaskTextMotion } from '../lib/card-motion.ts';
import { projectLabel } from '../../../public/board-model.js';
import type {
  BoardSnapshot,
  CardClickPreference,
  TaskEntry,
} from '../lib/types.ts';
import {
  laneNames,
  type EditField,
  type TaskActions,
} from '../lib/task-actions.ts';
import { Icon } from './icon.tsx';
import {
  AutoResolveControl,
  AutoResolvePanel,
  capturePending,
  CodexLink,
  entryKey,
  InlineEditor,
  instanceName,
  PendingFeedback,
  ProjectLinks,
  RuntimeBar,
  StatusView,
  TaskMarkdown,
  TaskMoveError,
  TaskNote,
  taskIsDone,
  TerminalButton,
  usePendingFocus,
} from './task-shared.tsx';

export interface TaskSurfaceProps {
  entry: TaskEntry;
  board: BoardSnapshot;
  cardClick: CardClickPreference;
  actions: TaskActions;
  onOpenDetails: (entry: TaskEntry) => void;
  onEditingChange?: (active: boolean) => void;
  highlight?: { kind: 'complete' | 'attention'; startedAt: number };
}
export function TaskOpen({
  entry,
  action,
  className,
  children,
  actions,
  onOpenDetails,
  disabled = false,
  primary = false,
  menu = false,
}: {
  entry: TaskEntry;
  action: 'codex' | 'details';
  className: string;
  children: ReactNode;
  actions: TaskActions;
  onOpenDetails: (entry: TaskEntry) => void;
  disabled?: boolean;
  primary?: boolean;
  menu?: boolean;
}) {
  const key = entryKey(entry);
  const label = action === 'codex' ? 'Open in Codex' : 'Open details';
  const props = {
    className,
    title: label,
    'aria-label':
      label +
      ': ' +
      (entry.task.titlePending ? 'Waiting for a title' : entry.task.title),
    'data-task-focus-key': key,
    'data-task-focus-role': menu ? 'more' : primary ? className : 'alternate',
    'data-task-focus-action': menu ? 'more' : action,
    'data-task-open': primary ? key : undefined,
    role: menu ? 'menuitem' : undefined,
    'data-more-action': menu ? label : undefined,
  };
  return action === 'codex' ? (
    <CodexLink
      {...props}
      url={entry.task.openUrl}
      notify={actions.notify}
      disabled={disabled}
    >
      {children}
    </CodexLink>
  ) : (
    <button
      {...props}
      type="button"
      disabled={disabled}
      data-detail={key}
      onClick={() => onOpenDetails(entry)}
    >
      {children}
    </button>
  );
}
function beginEditing(onEdit: () => void) {
  const active = document.querySelector<HTMLTextAreaElement>(
    '.task-inline-editor textarea',
  );
  if (active) {
    active.focus();
    return;
  }
  onEdit();
}
export function TaskCard({
  entry,
  board,
  cardClick,
  actions,
  onOpenDetails,
  onEditingChange,
  highlight,
}: TaskSurfaceProps) {
  const { task, kind, status } = entry;
  const highlightDelay = useMemo(
    () =>
      highlight
        ? '-' + Math.max(0, performance.now() - highlight.startedAt) + 'ms'
        : undefined,
    [highlight?.startedAt],
  );
  const key = entryKey(entry);
  const pending = kind === 'chat' ? actions.pending.get(task.id) : undefined;
  const root = useRef<HTMLLIElement>(null);
  useTaskTextMotion(
    root,
    String(task.titlePending) + ':' + task.title,
    task.note,
  );
  const primary = taskClickActions(entry, cardClick).primary as
    'codex' | 'details';
  const alternate = taskClickActions(entry, cardClick).alternate as
    'codex' | 'details' | null;
  const name = instanceName(board, task);
  const [editing, setEditing] = useState<EditField | null>(null);
  const editingCallback = useRef(onEditingChange);
  editingCallback.current = onEditingChange;
  useEffect(() => {
    editingCallback.current?.(Boolean(editing));
    return () => {
      if (editing) editingCallback.current?.(false);
    };
  }, [editing]);
  usePendingFocus(root, pending);
  const finishEdit = () => {
    setEditing(null);
    requestAnimationFrame(() =>
      root.current
        ?.querySelector<HTMLButtonElement>('.card-more-trigger')
        ?.focus({ preventScroll: true }),
    );
  };
  const menu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menuFocusedElement = useRef<HTMLElement | null>(null);
  const open = actions.menuTask === task.id && !pending;
  const openRef = useRef(open);
  openRef.current = open;
  const menuId = 'card-more-' + encodeURIComponent(task.id);
  useLayoutEffect(() => {
    const popup = menu.current;
    const button = trigger.current;
    if (!popup || !button) return;
    if (open) {
      if (!button.getClientRects().length) {
        if (popup.matches(':popover-open')) popup.hidePopover();
        actions.closeMenu();
        return;
      }
      const opening = !popup.matches(':popover-open');
      if (opening) popup.showPopover();
      const anchor = button.getBoundingClientRect();
      const bounds = popup.getBoundingClientRect();
      popup.style.left =
        Math.max(
          12,
          Math.min(anchor.right - bounds.width, innerWidth - bounds.width - 12),
        ) + 'px';
      popup.style.top =
        (anchor.bottom + bounds.height + 6 <= innerHeight - 12
          ? anchor.bottom + 6
          : Math.max(12, anchor.top - bounds.height - 6)) + 'px';
      const options = [
        ...popup.querySelectorAll<HTMLElement>(
          '[role="menuitem"]:not(:disabled)',
        ),
      ];
      const previousFocus = menuFocusedElement.current;
      const active = document.activeElement;
      const lostMenuFocus =
        previousFocus &&
        (!previousFocus.isConnected || !options.includes(previousFocus));
      if (
        opening ||
        (lostMenuFocus && (active === document.body || popup.contains(active)))
      ) {
        const focused = options.find(
          (option) => option.dataset.moreAction === actions.menuFocus,
        );
        (
          focused ||
          options[actions.menuFocus === '__last' ? options.length - 1 : 0]
        )?.focus();
      }
    } else {
      if (popup.matches(':popover-open')) popup.hidePopover();
      menuFocusedElement.current = null;
    }
  });
  const menuCommon = {
    role: 'menuitem',
    'data-task-focus-key': key,
    'data-task-focus-role': 'more',
    'data-task-focus-action': 'more',
  };
  return (
    <li
      ref={root}
      className={
        'task-card' + (highlight ? ' task-highlight-' + highlight.kind : '')
      }
      data-highlight-key={key}
      data-highlight-started-at={highlight?.startedAt}
      style={highlight ? { animationDelay: highlightDelay } : undefined}
      data-drag-task={kind === 'chat' ? key : undefined}
      data-motion-alias={
        kind === 'todo' && task.threadId
          ? 'chat:' + task.instanceId + '-' + task.threadId
          : undefined
      }
      role={kind === 'chat' ? 'group' : undefined}
      aria-roledescription={kind === 'chat' ? 'draggable task' : undefined}
      aria-describedby={kind === 'chat' ? 'card-drag-help' : undefined}
      aria-labelledby={
        kind === 'chat' ? 'card-title-' + encodeURIComponent(key) : undefined
      }
      data-task-pending={pending?.lane}
      aria-busy={pending ? true : undefined}
      tabIndex={pending ? -1 : undefined}
      onClickCapture={(event) => capturePending(pending, event)}
      onAuxClickCapture={(event) => capturePending(pending, event)}
      onDoubleClickCapture={(event) => capturePending(pending, event)}
      onDragStartCapture={(event) => capturePending(pending, event)}
      onKeyDownCapture={(event) => capturePending(pending, event)}
      onClick={(event) => {
        if (
          !(event.target as Element).closest(
            'a,button,input,textarea,select,label,form,[role="button"]',
          )
        ) {
          root.current?.querySelector<HTMLElement>('.card-open')?.click();
        }
      }}
    >
      <div className="card-top-row">
        <TaskOpen
          entry={entry}
          action={primary}
          className="card-open"
          actions={actions}
          onOpenDetails={onOpenDetails}
          disabled={Boolean(pending)}
          primary
        >
          <div className="card-context">
            <span className="instance">
              <span className="instance-letter">{name[0]}</span>
              {name}
            </span>
          </div>
        </TaskOpen>
        {kind === 'chat' && !taskIsDone(task) && (
          <AutoResolveControl
            task={task}
            board={board}
            actions={actions}
            disabled={Boolean(pending)}
            reset={false}
          />
        )}
        {kind === 'chat' && (
          <button
            type="button"
            className="card-drag-handle"
            title="Drag to move"
            aria-label={'Move task: ' + task.title}
            aria-describedby="card-drag-help"
            data-task-focus-key={key}
            data-task-focus-role="drag"
            disabled={Boolean(pending)}
          >
            <svg className="grip-icon" viewBox="0 0 16 16" aria-hidden="true">
              {[3, 8, 13].map((cy) =>
                [5, 11].map((cx) => (
                  <circle key={cx + ':' + cy} cx={cx} cy={cy} r="1.25" />
                )),
              )}
            </svg>
          </button>
        )}
      </div>
      <div className="card-title-row">
        {editing === 'title' ? (
          <InlineEditor
            task={task}
            kind={kind}
            field="title"
            actions={actions}
            onFinish={finishEdit}
          />
        ) : (
          <h3 id={'card-title-' + encodeURIComponent(key)}>
            <TaskOpen
              entry={entry}
              action={primary}
              className="task-title-open task-markdown"
              actions={actions}
              onOpenDetails={onOpenDetails}
              disabled={Boolean(pending)}
              primary
            >
              <TaskMarkdown
                text={task.title}
                title
                pending={task.titlePending}
              />
            </TaskOpen>
          </h3>
        )}
        <button
          ref={trigger}
          type="button"
          className="icon-btn card-more-trigger"
          title="More task actions"
          aria-label={'More actions: ' + task.title}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={menuId}
          disabled={Boolean(pending)}
          data-task-focus-key={key}
          data-task-focus-role="more"
          data-task-focus-action="more"
          onClick={() =>
            open ? actions.closeMenu() : actions.showMenu(task.id)
          }
          onKeyDown={(event) => {
            if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
              event.preventDefault();
              actions.showMenu(
                task.id,
                event.key === 'ArrowUp' ? '__last' : undefined,
              );
            }
          }}
        >
          <Icon name="more" />
        </button>
        <div
          ref={menu}
          className="card-more-menu"
          id={menuId}
          popover="auto"
          role="menu"
          aria-label={'More actions: ' + task.title}
          onToggle={(event) => {
            if (
              event.currentTarget.isConnected &&
              (event.nativeEvent as ToggleEvent).newState === 'closed' &&
              openRef.current
            )
              actions.closeMenu();
          }}
          onFocusCapture={(event) => {
            menuFocusedElement.current = (
              event.target as HTMLElement
            ).closest<HTMLElement>('[data-more-action]');
            const action = (event.target as HTMLElement).closest<HTMLElement>(
              '[data-more-action]',
            )?.dataset.moreAction;
            if (action) actions.focusMenu(action);
          }}
          onClickCapture={(event) => {
            if ((event.target as Element).closest('button,a'))
              actions.closeMenu();
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              actions.closeMenu();
              trigger.current?.focus();
              return;
            }
            const options = [
              ...event.currentTarget.querySelectorAll<HTMLElement>(
                '[role="menuitem"]:not(:disabled)',
              ),
            ];
            const index = options.indexOf(
              document.activeElement as HTMLElement,
            );
            const next =
              event.key === 'ArrowDown'
                ? (index + 1) % options.length
                : event.key === 'ArrowUp'
                  ? (index - 1 + options.length) % options.length
                  : event.key === 'Home'
                    ? 0
                    : event.key === 'End'
                      ? options.length - 1
                      : -1;
            if (next >= 0) {
              event.preventDefault();
              options[next]?.focus();
            }
          }}
        >
          <button
            {...menuCommon}
            type="button"
            className="icon-btn card-more-action"
            data-rename={key}
            data-more-action="rename"
            title="Rename task"
            aria-label={'Rename task: ' + task.title}
            disabled={Boolean(pending)}
            onClick={() => beginEditing(() => setEditing('title'))}
          >
            <Icon name="rename" />
            <span>Rename task</span>
          </button>
          <button
            {...menuCommon}
            type="button"
            className={
              'icon-btn task-note-toggle card-more-action' +
              (task.note ? ' has-note' : '')
            }
            data-note={key}
            data-more-action="note"
            aria-label={(task.note ? 'Edit note: ' : 'Add note: ') + task.title}
            aria-expanded={editing === 'note'}
            disabled={Boolean(pending)}
            onClick={() => beginEditing(() => setEditing('note'))}
          >
            <Icon name={task.note ? 'note' : 'note-add'} />
            <span>{task.note ? 'Edit note' : 'Add note'}</span>
          </button>
          {alternate && (
            <TaskOpen
              entry={entry}
              action={alternate}
              className={
                'icon-btn card-more-action ' +
                (alternate === 'codex'
                  ? 'open-codex-link'
                  : 'open-details-button')
              }
              actions={actions}
              onOpenDetails={onOpenDetails}
              disabled={Boolean(pending)}
              menu
            >
              <Icon name={alternate === 'codex' ? 'chatgpt' : 'details'} />
              <span>
                {alternate === 'codex' ? 'Open in Codex' : 'Open details'}
              </span>
            </TaskOpen>
          )}
          <TerminalButton
            entry={entry}
            actions={actions}
            disabled={Boolean(pending)}
            menu
          />
          {!taskIsDone(task) && (
            <button
              {...menuCommon}
              type="button"
              className="icon-btn card-more-action"
              data-later={task.id}
              data-more-action="later"
              title={task.later ? 'Move to Open' : 'Move to On Hold'}
              aria-label={
                (task.later ? 'Move to Open: ' : 'Move to On Hold: ') +
                task.title
              }
              disabled={Boolean(pending)}
              onClick={() => {
                void actions.moveTask(
                  task,
                  task.later ? 'open' : 'later',
                  'later',
                );
              }}
            >
              <Icon name={task.later ? 'undo' : 'clock'} />
              <span>{task.later ? 'Move to Open' : 'Move to On Hold'}</span>
            </button>
          )}
          {task.pull && (
            <a
              {...menuCommon}
              className="pr-number card-more-action"
              href={pending ? undefined : task.pull.url}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={'Open PR #' + task.pull.number + ': ' + task.title}
              title={task.pullTitle || 'Open PR #' + task.pull.number}
              data-more-action={'Open PR #' + task.pull.number}
              aria-disabled={Boolean(pending) || undefined}
              tabIndex={pending ? -1 : undefined}
            >
              <Icon name="pr" />
              <span>{'Open PR #' + task.pull.number}</span>
            </a>
          )}
          {!taskIsDone(task) &&
            typeof task.autoResolveOverride === 'boolean' && (
              <button
                {...menuCommon}
                type="button"
                className="task-auto-reset card-more-action"
                data-auto-reset={task.id}
                data-more-action="reset"
                disabled={Boolean(pending) || actions.autoPending.has(task.id)}
                aria-label={'Use Settings: ' + task.title}
                title={
                  'Use Settings (default: ' +
                  (board.autoResolve.enabled ? 'on' : 'off') +
                  ')'
                }
                onClick={() => {
                  void actions.setAutoResolve(task, null);
                }}
              >
                <Icon name="undo" />
                <span>Use Settings</span>
              </button>
            )}
        </div>
      </div>
      <TaskNote
        entry={entry}
        actions={actions}
        editing={editing === 'note'}
        onEdit={() => beginEditing(() => setEditing('note'))}
        onFinish={finishEdit}
        hidden={!task.note}
        disabled={Boolean(pending)}
      />
      <div className="card-footer">
        <StatusView entry={entry} board={board} pending={pending} />
        <div className="card-actions">
          {kind === 'chat' && (
            <button
              type="button"
              className="icon-btn mark-done-button"
              data-done={task.id}
              disabled={Boolean(pending)}
              title={taskIsDone(task) ? 'Move to Open' : 'Mark as resolved'}
              aria-label={
                (taskIsDone(task) ? 'Move to Open: ' : 'Mark as resolved: ') +
                task.title
              }
              onClick={() => {
                void actions.moveTask(
                  task,
                  taskIsDone(task) ? 'open' : 'resolved',
                  'done',
                );
              }}
            >
              <Icon name={taskIsDone(task) ? 'undo' : 'check'} />
            </button>
          )}
        </div>
      </div>
      {status.attention && (
        <button
          className="attention-strip"
          data-detail={key}
          aria-label={'Review task: ' + task.title}
          disabled={Boolean(pending)}
          onClick={() => onOpenDetails(entry)}
        >
          <span>
            {/approval/.test(status.label)
              ? 'Review request'
              : /input/.test(status.label)
                ? 'View question'
                : 'Review task'}
          </span>
          <Icon name="chevron" />
        </button>
      )}
      {kind === 'chat' && (
        <>
          <AutoResolvePanel
            task={task}
            board={board}
            actions={actions}
            disabled={Boolean(pending)}
          />
          <TaskMoveError task={task} actions={actions} />
          <PendingFeedback pending={pending} rail />
          <RuntimeBar task={task} board={board} />
        </>
      )}
    </li>
  );
}

export function TaskListEntry({
  entry,
  board,
  cardClick,
  actions,
  onOpenDetails,
  highlight,
}: TaskSurfaceProps) {
  const highlightDelay = useMemo(
    () =>
      highlight
        ? '-' + Math.max(0, performance.now() - highlight.startedAt) + 'ms'
        : undefined,
    [highlight?.startedAt],
  );
  const { task, kind } = entry;
  const pending = kind === 'chat' ? actions.pending.get(task.id) : undefined;
  const root = useRef<HTMLDivElement>(null);
  usePendingFocus(root, pending);
  const choices = taskClickActions(entry, cardClick) as {
    primary: 'codex' | 'details';
    alternate: 'codex' | 'details' | null;
  };
  return (
    <div
      ref={root}
      className="list-entry"
      data-task-pending-key={entryKey(entry)}
      data-task-pending={pending?.lane}
      aria-busy={pending ? true : undefined}
      tabIndex={pending ? -1 : undefined}
      onClickCapture={(event) => capturePending(pending, event)}
      onAuxClickCapture={(event) => capturePending(pending, event)}
      onDoubleClickCapture={(event) => capturePending(pending, event)}
      onKeyDownCapture={(event) => capturePending(pending, event)}
    >
      <div className="list-task-row">
        <div
          className={
            'list-row' + (highlight ? ' task-highlight-' + highlight.kind : '')
          }
          data-highlight-key={entryKey(entry)}
          data-highlight-started-at={highlight?.startedAt}
          style={highlight ? { animationDelay: highlightDelay } : undefined}
          onClick={(event) => {
            if (!(event.target as Element).closest('a,button'))
              event.currentTarget
                .querySelector<HTMLElement>('.list-task')
                ?.click();
          }}
        >
          <TaskOpen
            entry={entry}
            action={choices.primary}
            className="list-task"
            actions={actions}
            onOpenDetails={onOpenDetails}
            disabled={Boolean(pending)}
            primary
          >
            <span className={'lane-symbol ' + entry.lane}>
              {entry.lane === 'resolved' && <Icon name="resolved" />}
            </span>
            <span>
              <strong className="task-markdown">
                <TaskMarkdown
                  text={task.title}
                  title
                  pending={task.titlePending}
                />
              </strong>
              <small>
                {laneNames[entry.lane]}
                {task.pull ? ' · PR #' + task.pull.number : ''}
              </small>
            </span>
          </TaskOpen>
          <span className="list-project">
            <ProjectLinks
              entries={[entry]}
              name={projectLabel(task)}
              board={board}
              notify={actions.notify}
              disabled={Boolean(pending)}
            />
          </span>
          <StatusView entry={entry} board={board} pending={pending} />
          <span className="list-instance">{instanceName(board, task)}</span>
        </div>
        {choices.alternate && (
          <TaskOpen
            entry={entry}
            action={choices.alternate}
            className={
              'icon-btn ' +
              (choices.alternate === 'codex'
                ? 'open-codex-link'
                : 'open-details-button')
            }
            actions={actions}
            onOpenDetails={onOpenDetails}
            disabled={Boolean(pending)}
          >
            <Icon
              name={choices.alternate === 'codex' ? 'chatgpt' : 'details'}
            />
          </TaskOpen>
        )}
        <TerminalButton
          entry={entry}
          actions={actions}
          disabled={Boolean(pending)}
        />
        {kind === 'chat' && !taskIsDone(task) && (
          <AutoResolveControl
            task={task}
            board={board}
            actions={actions}
            location="list"
            disabled={Boolean(pending)}
          />
        )}
      </div>
      {kind === 'chat' && (
        <>
          <AutoResolvePanel
            task={task}
            board={board}
            actions={actions}
            disabled={Boolean(pending)}
          />
          <TaskMoveError task={task} actions={actions} />
          <PendingFeedback pending={pending} rail />
        </>
      )}
    </div>
  );
}
