import type { ApiErrorBody, AuthResponse, ErrorCode } from '@fixo/shared';

/** Where the session lives between launches. The app uses SecureStore; tests use memory. */
export interface TokenStore {
  load(): Promise<{ accessToken: string; refreshToken: string } | null>;
  save(tokens: { accessToken: string; refreshToken: string }): Promise<void>;
  clear(): Promise<void>;
}

/** NETWORK means the request never got an answer (offline, DNS, timeout). */
export type ClientErrorCode = ErrorCode | 'NETWORK' | 'UNKNOWN';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: ClientErrorCode,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface ApiClientOptions {
  baseUrl: string;
  store: TokenStore;
  fetchImpl?: typeof fetch;
  /** Called when the session is gone for good (refresh was refused), so the UI can show login. */
  onSignedOut?: () => void;
  timeoutMs?: number;
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT';
  body?: unknown;
  headers?: Record<string, string>;
  /** Public endpoints (login, services) skip the Authorization header. */
  auth?: boolean;
  query?: Record<string, string | undefined>;
}

export function createApiClient({ baseUrl, store, fetchImpl = fetch, onSignedOut, timeoutMs = 15_000 }: ApiClientOptions) {
  let accessToken: string | null = null;
  let refreshToken: string | null = null;
  let loaded = false;
  // Everyone who needs a new token at the same moment waits on ONE refresh call. The API treats a
  // second use of a refresh token as theft and revokes the whole session, so this must be a single flight.
  let refreshing: Promise<boolean> | null = null;

  async function ensureLoaded() {
    if (loaded) return;
    const saved = await store.load();
    accessToken = saved?.accessToken ?? null;
    refreshToken = saved?.refreshToken ?? null;
    loaded = true;
  }

  async function send(path: string, opts: RequestOptions, token: string | null): Promise<Response> {
    const url = new URL(path, baseUrl);
    for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined) url.searchParams.set(k, v);
    try {
      return await fetchImpl(url.toString(), {
        method: opts.method ?? 'GET',
        headers: {
          ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}),
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...opts.headers,
        },
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new ApiError(0, 'NETWORK', 'Could not reach the server. Check your connection.');
    }
  }

  async function parseError(res: Response): Promise<ApiError> {
    let body: Partial<ApiErrorBody> | null = null;
    try {
      body = (await res.json()) as Partial<ApiErrorBody>;
    } catch {
      /* not JSON */
    }
    const e = body?.error;
    return new ApiError(res.status, e?.code ?? 'UNKNOWN', e?.message ?? `Request failed (${res.status})`, e?.details);
  }

  /** Trades the refresh token for a new pair. False means the session is over. */
  function refreshOnce(): Promise<boolean> {
    refreshing ??= (async () => {
      try {
        if (!refreshToken) return false;
        const res = await send('/auth/refresh', { method: 'POST', body: { refreshToken } }, null);
        if (!res.ok) {
          // Only a definite "no" ends the session. A 5xx or a dropped connection should not log people out.
          if (res.status === 401 || res.status === 400) {
            await signOutLocally();
            return false;
          }
          throw await parseError(res);
        }
        const data = (await res.json()) as Pick<AuthResponse, 'accessToken' | 'refreshToken'>;
        await setTokens(data);
        return true;
      } finally {
        refreshing = null;
      }
    })();
    return refreshing;
  }

  async function setTokens(t: { accessToken: string; refreshToken: string }) {
    accessToken = t.accessToken;
    refreshToken = t.refreshToken;
    loaded = true;
    await store.save({ accessToken: t.accessToken, refreshToken: t.refreshToken });
  }

  async function signOutLocally() {
    accessToken = null;
    refreshToken = null;
    await store.clear();
    onSignedOut?.();
  }

  /** Makes a request; on a 401 refreshes the session once and retries once. */
  async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
    await ensureLoaded();
    const wantsAuth = opts.auth !== false;
    let res = await send(path, opts, wantsAuth ? accessToken : null);
    if (res.status === 401 && wantsAuth && refreshToken) {
      if (await refreshOnce()) res = await send(path, opts, accessToken);
    }
    if (!res.ok) throw await parseError(res);
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  return {
    request,
    /** Stores the tokens from a login or registration response. */
    async startSession(auth: Pick<AuthResponse, 'accessToken' | 'refreshToken'>) {
      await setTokens(auth);
    },
    async endSession() {
      await signOutLocally();
    },
    /** True if a saved session exists (it may still need refreshing). */
    async hasSession() {
      await ensureLoaded();
      return refreshToken !== null;
    },
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
