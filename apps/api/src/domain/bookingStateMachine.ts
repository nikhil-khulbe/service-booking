/**
 * The ONLY place booking status changes are defined and applied.
 *
 * Every status change in the app goes through transition(). It locks the row,
 * checks the table below, and updates, so two requests racing on one booking
 * (say cancel and complete) are serialised and the loser gets 409.
 *
 * (Tests may set a status directly to build fixtures; production code must not.)
 */
import type { BookingStatus } from '@fixo/shared';
import { Errors } from '../lib/errors';
import type { Booking, Prisma } from '../generated/prisma/client';

export type Actor = 'customer' | 'provider' | 'system' | 'webhook';

/** For each current status: the statuses it may move to, and who may cause each move. */
export const TRANSITIONS: Record<BookingStatus, Partial<Record<BookingStatus, readonly Actor[]>>> = {
  PENDING_PAYMENT: {
    CONFIRMED: ['webhook'], // payment.captured
    EXPIRED: ['system'], // sweeper
    CANCELLED: ['customer', 'system'], // customer cancels, or Razorpay order creation failed
  },
  CONFIRMED: {
    COMPLETED: ['provider'],
    REFUNDED: ['customer'], // customer cancels and a refund is issued
  },
  // Terminal.
  COMPLETED: {},
  CANCELLED: {},
  REFUNDED: {},
  EXPIRED: {},
};

export function canTransition(from: BookingStatus, to: BookingStatus, actor: Actor): boolean {
  return TRANSITIONS[from][to]?.includes(actor) ?? false;
}

export interface LockedBooking {
  id: string;
  status: BookingStatus;
  customerId: string;
  providerId: string;
  startAt: Date;
}

/** Locks the booking row until the transaction ends. Returns null if it does not exist. */
export async function lockBooking(
  tx: Prisma.TransactionClient,
  bookingId: string,
): Promise<LockedBooking | null> {
  const rows = await tx.$queryRaw<LockedBooking[]>`
    SELECT id::text AS id, status::text AS status, customer_id::text AS "customerId",
           provider_id::text AS "providerId", start_at AS "startAt"
    FROM bookings WHERE id = ${bookingId}::uuid FOR UPDATE`;
  return rows[0] ?? null;
}

/**
 * Moves a booking to `to`. Must run inside a transaction.
 * Throws 404 if it does not exist, 409 ILLEGAL_TRANSITION if the table forbids the move.
 */
export async function transition(
  tx: Prisma.TransactionClient,
  bookingId: string,
  to: BookingStatus,
  actor: Actor,
): Promise<Booking> {
  const current = await lockBooking(tx, bookingId);
  if (!current) throw Errors.notFound('Booking not found');
  if (!canTransition(current.status, to, actor)) {
    throw Errors.illegalTransition(current.status, to);
  }
  return tx.booking.update({
    where: { id: bookingId },
    data: {
      status: to,
      // The payment hold ends as soon as the booking leaves PENDING_PAYMENT.
      ...(current.status === 'PENDING_PAYMENT' ? { expiresAt: null } : {}),
    },
  });
}
