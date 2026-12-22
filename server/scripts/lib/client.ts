/** Tiny HTTP client with a per-instance cookie jar, used by the E2E and screenshot scripts. */
export class HttpClient {
  cookies = new Map<string, string>();
  constructor(public base: string) {}

  cookieHeader() { return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '); }

  async req<T = any>(method: string, path: string, body?: unknown): Promise<{ status: number; data: T }> {
    const res = await fetch(this.base + path, {
      method,
      headers: { 'content-type': 'application/json', 'x-krida-request': '1', cookie: this.cookieHeader() },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const sc of res.headers.getSetCookie()) {
      const [pair] = sc.split(';');
      const i = pair.indexOf('=');
      const k = pair.slice(0, i), v = pair.slice(i + 1);
      if (!v || /Expires=Thu, 01 Jan 1970/i.test(sc)) this.cookies.delete(k); else this.cookies.set(k, v);
    }
    const text = await res.text();
    let data: any = text;
    try { data = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, data };
  }
  get<T = any>(p: string) { return this.req<T>('GET', p); }
  post<T = any>(p: string, b: unknown = {}) { return this.req<T>('POST', p, b); }
  delete<T = any>(p: string) { return this.req<T>('DELETE', p); }
  patch<T = any>(p: string, b: unknown = {}) { return this.req<T>('PATCH', p, b); }
  put<T = any>(p: string, b: unknown = {}) { return this.req<T>('PUT', p, b); }
}
