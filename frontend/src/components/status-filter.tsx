import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  entryStatusKey,
  taskStatusFilters,
} from '../../../public/board-model.js';
import { Icon } from './icon.tsx';
import { Button } from './ui/button.tsx';
import type { TaskEntry } from '../lib/types.ts';

interface SelectionProps {
  statuses: string[] | null;
  onChange: (statuses: string[] | null) => void;
}
interface StatusFilterProps extends SelectionProps {
  entries: TaskEntry[];
  visibleCount: number;
}
const ids = taskStatusFilters.map((status) => status.id);
const selection = (statuses: string[] | null) =>
  statuses === null ? ids : ids.filter((id) => statuses.includes(id));
const normalize = (statuses: string[]) =>
  statuses.length === ids.length ? null : statuses;
const total = (count: number) => `${count} ${count === 1 ? 'task' : 'tasks'}`;
const focusTrigger = () => document.getElementById('status-trigger')?.focus();

export function StatusFilter({
  entries,
  visibleCount,
  statuses,
  onChange,
}: StatusFilterProps) {
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const all = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const selected = selection(statuses);
  const active = selected.length !== ids.length;
  const counts = new Map<string, number>(ids.map((id) => [id, 0]));
  for (const entry of entries) {
    const id = entryStatusKey(entry);
    counts.set(id, (counts.get(id) || 0) + 1);
  }
  function position() {
    if (!panel.current || !trigger.current || panel.current.hidden) return;
    const style = panel.current.style;
    style.left = '0px';
    style.top = '44px';
    style.bottom = 'auto';
    const bounds = panel.current.getBoundingClientRect();
    if (bounds.right > innerWidth - 16)
      style.left = `${innerWidth - 16 - bounds.right}px`;
    const below = innerHeight - bounds.top - 16;
    const above = trigger.current.getBoundingClientRect().top - 24;
    if (below < 220 && above > below) {
      style.top = 'auto';
      style.bottom = '44px';
      style.maxHeight = `${Math.max(180, above)}px`;
    } else style.maxHeight = `${Math.max(180, below)}px`;
  }
  function close(returnFocus = true) {
    setOpen(false);
    if (returnFocus) trigger.current?.focus();
  }
  useLayoutEffect(() => {
    if (all.current) all.current.indeterminate = active && selected.length > 0;
  }, [active, selected.length]);
  useLayoutEffect(() => {
    if (open) {
      position();
      all.current?.focus();
    }
  }, [open]);
  useLayoutEffect(() => {
    if (open) position();
  }, [entries, visibleCount, statuses, open]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      if (event.target instanceof Node && !root.current?.contains(event.target))
        close(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', escape);
    window.addEventListener('resize', position);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', escape);
      window.removeEventListener('resize', position);
    };
  }, [open]);
  function toggle(id: string, checked: boolean) {
    const next = new Set(selected);
    if (checked) next.add(id);
    else next.delete(id);
    onChange(normalize(ids.filter((id) => next.has(id))));
  }
  return (
    <div ref={root} className="status-filter" id="status-filter">
      <button
        ref={trigger}
        type="button"
        className={`status-trigger${active ? ' filtered' : ''}`}
        id="status-trigger"
        aria-expanded={open}
        aria-controls="status-panel"
        aria-label={
          active
            ? `Filter by task status, ${selected.length} selected`
            : 'Filter by task status, all statuses'
        }
        onClick={() => (open ? close() : setOpen(true))}
      >
        <Icon name="filter" />
        <span>Status</span>
        <span
          className="selection-count"
          id="status-selection-count"
          hidden={!active}
        >
          {selected.length}
        </span>
        <Icon name="chevron" className="trigger-chevron" />
      </button>
      <section
        ref={panel}
        className="status-panel"
        id="status-panel"
        aria-labelledby="status-panel-title"
        hidden={!open}
      >
        <header className="status-panel-head">
          <div>
            <h2 id="status-panel-title">Task status</h2>
            <p>Show tasks matching any selected status.</p>
          </div>
          <Button
            variant="icon"
            id="close-status"
            aria-label="Close status filter"
            onClick={() => close()}
          >
            <Icon name="close" />
          </Button>
        </header>
        <div className="status-options">
          <label className="status-option all-option">
            <input
              ref={all}
              id="all-statuses"
              type="checkbox"
              checked={!active}
              onChange={(event) => onChange(event.target.checked ? null : [])}
            />
            <span>All statuses</span>
            <span className="option-count" id="all-status-count">
              {entries.length}
            </span>
          </label>
          <div className="option-divider" />
          <fieldset id="status-options">
            <legend className="visually-hidden">Statuses to show</legend>
            {taskStatusFilters.map((status) => (
              <label className="status-option" key={status.id}>
                <input
                  type="checkbox"
                  value={status.id}
                  id={`status-${status.id}`}
                  checked={selected.includes(status.id)}
                  onChange={(event) => toggle(status.id, event.target.checked)}
                />
                <span className={`status-mark ${status.id}`}>
                  <Icon name={status.icon} />
                </span>
                <span>{status.label}</span>
                <span className="option-count" id={`status-count-${status.id}`}>
                  {counts.get(status.id)}
                </span>
              </label>
            ))}
          </fieldset>
        </div>
        <footer className="status-panel-footer">
          <span id="status-result-count" role="status">
            {total(visibleCount)} shown
          </span>
          <Button variant="primary" id="done-status" onClick={() => close()}>
            Done
          </Button>
        </footer>
      </section>
    </div>
  );
}

