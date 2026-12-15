import { expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { desktopRequest } from './desktop.ts';

vi.mock('@tauri-apps/api/core', () => ({
  isTauri: () => true,
  invoke: vi.fn(),
}));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }));

it('rejects retired dispatch routes before invoking a native command', () => {
  for (const route of [
    'todos',
    'todos/example',
    'todos/example/send',
    'todos/example/remove',
    'todos/example/note',
    'models',
    'skills',
  ]) {
    expect(() => desktopRequest('/api/' + route)).toThrow(
      'Unsupported desktop operation',
    );
  }
  expect(invoke).not.toHaveBeenCalled();
});

it('keeps profile-specific Codex links available', () => {
  const body = {
    url: 'ai-task-board://personal/threads/00000000-0000-0000-0000-000000000001',
  };
  desktopRequest('/api/open-codex', {
    method: 'POST',
    body: JSON.stringify(body),
  });
  expect(invoke).toHaveBeenCalledWith('open_codex', {
    input: { body, id: null, instanceId: null, before: null },
  });
});
