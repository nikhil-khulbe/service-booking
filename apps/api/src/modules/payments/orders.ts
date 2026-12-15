import { transition } from '../../domain/bookingStateMachine';
import { AppError, Errors } from '../../lib/errors';
import type { PaymentGateway } from '../../lib/razorpay';
import { prisma } from '../../lib/prisma';
import type { Booking, Payment } from '../../generated/prisma/client';
import { logger } from '../../lib/logger';

/**
 * Returns the Razorpay order for a booking, creating it if needed.
 *
 * Runs AFTER the booking is committed, so a webhook can never arrive for a booking
 * that does not exist yet. If Razorpay refuses, the booking is cancelled right away so
 * the customer is not left holding a slot they cannot pay for.
 * Safe to call again for the same booking: an existing order is returned, and a booking
 * whose first attempt crashed before the order was saved gets one now.
 */
export async function ensureOrder(gateway: PaymentGateway, booking: Booking): Promise<Payment | null> {
  const existing = await prisma.payment.findFirst({
    where: { bookingId: booking.id },
    orderBy: { createdAt: 'desc' },
  });
  if (existing) return existing;
  if (booking.status !== 'PENDING_PAYMENT') return null;

  let orderId: string;
  try {
    ({ id: orderId } = await gateway.createOrder({
      amountPaise: booking.amountPaise,
      receipt: booking.id,
    }));
  } catch (err) {
    logger.error({ err, bookingId: booking.id }, 'Razorpay order creation failed');
    await cancelAfterGatewayFailure(booking.id);
    throw err instanceof AppError ? err : Errors.paymentProvider();
  }

  return prisma.payment.create({
    data: { bookingId: booking.id, razorpayOrderId: orderId, amountPaise: booking.amountPaise },
  });
}

async function cancelAfterGatewayFailure(bookingId: string) {
  try {
    await prisma.$transaction((tx) => transition(tx, bookingId, 'CANCELLED', 'system'));
  } catch (err) {
    // Already moved on (for example swept or cancelled by the customer): nothing to undo.
    if (!(err instanceof AppError && err.code === 'ILLEGAL_TRANSITION')) throw err;
  }
}
