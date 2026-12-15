import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { loadEnv } from '../../src/config/env';
import { prisma } from '../../src/lib/prisma';
import { signAccessToken } from '../../src/modules/auth/tokens';
import { clearBookings, createFixture } from '../helpers/fixtures';

type Fixture = Awaited<ReturnType<typeof createFixture>>;
type Status = 'PENDING_PAYMENT' | 'CONFIRMED' | 'COMPLETED' | 'CANCELLED' | 'REFUNDED' | 'EXPIRED';

const env = loadEnv();
const DAY_MS = 86_400_000;
const istDate = (ms: number) => new Date(ms + 5.5 * 3_600_000).toISOString().slice(0, 10);
const DATE = istDate(Date.now() + 10 * DAY_MS);
const ist = (hhmm: string) => new Date(`${DATE}T${hhmm}:00+05:30`);

// The booking under test starts at 10:00 on DATE.
const beforeStart = createApp(env, { now: () => ist('08:00') });
const afterStart = createApp(env, { now: () => ist('13:00') });

let f: Fixture;
let other: Fixture; // an unrelated customer and provider
const tokens = {} as Record<'customer' | 'provider' | 'otherCustomer' | 'otherProvider', string>;

const as = (app: typeof afterStart, token: string) => ({
  post: (url: string) => request(app).post(url).set('Authorization', `Bearer ${token}`),
});

function makeBooking(status: Status, expiresAt: Date | null = null) {
  return prisma.booking.create({
    data: {
      customerId: f.customer.id,
      providerId: f.provider.id,
      serviceId: f.service.id,
      startAt: ist('10:00'),
      endAt: ist('11:00'),
      status,
      amountPaise: 50000,
      address: 'addr',
      expiresAt,
    },
  });
}

beforeAll(async () => {
  f = await createFixture();
  other = await createFixture();
  tokens.customer = await signAccessToken(env, f.customer);
  tokens.provider = await signAccessToken(env, f.providerUser);
  tokens.otherCustomer = await signAccessToken(env, other.customer);
  tokens.otherProvider = await signAccessToken(env, other.providerUser);
});
afterAll(async () => {
  await f.cleanup();
  await other.cleanup();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await clearBookings(f.provider.id);
});

describe('POST /bookings/:id/cancel', () => {
  it('cancels a pending booking, ends the hold and frees the slot', async () => {
    const b = await makeBooking('PENDING_PAYMENT', new Date(Date.now() + 600_000));
    const res = await as(afterStart, tokens.customer).post(`/bookings/${b.id}/cancel`);

    expect(res.status).toBe(200);
    expect(res.body.booking).toMatchObject({ id: b.id, status: 'CANCELLED', expiresAt: null });
    // The database now accepts another booking for that very slot.
    await expect(makeBooking('PENDING_PAYMENT')).resolves.toBeTruthy();
  });

  it('returns 409 ILLEGAL_TRANSITION for a booking that is already over', async () => {
    for (const status of ['CANCELLED', 'EXPIRED', 'COMPLETED', 'REFUNDED'] as const) {
      const b = await makeBooking(status);
      const res = await as(afterStart, tokens.customer).post(`/bookings/${b.id}/cancel`);
      expect(res.status, status).toBe(409);
      expect(res.body.error.code).toBe('ILLEGAL_TRANSITION');
      await prisma.booking.delete({ where: { id: b.id } });
    }
  });

  it('is a 404 for another customer, 403 for a provider, 401 without a login', async () => {
    const b = await makeBooking('PENDING_PAYMENT');
    expect((await as(afterStart, tokens.otherCustomer).post(`/bookings/${b.id}/cancel`)).status).toBe(404);
    expect((await as(afterStart, tokens.provider).post(`/bookings/${b.id}/cancel`)).status).toBe(403);
    expect((await request(afterStart).post(`/bookings/${b.id}/cancel`)).status).toBe(401);
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: b.id } })).status).toBe('PENDING_PAYMENT');
  });

  it('is a 404 for a booking that does not exist and 400 for a malformed id', async () => {
    expect((await as(afterStart, tokens.customer).post(`/bookings/${randomUUID()}/cancel`)).status).toBe(404);
    expect((await as(afterStart, tokens.customer).post('/bookings/nope/cancel')).status).toBe(400);
  });

  it('lets exactly one of two parallel cancels succeed', async () => {
    const b = await makeBooking('PENDING_PAYMENT');
    const results = await Promise.all([
      as(afterStart, tokens.customer).post(`/bookings/${b.id}/cancel`),
      as(afterStart, tokens.customer).post(`/bookings/${b.id}/cancel`),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  });
});

describe('POST /bookings/:id/complete', () => {
  it('completes a paid booking after it started', async () => {
    const b = await makeBooking('CONFIRMED');
    const res = await as(afterStart, tokens.provider).post(`/bookings/${b.id}/complete`);
    expect(res.status).toBe(200);
    expect(res.body.booking.status).toBe('COMPLETED');
  });

  it('refuses to complete before the start time', async () => {
    const b = await makeBooking('CONFIRMED');
    const res = await as(beforeStart, tokens.provider).post(`/bookings/${b.id}/complete`);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: 'ILLEGAL_TRANSITION', details: { reason: 'BEFORE_START' } });
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: b.id } })).status).toBe('CONFIRMED');
  });

  it('returns 409 when completing a CANCELLED booking (plan test 5)', async () => {
    const b = await makeBooking('CANCELLED');
    const res = await as(afterStart, tokens.provider).post(`/bookings/${b.id}/complete`);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ILLEGAL_TRANSITION');
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: b.id } })).status).toBe('CANCELLED');
  });

  it('returns 409 for unpaid, already completed, refunded and expired bookings', async () => {
    for (const status of ['PENDING_PAYMENT', 'COMPLETED', 'REFUNDED', 'EXPIRED'] as const) {
      const b = await makeBooking(status);
      const res = await as(afterStart, tokens.provider).post(`/bookings/${b.id}/complete`);
      expect(res.status, status).toBe(409);
      await prisma.booking.delete({ where: { id: b.id } });
    }
  });

  it('is a 403 for a customer and a 404 for a different provider', async () => {
    const b = await makeBooking('CONFIRMED');
    expect((await as(afterStart, tokens.customer).post(`/bookings/${b.id}/complete`)).status).toBe(403);
    expect((await as(afterStart, tokens.otherProvider).post(`/bookings/${b.id}/complete`)).status).toBe(404);
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: b.id } })).status).toBe('CONFIRMED');
  });
});
