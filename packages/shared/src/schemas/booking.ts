import { z } from 'zod';

export const createBookingSchema = z.object({
  providerId: z.uuid(),
  serviceId: z.uuid(),
  /** An ISO 8601 instant with an offset or Z, e.g. 2027-03-01T04:30:00Z. */
  startAt: z.iso.datetime({ offset: true }).transform((s) => new Date(s)),
  address: z.string().trim().min(1).max(500),
});

/** Sent in the `Idempotency-Key` header; a UUID per user action is ideal. */
export const idempotencyKeySchema = z.string().trim().min(8).max(200);

export type CreateBookingInput = z.input<typeof createBookingSchema>;
