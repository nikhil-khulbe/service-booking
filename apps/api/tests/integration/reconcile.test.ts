import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/lib/prisma';
import { reconcile } from '../../src/modules/payments/reconcile';
import { fakeGateway } from '../helpers/fakeGateway';
import { clearBookings, createFixture } from '../helpers/fixtures';

type Fixture = Awaited<ReturnType<typeof createFixture>>;
type Status = 'PENDING_PAYMENT' | 'EXPIRED' | 'CANCELLED';

const fake = fakeGateway();
const OPTIONS = { olderThanMin: 5, lookbackHours: 24 };
const ist = (hhmm: string) => new Date(`2027-04-07T${hhmm}:00+05:30`);
const MIN = 60_000;

let f: Fixture;
beforeAll(async () => {
  f = await createFixture();
  const original = fake.gateway.fetchOrderPayments;
  fake.gateway.fetchOrderPayments = async (orderId) => {
    fetched.push(orderId);
    return original(orderId);
  };
});
afterAll(async () => {
  await f.cleanup();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await clearBookings(f.provider.id);
  fake.refunds.length = 0;
  fetched.length = 0;
  fake.failRefund = false;
  for (const k of Object.keys(fake.paymentsByOrder)) delete fake.paymentsByOrder[k];
});

/** A booking and its order, created `ageMin` minutes ago, with no webhook ever processed. */
async function makeStale(status: Status = 'PENDING_PAYMENT', ageMin = 30) {
  const createdAt = new Date(Date.now() - ageMin * MIN);
  const booking = await prisma.booking.create({
    data: {
      customerId: f.customer.id, providerId: f.provider.id, serviceId: f.service.id,
      startAt: ist('10:00'), endAt: ist('11:00'), status, amountPaise: 50000, address: 'a', createdAt,
      expiresAt: status === 'PENDING_PAYMENT' ? new Date(Date.now() + 5 * MIN) : null,
    },
  });
  const payment = await prisma.payment.create({
    data: { bookingId: booking.id, razorpayOrderId: `order_${randomUUID().slice(0, 12)}`, amountPaise: 50000, createdAt },
  });
  return { booking, payment };
}

// Reconcile scans the whole database, so tests assert on their own rows and on which
// orders it looked at, never on database-wide totals.
const fetched: string[] = [];
const refundsFor = (...paymentIds: (string | null)[]) => fake.refunds.filter((r) => paymentIds.includes(r.paymentId));
const run = () => reconcile(fake.gateway, new Date(), OPTIONS);
const booking = (id: string) => prisma.booking.findUniqueOrThrow({ where: { id } });
const payment = (id: string) => prisma.payment.findUniqueOrThrow({ where: { id } });
const paid = (id: string, amountPaise = 50000) => ({ id, status: 'captured' as const, amountPaise });

