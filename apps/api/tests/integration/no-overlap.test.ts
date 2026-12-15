import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../../src/lib/prisma';
import { createFixture } from '../helpers/fixtures';

type Fixture = Awaited<ReturnType<typeof createFixture>>;
let f: Fixture;

const at = (hhmm: string) => new Date(`2027-03-01T${hhmm}:00+05:30`);

function insertBooking(startHHMM: string, endHHMM: string, status = 'PENDING_PAYMENT') {
  return prisma.$executeRaw`
    INSERT INTO bookings (id, customer_id, provider_id, service_id, start_at, end_at, status, amount_paise, address)
    VALUES (gen_random_uuid(), ${f.customer.id}::uuid, ${f.provider.id}::uuid, ${f.service.id}::uuid,
            ${at(startHHMM)}, ${at(endHHMM)}, ${status}::"BookingStatus", 50000, 'addr')`;
}

beforeAll(async () => {
  f = await createFixture();
});
afterAll(async () => {
  await f.cleanup();
  await prisma.$disconnect();
});

describe('no_overlap exclusion constraint', () => {
  it('exists in the database', async () => {
    const rows = await prisma.$queryRaw<{ conname: string }[]>`
      SELECT conname FROM pg_constraint WHERE conname = 'no_overlap' AND contype = 'x'`;
    expect(rows).toHaveLength(1);
  });

  it('rejects an overlapping booking for the same provider', async () => {
    await insertBooking('10:00', '11:00');
    await expect(insertBooking('10:30', '11:30')).rejects.toThrow(/no_overlap|exclusion/i);
  });

  it('allows back-to-back bookings (half-open ranges)', async () => {
    await expect(insertBooking('11:00', '12:00')).resolves.toBe(1);
  });

  it('frees the slot once a booking is EXPIRED', async () => {
    await insertBooking('14:00', '15:00');
    await prisma.booking.updateMany({
      where: { providerId: f.provider.id, startAt: at('14:00') },
      data: { status: 'EXPIRED' },
    });
    await expect(insertBooking('14:00', '15:00')).resolves.toBe(1);
  });

  it('rejects end_at <= start_at via CHECK', async () => {
    await expect(insertBooking('18:00', '17:00')).rejects.toThrow(/bookings_time_order|check/i);
  });
});
