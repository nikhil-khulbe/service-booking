import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { loadEnv } from '../../src/config/env';
import { prisma } from '../../src/lib/prisma';
import { clearBookings, createFixture } from '../helpers/fixtures';

type Fixture = Awaited<ReturnType<typeof createFixture>>;

const DAY_MS = 86_400_000;
const istDate = (ms: number) => new Date(ms + 5.5 * 3_600_000).toISOString().slice(0, 10);
const REAL_NOW = Date.now();
// A date 10 days out, and its weekday (the weekday of a calendar date is zone-independent).
const DATE = istDate(REAL_NOW + 10 * DAY_MS);
const WEEKDAY = new Date(`${DATE}T00:00:00Z`).getUTCDay();
const OTHER_WEEKDAY = (WEEKDAY + 1) % 7;

const ist = (hhmm: string, date = DATE) => new Date(`${date}T${hhmm}:00+05:30`);
const hhmm = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));

const app = createApp(loadEnv());
let f: Fixture;

const slotsOf = async (query: Record<string, string> = {}, providerId = f.provider.id) => {
  const res = await request(app)
    .get(`/providers/${providerId}/slots`)
    .query({ serviceId: f.service.id, date: DATE, ...query });
  return res;
};

function book(start: string, end: string, status: 'PENDING_PAYMENT' | 'CONFIRMED' | 'CANCELLED' | 'EXPIRED') {
  return prisma.booking.create({
    data: {
      customerId: f.customer.id,
      providerId: f.provider.id,
      serviceId: f.service.id,
      startAt: ist(start),
      endAt: ist(end),
      status,
      amountPaise: 50000,
      address: 'addr',
    },
  });
}

beforeAll(async () => {
  f = await createFixture(); // service is 60 minutes
  await prisma.providerService.create({
    data: { providerId: f.provider.id, serviceId: f.service.id, pricePaise: 50000 },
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
  await prisma.$disconnect();
});

describe('GET /providers/:id/slots', () => {
  it('lists free start times from the weekly rules', async () => {
    const res = await slotsOf();

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ date: DATE, tz: 'Asia/Kolkata', serviceId: f.service.id, durationMin: 60 });
    expect(res.body.slots.map(hhmm)).toEqual([
      '09:00', '09:30', '10:00', '10:30', '11:00', '14:00', '14:30', '15:00',
    ]);
    expect(res.body.slots[0]).toBe(ist('09:00').toISOString());
  });

  it('returns an empty list on a weekday with no rules', async () => {
    const other = istDate(REAL_NOW + 10 * DAY_MS + DAY_MS);
    expect(new Date(`${other}T00:00:00Z`).getUTCDay()).toBe(OTHER_WEEKDAY);
    const res = await slotsOf({ date: other });
    expect(res.status).toBe(200);
    expect(res.body.slots).toEqual([]);
  });

  it('hides slots held by a PENDING_PAYMENT or CONFIRMED booking, not CANCELLED or EXPIRED', async () => {
    const pending = await book('10:00', '11:00', 'PENDING_PAYMENT');
    await book('14:00', '15:00', 'CONFIRMED');
    await book('11:00', '12:00', 'CANCELLED');
    await book('15:00', '16:00', 'EXPIRED');

    const res = await slotsOf();
    expect(res.body.slots.map(hhmm)).toEqual(['09:00', '11:00', '15:00']);

    // When the hold ends the slot comes back.
    await prisma.booking.update({ where: { id: pending.id }, data: { status: 'EXPIRED' } });
    expect((await slotsOf()).body.slots.map(hhmm)).toEqual(
      ['09:00', '09:30', '10:00', '10:30', '11:00', '15:00'],
    );
    await clearBookings(f.provider.id);
  });

  it('is not affected by another provider’s bookings', async () => {
    const other = await createFixture();
    await prisma.booking.create({
      data: {
        customerId: other.customer.id, providerId: other.provider.id, serviceId: other.service.id,
        startAt: ist('09:00'), endAt: ist('12:00'), status: 'CONFIRMED', amountPaise: 1, address: 'a',
      },
    });
    expect((await slotsOf()).body.slots).toHaveLength(8);
    await other.cleanup();
  });

  it('returns 404 when the provider does not offer the service, or does not exist', async () => {
    const stranger = await createFixture();
    const notOffered = await slotsOf({ serviceId: stranger.service.id });
    expect(notOffered.status).toBe(404);
    expect(notOffered.body.error.code).toBe('NOT_FOUND');
    await stranger.cleanup();

    expect((await slotsOf({}, randomUUID())).status).toBe(404);
  });

  it.each([
    ['a missing serviceId', { serviceId: '' }],
    ['a serviceId that is not a UUID', { serviceId: 'abc' }],
    ['a missing date', { date: '' }],
    ['a malformed date', { date: '10/12/2027' }],
    ['an impossible date', { date: '2027-02-30' }],
    ['a date too far ahead', { date: istDate(REAL_NOW + 200 * DAY_MS) }],
  ])('returns 400 for %s', async (_label, override) => {
    const res = await slotsOf(override);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('returns 400 for a provider id that is not a UUID', async () => {
    expect((await slotsOf({}, 'nope')).status).toBe(400);
  });

  it('returns nothing for a date in the past', async () => {
    const res = await slotsOf({ date: istDate(REAL_NOW - 7 * DAY_MS) });
    expect(res.status).toBe(200);
    expect(res.body.slots).toEqual([]);
  });

  describe('with a pinned clock', () => {
    // Pretend it is 10:10 IST on the day itself: the 60-minute lead time starts at 11:10.
    // 11:30 is still out, because a 60-minute service would end at 12:30, past the 12:00 rule end.
    const pinned = createApp(loadEnv(), { now: () => ist('10:10') });

    it('drops slots that have started or fall inside the lead time', async () => {
      const res = await request(pinned)
        .get(`/providers/${f.provider.id}/slots`)
        .query({ serviceId: f.service.id, date: DATE });

      expect(res.status).toBe(200);
      expect(res.body.slots.map(hhmm)).toEqual(['14:00', '14:30', '15:00']);
    });
  });
});
