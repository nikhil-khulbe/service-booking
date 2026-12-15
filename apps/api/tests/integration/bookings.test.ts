import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { loadEnv } from '../../src/config/env';
import { prisma } from '../../src/lib/prisma';
import { signAccessToken } from '../../src/modules/auth/tokens';
import { fakeGateway } from '../helpers/fakeGateway';
import { clearBookings, createFixture } from '../helpers/fixtures';

type Fixture = Awaited<ReturnType<typeof createFixture>>;

const env = loadEnv();
const DAY_MS = 86_400_000;
const istDate = (ms: number) => new Date(ms + 5.5 * 3_600_000).toISOString().slice(0, 10);
const DATE = istDate(Date.now() + 10 * DAY_MS);
const WEEKDAY = new Date(`${DATE}T00:00:00Z`).getUTCDay();
const ist = (hhmm: string, date = DATE) => new Date(`${date}T${hhmm}:00+05:30`);
const PRICE = 70_000; // the provider's price; the service's base price is 50_000

// The clock is pinned to "now" at 08:00 IST today so every test date is comfortably in the future.
const NOW = ist('08:00', istDate(Date.now()));
const fake = fakeGateway();
const app = createApp(env, { now: () => NOW, gateway: fake.gateway });

let f: Fixture;
const extraUsers: string[] = [];

async function newCustomer() {
  const tag = randomUUID().slice(0, 8);
  const user = await prisma.user.create({
    data: { name: `Cust ${tag}`, email: `cust-${tag}@test.local`, passwordHash: 'x', role: 'CUSTOMER' },
  });
  extraUsers.push(user.id);
  return { id: user.id, token: await signAccessToken(env, user) };
}

type Body = Partial<{ providerId: string; serviceId: string; startAt: string; address: string }>;

function post(token: string, key: string | undefined, body: Body = {}) {
  const req = request(app).post('/bookings').set('Authorization', `Bearer ${token}`);
  if (key !== undefined) req.set('Idempotency-Key', key);
  return req.send({
    providerId: f.provider.id,
    serviceId: f.service.id,
    startAt: ist('10:00').toISOString(),
    address: '12 MG Road',
    ...body,
  });
}
const key = () => `key-${randomUUID()}`;

let customer: { id: string; token: string };
let providerToken: string;

beforeAll(async () => {
  f = await createFixture(); // 60-minute service
  customer = { id: f.customer.id, token: await signAccessToken(env, f.customer) };
  providerToken = await signAccessToken(env, f.providerUser);
  await prisma.providerService.create({
    data: { providerId: f.provider.id, serviceId: f.service.id, pricePaise: PRICE },
  });
  await prisma.availabilityRule.createMany({
    data: [
      { providerId: f.provider.id, weekday: WEEKDAY, startMinute: 9 * 60, endMinute: 12 * 60 },
      { providerId: f.provider.id, weekday: WEEKDAY, startMinute: 14 * 60, endMinute: 16 * 60 },
    ],
  });
});

afterAll(async () => {
  await f.cleanup();
  await prisma.user.deleteMany({ where: { id: { in: extraUsers } } });
  await prisma.$disconnect();
});

// Each test starts with an empty calendar for the provider.
beforeEach(async () => {
  await clearBookings(f.provider.id);
});

