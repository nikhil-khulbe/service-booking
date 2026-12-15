import { Router } from 'express';
import { z } from 'zod';
import type { SlotsResponse } from '@fixo/shared';
import { BOOKING_POLICY } from '../../domain/bookingPolicy';
import { computeSlots, localDay } from '../../domain/slots';
import { Errors } from '../../lib/errors';
import { prisma } from '../../lib/prisma';

const params = z.object({ id: z.uuid() });
const query = z.object({
  serviceId: z.uuid(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD'),
});

const DAY_MS = 24 * 60 * 60 * 1000;

export interface SlotsRouterOptions {
  /** Injected so tests can pin the clock. */
  now?: () => Date;
}

/** Free start times for one provider and service on one local date. Public. */
export function createSlotsRouter({ now = () => new Date() }: SlotsRouterOptions = {}): Router {
  const router = Router();

  router.get('/providers/:id/slots', async (req, res) => {
    const { id: providerId } = params.parse(req.params);
    const { serviceId, date } = query.parse(req.query);
    const { tz } = BOOKING_POLICY;

    let midnightMs: number;
    try {
      midnightMs = localDay(date, tz).midnightMs;
    } catch {
      throw Errors.validation({ fieldErrors: { date: ['Not a real calendar date'] } });
    }
    const current = now();
    if (midnightMs > current.getTime() + BOOKING_POLICY.maxDaysAhead * DAY_MS) {
      throw Errors.validation({
        fieldErrors: { date: [`At most ${BOOKING_POLICY.maxDaysAhead} days ahead`] },
      });
    }

    const offering = await prisma.providerService.findUnique({
      where: { providerId_serviceId: { providerId, serviceId } },
      include: { service: true, provider: { include: { availability: true } } },
    });
    if (!offering) throw Errors.notFound('This provider does not offer that service');

    // Every active booking that could touch the day, including one that began the evening before.
    // Bookings still PENDING_PAYMENT count until the sweeper expires them, matching what
    // the no_overlap constraint enforces.
    const booked = await prisma.booking.findMany({
      where: {
        providerId,
        status: { in: ['PENDING_PAYMENT', 'CONFIRMED'] },
        startAt: { lt: new Date(midnightMs + 2 * DAY_MS) },
        endAt: { gt: new Date(midnightMs - DAY_MS) },
      },
      select: { startAt: true, endAt: true },
    });

    const slots = computeSlots({
      rules: offering.provider.availability,
      bookedRanges: booked.map((b) => ({ start: b.startAt, end: b.endAt })),
      serviceDurationMin: offering.service.durationMin,
      date,
      tz,
      stepMin: BOOKING_POLICY.stepMin,
      now: current,
      minLeadMin: BOOKING_POLICY.minLeadMin,
    });

    const body: SlotsResponse = {
      date,
      tz,
      serviceId,
      durationMin: offering.service.durationMin,
      slots: slots.map((s) => s.toISOString()),
    };
    res.json(body);
  });

  return router;
}
