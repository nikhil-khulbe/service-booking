import { logger } from '../../lib/logger';
import { prisma } from '../../lib/prisma';
import type { PushMessage, PushSender } from '../../lib/push';

/**
 * Pushes a message to every device a user registered. Never throws and never blocks the
 * caller's work: a failed notification must not undo a confirmed booking.
 */
export async function notifyUser(push: PushSender, userId: string, message: PushMessage): Promise<void> {
  try {
    const rows = await prisma.pushToken.findMany({ where: { userId }, select: { token: true } });
    if (rows.length === 0) return;
    const { invalidTokens } = await push.send(rows.map((r) => r.token), message);
    if (invalidTokens.length > 0) await prisma.pushToken.deleteMany({ where: { token: { in: invalidTokens } } });
  } catch (err) {
    logger.warn({ err, userId }, 'push notification failed');
  }
}

export type BookingEvent = 'confirmed' | 'cancelled' | 'completed';

/** Tells the right people about a booking change. `bookingId` is read fresh after commit. */
export async function notifyBookingEvent(push: PushSender, bookingId: string, event: BookingEvent): Promise<void> {
  try {
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      include: { service: true, provider: true },
    });
    if (!booking) return;
    const data = { bookingId, status: booking.status };
    const what = booking.service.name;
    if (event === 'confirmed') {
      await Promise.all([
        notifyUser(push, booking.customerId, { title: 'Booking confirmed', body: `${what} is booked.`, data }),
        notifyUser(push, booking.provider.userId, { title: 'New booking', body: `${what} was just booked.`, data }),
      ]);
    } else if (event === 'cancelled') {
      await notifyUser(push, booking.provider.userId, {
        title: 'Booking cancelled',
        body: `A customer cancelled ${what}.`,
        data,
      });
    } else {
      await notifyUser(push, booking.customerId, {
        title: 'Job complete',
        body: `${what} is marked complete. How did it go?`,
        data,
      });
    }
  } catch (err) {
    logger.warn({ err, bookingId }, 'booking notification failed');
  }
}
