import cron from 'node-cron';
import { lockBooking, transition } from '../domain/bookingStateMachine';
import { prisma } from '../lib/prisma';

const BATCH = 200;

/**
 * Moves PENDING_PAYMENT bookings whose hold has lapsed to EXPIRED, which frees
 * their slot. Returns how many it expired.
 *
 * Each booking is handled in its own transaction through transition(), which locks
 * the row. If a payment confirms the booking at the same moment, whichever locks
 * first wins; the sweeper then sees a non-pending status and leaves it alone.
 */
export async function sweepExpiredBookings(now: Date = new Date()): Promise<number> {
  const stale = await prisma.booking.findMany({
    where: { status: 'PENDING_PAYMENT', expiresAt: { lte: now } },
    select: { id: true },
    orderBy: { expiresAt: 'asc' },
    take: BATCH,
  });

  let expired = 0;
  for (const { id } of stale) {
    const didExpire = await prisma.$transaction(async (tx) => {
      const current = await lockBooking(tx, id);
      // Re-check under the lock: it may have been paid or cancelled since the query above.
      if (!current || current.status !== 'PENDING_PAYMENT') return false;
      await transition(tx, id, 'EXPIRED', 'system');
      return true;
    });
    if (didExpire) expired++;
  }
  return expired;
}

export interface Sweeper {
  stop(): void;
}

/** Runs the sweep once a minute. A run that is still going when the next tick fires is skipped. */
export function startSweeper(log: (message: string, err?: unknown) => void): Sweeper {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const n = await sweepExpiredBookings();
      if (n > 0) log(`sweeper: expired ${n} booking(s)`);
    } catch (err) {
      log('sweeper: run failed', err); // keep going: the next tick retries
    } finally {
      running = false;
    }
  };
  const task = cron.schedule('* * * * *', run);
  void run(); // catch up straight away after a restart
  return { stop: () => void task.stop() };
}
