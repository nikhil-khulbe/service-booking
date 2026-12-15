import { RefreshControl } from 'react-native';
import { useBookings, useCompleteBooking } from '@/api/hooks';
import { BookingCard } from '@/components/BookingCard';
import { Banner, Body, Button, EmptyState, ErrorState, Loading, Screen, errorMessage } from '@/components/ui';
import { useNow } from '@/hooks/useNow';
import { useRefetchOnFocus } from '@/hooks/useRefetchOnFocus';
import { canComplete, sortBookings } from '@/lib/booking';

export default function Jobs() {
  const bookings = useBookings();
  const complete = useCompleteBooking();
  const now = useNow(30_000);
  useRefetchOnFocus(bookings.refetch);

  if (bookings.isPending) return <Loading />;
  if (bookings.isError) return <ErrorState error={bookings.error} onRetry={() => void bookings.refetch()} />;
  if (bookings.data.length === 0) {
    return <EmptyState title="No jobs yet" hint="Once customers book you, jobs show up here. Make sure your weekly hours are set." />;
  }

  const { active, past } = sortBookings(bookings.data);
  return (
    <Screen refreshControl={<RefreshControl refreshing={bookings.isRefetching} onRefresh={() => void bookings.refetch()} />}>
      {complete.isError ? <Banner kind="error">{errorMessage(complete.error)}</Banner> : null}
      {active.length > 0 ? <Body muted small>UPCOMING</Body> : null}
      {active.map((b) => (
        <BookingCard
          key={b.id}
          booking={b}
          as="provider"
          footer={
            canComplete(b.status, b.startAt, now) ? (
              <Button title="Mark complete" onPress={() => complete.mutate({ id: b.id })} loading={complete.isPending && complete.variables?.id === b.id} />
            ) : null
          }
        />
      ))}
      {past.length > 0 ? <Body muted small>HISTORY</Body> : null}
      {past.map((b) => <BookingCard key={b.id} booking={b} as="provider" />)}
    </Screen>
  );
}
