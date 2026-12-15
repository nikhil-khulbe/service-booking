import { router } from 'expo-router';
import { RefreshControl } from 'react-native';
import { useBookings } from '@/api/hooks';
import { BookingCard } from '@/components/BookingCard';
import { Body, Button, EmptyState, ErrorState, Loading, Screen } from '@/components/ui';
import { useRefetchOnFocus } from '@/hooks/useRefetchOnFocus';
import { sortBookings } from '@/lib/booking';

export default function MyBookings() {
  const bookings = useBookings();
  useRefetchOnFocus(bookings.refetch);

  if (bookings.isPending) return <Loading />;
  if (bookings.isError) return <ErrorState error={bookings.error} onRetry={() => void bookings.refetch()} />;
  if (bookings.data.length === 0) {
    return (
      <EmptyState
        title="No bookings yet"
        hint="Pick a service and a time that suits you."
        action={<Button title="Browse services" onPress={() => router.navigate('/home')} />}
      />
    );
  }

  const { active, past } = sortBookings(bookings.data);
  return (
    <Screen refreshControl={<RefreshControl refreshing={bookings.isRefetching} onRefresh={() => void bookings.refetch()} />}>
      {active.length > 0 ? <Body muted small>UPCOMING</Body> : null}
      {active.map((b) => <BookingCard key={b.id} booking={b} as="customer" />)}
      {past.length > 0 ? <Body muted small>HISTORY</Body> : null}
      {past.map((b) => <BookingCard key={b.id} booking={b} as="customer" />)}
    </Screen>
  );
}
