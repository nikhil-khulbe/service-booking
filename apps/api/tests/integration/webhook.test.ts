import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { loadEnv } from '../../src/config/env';
import { prisma } from '../../src/lib/prisma';
import { signWebhook } from '../../src/modules/payments/signatures';
import { fakeGateway } from '../helpers/fakeGateway';
import { clearBookings, createFixture } from '../helpers/fixtures';

type Fixture = Awaited<ReturnType<typeof createFixture>>;

const env = loadEnv();
const SECRET = env.RAZORPAY_WEBHOOK_SECRET!;
const fake = fakeGateway();
const app = createApp(env, { gateway: fake.gateway });

let f: Fixture;
const ist = (hhmm: string) => new Date(`2027-04-05T${hhmm}:00+05:30`);

type BookingStatus = 'PENDING_PAYMENT' | 'CONFIRMED' | 'EXPIRED' | 'CANCELLED';

async function makeOrder(status: BookingStatus = 'PENDING_PAYMENT') {
  const booking = await prisma.booking.create({
    data: {
      customerId: f.customer.id, providerId: f.provider.id, serviceId: f.service.id,
      startAt: ist('10:00'), endAt: ist('11:00'), status, amountPaise: 50000, address: 'a',
      expiresAt: status === 'PENDING_PAYMENT' ? new Date(Date.now() + 600_000) : null,
    },
  });
  const payment = await prisma.payment.create({
    data: { bookingId: booking.id, razorpayOrderId: `order_${randomUUID().slice(0, 12)}`, amountPaise: 50000 },
  });
  return { booking, payment };
}

function capturedBody(orderId: string, paymentId = `pay_${randomUUID().slice(0, 12)}`, amount = 50000) {
  return JSON.stringify({
    entity: 'event',
    event: 'payment.captured',
    payload: { payment: { entity: { id: paymentId, order_id: orderId, amount, status: 'captured' } } },
  });
}

function deliver(body: string, opts: { eventId?: string | null; signature?: string | null; secret?: string } = {}) {
  const req = request(app).post('/payments/webhook').set('Content-Type', 'application/json');
  const signature = opts.signature === undefined ? signWebhook(opts.secret ?? SECRET, body) : opts.signature;
  if (signature !== null) req.set('X-Razorpay-Signature', signature);
  const eventId = opts.eventId === undefined ? `evt_${randomUUID()}` : opts.eventId;
  if (eventId !== null) req.set('X-Razorpay-Event-Id', eventId);
  return req.send(body);
}

const booking = (id: string) => prisma.booking.findUniqueOrThrow({ where: { id } });
const payment = (id: string) => prisma.payment.findUniqueOrThrow({ where: { id } });
const eventCount = (eventId: string) => prisma.webhookEvent.count({ where: { eventId } });

beforeAll(async () => {
  f = await createFixture();
});
afterAll(async () => {
  await prisma.webhookEvent.deleteMany({ where: { type: { in: ['payment.captured', 'payment.failed'] }, payload: { path: ['test'], equals: 'webhook' } } });
  await f.cleanup();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await clearBookings(f.provider.id);
});

