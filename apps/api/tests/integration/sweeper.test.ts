import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/lib/prisma';
import { sweepExpiredBookings } from '../../src/jobs/sweeper';
import { clearBookings, createFixture } from '../helpers/fixtures';

type Fixture = Awaited<ReturnType<typeof createFixture>>;
type Status = 'PENDING_PAYMENT' | 'CONFIRMED' | 'COMPLETED' | 'CANCELLED' | 'REFUNDED' | 'EXPIRED';

const NOW = new Date('2027-03-01T10:00:00Z');
const minutes = (n: number) => new Date(NOW.getTime() + n * 60_000);
const slot = (hour: number) => new Date(`2027-03-05T${String(hour).padStart(2, '0')}:00:00Z`);

let f: Fixture;
let nextHour = 0;

function makeBooking(status: Status, expiresAt: Date | null, hour = nextHour++) {
  return prisma.booking.create({
    data: {
      customerId: f.customer.id,
      providerId: f.provider.id,
      serviceId: f.service.id,
      startAt: slot(hour),
      endAt: slot(hour + 1),
      status,
      amountPaise: 50000,
      address: 'addr',
      expiresAt,
    },
  });
}
const statusOf = async (id: string) =>
  (await prisma.booking.findUniqueOrThrow({ where: { id } })).status;

beforeAll(async () => {
  // The sweeper works on the whole table, so stale holds left behind by a crashed earlier
  // run would be counted too. Test files run one at a time, so this cannot hurt another file.
  await prisma.payment.deleteMany({ where: { booking: { status: 'PENDING_PAYMENT' } } });
  await prisma.booking.deleteMany({ where: { status: 'PENDING_PAYMENT' } });
  f = await createFixture();
});
afterAll(async () => {
  await f.cleanup();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await clearBookings(f.provider.id);
  nextHour = 0;
});

describe('sweepExpiredBookings', () => {
  it('expires pending bookings whose hold has lapsed and clears expiresAt', async () => {
    const stale = await makeBooking('PENDING_PAYMENT', minutes(-1));
    const exactlyNow = await makeBooking('PENDING_PAYMENT', minutes(0));

    expect(await sweepExpiredBookings(NOW)).toBe(2);

    for (const b of [stale, exactlyNow]) {
      const row = await prisma.booking.findUniqueOrThrow({ where: { id: b.id } });
      expect(row.status).toBe('EXPIRED');
      expect(row.expiresAt).toBeNull();
    }
  });

  it('leaves everything else alone', async () => {
    const fresh = await makeBooking('PENDING_PAYMENT', minutes(5));
    const noDeadline = await makeBooking('PENDING_PAYMENT', null);
    // Past deadlines on rows that are not pending must not be touched.
    const confirmed = await makeBooking('CONFIRMED', minutes(-30));
    const cancelled = await makeBooking('CANCELLED', minutes(-30));
    const completed = await makeBooking('COMPLETED', minutes(-30));

    expect(await sweepExpiredBookings(NOW)).toBe(0);

    expect(await statusOf(fresh.id)).toBe('PENDING_PAYMENT');
    expect(await statusOf(noDeadline.id)).toBe('PENDING_PAYMENT');
    expect(await statusOf(confirmed.id)).toBe('CONFIRMED');
    expect(await statusOf(cancelled.id)).toBe('CANCELLED');
    expect(await statusOf(completed.id)).toBe('COMPLETED');
  });

  it('expires only the stale ones when both kinds are present', async () => {
    const stale = await makeBooking('PENDING_PAYMENT', minutes(-10));
    const fresh = await makeBooking('PENDING_PAYMENT', minutes(10));

    expect(await sweepExpiredBookings(NOW)).toBe(1);
    expect(await statusOf(stale.id)).toBe('EXPIRED');
    expect(await statusOf(fresh.id)).toBe('PENDING_PAYMENT');
  });

  it('frees the slot for a new booking', async () => {
    await makeBooking('PENDING_PAYMENT', minutes(-1), 7);
    await expect(makeBooking('PENDING_PAYMENT', minutes(10), 7)).rejects.toThrow(/no_overlap|exclusion/i);

    await sweepExpiredBookings(NOW);

    await expect(makeBooking('PENDING_PAYMENT', minutes(10), 7)).resolves.toBeTruthy();
  });

  it('does nothing the second time', async () => {
    await makeBooking('PENDING_PAYMENT', minutes(-1));
    expect(await sweepExpiredBookings(NOW)).toBe(1);
    expect(await sweepExpiredBookings(NOW)).toBe(0);
  });

  it('expires each booking once when two sweeps run at the same time', async () => {
    await Promise.all(Array.from({ length: 6 }, () => makeBooking('PENDING_PAYMENT', minutes(-1))));

    const counts = await Promise.all([sweepExpiredBookings(NOW), sweepExpiredBookings(NOW)]);

    expect(counts[0]! + counts[1]!).toBe(6);
    expect(await prisma.booking.count({ where: { providerId: f.provider.id, status: 'EXPIRED' } })).toBe(6);
  });

  it('backs off from a booking that gets paid while the sweep is waiting for its lock', async () => {
    const b = await makeBooking('PENDING_PAYMENT', minutes(-1));
    let sweep!: Promise<number>;

    await prisma.$transaction(async (tx) => {
      // The "webhook" holds the row lock...
      await tx.$queryRaw`SELECT 1 FROM bookings WHERE id = ${b.id}::uuid FOR UPDATE`;
      // ...the sweep selects the booking as stale, then blocks on that lock...
      sweep = sweepExpiredBookings(NOW);
      await new Promise((resolve) => setTimeout(resolve, 200));
      // ...and the payment is confirmed before the lock is released.
      await tx.booking.update({ where: { id: b.id }, data: { status: 'CONFIRMED', expiresAt: null } });
    });

    expect(await sweep).toBe(0);
    expect(await statusOf(b.id)).toBe('CONFIRMED');
  });
});
