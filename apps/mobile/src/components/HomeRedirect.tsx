import { Redirect, router } from 'expo-router';
import { useEffect } from 'react';
import { Loading } from '@/components/ui';
import { useSession } from '@/state/session';

/** The root route: sends people to login, or to the home of their role. */
export function HomeRedirect() {
  const { session } = useSession();
  const signedIn = session.status === 'signedIn';
  const href = signedIn && session.user.role === 'PROVIDER' ? '/jobs' : '/home';

  // Right after login the role's screens are only just unlocked by the route guard. A <Redirect>
  // in the same render fires before the navigator knows them and goes nowhere, leaving a blank
  // screen. Waiting one tick lets the navigator catch up.
  useEffect(() => {
    if (!signedIn) return;
    const t = setTimeout(() => router.replace(href), 0);
    return () => clearTimeout(t);
  }, [signedIn, href]);

  if (!signedIn) return <Redirect href="/login" />;
  return <Loading />;
}
