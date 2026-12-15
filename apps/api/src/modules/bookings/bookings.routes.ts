import { Router } from 'express';
import { z } from 'zod';
import { createBookingSchema, idempotencyKeySchema, reviewSchema } from '@fixo/shared';
import type { CreateBookingResponse, ReviewDto } from '@fixo/shared';
import type { Env } from '../../config/env';
import { Errors } from '../../lib/errors';
import { prisma } from '../../lib/prisma';
import type { PushSender } from '../../lib/push';
import type { PaymentGateway } from '../../lib/razorpay';
import { authenticate, requireRole } from '../../middleware/auth';
import { ensureOrder } from '../payments/orders';
import { notifyBookingEvent } from '../push/notify';
import { createReview } from '../reviews/reviews.service';
import { bookingInclude, loadBookingDto, toBookingDto } from './bookings.dto';
import { cancelBooking, completeBooking, createBooking } from './bookings.service';

const idParams = z.object({ id: z.uuid() });

export interface BookingsRouterOptions {
  now?: () => Date;
  gateway: PaymentGateway;
  push: PushSender;
}

export function createBookingsRouter(
  env: Env,
  { now = () => new Date(), gateway, push }: BookingsRouterOptions,
): Router {
  const router = Router();
  router.use('/bookings', authenticate(env));

  router.post('/bookings', requireRole('CUSTOMER'), async (req, res) => {
    const { idempotencyKey } = z
      .object({ idempotencyKey: idempotencyKeySchema })
      .parse({ idempotencyKey: req.header('idempotency-key') });
    const input = createBookingSchema.parse(req.body);

    const { booking, created } = await createBooking(
      env,
      now(),
      req.auth!.userId,
      idempotencyKey,
      input,
    );
    // The Razorpay order is created after the booking is committed. On a replay this returns
    // the existing order (or finishes one that a crash interrupted).
    const payment = await ensureOrder(gateway, booking);
    // 201 for a new booking, 200 when an earlier identical request is replayed.
    const body: CreateBookingResponse = {
      booking: await loadBookingDto(booking.id),
      payment: payment && { orderId: payment.razorpayOrderId, amountPaise: payment.amountPaise, currency: 'INR' },
    };
    res.status(created ? 201 : 200).json(body);
  });

  // A customer sees their own bookings, a provider sees the ones made with them.
  router.get('/bookings', async (req, res) => {
    const where = await ownerFilter(req.auth!);
    const bookings = await prisma.booking.findMany({ where, orderBy: { startAt: 'desc' }, include: bookingInclude });
    res.json({ bookings: bookings.map(toBookingDto) });
  });

  router.get('/bookings/:id', async (req, res) => {
    const { id } = idParams.parse(req.params);
    const where = await ownerFilter(req.auth!);
    const booking = await prisma.booking.findFirst({ where: { id, ...where }, include: bookingInclude });
    // Someone else's booking looks the same as a missing one.
    if (!booking) throw Errors.notFound('Booking not found');
    res.json({ booking: toBookingDto(booking) });
  });

  router.post('/bookings/:id/cancel', requireRole('CUSTOMER'), async (req, res) => {
    const { id } = idParams.parse(req.params);
    const { booking, refundPending } = await cancelBooking(gateway, req.auth!.userId, id);
    // Only a paid booking that was cancelled matters to the provider; an unpaid hold never did.
    if (booking.status === 'REFUNDED') await notifyBookingEvent(push, booking.id, 'cancelled');
    res.json({ booking: await loadBookingDto(booking.id), refundPending });
  });

  router.post('/bookings/:id/complete', requireRole('PROVIDER'), async (req, res) => {
    const { id } = idParams.parse(req.params);
    const booking = await completeBooking(req.auth!.userId, id, now());
    await notifyBookingEvent(push, booking.id, 'completed');
    res.json({ booking: await loadBookingDto(booking.id) });
  });

  router.post('/bookings/:id/review', requireRole('CUSTOMER'), async (req, res) => {
    const { id } = idParams.parse(req.params);
    const review = await createReview(req.auth!.userId, id, reviewSchema.parse(req.body));
    const body: { review: ReviewDto } = {
      review: {
        id: review.id,
        bookingId: review.bookingId,
        rating: review.rating,
        comment: review.comment,
        createdAt: review.createdAt.toISOString(),
      },
    };
    res.status(201).json(body);
  });

  return router;
}

async function ownerFilter(auth: { userId: string; role: 'CUSTOMER' | 'PROVIDER' }) {
  if (auth.role === 'CUSTOMER') return { customerId: auth.userId };
  const provider = await prisma.provider.findUnique({ where: { userId: auth.userId } });
  // A provider user without a providers row owns nothing.
  return { providerId: provider?.id ?? '00000000-0000-0000-0000-000000000000' };
}
