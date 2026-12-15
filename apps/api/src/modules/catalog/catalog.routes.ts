import { Router } from 'express';
import { z } from 'zod';
import type { ProviderListItemDto, ServiceDto } from '@fixo/shared';
import { Errors } from '../../lib/errors';
import { prisma } from '../../lib/prisma';

const idParams = z.object({ id: z.uuid() });
const listQuery = z.object({ category: z.string().trim().min(1).max(100).optional() });

/** Public, read-only catalog. */
export function createCatalogRouter(): Router {
  const router = Router();

  router.get('/services', async (req, res) => {
    const { category } = listQuery.parse(req.query);
    const rows = await prisma.service.findMany({
      where: category ? { category } : undefined,
      orderBy: [{ category: 'asc' }, { name: 'asc' }],
    });
    const services: ServiceDto[] = rows.map((s) => ({
      id: s.id,
      name: s.name,
      category: s.category,
      durationMin: s.durationMin,
      basePricePaise: s.basePricePaise,
    }));
    res.json({ services });
  });

  router.get('/services/:id/providers', async (req, res) => {
    const { id } = idParams.parse(req.params);
    const service = await prisma.service.findUnique({ where: { id } });
    if (!service) throw Errors.notFound('Service not found');

    const rows = await prisma.providerService.findMany({
      where: { serviceId: id },
      include: { provider: { include: { user: { select: { name: true } } } } },
      orderBy: [{ provider: { ratingAvg: 'desc' } }, { provider: { user: { name: 'asc' } } }],
    });
    const providers: ProviderListItemDto[] = rows.map((r) => ({
      id: r.provider.id,
      name: r.provider.user.name,
      bio: r.provider.bio,
      city: r.provider.city,
      ratingAvg: Number(r.provider.ratingAvg),
      ratingCount: r.provider.ratingCount,
      pricePaise: r.pricePaise,
    }));
    res.json({
      service: {
        id: service.id,
        name: service.name,
        category: service.category,
        durationMin: service.durationMin,
        basePricePaise: service.basePricePaise,
      } satisfies ServiceDto,
      providers,
    });
  });

  return router;
}
