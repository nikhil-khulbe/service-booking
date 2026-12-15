import { Errors } from '../../lib/errors';
import { isUniqueViolation } from '../../lib/dbErrors';
import { prisma } from '../../lib/prisma';
import type { Review } from '../../generated/prisma/client';

/**
 * A customer reviews their own COMPLETED booking, once.
 *
 * The provider's rating_avg and rating_count are recomputed from the reviews table in the
 * SAME transaction, under a lock on the provider row, so two reviews landing together can
 * never leave a stale average.
 */
export async function createReview(
  customerId: string,
  bookingId: string,
  input: { rating: number; comment: string },
): Promise<Review> {
  try {
    return await prisma.$transaction(async (tx) => {
      const booking = await tx.booking.findUnique({ where: { id: bookingId } });
      if (!booking || booking.customerId !== customerId) throw Errors.notFound('Booking not found');
      if (booking.status !== 'COMPLETED') throw Errors.reviewNotAllowed('NOT_COMPLETED');

      await tx.$queryRaw`SELECT id FROM providers WHERE id = ${booking.providerId}::uuid FOR UPDATE`;
      const review = await tx.review.create({
        data: { bookingId, rating: input.rating, comment: input.comment },
      });
      const stats = await tx.review.aggregate({
        where: { booking: { providerId: booking.providerId } },
        _avg: { rating: true },
        _count: { rating: true },
      });
      await tx.provider.update({
        where: { id: booking.providerId },
        data: {
          ratingAvg: Math.round((stats._avg.rating ?? 0) * 100) / 100,
          ratingCount: stats._count.rating,
        },
      });
      return review;
    });
  } catch (err) {
    // The unique index on booking_id decides a race between two reviews of one booking.
    if (isUniqueViolation(err)) throw Errors.reviewNotAllowed('ALREADY_REVIEWED');
    throw err;
  }
}
