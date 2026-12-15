import { describe, expect, it, vi } from 'vitest';
import { ApiError, createApiClient } from './apiClient';
import type { TokenStore } from './apiClient';

const json = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const error = (status: number, code: string) => json(status, { error: { code, message: code } });

function memoryStore(initial: { accessToken: string; refreshToken: string } | null = null) {
  let value = initial;
  const store: TokenStore = {
    load: async () => value,
    save: async (t) => void (value = t),
    clear: async () => void (value = null),
  };
  return { store, get: () => value };
}

/** A scripted server: handlers are matched by "METHOD /path" and receive the Authorization header. */
function server(routes: Record<string, (auth: string | null, body: unknown) => Response | Promise<Response>>) {
  const calls: { key: string; auth: string | null }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    const u = new URL(url);
    const key = `${init.method ?? 'GET'} ${u.pathname}`;
    const auth = new Headers(init.headers).get('authorization');
    calls.push({ key, auth });
    const handler = routes[key];
    if (!handler) return error(404, 'NOT_FOUND');
    return handler(auth, init.body ? JSON.parse(init.body as string) : undefined);
  }) as typeof fetch;
  return { fetchImpl, calls };
}

const make = (s: ReturnType<typeof server>, m = memoryStore({ accessToken: 'old', refreshToken: 'r1' }), onSignedOut = vi.fn()) => ({
  client: createApiClient({ baseUrl: 'http://api.test', store: m.store, fetchImpl: s.fetchImpl, onSignedOut }),
  m,
  onSignedOut,
});

