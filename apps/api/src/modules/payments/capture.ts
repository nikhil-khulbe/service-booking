import { lockBooking, transition } from '../../domain/bookingStateMachine';
import type { Prisma } from '../../generated/prisma/client';
import { logger } from '../../lib/logger';

export type CaptureOutcome =
  | 'confirmed' //         PENDING_PAYMENT -> CONFIRMED
  | 'refund_requested' //  paid for a booking that can no longer be confirmed
  | 'already_applied' //   this payment was seen before
  | 'ignored'; //          an order that is not ours, or a second payment on a paid order

export interface CaptureResult {
  outcome: CaptureOutcome;
  /** Set when the payment must be refunded; the caller issues it after the transaction commits. */
  refundPaymentRowId?: string;
  /** Set when the booking was just confirmed, so the caller can notify people after commit. */
  confirmedBookingId?: string;
}

/**
 * Records that Razorpay captured `paymentId` against `orderId`.
 *
 * The single confirm path: the webhook and the reconcile script both call it, so a payment
 * is applied the same way however it was discovered, and applying it twice is harmless.
 * Must run inside a transaction.
 */
export async function applyCapture(
  tx: Prisma.TransactionClient,
  { orderId, paymentId, amountPaise }: { orderId: string; paymentId: string; amountPaise: number },
): Promise<CaptureResult> {
  const payment = await tx.payment.findUnique({ where: { razorpayOrderId: orderId } });
  if (!payment) return { outcome: 'ignored' }; // not one of ours

  // Lock the booking first: the sweeper, cancel, reconcile and the webhook all serialise on this row.
  const booking = await lockBooking(tx, payment.bookingId);
  if (!booking) return { outcome: 'ignored' };

  // Read the payment again under the lock; it may have changed while we waited.
  const current = await tx.payment.findUniqueOrThrow({ where: { id: payment.id } });
  if (current.razorpayPaymentId === paymentId) return { outcome: 'already_applied' };
  if (current.razorpayPaymentId) {
    // A second, different payment against an order that is already paid. Rare; surfaced, not silently merged.
    logger.error({ orderId, first: current.razorpayPaymentId, second: paymentId }, 'order captured twice');
    return { outcome: 'ignored' };
  }

  const canConfirm = booking.status === 'PENDING_PAYMENT' && amountPaise === current.amountPaise;
  if (canConfirm) {
    await transition(tx, booking.id, 'CONFIRMED', 'webhook');
    await tx.payment.update({
      where: { id: current.id },
      data: { status: 'CAPTURED', razorpayPaymentId: paymentId },
    });
    return { outcome: 'confirmed', confirmedBookingId: booking.id };
  }

  // The money arrived but the booking cannot be confirmed (hold expired, cancelled, or the
  // amount is wrong). The booking is left exactly as it is; the payment is marked for refund.
  await tx.payment.update({
    where: { id: current.id },
    data: { status: 'REFUND_REQUESTED', razorpayPaymentId: paymentId },
  });
  return { outcome: 'refund_requested', refundPaymentRowId: current.id };
}
