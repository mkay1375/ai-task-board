import { desktop, desktopRequest } from './desktop.ts';
export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  if (desktop) {
    try {
      return await desktopRequest<T>(path, init);
    } catch (error) {
      const failure = error as { message?: string; status?: number };
      throw new ApiError(
        failure.message || String(error),
        failure.status || 500,
      );
    }
  }
  const response = await fetch(path, { credentials: 'same-origin', ...init });
  if (!response.ok) {
    let message = 'The request could not be completed.';
    try {
      const body: unknown = await response.json();
      if (
        body &&
        typeof body === 'object' &&
        'error' in body &&
        typeof body.error === 'string'
      ) {
        message = body.error;
      }
    } catch {
      /* An intermediary may return a non-JSON error. */
    }
    throw new ApiError(message, response.status);
  }
  return response.status === 204
    ? (undefined as T)
    : (response.json() as Promise<T>);
}

export function post(body?: unknown): RequestInit {
  return {
    method: 'POST',
    ...(body === undefined
      ? {}
      : {
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }),
  };
}