describe('POST /payments/webhook: payment.captured', () => {
  it('confirms the booking and records the payment and the event', async () => {
    const { booking: b, payment: p } = await makeOrder();
    const eventId = `evt_${randomUUID()}`;
    const body = capturedBody(p.razorpayOrderId, 'pay_abc');

    const res = await deliver(body, { eventId });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('confirmed');
    expect(await booking(b.id)).toMatchObject({ status: 'CONFIRMED', expiresAt: null });
    expect(await payment(p.id)).toMatchObject({ status: 'CAPTURED', razorpayPaymentId: 'pay_abc' });
    const evt = await prisma.webhookEvent.findUniqueOrThrow({ where: { eventId } });
    expect(evt.type).toBe('payment.captured');
    expect(evt.processedAt).not.toBeNull();
    await prisma.webhookEvent.delete({ where: { eventId } });
  });

  it('applies the same event delivered three times exactly once (plan test 2)', async () => {
    const { booking: b, payment: p } = await makeOrder();
    const eventId = `evt_${randomUUID()}`;
    const body = capturedBody(p.razorpayOrderId, 'pay_replay');

    const first = await deliver(body, { eventId });
    const afterFirst = await booking(b.id);
    const second = await deliver(body, { eventId });
    const third = await deliver(body, { eventId });

    expect([first.status, second.status, third.status]).toEqual([200, 200, 200]);
    expect([first.body.status, second.body.status, third.body.status]).toEqual(['confirmed', 'duplicate', 'duplicate']);
    // Nothing was written after the first delivery: not even updated_at moved.
    expect((await booking(b.id)).updatedAt).toEqual(afterFirst.updatedAt);
    expect((await booking(b.id)).status).toBe('CONFIRMED');
    expect(await eventCount(eventId)).toBe(1);
    await prisma.webhookEvent.delete({ where: { eventId } });
  });

  it('applies one event delivered five times at once exactly once', async () => {
    const { booking: b, payment: p } = await makeOrder();
    const eventId = `evt_${randomUUID()}`;
    const body = capturedBody(p.razorpayOrderId);

    const results = await Promise.all(Array.from({ length: 5 }, () => deliver(body, { eventId })));

    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
    expect(results.filter((r) => r.body.status === 'confirmed')).toHaveLength(1);
    expect(results.filter((r) => r.body.status === 'duplicate')).toHaveLength(4);
    expect((await booking(b.id)).status).toBe('CONFIRMED');
    await prisma.webhookEvent.delete({ where: { eventId } });
  });

  it('treats a different event id for the same payment as already applied', async () => {
    const { payment: p } = await makeOrder();
    const body = capturedBody(p.razorpayOrderId, 'pay_same');
    const ids = [`evt_${randomUUID()}`, `evt_${randomUUID()}`];

    expect((await deliver(body, { eventId: ids[0]! })).body.status).toBe('confirmed');
    expect((await deliver(body, { eventId: ids[1]! })).body.status).toBe('already_applied');
    await prisma.webhookEvent.deleteMany({ where: { eventId: { in: ids } } });
  });

  it('recognises a replay by body hash when the event id header is missing', async () => {
    const { payment: p } = await makeOrder();
    const body = capturedBody(p.razorpayOrderId);

    const first = await deliver(body, { eventId: null });
    const second = await deliver(body, { eventId: null });

    expect([first.body.status, second.body.status]).toEqual(['confirmed', 'duplicate']);
    await prisma.webhookEvent.deleteMany({ where: { eventId: { startsWith: 'body:' } } });
  });
});

