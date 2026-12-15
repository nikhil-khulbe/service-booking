-- Proves the no_overlap exclusion constraint. Runs in a transaction and rolls
-- back, so it leaves nothing behind.
--   psql postgresql://fixo:fixo@localhost:5433/fixo -f scripts/sql/prove_no_overlap.sql
\set ON_ERROR_STOP off
BEGIN;

INSERT INTO users (id, name, email, password_hash, role) VALUES
  ('00000000-0000-0000-0000-0000000000c1', 'Cust', 'proof-c@example.com', 'x', 'CUSTOMER'),
  ('00000000-0000-0000-0000-0000000000a1', 'Prov', 'proof-p@example.com', 'x', 'PROVIDER');
INSERT INTO providers (id, user_id, city) VALUES
  ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000a1', 'Bengaluru');
INSERT INTO services (id, name, category, duration_min, base_price_paise) VALUES
  ('00000000-0000-0000-0000-0000000000d1', 'Cleaning', 'Home', 60, 50000);

\echo '--- 1. first booking 10:00-11:00 (expect INSERT 0 1)'
INSERT INTO bookings (id, customer_id, provider_id, service_id, start_at, end_at, status, amount_paise, address, expires_at)
VALUES (gen_random_uuid(), '00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000b1',
        '00000000-0000-0000-0000-0000000000d1', '2027-01-04 10:00+05:30', '2027-01-04 11:00+05:30',
        'PENDING_PAYMENT', 50000, 'addr', now() + interval '10 minutes');

\echo '--- 2. OVERLAPPING 10:30-11:30 (expect ERROR no_overlap)'
SAVEPOINT s2;
INSERT INTO bookings (id, customer_id, provider_id, service_id, start_at, end_at, status, amount_paise, address, expires_at)
VALUES (gen_random_uuid(), '00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000b1',
        '00000000-0000-0000-0000-0000000000d1', '2027-01-04 10:30+05:30', '2027-01-04 11:30+05:30',
        'PENDING_PAYMENT', 50000, 'addr', now() + interval '10 minutes');
ROLLBACK TO s2;

\echo '--- 3. back-to-back 11:00-12:00 (expect INSERT 0 1, half-open ranges)'
INSERT INTO bookings (id, customer_id, provider_id, service_id, start_at, end_at, status, amount_paise, address, expires_at)
VALUES (gen_random_uuid(), '00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000b1',
        '00000000-0000-0000-0000-0000000000d1', '2027-01-04 11:00+05:30', '2027-01-04 12:00+05:30',
        'PENDING_PAYMENT', 50000, 'addr', now() + interval '10 minutes');

\echo '--- 4. free the first slot by expiring it, then re-book 10:00-11:00 (expect INSERT 0 1)'
UPDATE bookings SET status = 'EXPIRED' WHERE start_at = '2027-01-04 10:00+05:30';
INSERT INTO bookings (id, customer_id, provider_id, service_id, start_at, end_at, status, amount_paise, address, expires_at)
VALUES (gen_random_uuid(), '00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000b1',
        '00000000-0000-0000-0000-0000000000d1', '2027-01-04 10:00+05:30', '2027-01-04 11:00+05:30',
        'PENDING_PAYMENT', 50000, 'addr', now() + interval '10 minutes');

\echo '--- 5. bad time order (expect ERROR bookings_time_order)'
SAVEPOINT s5;
INSERT INTO bookings (id, customer_id, provider_id, service_id, start_at, end_at, status, amount_paise, address)
VALUES (gen_random_uuid(), '00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000b1',
        '00000000-0000-0000-0000-0000000000d1', '2027-01-05 12:00+05:30', '2027-01-05 11:00+05:30',
        'PENDING_PAYMENT', 50000, 'addr');
ROLLBACK TO s5;

ROLLBACK;
