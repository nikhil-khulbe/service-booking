import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { loadEnv } from '../../src/config/env';
import { prisma } from '../../src/lib/prisma';
import { signAccessToken } from '../../src/modules/auth/tokens';
import { createFixture } from '../helpers/fixtures';

type Fixture = Awaited<ReturnType<typeof createFixture>>;

const env = loadEnv();
const app = createApp(env);
let f: Fixture;
let providerToken: string;
let customerToken: string;

const put = (body: unknown, token = providerToken) =>
  request(app).put('/provider/availability').set('Authorization', `Bearer ${token}`).send(body as object);
const get = (token = providerToken) =>
  request(app).get('/provider/availability').set('Authorization', `Bearer ${token}`);

beforeAll(async () => {
  f = await createFixture();
  providerToken = await signAccessToken(env, f.providerUser);
  customerToken = await signAccessToken(env, f.customer);
});
afterAll(async () => {
  await f.cleanup();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await prisma.availabilityRule.deleteMany({ where: { providerId: f.provider.id } });
});

describe('provider availability', () => {
  it('starts empty', async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.body.rules).toEqual([]);
  });

  it('saves a schedule and returns it ordered by weekday then start', async () => {
    const res = await put({
      rules: [
        { weekday: 3, startMinute: 780, endMinute: 1020 },
        { weekday: 1, startMinute: 540, endMinute: 720 },
        { weekday: 3, startMinute: 540, endMinute: 720 },
      ],
    });
    expect(res.status).toBe(200);
    expect(res.body.rules).toEqual([
      { weekday: 1, startMinute: 540, endMinute: 720 },
      { weekday: 3, startMinute: 540, endMinute: 720 },
      { weekday: 3, startMinute: 780, endMinute: 1020 },
    ]);
    expect((await get()).body.rules).toHaveLength(3);
  });

  it('replaces the whole schedule, and an empty list clears it', async () => {
    await put({ rules: [{ weekday: 1, startMinute: 540, endMinute: 720 }] });
    await put({ rules: [{ weekday: 2, startMinute: 600, endMinute: 660 }] });
    expect((await get()).body.rules).toEqual([{ weekday: 2, startMinute: 600, endMinute: 660 }]);

    expect((await put({ rules: [] })).status).toBe(200);
    expect((await get()).body.rules).toEqual([]);
  });

  it('allows back-to-back windows on one day (touching is not overlapping)', async () => {
    const res = await put({
      rules: [
        { weekday: 1, startMinute: 540, endMinute: 720 },
        { weekday: 1, startMinute: 720, endMinute: 1020 },
      ],
    });
    expect(res.status).toBe(200);
  });

  it('rejects bad schedules and keeps the old one', async () => {
    await put({ rules: [{ weekday: 1, startMinute: 540, endMinute: 720 }] });
    const bad = [
      { rules: [{ weekday: 1, startMinute: 540, endMinute: 720 }, { weekday: 1, startMinute: 700, endMinute: 800 }] }, // overlap
      { rules: [{ weekday: 1, startMinute: 720, endMinute: 540 }] }, // end before start
      { rules: [{ weekday: 1, startMinute: 540, endMinute: 540 }] }, // empty window
      { rules: [{ weekday: 7, startMinute: 0, endMinute: 60 }] }, // no such weekday
      { rules: [{ weekday: 1, startMinute: 0, endMinute: 1441 }] }, // past midnight
      { rules: [{ weekday: 1.5, startMinute: 0, endMinute: 60 }] },
      { rules: 'nope' },
      {},
    ];
    for (const body of bad) {
      const res = await put(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
    expect((await get()).body.rules).toEqual([{ weekday: 1, startMinute: 540, endMinute: 720 }]);
  });

  it('is for providers only, and needs a login', async () => {
    expect((await get(customerToken)).status).toBe(403);
    expect((await put({ rules: [] }, customerToken)).status).toBe(403);
    expect((await request(app).get('/provider/availability')).status).toBe(401);
  });

  it('does not touch bookings that already exist', async () => {
    const booking = await prisma.booking.create({
      data: {
        customerId: f.customer.id, providerId: f.provider.id, serviceId: f.service.id,
        startAt: new Date('2027-05-03T10:00:00+05:30'), endAt: new Date('2027-05-03T11:00:00+05:30'),
        status: 'CONFIRMED', amountPaise: 1, address: 'a',
      },
    });
    await put({ rules: [] });
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).status).toBe('CONFIRMED');
    await prisma.booking.delete({ where: { id: booking.id } });
  });

  it('changes the slots customers see', async () => {
    await prisma.providerService.create({ data: { providerId: f.provider.id, serviceId: f.service.id, pricePaise: 50000 } });
    // A Monday far enough ahead to clear lead time and inside the 60-day horizon.
    const d = new Date(Date.now() + 14 * 86_400_000);
    while (new Date(d.getTime() + 5.5 * 3_600_000).getUTCDay() !== 1) d.setTime(d.getTime() + 86_400_000);
    const date = new Date(d.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);
    const slots = () => request(app).get(`/providers/${f.provider.id}/slots`).query({ serviceId: f.service.id, date });

    expect((await slots()).body.slots).toEqual([]);
    await put({ rules: [{ weekday: 1, startMinute: 600, endMinute: 720 }] }); // 10:00 to 12:00, 60-minute service
    expect((await slots()).body.slots).toEqual([
      new Date(`${date}T10:00:00+05:30`).toISOString(),
      new Date(`${date}T10:30:00+05:30`).toISOString(),
      new Date(`${date}T11:00:00+05:30`).toISOString(),
    ]);
    await prisma.providerService.deleteMany({ where: { providerId: f.provider.id } });
  });
});
