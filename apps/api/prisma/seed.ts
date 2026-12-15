/**
 * Demo data: 3 categories, 10 services, 8 providers, 2 customers.
 * Safe to re-run: rows are matched by fixed service ids and by email, so
 * nothing is duplicated and existing bookings are left alone.
 *
 * Every seeded account uses SEED_PASSWORD (default below, refused in production).
 */
import 'dotenv/config'; // must stay first: lib/prisma reads process.env
import { prisma } from '../src/lib/prisma';
import { hashPassword } from '../src/modules/auth/password';

const DEFAULT_PASSWORD = 'Password123!';

const serviceId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

// [name, category, duration in minutes, base price in rupees]
const SERVICES: [string, string, number, number][] = [
  ['Deep home cleaning', 'Cleaning', 240, 2499],
  ['Bathroom cleaning', 'Cleaning', 60, 499],
  ['Kitchen cleaning', 'Cleaning', 120, 999],
  ['Sofa shampooing', 'Cleaning', 90, 699],
  ['AC service', 'Appliance Repair', 60, 599],
  ['Washing machine repair', 'Appliance Repair', 60, 449],
  ['Refrigerator repair', 'Appliance Repair', 90, 549],
  ['Haircut at home', 'Salon', 30, 299],
  ['Facial', 'Salon', 60, 899],
  ['Manicure and pedicure', 'Salon', 90, 799],
];

const hours = (from: number, to: number) => [from * 60, to * 60] as const;
const WEEKDAYS = [1, 2, 3, 4, 5];
const MON_SAT = [1, 2, 3, 4, 5, 6];
const ALL_WEEK = [0, 1, 2, 3, 4, 5, 6];

interface SeedProvider {
  name: string;
  bio: string;
  /** 1-based positions in SERVICES */
  services: number[];
  /** Price relative to the base price */
  priceFactor: number;
  days: number[];
  windows: (readonly [number, number])[];
}

const PROVIDERS: SeedProvider[] = [
  { name: 'Ravi Kumar', bio: 'Deep cleaning specialist', services: [1, 2, 3], priceFactor: 1, days: MON_SAT, windows: [hours(9, 18)] },
  { name: 'Sunita Devi', bio: 'Kitchens and sofas', services: [2, 3, 4], priceFactor: 0.9, days: WEEKDAYS, windows: [hours(8, 12), hours(14, 19)] },
  { name: 'Imran Shaikh', bio: 'AC and fridge technician', services: [5, 7], priceFactor: 1.1, days: MON_SAT, windows: [hours(10, 19)] },
  { name: 'Joseph Mathew', bio: 'All home appliances', services: [5, 6, 7], priceFactor: 1, days: ALL_WEEK, windows: [hours(9, 13), hours(15, 20)] },
  { name: 'Priya Nair', bio: 'Salon at home', services: [8, 9, 10], priceFactor: 1.2, days: [0, 2, 3, 4, 5, 6], windows: [hours(10, 20)] },
  { name: 'Farah Khan', bio: 'Skin and nail care', services: [9, 10], priceFactor: 1, days: WEEKDAYS, windows: [hours(11, 17)] },
  { name: 'Deepak Yadav', bio: 'Weekend cleaning', services: [1, 2, 4], priceFactor: 0.95, days: [0, 6], windows: [hours(8, 20)] },
  { name: 'Meena Iyer', bio: 'Haircuts and facials', services: [8, 9], priceFactor: 0.85, days: MON_SAT, windows: [hours(9, 14)] },
];

const CUSTOMERS = ['Asha Rao', 'Vikram Singh'];

const emailFor = (name: string) => `${name.split(' ')[0]!.toLowerCase()}@fixo.test`;

async function main() {
  const password = process.env.SEED_PASSWORD ?? DEFAULT_PASSWORD;
  if (process.env.NODE_ENV === 'production' && password === DEFAULT_PASSWORD) {
    throw new Error('Set SEED_PASSWORD before seeding a production database');
  }
  const passwordHash = await hashPassword(password);

  for (const [i, [name, category, durationMin, rupees]] of SERVICES.entries()) {
    const data = { name, category, durationMin, basePricePaise: rupees * 100 };
    const id = serviceId(i + 1);
    await prisma.service.upsert({ where: { id }, create: { id, ...data }, update: data });
  }

  for (const name of CUSTOMERS) {
    const email = emailFor(name);
    await prisma.user.upsert({
      where: { email },
      create: { name, email, passwordHash, role: 'CUSTOMER' },
      update: { name, passwordHash },
    });
  }

  for (const p of PROVIDERS) {
    const email = emailFor(p.name);
    await prisma.$transaction(async (tx) => {
      const user = await tx.user.upsert({
        where: { email },
        create: { name: p.name, email, passwordHash, role: 'PROVIDER' },
        update: { name: p.name, passwordHash },
      });
      const provider = await tx.provider.upsert({
        where: { userId: user.id },
        create: { userId: user.id, city: 'Bengaluru', bio: p.bio },
        update: { city: 'Bengaluru', bio: p.bio },
      });

      // Replace this provider's offerings and weekly rules.
      await tx.providerService.deleteMany({ where: { providerId: provider.id } });
      await tx.providerService.createMany({
        data: p.services.map((n) => ({
          providerId: provider.id,
          serviceId: serviceId(n),
          pricePaise: Math.round(SERVICES[n - 1]![3] * p.priceFactor) * 100,
        })),
      });
      await tx.availabilityRule.deleteMany({ where: { providerId: provider.id } });
      await tx.availabilityRule.createMany({
        data: p.days.flatMap((weekday) =>
          p.windows.map(([startMinute, endMinute]) => ({
            providerId: provider.id,
            weekday,
            startMinute,
            endMinute,
          })),
        ),
      });
    });
  }

  // eslint-disable-next-line no-console
  console.log(
    `Seeded ${SERVICES.length} services, ${PROVIDERS.length} providers, ${CUSTOMERS.length} customers.`,
  );
}

try {
  await main();
} finally {
  await prisma.$disconnect();
}