describe('POST /bookings', () => {
  it('creates a PENDING_PAYMENT hold with server-side price, end time and expiry', async () => {
    const res = await post(customer.token, key(), {
      // None of these are the client's to choose; they must be ignored.
      ...({ amountPaise: 1, endAt: ist('23:00').toISOString(), status: 'CONFIRMED' } as object),
    });

    expect(res.status).toBe(201);
    expect(res.body.booking).toMatchObject({
      customerId: customer.id,
      providerId: f.provider.id,
      status: 'PENDING_PAYMENT',
      amountPaise: PRICE,
      address: '12 MG Road',
      startAt: ist('10:00').toISOString(),
      endAt: ist('11:00').toISOString(),
      expiresAt: new Date(NOW.getTime() + 10 * 60_000).toISOString(),
    });
  });

  it('requires a login and the CUSTOMER role', async () => {
    const anon = await request(app).post('/bookings').set('Idempotency-Key', key()).send({});
    expect(anon.status).toBe(401);

    const asProvider = await post(providerToken, key());
    expect(asProvider.status).toBe(403);
    expect(asProvider.body.error.code).toBe('FORBIDDEN');
  });

  describe('slot conflicts (decided by the no_overlap constraint)', () => {
    it('rejects the same slot with 409 SLOT_TAKEN', async () => {
      const other = await newCustomer();
      expect((await post(customer.token, key())).status).toBe(201);

      const res = await post(other.token, key());
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('SLOT_TAKEN');
    });

    it('rejects a partially overlapping slot', async () => {
      await post(customer.token, key());
      const res = await post(customer.token, key(), { startAt: ist('10:30').toISOString() });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('SLOT_TAKEN');
    });

    it('allows back-to-back bookings', async () => {
      await post(customer.token, key());
      expect((await post(customer.token, key(), { startAt: ist('11:00').toISOString() })).status).toBe(201);
      expect((await post(customer.token, key(), { startAt: ist('09:00').toISOString() })).status).toBe(201);
    });

    it('frees the slot once the earlier booking is EXPIRED or CANCELLED', async () => {
      const first = await post(customer.token, key());
      await prisma.booking.update({ where: { id: first.body.booking.id }, data: { status: 'EXPIRED' } });
      const second = await post(customer.token, key());
      expect(second.status).toBe(201);
      await prisma.booking.update({ where: { id: second.body.booking.id }, data: { status: 'CANCELLED' } });
      expect((await post(customer.token, key())).status).toBe(201);
    });

    it('lets exactly one of 20 parallel requests for one slot win', async () => {
      const customers = await Promise.all(Array.from({ length: 20 }, newCustomer));

      const results = await Promise.all(customers.map((c) => post(c.token, key())));

      const statuses = results.map((r) => r.status);
      expect(statuses.filter((s) => s === 201)).toHaveLength(1);
      expect(statuses.filter((s) => s === 409)).toHaveLength(19);
      for (const r of results.filter((r) => r.status === 409)) {
        expect(r.body.error.code).toBe('SLOT_TAKEN');
      }
      const rows = await prisma.booking.count({
        where: { providerId: f.provider.id, startAt: ist('10:00') },
      });
      expect(rows).toBe(1);
    });
  });

  describe('outside the provider’s availability: 409 SLOT_UNAVAILABLE', () => {
    it.each([
      ['before the working day', '08:00'],
      ['between shifts', '12:30'],
      ['after the working day', '20:00'],
      ['off the 30-minute grid', '09:10'],
      ['running past the end of a shift', '11:30'],
    ])('rejects a start %s', async (_label, time) => {
      const res = await post(customer.token, key(), { startAt: ist(time).toISOString() });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('SLOT_UNAVAILABLE');
    });

    it('rejects a day the provider does not work', async () => {
      const nextDay = istDate(Date.now() + 11 * DAY_MS);
      const res = await post(customer.token, key(), { startAt: ist('10:00', nextDay).toISOString() });
      expect(res.body.error.code).toBe('SLOT_UNAVAILABLE');
    });

    it('rejects a time inside the one-hour lead time', async () => {
      // Pretend it is 09:30 on the day: 10:00 is only 30 minutes away.
      const late = createApp(env, { now: () => ist('09:30'), gateway: fake.gateway });
      const res = await request(late)
        .post('/bookings')
        .set('Authorization', `Bearer ${customer.token}`)
        .set('Idempotency-Key', key())
        .send({ providerId: f.provider.id, serviceId: f.service.id, startAt: ist('10:00').toISOString(), address: 'a' });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('SLOT_UNAVAILABLE');
    });

    it('rejects a time more than 60 days ahead', async () => {
      const far = istDate(Date.now() + 90 * DAY_MS);
      const res = await post(customer.token, key(), { startAt: ist('10:00', far).toISOString() });
      expect(res.body.error.code).toBe('SLOT_UNAVAILABLE');
    });

    it('returns 404 when the provider does not offer the service', async () => {
      const stranger = await createFixture();
      const res = await post(customer.token, key(), { serviceId: stranger.service.id });
      expect(res.status).toBe(404);
      await stranger.cleanup();
    });
  });

  describe('Idempotency-Key', () => {
    it('returns the original booking when the same request is retried', async () => {
      const k = key();
      const first = await post(customer.token, k);
      const retry = await post(customer.token, k);

      expect(first.status).toBe(201);
      expect(retry.status).toBe(200);
      expect(retry.body.booking.id).toBe(first.body.booking.id);
      expect(await prisma.booking.count({ where: { providerId: f.provider.id } })).toBe(1);
    });

    it('still replays after the booking has moved on', async () => {
      const k = key();
      const first = await post(customer.token, k);
      await prisma.booking.update({ where: { id: first.body.booking.id }, data: { status: 'CANCELLED' } });
      const retry = await post(customer.token, k);
      expect(retry.status).toBe(200);
      expect(retry.body.booking.status).toBe('CANCELLED');
    });

    it('returns 409 IDEMPOTENCY_CONFLICT when the key is reused for something else', async () => {
      const k = key();
      await post(customer.token, k);
      const res = await post(customer.token, k, { startAt: ist('11:00').toISOString() });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
    });

    it('keeps keys separate per customer', async () => {
      const other = await newCustomer();
      const k = key();
      await post(customer.token, k);
      // Same key, different customer, different slot: a fresh booking, not a replay.
      const res = await post(other.token, k, { startAt: ist('11:00').toISOString() });
      expect(res.status).toBe(201);
    });

    it('creates one booking when the same key arrives five times at once', async () => {
      const k = key();
      const results = await Promise.all(Array.from({ length: 5 }, () => post(customer.token, k)));

      const ids = new Set(results.map((r) => r.body.booking?.id));
      expect(ids.size).toBe(1);
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      expect(results.filter((r) => r.status === 200)).toHaveLength(4);
      expect(await prisma.booking.count({ where: { providerId: f.provider.id } })).toBe(1);
    });

    it('is required', async () => {
      const res = await post(customer.token, undefined);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(res.body.error.details.fieldErrors).toHaveProperty('idempotencyKey');
    });
  });

  describe('validation', () => {
    it.each([
      ['a startAt without an offset', { startAt: '2027-03-01T10:00:00' }, 'startAt'],
      ['a startAt that is not a date', { startAt: 'tomorrow' }, 'startAt'],
      ['a provider id that is not a UUID', { providerId: 'abc' }, 'providerId'],
      ['a blank address', { address: '   ' }, 'address'],
      ['an address over 500 characters', { address: 'x'.repeat(501) }, 'address'],
    ])('rejects %s', async (_label, body, field) => {
      const res = await post(customer.token, key(), body);
      expect(res.status).toBe(400);
      expect(res.body.error.details.fieldErrors).toHaveProperty(field);
    });
  });
});

