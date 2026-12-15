import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { loadEnv } from '../../src/config/env';
import { prisma } from '../../src/lib/prisma';
import { signAccessToken } from '../../src/modules/auth/tokens';
import { issueRefund } from '../../src/modules/payments/refunds';
import { signWebhook } from '../../src/modules/payments/signatures';
import { fakeGateway } from '../helpers/fakeGateway';
import { clearBookings, createFixture } from '../helpers/fixtures';

type Fixture = Awaited<ReturnType<typeof createFixture>>;
type Status = 'PENDING_PAYMENT' | 'CONFIRMED' | 'EXPIRED' | 'CANCELLED';

const env = loadEnv();
const SECRET = env.RAZORPAY_WEBHOOK_SECRET!;
const fake = fakeGateway();
const app = createApp(env, { gateway: fake.gateway });
const ist = (hhmm: string) => new Date(`2027-04-06T${hhmm}:00+05:30`);

let f: Fixture;
let customerToken: string;
let otherToken: string;
let other: Fixture;

beforeAll(async () => {
  f = await createFixture();
  other = await createFixture();
  customerToken = await signAccessToken(env, f.customer);
  otherToken = await signAccessToken(env, other.customer);
});
afterAll(async () => {
  await f.cleanup();
  await other.cleanup();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await clearBookings(f.provider.id);
  fake.refunds.length = 0;
  fake.failRefund = false;
});

/** A booking with a payment in the state the webhook leaves it in. */
async function makePaid(status: Status, paymentStatus: 'CREATED' | 'CAPTURED' = 'CAPTURED') {
  const booking = await prisma.booking.create({
    data: {
      customerId: f.customer.id, providerId: f.provider.id, serviceId: f.service.id,
      startAt: ist('10:00'), endAt: ist('11:00'), status, amountPaise: 50000, address: 'a',
      expiresAt: status === 'PENDING_PAYMENT' ? new Date(Date.now() + 600_000) : null,
    },
  });
  const payment = await prisma.payment.create({
    data: {
      bookingId: booking.id,
      razorpayOrderId: `order_${randomUUID().slice(0, 12)}`,
      razorpayPaymentId: paymentStatus === 'CAPTURED' ? `pay_${randomUUID().slice(0, 12)}` : null,
      status: paymentStatus,
      amountPaise: 50000,
    },
  });
  return { booking, payment };
}

const cancel = (id: string, token = customerToken) =>
  request(app).post(`/bookings/${id}/cancel`).set('Authorization', `Bearer ${token}`);
const booking = (id: string) => prisma.booking.findUniqueOrThrow({ where: { id } });
const payment = (id: string) => prisma.payment.findUniqueOrThrow({ where: { id } });

describe('POST /bookings/:id/cancel on a paid booking', () => {
  it('refunds the whole payment, marks booking REFUNDED and payment REFUNDED with the refund id', async () => {
    const { booking: b, payment: p } = await makePaid('CONFIRMED');

    const res = await cancel(b.id);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ booking: { id: b.id, status: 'REFUNDED' }, refundPending: false });
    expect(fake.refunds).toEqual([
      // No amount is sent: Razorpay refunds everything it captured.
      expect.objectContaining({ paymentId: p.razorpayPaymentId, amountPaise: undefined, receipt: p.id }),
    ]);
    expect(await payment(p.id)).toMatchObject({ status: 'REFUNDED', refundId: fake.refunds[0]!.id });
  });

  it('frees the slot at once', async () => {
    const { booking: b } = await makePaid('CONFIRMED');
    await cancel(b.id);
    await expect(
      prisma.booking.create({
        data: {
          customerId: f.customer.id, providerId: f.provider.id, serviceId: f.service.id,
          startAt: ist('10:00'), endAt: ist('11:00'), status: 'PENDING_PAYMENT', amountPaise: 1, address: 'a',
        },
      }),
    ).resolves.toBeTruthy();
  });

  it('keeps the refund owed when Razorpay fails: booking REFUNDED, payment REFUND_REQUESTED, refundPending', async () => {
    const { booking: b, payment: p } = await makePaid('CONFIRMED');
    fake.failRefund = true;

    const res = await cancel(b.id);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ booking: { status: 'REFUNDED' }, refundPending: true });
    expect(await payment(p.id)).toMatchObject({ status: 'REFUND_REQUESTED', refundId: null });
    expect(fake.refunds).toHaveLength(0);
  });

  it('refunds once when cancel is called twice in parallel', async () => {
    const { booking: b } = await makePaid('CONFIRMED');
    const results = await Promise.all([cancel(b.id), cancel(b.id)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(fake.refunds).toHaveLength(1);
  });

  it('does not refund a second time on a later cancel', async () => {
    const { booking: b } = await makePaid('CONFIRMED');
    await cancel(b.id);
    const again = await cancel(b.id);
    expect(again.status).toBe(409);
    expect(fake.refunds).toHaveLength(1);
  });

  it("is a 404 for another customer's booking and refunds nothing", async () => {
    const { booking: b } = await makePaid('CONFIRMED');
    expect((await cancel(b.id, otherToken)).status).toBe(404);
    expect((await booking(b.id)).status).toBe('CONFIRMED');
    expect(fake.refunds).toHaveLength(0);
  });

  it('cancels an unpaid booking without calling Razorpay', async () => {
    const { booking: b } = await makePaid('PENDING_PAYMENT', 'CREATED');
    const res = await cancel(b.id);
    expect(res.body).toMatchObject({ booking: { status: 'CANCELLED' }, refundPending: false });
    expect(fake.refunds).toHaveLength(0);
  });
});

