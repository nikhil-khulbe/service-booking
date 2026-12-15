import { Router } from 'express';
import { availabilitySchema } from '@fixo/shared';
import type { AvailabilityResponse } from '@fixo/shared';
import type { Env } from '../../config/env';
import { Errors } from '../../lib/errors';
import { prisma } from '../../lib/prisma';
import { authenticate, requireRole } from '../../middleware/auth';

export function createProviderRouter(env: Env): Router {
  const router = Router();
  router.use('/provider', authenticate(env), requireRole('PROVIDER'));

  async function providerIdOf(userId: string): Promise<string> {
    const provider = await prisma.provider.findUnique({ where: { userId }, select: { id: true } });
    if (!provider) throw Errors.notFound('Provider profile not found');
    return provider.id;
  }

  async function currentRules(providerId: string): Promise<AvailabilityResponse> {
    const rules = await prisma.availabilityRule.findMany({
      where: { providerId },
      orderBy: [{ weekday: 'asc' }, { startMinute: 'asc' }],
    });
    return { rules: rules.map((r) => ({ weekday: r.weekday, startMinute: r.startMinute, endMinute: r.endMinute })) };
  }

  router.get('/provider/availability', async (req, res) => {
    res.json(await currentRules(await providerIdOf(req.auth!.userId)));
  });

  // Replaces the whole weekly schedule. Bookings that already exist are not touched: they
  // stay valid even if the new schedule no longer covers them.
  router.put('/provider/availability', async (req, res) => {
    const { rules } = availabilitySchema.parse(req.body);
    const providerId = await providerIdOf(req.auth!.userId);
    await prisma.$transaction([
      prisma.availabilityRule.deleteMany({ where: { providerId } }),
      prisma.availabilityRule.createMany({ data: rules.map((r) => ({ ...r, providerId })) }),
    ]);
    res.json(await currentRules(providerId));
  });

  return router;
}
