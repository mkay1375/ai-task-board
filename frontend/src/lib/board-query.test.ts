import { QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { boardQueryKey, createBoardTransport } from './board-query';
import type { BoardSnapshot } from './types';

function snapshot(title = 'Example task'): BoardSnapshot {
  return {
    serverNow: 1,
    historySince: 0,
    hasMore: false,
    loadedDays: 14,
    lastSync: null,
    refreshing: false,
    githubRefreshing: false,
    sources: {},
    columnLayout: null,
    instances: [],
    tasks: [{ id: 'example', instanceId: 'demo', title }],
    todos: [],
    autoResolve: {
      enabled: true,
      resolvePulls: true,
      delaySeconds: 30,
      shortTaskSeconds: 120,
      maxUserMessages: 3,
    },
    pollSeconds: 60,
  };
}
class Source {
  static current: Source;
  onopen?: () => void;
  onerror?: () => void;
  listener?: (event: { data: string }) => void;
  closed = false;
  constructor() {
    Source.current = this;
  }
  addEventListener(_type: string, listener: (event: { data: string }) => void) {
    this.listener = listener;
  }
  close() {
    this.closed = true;
  }
  push(board: BoardSnapshot) {
    this.listener?.({ data: JSON.stringify(board) });
  }
}
const EventSource = Source as unknown as typeof globalThis.EventSource;
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}
afterEach(() => vi.useRealTimers());

describe('board query transport', () => {
  it('keeps a pushed snapshot when an older HTTP read finishes afterward', async () => {
    const client = new QueryClient();
    const pending = deferred<BoardSnapshot>();
    const transport = createBoardTransport({
      client,
      EventSource,
      fetchBoard: () => pending.promise,
    });
    transport.start();
    const loading = transport.load();
    Source.current.push(snapshot('Updated through SSE'));
    pending.resolve(snapshot('Stale HTTP response'));
    await loading;
    expect(
      client.getQueryData<BoardSnapshot>(boardQueryKey)?.tasks[0].title,
    ).toBe('Updated through SSE');
    transport.close();
  });
  it('invalidates an older read when a mutation supplies a fresh snapshot', async () => {
    const client = new QueryClient();
    const pending = deferred<BoardSnapshot>();
    const transport = createBoardTransport({
      client,
      EventSource: null,
      fetchBoard: () => pending.promise,
    });
    transport.start();
    const loading = transport.load();
    transport.applyBoard(snapshot('Saved title'));
    pending.resolve(snapshot('Old title'));
    await loading;
    expect(
      client.getQueryData<BoardSnapshot>(boardQueryKey)?.tasks[0].title,
    ).toBe('Saved title');
    transport.close();
  });
  it('does not let reconnect failures postpone fallback polling', async () => {
    vi.useFakeTimers();
    const fetchBoard = vi.fn(async () => snapshot());
    const transport = createBoardTransport({
      client: new QueryClient(),
      EventSource,
      fetchBoard,
    });
    transport.start();
    await transport.load();
    Source.current.onopen?.();
    Source.current.onerror?.();
    for (let index = 0; index < 3; index++) {
      await vi.advanceTimersByTimeAsync(1000);
      Source.current.onerror?.();
    }
    expect(fetchBoard).toHaveBeenCalledTimes(2);
    transport.close();
  });
  it('cleans up timers, connections, and late responses, and can restart after StrictMode cleanup', async () => {
    vi.useFakeTimers();
    const client = new QueryClient();
    const pending = deferred<BoardSnapshot>();
    const fetchBoard = vi.fn(() => pending.promise);
    const transport = createBoardTransport({ client, EventSource, fetchBoard });
    transport.start();
    const loading = transport.load();
    const first = Source.current;
    transport.close();
    pending.resolve(snapshot());
    await loading;
    await vi.advanceTimersByTimeAsync(30000);
    expect(first.closed).toBe(true);
    expect(client.getQueryData(boardQueryKey)).toBeUndefined();
    expect(fetchBoard).toHaveBeenCalledTimes(1);
    transport.start();
    await transport.load();
    expect(client.getQueryData(boardQueryKey)).toEqual(snapshot());
    transport.close();
  });
  it('ignores a queued event from a closed connection after a restart', () => {
    const client = new QueryClient();
    const transport = createBoardTransport({ client, EventSource });
    transport.start();
    const old = Source.current;
    transport.close();
    transport.start();
    Source.current.push(snapshot('Current connection'));
    old.push(snapshot('Closed connection'));
    expect(
      client.getQueryData<BoardSnapshot>(boardQueryKey)?.tasks[0].title,
    ).toBe('Current connection');
    transport.close();
  });
  it('keeps short background reads quiet and cancels delayed status after unmount', async () => {
    vi.useFakeTimers();
    const onSync = vi.fn();
    const transport = createBoardTransport({
      client: new QueryClient(),
      EventSource: null,
      onSync,
    });
    transport.start();
    transport.applyBoard({ ...snapshot(), refreshing: true });
    await vi.advanceTimersByTimeAsync(1000);
    expect(onSync.mock.lastCall?.[0].busy).toBe(false);
    transport.close();
    const count = onSync.mock.calls.length;
    await vi.advanceTimersByTimeAsync(3000);
    expect(onSync).toHaveBeenCalledTimes(count);
  });
});
