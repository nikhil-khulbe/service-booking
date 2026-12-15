import type { z } from 'zod';
import type { createBookingSchema } from '@fixo/shared';
import type { Env } from '../../config/env';
import { BOOKING_POLICY } from '../../domain/bookingPolicy';
import { computeSlots, localDateString } from '../../domain/slots';
import { lockBooking, transition } from '../../domain/bookingStateMachine';
import { AppError, Errors } from '../../lib/errors';
import { isExclusionViolation, isUniqueViolation } from '../../lib/dbErrors';
import { prisma } from '../../lib/prisma';
import type { PaymentGateway } from '../../lib/razorpay';
import { issueRefund } from '../payments/refunds';
import type { Booking } from '../../generated/prisma/client';

type Input = z.output<typeof createBookingSchema>;

const IDEMPOTENCY_INDEX = 'bookings_customer_id_idempotency_key_key';
const DAY_MS = 86_400_000;

export interface CreateResult {
  booking: Booking;
  /** False when an earlier request with the same Idempotency-Key is being replayed. */
  created: boolean;
}

/**
 * Creates a PENDING_PAYMENT booking that holds the slot for BOOKING_HOLD_MINUTES.
 *
 * Price and end time come from the database, never from the client. Two requests for
 * overlapping times are separated by the `no_overlap` exclusion constraint, not by
 * a check-then-insert in this code: the check below only decides whether the time is
 * inside the provider's availability.
 */
export async function createBooking(
  env: Env,
  now: Date,
  customerId: string,
  idempotencyKey: string,
  input: Input,
): Promise<CreateResult> {
  const replay = await findReplay(customerId, idempotencyKey, input);
  if (replay) return { booking: replay, created: false };

  try {
    const booking = await prisma.$transaction(async (tx) => {
      const offering = await tx.providerService.findUnique({
        where: { providerId_serviceId: { providerId: input.providerId, serviceId: input.serviceId } },
        include: { service: true, provider: { include: { availability: true } } },
      });
      if (!offering) throw Errors.notFound('This provider does not offer that service');

      const startAt = input.startAt;
      const { tz, stepMin, minLeadMin, maxDaysAhead } = BOOKING_POLICY;
      const candidates = computeSlots({
        rules: offering.provider.availability,
        bookedRanges: [], // other bookings are the database's job
        serviceDurationMin: offering.service.durationMin,
        date: localDateString(startAt, tz),
        tz,
        stepMin,
        now,
        minLeadMin,
      });
      const withinHorizon = startAt.getTime() <= now.getTime() + maxDaysAhead * DAY_MS;
      if (!withinHorizon || !candidates.some((c) => c.getTime() === startAt.getTime())) {
        throw Errors.slotUnavailable();
      }

      const endAt = new Date(startAt.getTime() + offering.service.durationMin * 60_000);
      const expiresAt = new Date(now.getTime() + env.BOOKING_HOLD_MINUTES * 60_000);
      const rows = await tx.$queryRaw<{ id: string }[]>`
        INSERT INTO bookings (id, customer_id, provider_id, service_id, start_at, end_at,
                              status, amount_paise, address, expires_at, idempotency_key)
        VALUES (gen_random_uuid(), ${customerId}::uuid, ${input.providerId}::uuid,
                ${input.serviceId}::uuid, ${startAt}, ${endAt},
                'PENDING_PAYMENT'::"BookingStatus", ${offering.pricePaise}, ${input.address},
                ${expiresAt}, ${idempotencyKey})
        RETURNING id`;
      return tx.booking.findUniqueOrThrow({ where: { id: rows[0]!.id } });
    });
    return { booking, created: true };
  } catch (err) {
    if (isExclusionViolation(err)) throw Errors.slotTaken();
    if (isUniqueViolation(err, IDEMPOTENCY_INDEX)) {
      // The same key arrived twice at once and the other request won.
      const winner = await findReplay(customerId, idempotencyKey, input);
      if (winner) return { booking: winner, created: false };
    }
    throw err;
  }
}

/** The booking an earlier request with this key created, if any. */
async function findReplay(
  customerId: string,
  idempotencyKey: string,
  input: Input,
): Promise<Booking | null> {
  const existing = await prisma.booking.findUnique({
    where: { customerId_idempotencyKey: { customerId, idempotencyKey } },
  });
  if (!existing) return null;
  const same =
    existing.providerId === input.providerId &&
    existing.serviceId === input.serviceId &&
    existing.startAt.getTime() === input.startAt.getTime() &&
    existing.address === input.address;
  if (!same) throw Errors.idempotencyConflict();
  return existing;
}

/**
 * The customer cancels their own booking.
 *
 * An unpaid booking just moves to CANCELLED. A paid one moves to REFUNDED and its payment to
 * REFUND_REQUESTED in ONE transaction, and only after that commits is Razorpay asked to pay
 * the money back. Recording the intent first means a crash or a Razorpay outage cannot lose
 * track of a refund: the payment stays REFUND_REQUESTED and reconcile retries it. The
 * trade-off is a short window where the booking says REFUNDED and the money is still on its
 * way; the response says so (`refundPending`). The slot is free the moment the transaction commits.
 */
export async function cancelBooking(
  gateway: PaymentGateway,
  customerId: string,
  bookingId: string,
): Promise<{ booking: Booking; refundPending: boolean }> {
  const { booking, refundPaymentRowId } = await prisma.$transaction(async (tx) => {
    const locked = await lockBooking(tx, bookingId);
    if (!locked || locked.customerId !== customerId) throw Errors.notFound('Booking not found');

    if (locked.status !== 'CONFIRMED') {
      return { booking: await transition(tx, bookingId, 'CANCELLED', 'customer'), refundPaymentRowId: null };
    }
    const updated = await transition(tx, bookingId, 'REFUNDED', 'customer');
    const paid = await tx.payment.findFirst({ where: { bookingId, status: 'CAPTURED' } });
    if (!paid) return { booking: updated, refundPaymentRowId: null };
    await tx.payment.update({ where: { id: paid.id }, data: { status: 'REFUND_REQUESTED' } });
    return { booking: updated, refundPaymentRowId: paid.id };
  });

  if (!refundPaymentRowId) return { booking, refundPending: false };
  const outcome = await issueRefund(gateway, refundPaymentRowId);
  return { booking, refundPending: outcome !== 'refunded' };
}

/** The provider marks a paid booking as done. Only allowed once the start time has passed. */
export async function completeBooking(
  providerUserId: string,
  bookingId: string,
  now: Date,
): Promise<Booking> {
  return prisma.$transaction(async (tx) => {
    const booking = await lockBooking(tx, bookingId);
    const provider = await tx.provider.findUnique({ where: { userId: providerUserId } });
    if (!booking || !provider || booking.providerId !== provider.id) {
      throw Errors.notFound('Booking not found');
    }
    // Check the state first so a cancelled booking says "illegal transition", not "too early".
    if (booking.status === 'CONFIRMED' && booking.startAt > now) {
      throw new AppError(409, 'ILLEGAL_TRANSITION', 'A booking cannot be completed before it starts', {
        reason: 'BEFORE_START',
      });
    }
    return transition(tx, bookingId, 'COMPLETED', 'provider');
  });
}
