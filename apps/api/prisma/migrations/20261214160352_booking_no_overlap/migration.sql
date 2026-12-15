-- The core guarantee of the app: the DATABASE prevents double-booking.
-- Two bookings for the same provider cannot have overlapping time ranges
-- while they are PENDING_PAYMENT or CONFIRMED.
--
-- tstzrange(start, end) is half-open [start, end), so back-to-back bookings
-- (10:00-11:00 and 11:00-12:00) do not conflict.
-- EXPIRED / CANCELLED / REFUNDED / COMPLETED rows fall outside the WHERE
-- clause, so their slots free up on their own.
--
-- Do NOT drop this in a later Prisma migration. Never use `prisma db push`.

CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE "bookings" ADD CONSTRAINT no_overlap
  EXCLUDE USING gist (
    provider_id WITH =,
    tstzrange(start_at, end_at) WITH &&
  ) WHERE (status IN ('PENDING_PAYMENT', 'CONFIRMED'));
