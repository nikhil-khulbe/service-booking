import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthResponse, BookingDto } from '@fixo/shared';
import { createApp } from '../../src/app';
import { loadEnv } from '../../src/config/env';
import { prisma } from '../../src/lib/prisma';
import { signWebhook } from '../../src/modules/payments/signatures';
import { fakeGateway } from '../helpers/fakeGateway';
import { fakePush } from '../helpers/fakePush';
import { authTestKit } from '../helpers/auth';
// The real mobile client, run against the real API over HTTP: proves they agree on the wire format.
import { ApiError, createApiClient } from '../../../mobile/src/lib/apiClient';
import type { TokenStore } from '../../../mobile/src/lib/apiClient';

const env = { ...loadEnv(), JWT_ACCESS_TTL: '1s' }; // access tokens die after a second
const gateway = fakeGateway();
const push = fakePush();
const app = createApp(env, { gateway: gateway.gateway, push: push.sender });
const kit = authTestKit(app);

let server: Server;
let baseUrl: string;

function memoryStore(): TokenStore & { current(): { accessToken: string; refreshToken: string } | null } {
  let value: { accessToken: string; refreshToken: string } | null = null;
  return {
    load: async () => value,
    save: async (t) => void (value = t),
    clear: async () => void (value = null),
    current: () => value,
  };
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeAll(async () => {
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => resolve());
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise((r) => server.close(r));
  await kit.cleanup();
  await prisma.$disconnect();
});

