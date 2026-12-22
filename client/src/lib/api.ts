/**
 * The API's origin. Empty in development (Vite proxies /api and /socket.io) and for single-origin
 * set-ups; in production it is set at build time, e.g. VITE_API_URL=https://krida-api.socialsolicitor.tech
 */
export const API_ORIGIN = String(import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '');
/** Absolute URL of an API path, for <img src>, download links and fetch. */
export const apiUrl = (path: string) => `${API_ORIGIN}${path}`;

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) { super(message); }
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(apiUrl(url), {
      method,
      // 'include': the API may live on a sibling host of the same site (cookies are SameSite, HttpOnly).
      credentials: API_ORIGIN ? 'include' : 'same-origin',
      headers: { 'content-type': 'application/json', 'x-krida-request': '1' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'NETWORK', 'No connection. Please check your internet and try again.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = (data as any)?.error ?? {};
    throw new ApiError(res.status, e.code ?? 'ERROR', e.message ?? 'Something went wrong', e.details);
  }
  return data as T;
}

export const api = {
  get: <T>(url: string) => request<T>('GET', url),
  post: <T>(url: string, body?: unknown) => request<T>('POST', url, body ?? {}),
  delete: <T>(url: string) => request<T>('DELETE', url),
  patch: <T>(url: string, body?: unknown) => request<T>('PATCH', url, body ?? {}),
  put: <T>(url: string, body?: unknown) => request<T>('PUT', url, body ?? {}),
};
