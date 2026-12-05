import { state } from '../state';

export class ApiError extends Error {
  constructor(public code: string, message: string, public status: number) { super(message); }
}

export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch('/api' + path, {
      method,
      headers: { 'content-type': 'application/json', ...(state.token ? { authorization: `Bearer ${state.token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError('NETWORK', 'Serveur injoignable', 0);
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && state.token) window.dispatchEvent(new CustomEvent('auth:lost', { detail: json.error?.message }));
    throw new ApiError(json.error?.code ?? 'ERROR', json.error?.message ?? 'Erreur', res.status);
  }
  return json as T;
}