describe('reconcile: a webhook that never arrived', () => {
  it('confirms a stale pending booking whose order Razorpay says was captured', async () => {
    const { booking: b, payment: p } = await makeStale();
    fake.paymentsByOrder[p.razorpayOrderId] = [paid('pay_lost')];

    const report = await run();

    expect(report.errors).toBe(0);
    expect(fetched).toContain(p.razorpayOrderId);
    expect(await booking(b.id)).toMatchObject({ status: 'CONFIRMED', expiresAt: null });
    expect(await payment(p.id)).toMatchObject({ status: 'CAPTURED', razorpayPaymentId: 'pay_lost' });
  });

  it('is idempotent: a second run changes nothing', async () => {
    const { booking: b, payment: p } = await makeStale();
    fake.paymentsByOrder[p.razorpayOrderId] = [paid('pay_lost')];
    await run();
    const after = await booking(b.id);
    fetched.length = 0;

    await run();

    // A confirmed payment is no longer CREATED, so it is not even looked at again.
    expect(fetched).not.toContain(p.razorpayOrderId);
    expect((await booking(b.id)).updatedAt).toEqual(after.updatedAt);
    expect(refundsFor('pay_lost')).toHaveLength(0);
  });

  it('leaves an order alone when Razorpay shows no capture', async () => {
    const { booking: b, payment: p } = await makeStale();
    fake.paymentsByOrder[p.razorpayOrderId] = [{ id: 'pay_x', status: 'failed', amountPaise: 50000 }];

    await run();

    expect(fetched).toContain(p.razorpayOrderId);
    expect((await booking(b.id)).status).toBe('PENDING_PAYMENT');
    expect((await payment(p.id)).status).toBe('CREATED');
  });

  it('skips orders younger than the threshold, so it does not race a webhook in flight', async () => {
    const { booking: b, payment: p } = await makeStale('PENDING_PAYMENT', 1);
    fake.paymentsByOrder[p.razorpayOrderId] = [paid('pay_new')];

    await run();

    expect(fetched).not.toContain(p.razorpayOrderId);
    expect((await booking(b.id)).status).toBe('PENDING_PAYMENT');
  });

  it('skips orders older than the lookback window', async () => {
    const { payment: p } = await makeStale('PENDING_PAYMENT', 25 * 60);
    fake.paymentsByOrder[p.razorpayOrderId] = [paid('pay_old')];
    await run();
    expect(fetched).not.toContain(p.razorpayOrderId);
    expect((await payment(p.id)).status).toBe('CREATED');
  });

  it('refunds a lost payment whose booking has expired meanwhile', async () => {
    const { booking: b, payment: p } = await makeStale('EXPIRED');
    fake.paymentsByOrder[p.razorpayOrderId] = [paid('pay_late_lost')];

    await run();

    expect((await booking(b.id)).status).toBe('EXPIRED');
    expect(refundsFor('pay_late_lost')).toHaveLength(1);
    expect((await payment(p.id)).status).toBe('REFUNDED');
  });

  it('does not stop at one broken order', async () => {
    const bad = await makeStale();
    await clearBookingsKeep();
    const good = await makeStale();
    fake.paymentsByOrder[good.payment.razorpayOrderId] = [paid('pay_good')];
    const original = fake.gateway.fetchOrderPayments;
    fake.gateway.fetchOrderPayments = async (orderId) => {
      if (orderId === bad.payment.razorpayOrderId) throw new Error('Razorpay timeout');
      return original(orderId);
    };

    const report = await run();
    fake.gateway.fetchOrderPayments = original;

    expect(report.errors).toBeGreaterThanOrEqual(1);
    expect((await booking(good.booking.id)).status).toBe('CONFIRMED');
  });

  // Two stale bookings for the same slot cannot both be PENDING_PAYMENT; the bad one is expired first.
  async function clearBookingsKeep() {
    await prisma.booking.updateMany({ where: { providerId: f.provider.id }, data: { status: 'EXPIRED', expiresAt: null } });
  }
});

describe('reconcile: refunds that are still owed', () => {
  async function makeOwed() {
    const { booking: b, payment: p } = await makeStale('EXPIRED');
    await prisma.payment.update({ where: { id: p.id }, data: { status: 'REFUND_REQUESTED', razorpayPaymentId: `pay_${randomUUID().slice(0, 8)}` } });
    return { b, p };
  }

  it('retries a refund that failed earlier', async () => {
    const { p } = await makeOwed();

    await run();

    const mine = refundsFor((await payment(p.id)).razorpayPaymentId);
    expect(mine).toHaveLength(1);
    expect(await payment(p.id)).toMatchObject({ status: 'REFUNDED', refundId: mine[0]!.id });
  });

  it('reports a refund that fails again and leaves it owed', async () => {
    const { p } = await makeOwed();
    fake.failRefund = true;

    const report = await run();

    expect(report.refundsFailed).toBeGreaterThanOrEqual(1);
    expect((await payment(p.id)).status).toBe('REFUND_REQUESTED');
  });

  it('refunds only once when two reconcile runs overlap', async () => {
    const { p } = await makeOwed();
    await Promise.all([run(), run()]);
    expect(refundsFor((await payment(p.id)).razorpayPaymentId)).toHaveLength(1);
  });
});