describe('mobile client against the real API', () => {
  it('registers, survives an expired access token with ONE refresh, and keeps the session', async () => {
    const store = memoryStore();
    const client = createApiClient({ baseUrl, store });
    const auth = await client.request<AuthResponse>('/auth/register', {
      method: 'POST', auth: false,
      body: { name: 'Mobile Tester', email: `mobile${Date.now()}@session.test.local`, password: 'correct-horse-9' },
    });
    await client.startSession(auth);
    const firstRefresh = store.current()!.refreshToken;

    await sleep(1500); // the access token has expired
    // Three screens fetching at once: with a real API, a second refresh with the same token would revoke the session.
    const results = await Promise.all([
      client.request<{ user: { id: string } }>('/me'),
      client.request<{ bookings: unknown[] }>('/bookings'),
      client.request<{ user: { id: string } }>('/me'),
    ]);

    expect(results[0].user.id).toBe(auth.user.id);
    expect(store.current()!.refreshToken).not.toBe(firstRefresh);

    // The session is still healthy afterwards.
    await sleep(1500);
    expect((await client.request<{ user: { id: string } }>('/me')).user.id).toBe(auth.user.id);
    await prisma.user.delete({ where: { id: auth.user.id } });
  });

  it('is signed out for good when the refresh token was already used elsewhere', async () => {
    const store = memoryStore();
    let signedOut = false;
    const client = createApiClient({ baseUrl, store, onSignedOut: () => (signedOut = true) });
    const auth = await client.request<AuthResponse>('/auth/register', {
      method: 'POST', auth: false,
      body: { name: 'Stolen Session', email: `stolen${Date.now()}@session.test.local`, password: 'correct-horse-9' },
    });
    await client.startSession(auth);
    // Someone else uses the refresh token first.
    await fetch(`${baseUrl}/auth/refresh`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ refreshToken: auth.refreshToken }) });
    await sleep(1500);

    await expect(client.request('/me')).rejects.toMatchObject({ status: 401 });
    expect(signedOut).toBe(true);
    expect(store.current()).toBeNull();
    await prisma.user.delete({ where: { id: auth.user.id } });
  });

  it('runs the whole customer journey: slots, book, 409 for a second customer, webhook confirm, cancel with refund', async () => {
    // A provider with one open day and a service.
    const provider = await kit.signUp('journeyprovider', 'PROVIDER');
    const providerRow = await prisma.provider.findUniqueOrThrow({ where: { userId: provider.user.id } });
    const service = await prisma.service.create({ data: { name: 'Journey service', category: 'Test', durationMin: 60, basePricePaise: 30000 } });
    await prisma.providerService.create({ data: { providerId: providerRow.id, serviceId: service.id, pricePaise: 45000 } });
    const providerClient = createApiClient({ baseUrl, store: memoryStore() });
    await providerClient.startSession(provider);
    await providerClient.request('/provider/availability', {
      method: 'PUT',
      body: { rules: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMinute: 600, endMinute: 780 })) },
    });

    const mk = async (name: string) => {
      const client = createApiClient({ baseUrl, store: memoryStore() });
      const auth = await client.request<AuthResponse>('/auth/register', {
        method: 'POST', auth: false,
        body: { name, email: `${name}-${Date.now()}@session.test.local`, password: 'correct-horse-9' },
      });
      await client.startSession(auth);
      return { client, auth };
    };
    const alice = await mk('alice');
    const bob = await mk('bob');

    const date = new Date(Date.now() + 5 * 86_400_000 + 5.5 * 3_600_000).toISOString().slice(0, 10);
    const { slots } = await alice.client.request<{ slots: string[] }>(`/providers/${providerRow.id}/slots`, {
      auth: false, query: { serviceId: service.id, date },
    });
    expect(slots.length).toBeGreaterThan(0);
    const startAt = slots[0]!;
    const body = { providerId: providerRow.id, serviceId: service.id, startAt, address: '12 MG Road' };

    const hold = await alice.client.request<{ booking: BookingDto; payment: { orderId: string; amountPaise: number } }>('/bookings', {
      method: 'POST', body, headers: { 'Idempotency-Key': 'journey-key-alice-1' },
    });
    expect(hold.booking).toMatchObject({ status: 'PENDING_PAYMENT', serviceName: 'Journey service', providerName: expect.any(String) });
    expect(hold.payment.amountPaise).toBe(45000);

    // Bob loses the same slot, with the code the app looks for.
    const lost = await bob.client.request('/bookings', { method: 'POST', body, headers: { 'Idempotency-Key': 'journey-key-bob-1' } }).catch((e) => e);
    expect(lost).toBeInstanceOf(ApiError);
    expect(lost).toMatchObject({ status: 409, code: 'SLOT_TAKEN' });

    // The slot disappears from what Bob sees.
    const after = await bob.client.request<{ slots: string[] }>(`/providers/${providerRow.id}/slots`, { auth: false, query: { serviceId: service.id, date } });
    expect(after.slots).not.toContain(startAt);

    // Alice's retry with the same key returns the same booking and order.
    const retry = await alice.client.request<{ booking: BookingDto; payment: { orderId: string } }>('/bookings', {
      method: 'POST', body, headers: { 'Idempotency-Key': 'journey-key-alice-1' },
    });
    expect(retry.booking.id).toBe(hold.booking.id);
    expect(retry.payment.orderId).toBe(hold.payment.orderId);

    // Razorpay's webhook confirms it.
    const event = JSON.stringify({
      event: 'payment.captured',
      payload: { payment: { entity: { id: 'pay_journey', order_id: hold.payment.orderId, amount: 45000 } } },
    });
    const hook = await fetch(`${baseUrl}/payments/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-razorpay-signature': signWebhook(env.RAZORPAY_WEBHOOK_SECRET!, event), 'x-razorpay-event-id': `evt_journey_${Date.now()}` },
      body: event,
    });
    expect(hook.status).toBe(200);
    const confirmed = await alice.client.request<{ booking: BookingDto }>(`/bookings/${hold.booking.id}`);
    expect(confirmed.booking.status).toBe('CONFIRMED');

    // The provider sees it in their jobs.
    const jobs = await providerClient.request<{ bookings: BookingDto[] }>('/bookings');
    expect(jobs.bookings.map((b) => b.id)).toContain(hold.booking.id);

    // Alice cancels and is refunded.
    const cancelled = await alice.client.request<{ booking: BookingDto; refundPending: boolean }>(`/bookings/${hold.booking.id}/cancel`, { method: 'POST' });
    expect(cancelled).toMatchObject({ booking: { status: 'REFUNDED' }, refundPending: false });
    expect(gateway.refunds.map((r) => r.paymentId)).toContain('pay_journey');

    await prisma.webhookEvent.deleteMany({ where: { eventId: { startsWith: 'evt_journey_' } } });
    await prisma.payment.deleteMany({ where: { booking: { providerId: providerRow.id } } });
    await prisma.booking.deleteMany({ where: { providerId: providerRow.id } });
    await prisma.user.deleteMany({ where: { id: { in: [alice.auth.user.id, bob.auth.user.id] } } });
    await prisma.service.delete({ where: { id: service.id } });
  });
});