describe('api client', () => {
  it('sends the saved access token and returns the JSON body', async () => {
    const s = server({ 'GET /me': (auth) => json(200, { auth }) });
    const { client } = make(s);
    expect(await client.request('/me')).toEqual({ auth: 'Bearer old' });
  });

  it('skips the Authorization header for public calls', async () => {
    const s = server({ 'GET /services': (auth) => json(200, { auth }) });
    const { client } = make(s);
    expect(await client.request('/services', { auth: false })).toEqual({ auth: null });
  });

  it('builds the query string and drops undefined values', async () => {
    let seen = '';
    const fetchImpl = (async (url: string) => ((seen = url), json(200, {}))) as typeof fetch;
    const client = createApiClient({ baseUrl: 'http://api.test', store: memoryStore().store, fetchImpl });
    await client.request('/providers/x/slots', { auth: false, query: { date: '2027-01-04', serviceId: 's1', skip: undefined } });
    expect(seen).toBe('http://api.test/providers/x/slots?date=2027-01-04&serviceId=s1');
  });

  it('on a 401 refreshes once, saves the new pair and retries with the new token', async () => {
    const s = server({
      'GET /me': (auth) => (auth === 'Bearer new' ? json(200, { ok: true }) : error(401, 'UNAUTHORIZED')),
      'POST /auth/refresh': (_a, body) => {
        expect(body).toEqual({ refreshToken: 'r1' });
        return json(200, { accessToken: 'new', refreshToken: 'r2' });
      },
    });
    const { client, m } = make(s);

    expect(await client.request('/me')).toEqual({ ok: true });
    expect(s.calls.map((c) => c.key)).toEqual(['GET /me', 'POST /auth/refresh', 'GET /me']);
    expect(m.get()).toEqual({ accessToken: 'new', refreshToken: 'r2' });
  });

  it('shares ONE refresh between parallel requests (a second use would revoke the session)', async () => {
    let refreshes = 0;
    const s = server({
      'GET /a': (auth) => (auth === 'Bearer new' ? json(200, { a: 1 }) : error(401, 'UNAUTHORIZED')),
      'GET /b': (auth) => (auth === 'Bearer new' ? json(200, { b: 2 }) : error(401, 'UNAUTHORIZED')),
      'GET /c': (auth) => (auth === 'Bearer new' ? json(200, { c: 3 }) : error(401, 'UNAUTHORIZED')),
      'POST /auth/refresh': async () => {
        refreshes++;
        await new Promise((r) => setTimeout(r, 20));
        return json(200, { accessToken: 'new', refreshToken: 'r2' });
      },
    });
    const { client } = make(s);

    const results = await Promise.all([client.request('/a'), client.request('/b'), client.request('/c')]);

    expect(results).toEqual([{ a: 1 }, { b: 2 }, { c: 3 }]);
    expect(refreshes).toBe(1);
  });

  it('retries only once: a second 401 is returned to the caller', async () => {
    const s = server({
      'GET /me': () => error(401, 'UNAUTHORIZED'),
      'POST /auth/refresh': () => json(200, { accessToken: 'new', refreshToken: 'r2' }),
    });
    const { client } = make(s);
    await expect(client.request('/me')).rejects.toMatchObject({ status: 401, code: 'UNAUTHORIZED' });
    expect(s.calls.filter((c) => c.key === 'GET /me')).toHaveLength(2);
    expect(s.calls.filter((c) => c.key === 'POST /auth/refresh')).toHaveLength(1);
  });

  it('signs out when the server refuses the refresh token', async () => {
    const s = server({ 'GET /me': () => error(401, 'UNAUTHORIZED'), 'POST /auth/refresh': () => error(401, 'UNAUTHORIZED') });
    const { client, m, onSignedOut } = make(s);

    await expect(client.request('/me')).rejects.toMatchObject({ status: 401 });

    expect(m.get()).toBeNull();
    expect(onSignedOut).toHaveBeenCalledOnce();
  });

  it('keeps the session when the refresh fails for a server or network reason', async () => {
    const s = server({ 'GET /me': () => error(401, 'UNAUTHORIZED'), 'POST /auth/refresh': () => error(503, 'INTERNAL_ERROR') });
    const { client, m, onSignedOut } = make(s);

    await expect(client.request('/me')).rejects.toBeInstanceOf(ApiError);

    expect(m.get()).toEqual({ accessToken: 'old', refreshToken: 'r1' });
    expect(onSignedOut).not.toHaveBeenCalled();
  });

  it('does not try to refresh a failed login (401 with no session)', async () => {
    const s = server({ 'POST /auth/login': () => error(401, 'UNAUTHORIZED') });
    const { client } = make(s, memoryStore(null));
    await expect(client.request('/auth/login', { method: 'POST', body: {}, auth: false })).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    expect(s.calls).toHaveLength(1);
  });

  it('turns API errors into ApiError with code and details', async () => {
    const s = server({
      'POST /bookings': () => json(409, { error: { code: 'SLOT_TAKEN', message: 'That slot was just taken', details: { x: 1 } } }),
    });
    const { client } = make(s);
    const err = await client.request('/bookings', { method: 'POST', body: {} }).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 409, code: 'SLOT_TAKEN', message: 'That slot was just taken', details: { x: 1 } });
  });

  it('reports a dropped connection as NETWORK, and a non-JSON error as UNKNOWN', async () => {
    const offline = createApiClient({
      baseUrl: 'http://api.test',
      store: memoryStore().store,
      fetchImpl: (async () => {
        throw new TypeError('Network request failed');
      }) as typeof fetch,
    });
    await expect(offline.request('/services', { auth: false })).rejects.toMatchObject({ status: 0, code: 'NETWORK' });

    const html = createApiClient({
      baseUrl: 'http://api.test',
      store: memoryStore().store,
      fetchImpl: (async () => new Response('<html>bad gateway</html>', { status: 502 })) as typeof fetch,
    });
    await expect(html.request('/services', { auth: false })).rejects.toMatchObject({ status: 502, code: 'UNKNOWN' });
  });

  it('returns undefined for 204', async () => {
    const s = server({ 'POST /me/push-token': () => new Response(null, { status: 204 }) });
    const { client } = make(s);
    expect(await client.request('/me/push-token', { method: 'POST', body: { token: 't' } })).toBeUndefined();
  });

  it('startSession stores the tokens and endSession clears them', async () => {
    const s = server({ 'GET /me': (auth) => json(200, { auth }) });
    const { client, m } = make(s, memoryStore(null));
    expect(await client.hasSession()).toBe(false);

    await client.startSession({ accessToken: 'a1', refreshToken: 'r1' });
    expect(await client.hasSession()).toBe(true);
    expect(await client.request('/me')).toEqual({ auth: 'Bearer a1' });

    await client.endSession();
    expect(m.get()).toBeNull();
    expect(await client.hasSession()).toBe(false);
  });
});
