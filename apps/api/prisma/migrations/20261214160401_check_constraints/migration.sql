-- Data-integrity rules Prisma cannot express.

ALTER TABLE "bookings"
  ADD CONSTRAINT bookings_time_order CHECK (end_at > start_at),
  ADD CONSTRAINT bookings_amount_nonneg CHECK (amount_paise >= 0);

ALTER TABLE "payments"
  ADD CONSTRAINT payments_amount_nonneg CHECK (amount_paise >= 0);

ALTER TABLE "services"
  ADD CONSTRAINT services_duration_positive CHECK (duration_min > 0),
  ADD CONSTRAINT services_price_nonneg CHECK (base_price_paise >= 0);

ALTER TABLE "provider_services"
  ADD CONSTRAINT provider_services_price_nonneg CHECK (price_paise >= 0);

ALTER TABLE "availability_rules"
  ADD CONSTRAINT availability_weekday_range CHECK (weekday BETWEEN 0 AND 6),
  ADD CONSTRAINT availability_minutes_range CHECK (
    start_minute >= 0 AND end_minute <= 1440 AND end_minute > start_minute
  );

ALTER TABLE "reviews"
  ADD CONSTRAINT reviews_rating_range CHECK (rating BETWEEN 1 AND 5);
