import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { loadEnv } from '../../src/config/env';
import { prisma } from '../../src/lib/prisma';
import { signAccessToken } from '../../src/modules/auth/tokens';
import { signWebhook } from '../../src/modules/payments/signatures';
import { fakeGateway } from '../helpers/fakeGateway';
import { fakePush } from '../helpers/fakePush';
import { clearBookings, createFixture } from '../helpers/fixtures';

type Fixture = Awaited<ReturnType<typeof createFixture>>;

const env = loadEnv();
const push = fakePush();
const gateway = fakeGateway();
const START = new Date('2027-06-10T04:30:00Z'); // 10:00 IST
const afterStart = createApp(env, { gateway: gateway.gateway, push: push.sender, now: () => new Date('2027-06-10T09:00:00Z') });
const app = afterStart;

let f: Fixture;
const t = {} as Record<'customer' | 'provider', string>;
const CUSTOMER_TOKEN = 'ExponentPushToken[customer-device]';
const PROVIDER_TOKEN = 'ExponentPushToken[provider-device]';

beforeAll(async () => {
  f = await createFixture();
  t.customer = await signAccessToken(env, f.customer);
  t.provider = await signAccessToken(env, f.providerUser);
});
afterAll(async () => {
  await f.cleanup();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await clearBookings(f.provider.id);
  await prisma.pushToken.deleteMany({ where: { userId: { in: [f.customer.id, f.providerUser.id] } } });
  push.sent.length = 0;
  push.fail = false;
  push.dead = [];
  gateway.refunds.length = 0;
  gateway.failRefund = false;
});

const register = (token: unknown, who: 'customer' | 'provider' = 'customer') =>
  request(app).post('/me/push-token').set('Authorization', `Bearer ${t[who]}`).send({ token });
const registerBoth = async () => {
  await register(CUSTOMER_TOKEN, 'customer');
  await register(PROVIDER_TOKEN, 'provider');
};
const sentTo = (token: string) => push.sent.filter((s) => s.tokens.includes(token));

async function pendingWithOrder() {
  const booking = await prisma.booking.create({
    data: {
      customerId: f.customer.id, providerId: f.provider.id, serviceId: f.service.id,
      startAt: START, endAt: new Date(START.getTime() + 3_600_000), status: 'PENDING_PAYMENT',
      amountPaise: 50000, address: 'a', expiresAt: new Date(Date.now() + 600_000),
    },
  });
  const payment = await prisma.payment.create({
    data: { bookingId: booking.id, razorpayOrderId: `order_${randomUUID().slice(0, 12)}`, amountPaise: 50000 },
  });
  return { booking, payment };
}
function deliverCapture(orderId: string) {
  const body = JSON.stringify({
    event: 'payment.captured',
    payload: { payment: { entity: { id: `pay_${randomUUID().slice(0, 10)}`, order_id: orderId, amount: 50000 } } },
  });
  return request(app)
    .post('/payments/webhook')
    .set('Content-Type', 'application/json')
    .set('X-Razorpay-Signature', signWebhook(env.RAZORPAY_WEBHOOK_SECRET!, body))
    .set('X-Razorpay-Event-Id', `evt_${randomUUID()}`)
    .send(body);
}

describe('POST /me/push-token', () => {
  it('registers a token, and registering it again is harmless', async () => {
    expect((await register(CUSTOMER_TOKEN)).status).toBe(204);
    expect((await register(CUSTOMER_TOKEN)).status).toBe(204);
    expect(await prisma.pushToken.count({ where: { token: CUSTOMER_TOKEN } })).toBe(1);
  });

  it('moves a device to whoever signs in on it last', async () => {
    await register(CUSTOMER_TOKEN, 'customer');
    await register(CUSTOMER_TOKEN, 'provider');
    expect((await prisma.pushToken.findUniqueOrThrow({ where: { token: CUSTOMER_TOKEN } })).userId).toBe(f.providerUser.id);
  });

  it('rejects anything that is not an Expo token, and needs a login', async () => {
    for (const bad of ['', 'abc', 'ExponentPushToken[]', 42, null, 'ExponentPushToken[a b]']) {
      expect((await register(bad)).status, String(bad)).toBe(400);
    }
    expect((await request(app).post('/me/push-token').send({ token: CUSTOMER_TOKEN })).status).toBe(401);
  });
});