export function StatusFilterChips({
  statuses,
  visibleCount,
  onChange,
  onReset,
}: SelectionProps & { visibleCount: number; onReset: () => void }) {
  const selected = selection(statuses);
  const active = selected.length !== ids.length;
  const root = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<number | null>(null);
  const selectionKey = selected.join(',');
  useLayoutEffect(() => {
    if (pendingFocus.current === null) return;
    const remaining =
      root.current?.querySelectorAll<HTMLButtonElement>('.status-chip');
    (
      remaining?.[Math.min(pendingFocus.current, remaining.length - 1)] ||
      root.current?.querySelector<HTMLButtonElement>('#reset-statuses')
    )?.focus();
    pendingFocus.current = null;
  }, [selectionKey]);
  return (
    <div
      ref={root}
      className="active-filters"
      id="active-status-filters"
      hidden={!active}
    >
      <span className="filter-caption">Status is</span>
      <div className="status-chips" id="status-chips">
        {selected.length ? (
          taskStatusFilters
            .filter((status) => selected.includes(status.id))
            .map((status, index) => (
              <button
                key={status.id}
                type="button"
                className="status-chip"
                data-remove-status={status.id}
                aria-label={`Remove ${status.label} filter`}
                onClick={() => {
                  pendingFocus.current = index;
                  onChange(
                    normalize(selected.filter((id) => id !== status.id)),
                  );
                }}
              >
                {status.label}
                <Icon name="close" />
              </button>
            ))
        ) : (
          <span className="no-status-chip">No statuses selected</span>
        )}
      </div>
      <button
        type="button"
        className="reset-statuses"
        id="reset-statuses"
        onClick={() => {
          onReset();
          focusTrigger();
        }}
      >
        Reset
      </button>
      <span className="filtered-total" id="status-filtered-total">
        {total(visibleCount)}
      </span>
    </div>
  );
}

export function StatusNoResults({
  statuses,
  onReset,
  onClearFilters,
  hidden = false,
}: {
  statuses: string[] | null;
  onReset: () => void;
  onClearFilters: () => void;
  hidden?: boolean;
}) {
  return (
    <section
      className="no-results"
      id="status-no-results"
      hidden={hidden}
      aria-labelledby="status-empty-title"
    >
      <span className="empty-icon">
        <Icon name="filter" />
      </span>
      <h2 id="status-empty-title">No tasks match these filters</h2>
      <p id="status-empty-description">
        {selection(statuses).length
          ? 'Try another status or clear your other filters.'
          : 'Choose at least one status, or show all statuses.'}
      </p>
      <div>
        <Button
          id="empty-reset-statuses"
          onClick={() => {
            onReset();
            focusTrigger();
          }}
        >
          Show all statuses
        </Button>
        <Button
          variant="quiet"
          id="clear-task-filters"
          onClick={onClearFilters}
        >
          Clear all filters
        </Button>
      </div>
    </section>
  );
}
