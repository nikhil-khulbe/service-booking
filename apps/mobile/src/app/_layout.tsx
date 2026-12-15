import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SplashScreen, Stack, router } from 'expo-router';
import * as Notifications from 'expo-notifications';
import { StatusBar } from 'expo-status-bar';
import { Platform } from 'react-native';
import { useEffect, useState } from 'react';
import { Button, EmptyState, Loading } from '@/components/ui';
import { ApiError } from '@/lib/apiClient';
import { colors } from '@/lib/theme';
import { SessionProvider, useSession } from '@/state/session';

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            // A 4xx means the request itself was wrong; retrying cannot help.
            retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
          },
        },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      <SessionProvider>
        <StatusBar style="dark" />
        <Navigator />
      </SessionProvider>
    </QueryClientProvider>
  );
}

function Navigator() {
  const { session, retry } = useSession();

  useEffect(() => {
    if (session.status !== 'loading') SplashScreen.hide();
  }, [session.status]);

  // Tapping a push notification opens that booking.
  useEffect(() => {
    if (session.status !== 'signedIn' || Platform.OS === 'web') return;
    const open = (data: unknown) => {
      const id = (data as { bookingId?: unknown } | null)?.bookingId;
      if (typeof id === 'string') router.push({ pathname: '/booking/[id]', params: { id } });
    };
    const sub = Notifications.addNotificationResponseReceivedListener((r) => open(r.notification.request.content.data));
    return () => sub.remove();
  }, [session.status]);

  if (session.status === 'loading') return <Loading label="Starting Fixo…" />;
  if (session.status === 'offline') {
    return (
      <EmptyState
        title="You're offline"
        hint="Fixo couldn't reach the server. Your sign-in is saved."
        action={<Button title="Try again" onPress={retry} />}
      />
    );
  }

  const signedIn = session.status === 'signedIn';
  const role = signedIn ? session.user.role : null;
  return (
    // The key remounts the navigator when someone signs in or out. Without it the navigator is left
    // showing nothing when the login screen disappears; remounting behaves like a fresh app start.
    <Stack
      key={role ?? 'signed-out'}
      screenOptions={{ headerTintColor: colors.brand, headerStyle: { backgroundColor: colors.bg }, headerShadowVisible: false }}>
      <Stack.Screen name="index" options={{ headerShown: false }} />
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="(auth)" options={{ headerShown: false }} />
      </Stack.Protected>
      <Stack.Protected guard={role === 'CUSTOMER'}>
        <Stack.Screen name="(customer)" options={{ headerShown: false }} />
        <Stack.Screen name="service/[id]" options={{ title: 'Choose a provider' }} />
        <Stack.Screen name="book/[providerId]" options={{ title: 'Book a slot' }} />
      </Stack.Protected>
      <Stack.Protected guard={role === 'PROVIDER'}>
        <Stack.Screen name="(provider)" options={{ headerShown: false }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn}>
        <Stack.Screen name="booking/[id]" options={{ title: 'Booking' }} />
      </Stack.Protected>
    </Stack>
  );
}
