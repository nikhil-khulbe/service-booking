import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { loadEnv } from '../../src/config/env';
import { prisma } from '../../src/lib/prisma';
import { signAccessToken } from '../../src/modules/auth/tokens';
import { signCheckout } from '../../src/modules/payments/signatures';
import { fakeGateway } from '../helpers/fakeGateway';
import { clearBookings, createFixture } from '../helpers/fixtures';

type Fixture = Awaited<ReturnType<typeof createFixture>>;

const env = loadEnv();
const KEY_SECRET = env.RAZORPAY_KEY_SECRET!;
const DAY_MS = 86_400_000;
const istDate = (ms: number) => new Date(ms + 5.5 * 3_600_000).toISOString().slice(0, 10);
const DATE = istDate(Date.now() + 10 * DAY_MS);
const WEEKDAY = new Date(`${DATE}T00:00:00Z`).getUTCDay();
const ist = (hhmm: string) => new Date(`${DATE}T${hhmm}:00+05:30`);
const NOW = new Date(`${istDate(Date.now())}T08:00:00+05:30`);
const PRICE = 70_000;

const fake = fakeGateway();
const app = createApp(env, { now: () => NOW, gateway: fake.gateway });

let f: Fixture;
let customerToken: string;
let otherCustomerToken: string;
let providerToken: string;
let other: Fixture;

const book = (token = customerToken, key = `key-${randomUUID()}`, startAt = ist('10:00')) =>
  request(app)
    .post('/bookings')
    .set('Authorization', `Bearer ${token}`)
    .set('Idempotency-Key', key)
    .send({ providerId: f.provider.id, serviceId: f.service.id, startAt: startAt.toISOString(), address: 'a' });

const verify = (token: string | null, body: object) => {
  const req = request(app).post('/payments/verify');
  if (token) req.set('Authorization', `Bearer ${token}`);
  return req.send(body);
};

beforeAll(async () => {
  f = await createFixture();
  other = await createFixture();
  customerToken = await signAccessToken(env, f.customer);
  otherCustomerToken = await signAccessToken(env, other.customer);
  providerToken = await signAccessToken(env, f.providerUser);
  await prisma.providerService.create({ data: { providerId: f.provider.id, serviceId: f.service.id, pricePaise: PRICE } });
  await prisma.availabilityRule.create({
    data: { providerId: f.provider.id, weekday: WEEKDAY, startMinute: 9 * 60, endMinute: 17 * 60 },
  });
});
afterAll(async () => {
  await f.cleanup();
  await other.cleanup();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await clearBookings(f.provider.id);
  fake.orders.length = 0;
  fake.failCreateOrder = false;
});

describe('Razorpay order creation (POST /bookings)', () => {
  it('creates one order for the booking amount and returns it', async () => {
    const res = await book();

    expect(res.status).toBe(201);
    expect(fake.orders).toEqual([{ id: expect.any(String), amountPaise: PRICE, receipt: res.body.booking.id }]);
    expect(res.body.payment).toEqual({ orderId: fake.orders[0]!.id, amountPaise: PRICE, currency: 'INR' });

    const row = await prisma.payment.findUniqueOrThrow({ where: { razorpayOrderId: fake.orders[0]!.id } });
    expect(row).toMatchObject({ bookingId: res.body.booking.id, status: 'CREATED', amountPaise: PRICE, razorpayPaymentId: null });
  });

  it('returns the same order when the request is retried, without creating another', async () => {
    const key = `key-${randomUUID()}`;
    const first = await book(customerToken, key);
    const retry = await book(customerToken, key);

    expect(retry.status).toBe(200);
    expect(retry.body.payment.orderId).toBe(first.body.payment.orderId);
    expect(fake.orders).toHaveLength(1);
    expect(await prisma.payment.count({ where: { bookingId: first.body.booking.id } })).toBe(1);
  });

  it('finishes the job on retry if the first attempt died before saving the order', async () => {
    const key = `key-${randomUUID()}`;
    const first = await book(customerToken, key);
    await prisma.payment.deleteMany({ where: { bookingId: first.body.booking.id } }); // simulate the crash

    const retry = await book(customerToken, key);

    expect(retry.status).toBe(200);
    expect(retry.body.payment.orderId).not.toBe(first.body.payment.orderId);
    expect(fake.orders).toHaveLength(2);
  });

  it('cancels the booking and frees the slot when Razorpay fails', async () => {
    fake.failCreateOrder = true;
    const failed = await book();

    expect(failed.status).toBe(502);
    expect(failed.body.error.code).toBe('PAYMENT_PROVIDER_ERROR');
    const row = await prisma.booking.findFirstOrThrow({ where: { providerId: f.provider.id } });
    expect(row.status).toBe('CANCELLED');
    expect(row.expiresAt).toBeNull();
    expect(await prisma.payment.count({ where: { bookingId: row.id } })).toBe(0);

    fake.failCreateOrder = false;
    const retry = await book(); // a fresh attempt for the same slot works
    expect(retry.status).toBe(201);
  });

  it('does not create an order for a request that lost the slot', async () => {
    await book();
    const lost = await book(otherCustomerToken);

    expect(lost.status).toBe(409);
    expect(fake.orders).toHaveLength(1);
  });

  it('creates orders only for the single winner of 20 parallel requests', async () => {
    const tokens = await Promise.all(
      Array.from({ length: 20 }, async () => {
        const u = await prisma.user.create({
          data: { name: 'p', email: `par-${randomUUID()}@test.local`, passwordHash: 'x', role: 'CUSTOMER' },
        });
        return { id: u.id, token: await signAccessToken(env, u) };
      }),
    );
    try {
      const results = await Promise.all(tokens.map((t) => book(t.token)));
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      expect(fake.orders).toHaveLength(1);
    } finally {
      await clearBookings(f.provider.id);
      await prisma.user.deleteMany({ where: { id: { in: tokens.map((t) => t.id) } } });
    }
  });
});