describe('POST /payments/webhook: late payment auto-refund (plan test 4)', () => {
  function capturedBody(orderId: string, paymentId: string, amount = 50000) {
    return JSON.stringify({
      event: 'payment.captured',
      payload: { payment: { entity: { id: paymentId, order_id: orderId, amount, status: 'captured' } } },
    });
  }
  function deliver(body: string, eventId = `evt_${randomUUID()}`) {
    return request(app)
      .post('/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Signature', signWebhook(SECRET, body))
      .set('X-Razorpay-Event-Id', eventId)
      .send(body);
  }

  it('leaves an EXPIRED booking expired and refunds the whole payment once', async () => {
    const { booking: b, payment: p } = await makePaid('EXPIRED', 'CREATED');

    const res = await deliver(capturedBody(p.razorpayOrderId, 'pay_late'));

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('refund_requested');
    expect((await booking(b.id)).status).toBe('EXPIRED');
    expect(fake.refunds).toEqual([expect.objectContaining({ paymentId: 'pay_late', amountPaise: undefined })]);
    expect(await payment(p.id)).toMatchObject({
      status: 'REFUNDED', razorpayPaymentId: 'pay_late', refundId: fake.refunds[0]!.id,
    });
  });

  it('refunds exactly once when the late event is replayed', async () => {
    const { payment: p } = await makePaid('EXPIRED', 'CREATED');
    const body = capturedBody(p.razorpayOrderId, 'pay_replayed');
    const eventId = `evt_${randomUUID()}`;

    const statuses = [];
    for (let i = 0; i < 3; i++) statuses.push((await deliver(body, eventId)).status);

    expect(statuses).toEqual([200, 200, 200]);
    expect(fake.refunds).toHaveLength(1);
  });

  it('also refunds a payment for a CANCELLED booking', async () => {
    const { booking: b, payment: p } = await makePaid('CANCELLED', 'CREATED');
    await deliver(capturedBody(p.razorpayOrderId, 'pay_cancelled'));
    expect((await booking(b.id)).status).toBe('CANCELLED');
    expect(fake.refunds).toHaveLength(1);
    expect((await payment(p.id)).status).toBe('REFUNDED');
  });

  it('refunds a payment of the wrong amount in full (no amount sent) and leaves the booking pending', async () => {
    const { booking: b, payment: p } = await makePaid('PENDING_PAYMENT', 'CREATED');
    await deliver(capturedBody(p.razorpayOrderId, 'pay_short', 100));
    expect((await booking(b.id)).status).toBe('PENDING_PAYMENT');
    // Never refund the order amount here: only 100 paise was captured.
    expect(fake.refunds).toEqual([expect.objectContaining({ paymentId: 'pay_short', amountPaise: undefined })]);
  });

  it('still answers 200 when Razorpay is down, and keeps the refund owed', async () => {
    const { payment: p } = await makePaid('EXPIRED', 'CREATED');
    fake.failRefund = true;

    const res = await deliver(capturedBody(p.razorpayOrderId, 'pay_owed'));

    expect(res.status).toBe(200);
    expect(await payment(p.id)).toMatchObject({ status: 'REFUND_REQUESTED', refundId: null });
  });
});

describe('issueRefund guards', () => {
  it('never refunds a payment that is already REFUNDED', async () => {
    const { payment: p } = await makePaid('CONFIRMED');
    await prisma.payment.update({ where: { id: p.id }, data: { status: 'REFUNDED', refundId: 'rfnd_old' } });

    expect(await issueRefund(fake.gateway, p.id)).toBe('skipped');

    expect(fake.refunds).toHaveLength(0);
    expect((await payment(p.id)).refundId).toBe('rfnd_old');
  });

  it('never refunds a payment that is merely CAPTURED (the booking is still good)', async () => {
    const { payment: p } = await makePaid('CONFIRMED');
    expect(await issueRefund(fake.gateway, p.id)).toBe('skipped');
    expect(fake.refunds).toHaveLength(0);
    expect((await payment(p.id)).status).toBe('CAPTURED');
  });

  it('skips a payment that was never captured, and an id that does not exist', async () => {
    const { payment: p } = await makePaid('EXPIRED', 'CREATED');
    await prisma.payment.update({ where: { id: p.id }, data: { status: 'REFUND_REQUESTED' } });
    expect(await issueRefund(fake.gateway, p.id)).toBe('skipped');
    expect(await issueRefund(fake.gateway, randomUUID())).toBe('skipped');
    expect(fake.refunds).toHaveLength(0);
  });

  it('two concurrent attempts on one owed refund send exactly one', async () => {
    const { payment: p } = await makePaid('EXPIRED', 'CAPTURED');
    await prisma.payment.update({ where: { id: p.id }, data: { status: 'REFUND_REQUESTED' } });
    const outcomes = await Promise.all([issueRefund(fake.gateway, p.id), issueRefund(fake.gateway, p.id)]);
    expect(outcomes.sort()).toEqual(['refunded', 'skipped']);
    expect(fake.refunds).toHaveLength(1);
  });
});
