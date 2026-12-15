import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { AuthResponse, UserDto } from '@fixo/shared';
import { api, onSignedOut } from '@/api/client';
import { ApiError } from '@/lib/apiClient';
import { registerForPush } from '@/lib/push';

type Session =
  | { status: 'loading' }
  | { status: 'signedOut' }
  | { status: 'offline' } // there is a saved session but the server cannot be reached
  | { status: 'signedIn'; user: UserDto };

interface SessionApi {
  session: Session;
  signIn(auth: AuthResponse): Promise<void>;
  signOut(): Promise<void>;
  retry(): void;
}

const Ctx = createContext<SessionApi | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session>({ status: 'loading' });
  const queryClient = useQueryClient();

  const restore = useCallback(async () => {
    try {
      if (!(await api.hasSession())) return setSession({ status: 'signedOut' });
      const { user } = await api.request<{ user: UserDto }>('/me');
      setSession({ status: 'signedIn', user });
      void registerForPush();
    } catch (err) {
      // No connection must not look like being logged out: keep the saved session and offer a retry.
      if (err instanceof ApiError && err.code === 'NETWORK') return setSession({ status: 'offline' });
      setSession({ status: 'signedOut' });
    }
  }, []);

  useEffect(() => {
    onSignedOut(() => {
      queryClient.clear();
      setSession({ status: 'signedOut' });
    });
    void restore();
  }, [restore, queryClient]);

  const value = useMemo<SessionApi>(
    () => ({
      session,
      async signIn(auth) {
        await api.startSession(auth);
        queryClient.clear();
        setSession({ status: 'signedIn', user: auth.user });
        void registerForPush();
      },
      async signOut() {
        await api.endSession();
        queryClient.clear();
        setSession({ status: 'signedOut' });
      },
      retry: () => {
        setSession({ status: 'loading' });
        void restore();
      },
    }),
    [session, queryClient, restore],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): SessionApi {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useSession must be used inside SessionProvider');
  return ctx;
}

/** The signed-in user. Only call from screens that are behind the sign-in guard. */
export function useUser(): UserDto {
  const { session } = useSession();
  if (session.status !== 'signedIn') throw new Error('useUser called while signed out');
  return session.user;
}
