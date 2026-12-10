import { afterEach, expect, it, vi } from 'vitest';
import { ApiError, post, request } from './api.ts';

afterEach(() => vi.unstubAllGlobals());

it('keeps actionable server errors and handles non-JSON failures', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(JSON.stringify({ error: 'Choose an enabled instance.' }), {
          status: 400,
        }),
    ),
  );
  await expect(request('/api/example')).rejects.toMatchObject({
    message: 'Choose an enabled instance.',
    status: 400,
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('Unavailable', { status: 502 })),
  );
  await expect(request('/api/example')).rejects.toBeInstanceOf(ApiError);
});

it('handles empty success responses and JSON posts', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(null, { status: 204 })),
  );
  await expect(request('/api/example')).resolves.toBeUndefined();
  expect(post({ title: 'Demo' })).toEqual({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{"title":"Demo"}',
  });
});