describe('POST /payments/webhook: signature (plan test 3)', () => {
  async function expectUntouched(b: { id: string }, p: { id: string }, eventId: string) {
    expect((await booking(b.id)).status).toBe('PENDING_PAYMENT');
    expect(await payment(p.id)).toMatchObject({ status: 'CREATED', razorpayPaymentId: null });
    expect(await eventCount(eventId)).toBe(0);
  }

  it('rejects a body that was changed after signing', async () => {
    const { booking: b, payment: p } = await makeOrder();
    const eventId = `evt_${randomUUID()}`;
    const original = capturedBody(p.razorpayOrderId, 'pay_x', 50000);
    const tampered = capturedBody(p.razorpayOrderId, 'pay_x', 100);

    const res = await deliver(tampered, { eventId, signature: signWebhook(SECRET, original) });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_SIGNATURE');
    await expectUntouched(b, p, eventId);
  });

  it('rejects a missing signature, a garbage one, and one made with the wrong secret', async () => {
    const { booking: b, payment: p } = await makeOrder();
    const eventId = `evt_${randomUUID()}`;
    const body = capturedBody(p.razorpayOrderId);

    for (const opts of [{ signature: null }, { signature: 'abc' }, { secret: 'not-the-secret' }]) {
      const res = await deliver(body, { eventId, ...opts });
      expect(res.status, JSON.stringify(opts)).toBe(400);
      expect(res.body.error.code).toBe('INVALID_SIGNATURE');
    }
    await expectUntouched(b, p, eventId);
  });

  it('checks the exact bytes: a re-spaced copy of the same JSON does not match the signature', async () => {
    const { booking: b, payment: p } = await makeOrder();
    const eventId = `evt_${randomUUID()}`;
    const compact = capturedBody(p.razorpayOrderId, 'pay_y');
    const respaced = JSON.stringify(JSON.parse(compact), null, 2);

    const res = await deliver(respaced, { eventId, signature: signWebhook(SECRET, compact) });

    expect(res.status).toBe(400);
    await expectUntouched(b, p, eventId);
  });

  it('does not record or act on an unsigned event, even for an unknown event type', async () => {
    const eventId = `evt_${randomUUID()}`;
    const res = await deliver(JSON.stringify({ event: 'payment.failed' }), { eventId, signature: 'bad' });
    expect(res.status).toBe(400);
    expect(await eventCount(eventId)).toBe(0);
  });

  it('is not protected by a login: the signature is the credential', async () => {
    const { payment: p } = await makeOrder();
    const res = await deliver(capturedBody(p.razorpayOrderId)); // no Authorization header
    expect(res.status).toBe(200);
    await prisma.webhookEvent.deleteMany({ where: { payload: { path: ['payload', 'payment', 'entity', 'order_id'], equals: p.razorpayOrderId } } });
  });
});

describe('POST /payments/webhook: other deliveries', () => {
  it('acknowledges but ignores event types it does not act on', async () => {
    const { booking: b } = await makeOrder();
    const eventId = `evt_${randomUUID()}`;
    const res = await deliver(JSON.stringify({ event: 'payment.failed', test: 'webhook' }), { eventId });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ignored');
    expect((await booking(b.id)).status).toBe('PENDING_PAYMENT');
    expect(await eventCount(eventId)).toBe(1); // recorded, so a replay is still recognised
  });

  it('acknowledges a capture for an order it does not know', async () => {
    const res = await deliver(capturedBody('order_unknown'));
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ignored');
  });

  it('returns 400 for a validly signed body that is not JSON', async () => {
    const res = await deliver('not json');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('returns 400 for a validly signed capture with missing fields, without recording it', async () => {
    const eventId = `evt_${randomUUID()}`;
    const res = await deliver(JSON.stringify({ event: 'payment.captured', payload: {} }), { eventId });
    expect(res.status).toBe(400);
    expect(await eventCount(eventId)).toBe(0);
  });

  it('refunds a payment and leaves the booking alone when it cannot be confirmed', async () => {
    for (const status of ['EXPIRED', 'CANCELLED'] as const) {
      const { booking: b, payment: p } = await makeOrder(status);
      const res = await deliver(capturedBody(p.razorpayOrderId, `pay_late_${status}`));

      expect(res.body.status, status).toBe('refund_requested');
      expect((await booking(b.id)).status).toBe(status);
      // The refund itself is covered in refunds.test.ts; here the fake gateway just accepts it.
      expect(await payment(p.id)).toMatchObject({ status: 'REFUNDED', razorpayPaymentId: `pay_late_${status}` });
      await clearBookings(f.provider.id);
    }
  });

  it('refuses to confirm when the paid amount differs from the order amount', async () => {
    const { booking: b, payment: p } = await makeOrder();
    const res = await deliver(capturedBody(p.razorpayOrderId, 'pay_short', 100));
    expect(res.body.status).toBe('refund_requested');
    expect((await booking(b.id)).status).toBe('PENDING_PAYMENT');
  });
});