describe('GET /bookings', () => {
  it('shows a customer only their own bookings', async () => {
    const other = await newCustomer();
    const mine = await post(customer.token, key());
    await post(other.token, key(), { startAt: ist('11:00').toISOString() });

    const list = await request(app).get('/bookings').set('Authorization', `Bearer ${customer.token}`);
    expect(list.body.bookings.map((b: { id: string }) => b.id)).toEqual([mine.body.booking.id]);
  });

  it('shows a provider the bookings made with them', async () => {
    const made = await post(customer.token, key());
    const list = await request(app).get('/bookings').set('Authorization', `Bearer ${providerToken}`);
    expect(list.body.bookings.map((b: { id: string }) => b.id)).toEqual([made.body.booking.id]);
  });

  it('returns a single booking to its owners and 404 to anyone else', async () => {
    const other = await newCustomer();
    const made = await post(customer.token, key());
    const url = `/bookings/${made.body.booking.id}`;

    const owner = await request(app).get(url).set('Authorization', `Bearer ${customer.token}`);
    const provider = await request(app).get(url).set('Authorization', `Bearer ${providerToken}`);
    const stranger = await request(app).get(url).set('Authorization', `Bearer ${other.token}`);
    const anon = await request(app).get(url);

    expect(owner.status).toBe(200);
    expect(provider.status).toBe(200);
    expect(stranger.status).toBe(404);
    expect(anon.status).toBe(401);
  });

  it('returns 400 for an id that is not a UUID', async () => {
    const res = await request(app).get('/bookings/nope').set('Authorization', `Bearer ${customer.token}`);
    expect(res.status).toBe(400);
  });
});
