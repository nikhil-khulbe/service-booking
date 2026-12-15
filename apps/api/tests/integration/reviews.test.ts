import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { loadEnv } from '../../src/config/env';
import { prisma } from '../../src/lib/prisma';
import { signAccessToken } from '../../src/modules/auth/tokens';
import { clearBookings, createFixture } from '../helpers/fixtures';

type Fixture = Awaited<ReturnType<typeof createFixture>>;
type Status = 'CONFIRMED' | 'COMPLETED' | 'CANCELLED' | 'PENDING_PAYMENT';

const env = loadEnv();
const app = createApp(env);
let f: Fixture;
let other: Fixture;
const token = {} as Record<'customer' | 'otherCustomer' | 'provider', string>;

beforeAll(async () => {
  f = await createFixture();
  other = await createFixture();
  token.customer = await signAccessToken(env, f.customer);
  token.otherCustomer = await signAccessToken(env, other.customer);
  token.provider = await signAccessToken(env, f.providerUser);
});
afterAll(async () => {
  await f.cleanup();
  await other.cleanup();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await prisma.review.deleteMany({ where: { booking: { providerId: f.provider.id } } });
  await clearBookings(f.provider.id);
  await prisma.provider.update({ where: { id: f.provider.id }, data: { ratingAvg: 0, ratingCount: 0 } });
});

let n = 0;
/** COMPLETED bookings leave no_overlap, so many can share a slot; give each its own day anyway. */
function makeBooking(status: Status = 'COMPLETED') {
  const start = new Date(Date.UTC(2027, 5, 1 + (n++ % 25), 5, 0));
  return prisma.booking.create({
    data: {
      customerId: f.customer.id, providerId: f.provider.id, serviceId: f.service.id,
      startAt: start, endAt: new Date(start.getTime() + 3_600_000),
      status, amountPaise: 50000, address: 'a',
      expiresAt: status === 'PENDING_PAYMENT' ? new Date(Date.now() + 600_000) : null,
    },
  });
}
const review = (id: string, body: unknown, t = token.customer) =>
  request(app).post(`/bookings/${id}/review`).set('Authorization', `Bearer ${t}`).send(body as object);
const providerRow = () => prisma.provider.findUniqueOrThrow({ where: { id: f.provider.id } });

describe('POST /bookings/:id/review', () => {
  it('stores the review and updates the provider rating in the same step', async () => {
    const b = await makeBooking();
    const res = await review(b.id, { rating: 4, comment: '  Great work  ' });

    expect(res.status).toBe(201);
    expect(res.body.review).toMatchObject({ bookingId: b.id, rating: 4, comment: 'Great work' });
    const p = await providerRow();
    expect(Number(p.ratingAvg)).toBe(4);
    expect(p.ratingCount).toBe(1);
  });

  it('keeps a running average across reviews, rounded to 2 places', async () => {
    for (const rating of [5, 4, 4]) await review((await makeBooking()).id, { rating });
    const p = await providerRow();
    expect(Number(p.ratingAvg)).toBe(4.33);
    expect(p.ratingCount).toBe(3);
  });

  it('gets the right average when reviews arrive in parallel', async () => {
    const bookings = await Promise.all([1, 2, 3, 4, 5, 5, 3, 2].map(() => makeBooking()));
    const ratings = [1, 2, 3, 4, 5, 5, 3, 2];
    const results = await Promise.all(bookings.map((b, i) => review(b.id, { rating: ratings[i] })));

    expect(results.map((r) => r.status)).toEqual(Array(8).fill(201));
    const p = await providerRow();
    expect(p.ratingCount).toBe(8);
    expect(Number(p.ratingAvg)).toBe(3.13); // 25 / 8
  });

  it('allows one review per booking, even when two arrive together', async () => {
    const b = await makeBooking();
    const results = await Promise.all([review(b.id, { rating: 5 }), review(b.id, { rating: 1 })]);

    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    const loser = results.find((r) => r.status === 409)!;
    expect(loser.body.error).toMatchObject({ code: 'REVIEW_NOT_ALLOWED', details: { reason: 'ALREADY_REVIEWED' } });
    expect((await providerRow()).ratingCount).toBe(1);
  });

  it('only accepts completed bookings', async () => {
    for (const status of ['CONFIRMED', 'CANCELLED', 'PENDING_PAYMENT'] as const) {
      const b = await makeBooking(status);
      const res = await review(b.id, { rating: 5 });
      expect(res.status, status).toBe(409);
      expect(res.body.error.details).toEqual({ reason: 'NOT_COMPLETED' });
    }
    expect((await providerRow()).ratingCount).toBe(0);
  });

  it('validates the rating and comment', async () => {
    const b = await makeBooking();
    for (const body of [{}, { rating: 0 }, { rating: 6 }, { rating: 3.5 }, { rating: '5' }, { rating: 5, comment: 'x'.repeat(1001) }]) {
      const res = await review(b.id, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    expect((await review(b.id, { rating: 5 })).body.review.comment).toBe(''); // comment is optional
  });

  it("is a 404 for someone else's booking or a missing one, 403 for a provider, 401 logged out", async () => {
    const b = await makeBooking();
    expect((await review(b.id, { rating: 5 }, token.otherCustomer)).status).toBe(404);
    expect((await review(randomUUID(), { rating: 5 })).status).toBe(404);
    expect((await review(b.id, { rating: 5 }, token.provider)).status).toBe(403);
    expect((await request(app).post(`/bookings/${b.id}/review`).send({ rating: 5 })).status).toBe(401);
    expect(await prisma.review.count({ where: { bookingId: b.id } })).toBe(0);
  });

  it('shows the new rating in the provider list', async () => {
    await prisma.providerService.create({ data: { providerId: f.provider.id, serviceId: f.service.id, pricePaise: 50000 } });
    await review((await makeBooking()).id, { rating: 2 });
    const res = await request(app).get(`/services/${f.service.id}/providers`);
    expect(res.body.providers[0]).toMatchObject({ id: f.provider.id, ratingAvg: 2, ratingCount: 1 });
    await prisma.providerService.deleteMany({ where: { providerId: f.provider.id } });
  });

  it('shows names and a reviewed flag on the booking, for the customer and the provider', async () => {
    const b = await makeBooking();
    const read = (t: string) => request(app).get(`/bookings/${b.id}`).set('Authorization', `Bearer ${t}`);

    expect((await read(token.customer)).body.booking).toMatchObject({
      serviceName: f.service.name, providerName: 'Test Provider', customerName: 'Test Customer', reviewed: false,
    });
    await review(b.id, { rating: 5 });
    expect((await read(token.customer)).body.booking.reviewed).toBe(true);
    expect((await read(token.provider)).body.booking.reviewed).toBe(true);
    const list = await request(app).get('/bookings').set('Authorization', `Bearer ${token.customer}`);
    expect(list.body.bookings[0]).toMatchObject({ serviceName: f.service.name, reviewed: true });
  });
});
