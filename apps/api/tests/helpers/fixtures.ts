import { randomUUID } from 'node:crypto';
import { prisma } from '../../src/lib/prisma';

/** Deletes a provider's bookings and their payments (payments reference bookings). */
export async function clearBookings(providerId: string) {
  await prisma.payment.deleteMany({ where: { booking: { providerId } } });
  await prisma.booking.deleteMany({ where: { providerId } });
}

/** Creates an isolated customer + provider + service. Call cleanup() when done. */
export async function createFixture() {
  const tag = randomUUID().slice(0, 8);
  const customer = await prisma.user.create({
    data: { name: 'Test Customer', email: `c-${tag}@test.local`, passwordHash: 'x', role: 'CUSTOMER' },
  });
  const providerUser = await prisma.user.create({
    data: { name: 'Test Provider', email: `p-${tag}@test.local`, passwordHash: 'x', role: 'PROVIDER' },
  });
  const provider = await prisma.provider.create({
    data: { userId: providerUser.id, city: 'Bengaluru' },
  });
  const service = await prisma.service.create({
    data: { name: `Svc ${tag}`, category: 'Test', durationMin: 60, basePricePaise: 50000 },
  });

  async function cleanup() {
    await clearBookings(provider.id);
    await prisma.service.delete({ where: { id: service.id } });
    await prisma.user.deleteMany({ where: { id: { in: [customer.id, providerUser.id] } } });
  }

  return { customer, providerUser, provider, service, cleanup };
}
