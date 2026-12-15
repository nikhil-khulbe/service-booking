import { router } from 'expo-router';
import { View } from 'react-native';
import type { BookingDto } from '@fixo/shared';
import { Body, Card, StatusBadge } from '@/components/ui';
import { formatDateTime, formatMoney } from '@/lib/format';

/** One row in a bookings list. `as` decides which other person is named. */
export function BookingCard({ booking, as, footer }: { booking: BookingDto; as: 'customer' | 'provider'; footer?: React.ReactNode }) {
  return (
    <Card onPress={() => router.push({ pathname: '/booking/[id]', params: { id: booking.id } })}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Body>{booking.serviceName}</Body>
        <StatusBadge status={booking.status} />
      </View>
      <Body muted>{as === 'customer' ? `with ${booking.providerName}` : `for ${booking.customerName}`}</Body>
      <Body muted small>{formatDateTime(booking.startAt)} · {formatMoney(booking.amountPaise)}</Body>
      {footer}
    </Card>
  );
}