describe('POST /payments/verify', () => {
  async function pendingBooking() {
    const res = await book();
    return { bookingId: res.body.booking.id as string, orderId: res.body.payment.orderId as string };
  }
  const signed = (orderId: string, paymentId = 'pay_test_1') => ({
    razorpay_order_id: orderId,
    razorpay_payment_id: paymentId,
    razorpay_signature: signCheckout(KEY_SECRET, orderId, paymentId),
  });

  it('accepts a valid signature but does NOT confirm the booking', async () => {
    const { bookingId, orderId } = await pendingBooking();
    const res = await verify(customerToken, signed(orderId));

    expect(res.status).toBe(200);
    expect(res.body.verified).toBe(true);
    expect(res.body.booking.status).toBe('PENDING_PAYMENT');

    const booking = await prisma.booking.findUniqueOrThrow({ where: { id: bookingId } });
    const payment = await prisma.payment.findUniqueOrThrow({ where: { razorpayOrderId: orderId } });
    expect(booking.status).toBe('PENDING_PAYMENT');
    expect(payment).toMatchObject({ status: 'CREATED', razorpayPaymentId: null });
  });

  it('reports the current status, so the app sees CONFIRMED once the webhook has run', async () => {
    const { bookingId, orderId } = await pendingBooking();
    await prisma.booking.update({ where: { id: bookingId }, data: { status: 'CONFIRMED', expiresAt: null } });

    const res = await verify(customerToken, signed(orderId));
    expect(res.body.booking.status).toBe('CONFIRMED');
  });

  it.each([
    ['a signature for another payment id', (o: string) => ({ ...signed(o), razorpay_payment_id: 'pay_other' })],
    ['a garbage signature', (o: string) => ({ ...signed(o), razorpay_signature: 'deadbeef' })],
    ['a signature made with the wrong secret', (o: string) => ({ ...signed(o), razorpay_signature: signCheckout('wrong', o, 'pay_test_1') })],
  ])('returns 400 INVALID_SIGNATURE for %s', async (_label, make) => {
    const { bookingId, orderId } = await pendingBooking();
    const res = await verify(customerToken, make(orderId));

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_SIGNATURE');
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: bookingId } })).status).toBe('PENDING_PAYMENT');
  });

  it('treats another customer’s order, and an unknown one, as not found', async () => {
    const { orderId } = await pendingBooking();
    expect((await verify(otherCustomerToken, signed(orderId))).status).toBe(404);
    expect((await verify(customerToken, signed('order_unknown'))).status).toBe(404);
  });

  it('needs a login, the CUSTOMER role and a complete body', async () => {
    const { orderId } = await pendingBooking();
    expect((await verify(null, signed(orderId))).status).toBe(401);
    expect((await verify(providerToken, signed(orderId))).status).toBe(403);

    const res = await verify(customerToken, { razorpay_order_id: orderId });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});
