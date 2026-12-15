import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, RefreshControl, View } from 'react-native';
import { useBooking, useCancelBooking, useCompleteBooking, useReviewBooking } from '@/api/hooks';
import { Banner, Body, Button, Card, Chip, ErrorState, Field, Heading, Loading, Screen, StatusBadge, errorMessage } from '@/components/ui';
import { useNow } from '@/hooks/useNow';
import { canCancel, canComplete } from '@/lib/booking';
import { formatCountdown, formatDateTime, formatMoney, secondsLeft } from '@/lib/format';
import { useUser } from '@/state/session';

export default function BookingDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const user = useUser();
  const q = useBooking(id);
  const cancel = useCancelBooking();
  const complete = useCompleteBooking();
  const review = useReviewBooking();
  const now = useNow(1000);
  const [message, setMessage] = useState<{ kind: 'error' | 'success' | 'info'; text: string } | null>(null);
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');

  if (q.isPending) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const b = q.data;
  const isCustomer = user.role === 'CUSTOMER';

  function askCancel() {
    const paid = b.status === 'CONFIRMED';
    Alert.alert(
      paid ? 'Cancel and get a refund?' : 'Release this slot?',
      paid ? `You will be refunded ${formatMoney(b.amountPaise)} to your original payment method.` : 'The time will be freed up for others.',
      [
        { text: 'Keep booking', style: 'cancel' },
        {
          text: paid ? 'Cancel booking' : 'Release',
          style: 'destructive',
          onPress: () =>
            cancel.mutate(
              { id: b.id },
              {
                onSuccess: (res) =>
                  setMessage(
                    paid
                      ? { kind: 'success', text: res.refundPending ? 'Cancelled. Your refund is being processed and will arrive shortly.' : 'Cancelled and refunded.' }
                      : { kind: 'success', text: 'Released.' },
                  ),
                onError: (err) => setMessage({ kind: 'error', text: errorMessage(err) }),
              },
            ),
        },
      ],
    );
  }

  const left = secondsLeft(b.expiresAt, now);
  return (
    <Screen refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} />}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Heading>{b.serviceName}</Heading>
        <StatusBadge status={b.status} />
      </View>
      {message ? <Banner kind={message.kind}>{message.text}</Banner> : null}

      <Card>
        <Body muted small>WHEN</Body>
        <Body>{formatDateTime(b.startAt)}</Body>
        <Body muted small>{isCustomer ? 'PROVIDER' : 'CUSTOMER'}</Body>
        <Body>{isCustomer ? b.providerName : b.customerName}</Body>
        <Body muted small>ADDRESS</Body>
        <Body>{b.address}</Body>
        <Body muted small>AMOUNT</Body>
        <Body>{formatMoney(b.amountPaise)}</Body>
      </Card>

      {b.status === 'PENDING_PAYMENT' ? (
        <Banner kind="info">
          {left > 0
            ? `Awaiting payment. This hold ends in ${formatCountdown(left)}. If you already paid, it will confirm in a moment.`
            : 'The hold has ended. If you paid, it will be confirmed or refunded automatically.'}
        </Banner>
      ) : null}
      {b.status === 'REFUNDED' ? <Banner kind="info">This booking was cancelled and refunded.</Banner> : null}
      {b.status === 'EXPIRED' ? <Banner kind="info">This hold expired before payment. Any payment received is refunded automatically.</Banner> : null}

      {isCustomer && canCancel(b.status) ? (
        <Button title={b.status === 'CONFIRMED' ? 'Cancel and refund' : 'Release slot'} kind="danger" onPress={askCancel} loading={cancel.isPending} />
      ) : null}

      {!isCustomer && canComplete(b.status, b.startAt, now) ? (
        <Button
          title="Mark job complete"
          loading={complete.isPending}
          onPress={() =>
            complete.mutate(
              { id: b.id },
              {
                onSuccess: () => setMessage({ kind: 'success', text: 'Marked complete. The customer can now leave a review.' }),
                onError: (err) => setMessage({ kind: 'error', text: errorMessage(err) }),
              },
            )
          }
        />
      ) : null}
      {!isCustomer && b.status === 'CONFIRMED' && !canComplete(b.status, b.startAt, now) ? (
        <Body muted small>You can mark this complete once the job has started.</Body>
      ) : null}

      {isCustomer && b.status === 'COMPLETED' ? (
        b.reviewed ? (
          <Banner kind="success">Thanks for your review.</Banner>
        ) : (
          <Card>
            <Body>How did it go?</Body>
            <View style={{ flexDirection: 'row', gap: 6 }}>
              {[1, 2, 3, 4, 5].map((n) => (
                <Chip key={n} label={`${n}★`} selected={rating === n} onPress={() => setRating(n)} />
              ))}
            </View>
            <Field label="Comment (optional)" value={comment} onChangeText={setComment} multiline autoCapitalize="sentences" maxLength={1000} />
            <Button
              title="Submit review"
              disabled={rating === 0}
              loading={review.isPending}
              onPress={() =>
                review.mutate(
                  { id: b.id, rating, comment: comment.trim() },
                  {
                    onSuccess: () => setMessage({ kind: 'success', text: 'Thanks! Your review was posted.' }),
                    onError: (err) => setMessage({ kind: 'error', text: errorMessage(err) }),
                  },
                )
              }
            />
          </Card>
        )
      ) : null}
    </Screen>
  );
}