describe('push on booking events', () => {
  it('tells customer and provider when a payment confirms the booking', async () => {
    await registerBoth();
    const { payment } = await pendingWithOrder();

    expect((await deliverCapture(payment.razorpayOrderId)).status).toBe(200);

    expect(sentTo(CUSTOMER_TOKEN)).toHaveLength(1);
    expect(sentTo(CUSTOMER_TOKEN)[0]!.message.title).toBe('Booking confirmed');
    expect(sentTo(PROVIDER_TOKEN)).toHaveLength(1);
    expect(sentTo(PROVIDER_TOKEN)[0]!.message.title).toBe('New booking');
  });

  it('does not push again for a replayed webhook', async () => {
    await registerBoth();
    const { payment } = await pendingWithOrder();
    const body = JSON.stringify({
      event: 'payment.captured',
      payload: { payment: { entity: { id: 'pay_same', order_id: payment.razorpayOrderId, amount: 50000 } } },
    });
    const send = () =>
      request(app).post('/payments/webhook').set('Content-Type', 'application/json')
        .set('X-Razorpay-Signature', signWebhook(env.RAZORPAY_WEBHOOK_SECRET!, body))
        .set('X-Razorpay-Event-Id', 'evt_fixed_for_push_replay').send(body);
    await send();
    await send();
    await send();
    expect(push.sent).toHaveLength(2); // one to each person, once
    await prisma.webhookEvent.deleteMany({ where: { eventId: 'evt_fixed_for_push_replay' } });
  });

  it('does not push for a late payment that gets refunded instead', async () => {
    await registerBoth();
    const { booking, payment } = await pendingWithOrder();
    await prisma.booking.update({ where: { id: booking.id }, data: { status: 'EXPIRED', expiresAt: null } });
    await deliverCapture(payment.razorpayOrderId);
    expect(push.sent).toHaveLength(0);
  });

  it('tells the provider when a paid booking is cancelled, but not for an unpaid hold', async () => {
    await registerBoth();
    const paid = await prisma.booking.create({
      data: {
        customerId: f.customer.id, providerId: f.provider.id, serviceId: f.service.id,
        startAt: START, endAt: new Date(START.getTime() + 3_600_000), status: 'CONFIRMED', amountPaise: 1, address: 'a',
      },
    });
    const res = await request(app).post(`/bookings/${paid.id}/cancel`).set('Authorization', `Bearer ${t.customer}`);
    expect(res.status).toBe(200);
    expect(sentTo(PROVIDER_TOKEN)).toHaveLength(1);
    expect(sentTo(PROVIDER_TOKEN)[0]!.message.title).toBe('Booking cancelled');
    expect(sentTo(CUSTOMER_TOKEN)).toHaveLength(0);

    push.sent.length = 0;
    const unpaid = await prisma.booking.create({
      data: {
        customerId: f.customer.id, providerId: f.provider.id, serviceId: f.service.id,
        startAt: START, endAt: new Date(START.getTime() + 3_600_000), status: 'PENDING_PAYMENT',
        amountPaise: 1, address: 'a', expiresAt: new Date(Date.now() + 600_000),
      },
    });
    await request(app).post(`/bookings/${unpaid.id}/cancel`).set('Authorization', `Bearer ${t.customer}`);
    expect(push.sent).toHaveLength(0);
  });

  it('tells the customer when the job is marked complete', async () => {
    await registerBoth();
    const b = await prisma.booking.create({
      data: {
        customerId: f.customer.id, providerId: f.provider.id, serviceId: f.service.id,
        startAt: START, endAt: new Date(START.getTime() + 3_600_000), status: 'CONFIRMED', amountPaise: 1, address: 'a',
      },
    });
    const res = await request(app).post(`/bookings/${b.id}/complete`).set('Authorization', `Bearer ${t.provider}`);
    expect(res.status).toBe(200);
    expect(sentTo(CUSTOMER_TOKEN)).toHaveLength(1);
    expect(sentTo(CUSTOMER_TOKEN)[0]!.message.title).toBe('Job complete');
    expect(sentTo(PROVIDER_TOKEN)).toHaveLength(0);
  });

  it('sends to every device a person registered', async () => {
    await register('ExponentPushToken[phone]');
    await register('ExponentPushToken[tablet]');
    const { payment } = await pendingWithOrder();
    await deliverCapture(payment.razorpayOrderId);
    expect(push.sent[0]!.tokens.sort()).toEqual(['ExponentPushToken[phone]', 'ExponentPushToken[tablet]']);
  });

  it('never fails the request when Expo is down: the booking is still confirmed', async () => {
    await registerBoth();
    push.fail = true;
    const { booking, payment } = await pendingWithOrder();

    const res = await deliverCapture(payment.razorpayOrderId);

    expect(res.status).toBe(200);
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).status).toBe('CONFIRMED');
  });

  it('forgets tokens that Expo says no longer exist', async () => {
    await registerBoth();
    push.dead = [CUSTOMER_TOKEN];
    const { payment } = await pendingWithOrder();
    await deliverCapture(payment.razorpayOrderId);

    expect(await prisma.pushToken.count({ where: { token: CUSTOMER_TOKEN } })).toBe(0);
    expect(await prisma.pushToken.count({ where: { token: PROVIDER_TOKEN } })).toBe(1);
  });

  it('sends nothing when nobody registered a device', async () => {
    const { payment } = await pendingWithOrder();
    await deliverCapture(payment.razorpayOrderId);
    expect(push.sent).toHaveLength(0);
  });
});
