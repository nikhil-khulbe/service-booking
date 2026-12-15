import { randomUUID } from 'expo-crypto';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import type { BookingDto, PaymentDto } from '@fixo/shared';
import { useBooking, useCancelBooking, useCreateBooking, useServiceProviders, useSlots, useVerifyPayment } from '@/api/hooks';
import { Banner, Body, Button, Card, Chip, ErrorState, Field, Heading, Loading, Screen, errorMessage } from '@/components/ui';
import { useNow } from '@/hooks/useNow';
import { ApiError } from '@/lib/apiClient';
import { openCheckout } from '@/lib/checkout';
import { RAZORPAY_KEY_ID } from '@/lib/config';
import { formatCountdown, formatDate, formatDateTime, formatMoney, formatTime, nextDates, secondsLeft } from '@/lib/format';
import { colors } from '@/lib/theme';
import { useUser } from '@/state/session';

type Phase = 'pick' | 'hold' | 'confirming' | 'delayed';
const POLL_MS = 2000;
const POLL_GIVE_UP_S = 45;

export default function BookSlot() {
  const { providerId, serviceId } = useLocalSearchParams<{ providerId: string; serviceId: string }>();
  const user = useUser();
  const info = useServiceProviders(serviceId);
  const dates = useMemo(() => nextDates(new Date(), 14), []);
  const [date, setDate] = useState(dates[0]!.date);
  const [slot, setSlot] = useState<string | null>(null);
  const [address, setAddress] = useState('');
  const [phase, setPhase] = useState<Phase>('pick');
  const [hold, setHold] = useState<{ booking: BookingDto; payment: PaymentDto } | null>(null);
  const [notice, setNotice] = useState<{ kind: 'error' | 'info'; text: string } | null>(null);
  const [paying, setPaying] = useState(false);
  const [confirmingSince, setConfirmingSince] = useState(0);

  const slots = useSlots(providerId, serviceId, date);
  const create = useCreateBooking();
  const verify = useVerifyPayment();
  const cancel = useCancelBooking();
  const now = useNow(1000);

  // One Idempotency-Key per distinct request, so a retry after a dropped connection finds the same
  // booking instead of making a second one, while a changed request gets a fresh key.
  const key = useRef({ sig: '', value: '' });
  function idempotencyKey(sig: string) {
    if (key.current.sig !== sig) key.current = { sig, value: randomUUID() };
    return key.current.value;
  }

  const provider = info.data?.providers.find((p) => p.id === providerId);
  const service = info.data?.service;

  // After checkout the webhook confirms the booking; watch for it.
  const watched = useBooking(hold?.booking.id ?? '', phase === 'confirming' ? POLL_MS : false);
  const status = watched.data?.status;
  useEffect(() => {
    if (phase !== 'confirming' || !hold) return;
    if (status === 'CONFIRMED') router.replace({ pathname: '/booking/[id]', params: { id: hold.booking.id } });
    else if (status === 'EXPIRED' || status === 'CANCELLED' || status === 'REFUNDED') {
      setPhase('pick');
      setHold(null);
      setNotice({
        kind: 'error',
        text: 'The hold ran out before the payment arrived. If money was taken it will be refunded automatically.',
      });
    } else if (Date.now() / 1000 - confirmingSince > POLL_GIVE_UP_S) setPhase('delayed');
  }, [phase, status, hold, confirmingSince, now]);

  async function book() {
    if (!slot || !provider || !service) return;
    if (!address.trim()) return setNotice({ kind: 'error', text: 'Enter the address where the work should happen.' });
    if (!RAZORPAY_KEY_ID) return setNotice({ kind: 'error', text: 'Payments are not configured in this build (EXPO_PUBLIC_RAZORPAY_KEY_ID).' });
    setNotice(null);
    try {
      const res = await create.mutateAsync({
        input: { providerId, serviceId, startAt: slot, address: address.trim() },
        idempotencyKey: idempotencyKey(`${providerId}|${serviceId}|${slot}|${address.trim()}`),
      });
      if (!res.payment) return setNotice({ kind: 'error', text: 'This booking is no longer awaiting payment.' });
      setHold({ booking: res.booking, payment: res.payment });
      setPhase('hold');
      void pay(res.booking, res.payment);
    } catch (err) {
      if (err instanceof ApiError && (err.code === 'SLOT_TAKEN' || err.code === 'SLOT_UNAVAILABLE')) {
        setSlot(null);
        void slots.refetch();
        setNotice({ kind: 'error', text: err.code === 'SLOT_TAKEN' ? 'Someone just booked that time. Pick another one.' : 'That time is no longer available.' });
      } else setNotice({ kind: 'error', text: errorMessage(err) });
    }
  }

  async function pay(booking: BookingDto, payment: PaymentDto) {
    if (paying || !service) return;
    setPaying(true);
    setNotice(null);
    try {
      const result = await openCheckout({
        key: RAZORPAY_KEY_ID,
        orderId: payment.orderId,
        amountPaise: payment.amountPaise,
        currency: payment.currency,
        name: 'Fixo',
        description: service.name,
        prefill: { name: user.name, email: user.email, contact: user.phone ?? undefined },
        color: colors.brand,
      });
      // The signature check only speeds up the screen. The webhook is what confirms the booking.
      if (result.razorpay_order_id && result.razorpay_signature) {
        await verify
          .mutateAsync({
            razorpay_order_id: result.razorpay_order_id,
            razorpay_payment_id: result.razorpay_payment_id,
            razorpay_signature: result.razorpay_signature,
          })
          .catch(() => undefined);
      }
      setConfirmingSince(Date.now() / 1000);
      setPhase('confirming');
    } catch (err) {
      const e = err as { description?: string };
      setNotice({
        kind: 'info',
        text: `${e.description ?? 'Payment was not completed.'} Your slot is held until the timer runs out.`,
      });
    } finally {
      setPaying(false);
    }
    void booking;
  }

  async function release() {
    if (!hold) return;
    try {
      await cancel.mutateAsync({ id: hold.booking.id });
    } catch {
      /* it will expire on its own */
    }
    setHold(null);
    setPhase('pick');
    setSlot(null);
    void slots.refetch();
  }

  if (info.isPending) return <Loading />;
  if (info.isError || !provider || !service) return <ErrorState error={info.error ?? new Error('Provider not found')} onRetry={() => void info.refetch()} />;

  // ---- Holding the slot, paying, waiting for confirmation ----
  if (phase !== 'pick' && hold) {
    const left = secondsLeft(hold.booking.expiresAt, now);
    const lapsed = phase === 'hold' && left === 0;
    return (
      <Screen>
        <Heading>{phase === 'hold' ? 'Complete your payment' : 'Confirming your booking'}</Heading>
        <Card>
          <Body>{service.name} with {provider.name}</Body>
          <Body muted>{formatDateTime(hold.booking.startAt)}</Body>
          <Body>{formatMoney(hold.booking.amountPaise)}</Body>
        </Card>
        {notice ? <Banner kind={notice.kind}>{notice.text}</Banner> : null}
        {phase === 'hold' ? (
          lapsed ? (
            <>
              <Banner kind="error">This hold has expired and the slot was released.</Banner>
              <Button title="Pick another time" onPress={() => void release()} />
            </>
          ) : (
            <>
              <Banner kind="info">Slot held for {formatCountdown(left)}. Pay before the timer ends or it is released.</Banner>
              <Button title="Pay now" onPress={() => void pay(hold.booking, hold.payment)} loading={paying} />
              <Button title="Release this slot" kind="secondary" onPress={() => void release()} loading={cancel.isPending} />
            </>
          )
        ) : phase === 'confirming' ? (
          <Loading label="Payment received. Confirming with the bank…" />
        ) : (
          <>
            <Banner kind="info">
              We have your payment and are still confirming it. This usually takes a moment. Check My bookings shortly; if the booking
              cannot be confirmed you are refunded automatically.
            </Banner>
            <Button title="Go to my bookings" onPress={() => router.replace('/bookings')} />
          </>
        )}
      </Screen>
    );
  }

  // ---- Picking a time ----
  const free = slots.data?.slots ?? [];
  return (
    <Screen>
      <Card>
        <Body>{service.name}</Body>
        <Body muted small>{provider.name} · {service.durationMin} min · {formatMoney(provider.pricePaise)}</Body>
      </Card>

      <Body muted small>DATE</Body>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {dates.map((d) => (
          <Chip key={d.date} label={`${d.weekday} ${d.day}`} selected={d.date === date} onPress={() => { setDate(d.date); setSlot(null); }} />
        ))}
      </View>

      <Body muted small>TIME ON {formatDate(`${date}T12:00:00+05:30`).toUpperCase()}</Body>
      {slots.isPending ? (
        <Loading label="Finding free times…" />
      ) : slots.isError ? (
        <ErrorState error={slots.error} onRetry={() => void slots.refetch()} />
      ) : free.length === 0 ? (
        <Body muted>No free times on this day. Try another date.</Body>
      ) : (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {free.map((s) => (
            <Chip key={s} label={formatTime(s)} selected={s === slot} onPress={() => setSlot(s)} />
          ))}
        </View>
      )}

      {slot ? (
        <>
          <Field label="Address" value={address} onChangeText={setAddress} autoCapitalize="sentences" multiline placeholder="Flat, street, landmark" />
          <Card>
            <Body muted small>SUMMARY</Body>
            <Body>{formatDateTime(slot)}</Body>
            <Body>Total {formatMoney(provider.pricePaise)}</Body>
          </Card>
        </>
      ) : null}
      {notice ? <Banner kind={notice.kind}>{notice.text}</Banner> : null}
      <Button title={slot ? `Book and pay ${formatMoney(provider.pricePaise)}` : 'Choose a time'} onPress={() => void book()} disabled={!slot} loading={create.isPending} />
    </Screen>
  );
}
