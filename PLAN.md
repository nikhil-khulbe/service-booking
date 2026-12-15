# Fixo: Service Booking App. Master Plan

> Working name: **Fixo**. Project one of two (the other is the Field Agent app).
> Timeline: **Tue 15 Dec 2026 to Mon 11 Jan 2027** (4 weeks).
> Core idea: **the database, not the app code, guarantees no slot is booked twice.**
>
> **Not finished.** The code is written; the steps that need you are in **section 0**, just below.

---

## 0. What I need from you (read this first)

The code is written. These are the steps only you can do. Do them top to bottom; each one unblocks the next. Tick the box when done, then tell Claude "step N done" and paste the item in the **Give Claude** column (never paste secret keys into chat; secrets go straight into Render's settings page).

| Done | # | What you do | How long | Give Claude | Then Claude does |
| --- | --- | --- | --- | --- | --- |
| [x] | 1 | **Create an empty GitHub repo** (github.com, New repository, name it `fixo`, private is fine, do NOT add a README). | 2 min | The repo URL | Makes the first commit and pushes, then watches the first CI run and fixes whatever fails (it has never run) |
| [x] | 2 | **Sign up at razorpay.com**, stay in **Test Mode**, open Settings, API Keys, Generate Test Key. Keep the Key Id and Key Secret somewhere safe. | 10 min | Only the Key Id (starts `rzp_test_`). Not the secret. | Puts the Key Id in the app config |
| [x] | 3 | **Sign up at neon.tech**, create a project, copy the **direct** connection string (turn off the "pooled connection" switch; the host must not contain `-pooler`). | 5 min | Nothing. Keep the string for step 4. | Nothing yet |
| [x] | 4 | **Sign up at render.com**, New, Blueprint, pick the GitHub repo. It reads `render.yaml` and asks for four values: `DATABASE_URL` (the Neon string), `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` (make up a long random string now and remember it for step 5). | 15 min | The service URL, like `https://fixo-api.onrender.com` | Checks `/health`, runs the seed against Neon, fixes any deploy errors |
| [x] | 5 | **Register the webhook in Razorpay**: Settings, Webhooks, Add. URL = `<your Render URL>/payments/webhook`, secret = the same string as in step 4, event = `payment.captured` only. | 5 min | Nothing | Nothing |
| [ ] | 6 | **Make one real test payment.** Claude will write a one-page tester so this does not wait for the phone app (ask: "build the payment tester"). Pay with Razorpay's test card. | 10 min | A yes or no: did the booking show `CONFIRMED`? | Checks the webhook worked, runs `npm run reconcile` once against real Razorpay, fixes any mismatch with Razorpay's real payloads |
| [ ] | 7 | **Sign up at expo.dev**, install the EAS CLI (`npm i -g eas-cli`), then in `apps/mobile` run `eas login` and `eas init`. | 10 min | Nothing | Puts your Render URL in `eas.json` |
| [ ] | 8 | **Build the dev app and install it on your phone**: `eas build --profile development --platform android` (about 15 min of waiting), open the link it prints on your Android phone and install the APK. iPhone needs an Apple developer account; Android is far easier. | 30 min | Tell Claude when it opens | Nothing |
| [ ] | 9 | **Run the app**: `npm run start -w @fixo/mobile`, open the app, log in as `asha@fixo.test` / `Password123!`, and walk the whole journey: pick a service, pick a time, pay, see it confirmed, cancel and see the refund. Write down or screenshot **everything that looks wrong**. | 30 min | The list of problems and screenshots | Fixes them (this is the first time any screen has run, expect a round or two) |
| [ ] | 10 | **Take 4 to 5 screenshots** of the working app (services, slot picker, booking confirmed, booking detail, provider hours). | 10 min | The image files | Adds them to the README |
| [ ] | 11 | **Record the 2-minute demo.** Suggested order: show the 20-request race test passing, then the app booking, pay, confirm, cancel and refund. | 30 min | The video link | Links it in the README |
| [ ] | 12 | **Build the preview APK** (`eas build --profile preview --platform android`), then ask Claude to cut the GitHub release. | 20 min | The APK link | Creates the release (only after you say yes) |
| [ ] | 13 | **Update your resume.** Section 17 has three bullets; replace the numbers with real ones from your own runs. | 15 min | Nothing | Can edit the wording on request |

**If you only have an hour:** do steps 1 to 6. That proves the backend end to end (the part that makes the project worth showing) without the phone.

**What you can skip if time is short** (the plan's cut list): reviews, push for cancel and complete, the provider hours editor. Never skip the tests, the deployment or the README.

**Known risks to expect, so they do not surprise you:** the first CI run will probably find something; Render's free tier sleeps after 15 minutes idle (the first request is slow); the first phone run will show layout problems because no screen has been rendered yet.

---

## 1. What we are building

Customers pick a home service, choose a provider and a time slot, pay with Razorpay, and track the booking. Providers set their weekly availability and complete jobs.

**In scope:** two roles (customer, provider), service catalog, slot picker, hold-then-pay flow, payments with refunds, booking status, push notifications, reviews.

**Out of scope:** chat, live maps, coupons, provider KYC, multiple cities.

### What makes it worth showing
1. A Postgres **exclusion constraint** prevents double-booking, proven by a 20-parallel-request test.
2. **Webhook-driven** payment confirmation with idempotency (`webhook_events`) and signature verification.
3. A **state machine** with one transition table and one function for all status changes.
4. **Late-payment auto-refund** and a **reconciliation script** for lost webhooks.

---

## 2. Stack

| Layer | Choice |
| --- | --- |
| Mobile | React Native (Expo), TypeScript, Expo Router, TanStack Query, `expo-secure-store` |
| API | Node, Express, TypeScript (strict), zod |
| Database | PostgreSQL. Prisma for schema, migrations and CRUD. Raw SQL for the booking transaction and the exclusion constraint |
| Payments | Razorpay (test mode), `react-native-razorpay`. Needs a native module, so **EAS dev build, not Expo Go** |
| Jobs | `node-cron`, sweeper every minute |
| Push | Expo Push Notifications |
| Infra | Docker, docker-compose, GitHub Actions, Render (API), Neon (Postgres) |
| Quality | ESLint, `helmet`, `pino`, rate limiting, OpenAPI at `/docs`, Bruno or Postman collection |

---

## 3. Repo layout (monorepo)

```
project 2/
├─ PLAN.md
├─ README.md                  (written in week 4)
├─ docker-compose.yml         (Postgres for dev and test)
├─ .github/workflows/ci.yml   (lint, typecheck, test against Postgres)
├─ apps/
│  ├─ api/
│  │  ├─ prisma/              (schema.prisma, migrations/, seed.ts)
│  │  ├─ src/
│  │  │  ├─ index.ts, app.ts  (app.ts exports the app for tests)
│  │  │  ├─ config/           (env parsing with zod)
│  │  │  ├─ middleware/       (auth, role guard, error handler, rate limit, raw body)
│  │  │  ├─ modules/
│  │  │  │  ├─ auth/  catalog/  slots/  bookings/  payments/  provider/  push/  reviews/
│  │  │  ├─ domain/
│  │  │  │  ├─ bookingStateMachine.ts   (transition table + transition())
│  │  │  │  └─ slots.ts                 (pure slot computation)
│  │  │  ├─ jobs/sweeper.ts
│  │  │  └─ lib/               (razorpay client, prisma, logger, errors)
│  │  ├─ scripts/reconcile.ts
│  │  ├─ tests/                (unit/ and integration/)
│  │  └─ Dockerfile
│  └─ mobile/                  (Expo app, app/ routes)
├─ packages/
│  └─ shared/                  (zod schemas, DTO types, error codes, status enum)
└─ api-collection/             (Bruno or Postman collection)
```

---

## 4. Database design

Money is **integer paise**. Times are stored as **UTC `timestamptz`**. Availability rules are interpreted as **Asia/Kolkata**.

| Table | Key columns |
| --- | --- |
| `users` | id, name, email (unique), phone, password_hash, role (CUSTOMER or PROVIDER) |
| `providers` | id, user_id (unique), bio, city, rating_avg, rating_count |
| `services` | id, name, category, duration_min, base_price_paise |
| `provider_services` | provider_id, service_id, price_paise (PK: provider_id + service_id) |
| `availability_rules` | id, provider_id, weekday (0 to 6), start_time, end_time |
| `bookings` | id, customer_id, provider_id, service_id, start_at, end_at, status, amount_paise, address, expires_at, idempotency_key, created_at |
| `payments` | id, booking_id, razorpay_order_id (unique), razorpay_payment_id (unique, nullable), status, amount_paise, refund_id (nullable) |
| `webhook_events` | event_id (unique), type, payload (jsonb), processed_at |
| `reviews` | id, booking_id (unique), rating (1 to 5), comment |
| `push_tokens` | id, user_id, token (unique), created_at |
| `refresh_tokens` | id, user_id, token_hash, expires_at, revoked_at, replaced_by |

Additions to the original spec (small, called out so you can veto them):
- `bookings.idempotency_key` with a **unique index on (customer_id, idempotency_key)** to make `POST /bookings` retry-safe.
- `payments.refund_id` to record the Razorpay refund.
- Check constraints: `end_at > start_at`, `amount_paise >= 0`, `rating BETWEEN 1 AND 5`.
- Indexes: `bookings(provider_id, start_at)`, `bookings(status, expires_at)` for the sweeper, `bookings(customer_id)`.

### The guard (raw SQL migration, not expressible in Prisma)

```sql
CREATE EXTENSION IF NOT EXISTS btree_gist;
ALTER TABLE bookings ADD CONSTRAINT no_overlap
  EXCLUDE USING gist (
    provider_id WITH =,
    tstzrange(start_at, end_at) WITH &&
  ) WHERE (status IN ('PENDING_PAYMENT', 'CONFIRMED'));
```

Notes:
- `tstzrange` defaults to half-open `[)`, so back-to-back bookings (10:00 to 11:00, then 11:00 to 12:00) do not conflict.
- `EXPIRED` and `CANCELLED` drop out of the constraint, so those slots free up automatically.
- `COMPLETED` and `REFUNDED` also drop out. This is fine because both are terminal and in the past or already freed.
- Prisma `migrate dev` may try to drop the constraint on a later migration. Keep it in its own migration and never run `db push`.

---

## 5. Booking state machine

States: `PENDING_PAYMENT`, `CONFIRMED`, `COMPLETED`, `CANCELLED`, `REFUNDED`, `EXPIRED`.

| From | Allowed to | Trigger |
| --- | --- | --- |
| `PENDING_PAYMENT` | `CONFIRMED` | webhook `payment.captured` |
| `PENDING_PAYMENT` | `EXPIRED` | sweeper |
| `PENDING_PAYMENT` | `CANCELLED` | customer cancels, or Razorpay order creation failed |
| `CONFIRMED` | `COMPLETED` | provider marks complete |
| `CONFIRMED` | `REFUNDED` | customer cancels (refund issued) |
| `COMPLETED`, `CANCELLED`, `REFUNDED`, `EXPIRED` | none | terminal |

Rules:
- The table lives in **one file** (`domain/bookingStateMachine.ts`).
- **Every** status change goes through one function, `transition(tx, bookingId, to, actor)`. It locks the row (`SELECT ... FOR UPDATE`), checks the table, updates, and throws `409 ILLEGAL_TRANSITION` otherwise.
- Late payment for an `EXPIRED` booking is not a status change on the booking. The booking stays `EXPIRED`, the payment is marked for refund and a Razorpay refund is requested.

---

## 6. Booking and payment flow

1. `POST /bookings` with providerId, serviceId, startAt, address and an `Idempotency-Key` header. The server computes price and end time itself and never trusts the client.
2. One transaction: verify the slot lies inside the provider's availability, then insert the booking as `PENDING_PAYMENT` with `expires_at = now + 10 min`. An overlap fails on `no_overlap` (Postgres error `23P01`) and maps to `409 SLOT_TAKEN`. A repeated idempotency key returns the original booking.
3. After commit, create the Razorpay order and return the order id. If that call fails, move the booking to `CANCELLED` so the slot frees.
4. The app opens Razorpay checkout. `POST /payments/verify` checks the checkout signature to update the screen faster. **It does not confirm the booking.**
5. Razorpay sends `payment.captured` to `POST /payments/webhook`. The server verifies the signature against the **raw body**, inserts the event id into `webhook_events` with `ON CONFLICT DO NOTHING`. Only if the insert was new does it set the booking to `CONFIRMED` in one transaction, then sends a push.
6. The sweeper (every minute) moves `PENDING_PAYMENT` bookings past `expires_at` to `EXPIRED`.
7. A payment captured for an already `EXPIRED` booking is refunded automatically.

```
Customer app            API                    Postgres              Razorpay
    | POST /bookings ->  |  tx: availability     |                      |
    |                    |  check + INSERT ----> | no_overlap guard     |
    |                    |  <- 201 / 409         |                      |
    |                    | create order -----------------------------> |
    | <- order id        |                                              |
    | checkout ------------------------------------------------------> |
    |                    | <---- webhook payment.captured ------------- |
    |                    | verify sig, insert webhook_events, CONFIRM   |
    | <- push            |                                              |
```

---

## 7. API contract

| Area | Endpoints |
| --- | --- |
| Auth | `POST /auth/register`, `POST /auth/login`, `POST /auth/refresh`, `GET /me` |
| Catalog | `GET /services`, `GET /services/:id/providers`, `GET /providers/:id/slots?serviceId=&date=` |
| Bookings | `POST /bookings`, `GET /bookings`, `GET /bookings/:id`, `POST /bookings/:id/cancel`, `POST /bookings/:id/complete`, `POST /bookings/:id/review` |
| Payments | `POST /payments/verify`, `POST /payments/webhook` |
| Provider | `GET /provider/availability`, `PUT /provider/availability` |
| Other | `POST /me/push-token`, `GET /health` |

Error shape (one format everywhere): `{ "error": { "code": "SLOT_TAKEN", "message": "...", "details": {} } }`

Codes to define in `packages/shared`: `VALIDATION_ERROR`, `UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `SLOT_TAKEN`, `SLOT_UNAVAILABLE`, `ILLEGAL_TRANSITION`, `INVALID_SIGNATURE`, `IDEMPOTENCY_CONFLICT`, `RATE_LIMITED`, `EMAIL_TAKEN`.

---

## 8. Slot computation (pure function)

`computeSlots({ rules, bookedRanges, serviceDurationMin, date, tz = 'Asia/Kolkata', stepMin })` returns free start times.

- Convert the date's rules from IST to UTC ranges, subtract booked ranges, then emit start times where the whole service duration fits.
- Unit tests: midnight edges, back-to-back bookings, a service longer than the free gap, a rule that ends exactly when a booking starts, a past time on today's date, a date with no rules.

---

## 9. Auth

- bcrypt password hashing, JWT access token (15 min), opaque refresh token (stored hashed).
- **Refresh rotation:** each refresh revokes the old token and issues a new one. Reuse of a revoked token revokes the whole chain.
- Role guard middleware (`requireRole('PROVIDER')`), ownership checks on every booking route.
- Mobile: tokens in `expo-secure-store`, a fetch wrapper that refreshes once on 401 and retries.

---

## 10. The five tests (written before the UI)

All are integration tests against a real Postgres (docker-compose locally, service container in CI). Razorpay is mocked at the client boundary.

1. **Race:** 20 parallel `POST /bookings` for one slot via `Promise.all`. Exactly one `201`, nineteen `409 SLOT_TAKEN`.
2. **Webhook replay:** same `payment.captured` event three times. One state change, three `200` responses.
3. **Bad signature:** tampered body returns `400`, nothing changes.
4. **Late payment:** capture arrives after expiry. Booking stays `EXPIRED`, a refund is requested.
5. **Illegal transition:** completing a cancelled booking returns `409`.

Extra tests: idempotency-key retry returns the same booking, sweeper only expires stale rows, slot computation units, refresh-token rotation and reuse detection, role guard.

**Reconciliation script** (`scripts/reconcile.ts`): finds `PENDING_PAYMENT` bookings with a payment older than N minutes, fetches the order status from Razorpay, and applies the same confirm path as the webhook (idempotent). Covers a webhook that never arrives.

---

## 11. Day-by-day schedule

### Week 1 (15 to 21 Dec): backend foundation

| Day | Task |
| --- | --- |
| Tue 15 | Monorepo (`apps/api`, `apps/mobile`, `packages/shared`), strict TS, ESLint, docker-compose with Postgres, GitHub Actions (lint, typecheck, test), `/health` |
| Wed 16 | Prisma schema, migrations, raw SQL `no_overlap` migration. Prove it in `psql`: insert two overlapping bookings, watch the second fail |
| Thu 17 | Seed script (3 categories, about 10 services, 8 providers with availability, 2 customers). Register and login with bcrypt and JWT, zod, central error handler |
| Fri 18 | Refresh-token rotation, role guard, `/me`, auth tests |
| Sat 19 | Catalog endpoints. Slot computation as a pure function with unit tests (midnight, back-to-back, service longer than gap) |
| Sun 20 | Slots endpoint, Bruno or Postman collection committed |
| Mon 21 | Buffer and cleanup |

**Done when:** register, login and free slots work from the collection, and CI is green.

### Week 2 (22 to 28 Dec): booking engine and payments

| Day | Task |
| --- | --- |
| Tue 22 | `POST /bookings` with the transaction, idempotency key, 409 mapping |
| Wed 23 | State-transition table, cancel and complete, race test |
| Thu 24 | Expiry sweeper and its tests |
| Fri 25 | Razorpay order creation and `/payments/verify` |
| Sat 26 | Webhook with raw-body parser, signature check, `webhook_events`; replay and bad-signature tests |
| Sun 27 | Refund on cancel, auto-refund for late payments, late-payment test, reconciliation script |
| Mon 28 | Dockerfile, deploy to Render with Neon, register the live webhook URL, make one real test payment |

**Done when:** all five tests pass in CI and a test payment confirms a booking through the deployed webhook.

### Week 3 (29 Dec to 4 Jan): customer app

| Day | Task |
| --- | --- |
| Tue 29 | Expo Router, **EAS dev build running on your phone**, auth screens, tokens in secure store |
| Wed 30 | Fetch wrapper with a single refresh on 401; categories, service detail, provider list screens |
| Thu 31 | Slot picker (date strip plus time chips) |
| Fri 1 | Booking summary, create booking, 10-minute hold countdown, refresh slots on 409 |
| Sat 2 | Razorpay checkout in the dev build |
| Sun 3 | My bookings, booking detail, cancel with refund |
| Mon 4 | Loading, error and empty states; full test pass on the phone |

**Done when:** a paid booking works end to end on a real device and cancelling shows `REFUNDED`.

### Week 4 (5 to 11 Jan): provider mode, polish, shipping

| Day | Task |
| --- | --- |
| Tue 5 | Provider availability editor (API and screen) |
| Wed 6 | Provider's bookings list and mark complete |
| Thu 7 | Expo push: token registration, push on confirm, cancel and complete |
| Fri 8 | Reviews, rating average updated in the same transaction |
| Sat 9 | Rate limit on auth, `helmet`, `pino` logging, OpenAPI docs at `/docs` |
| Sun 10 | README with architecture diagram, screenshots, 5-command setup, design decisions; EAS preview APK |
| Mon 11 | 2-minute demo video (show the 20-request race), GitHub release, update the resume |

**Cut list if behind, in this order:** provider availability editor (keep seeded rules), reviews, push for cancel and complete. **Never cut** the five tests, the deployment or the README.

---

## 12. Environment variables

```
# apps/api
DATABASE_URL=
JWT_ACCESS_SECRET=
JWT_ACCESS_TTL=15m
REFRESH_TOKEN_TTL_DAYS=30
RAZORPAY_KEY_ID=
RAZORPAY_KEY_SECRET=
RAZORPAY_WEBHOOK_SECRET=
BOOKING_HOLD_MINUTES=10
PORT=3000
NODE_ENV=development

# apps/mobile
EXPO_PUBLIC_API_URL=
EXPO_PUBLIC_RAZORPAY_KEY_ID=
```

Never commit `.env`. Commit `.env.example` for both apps.

---

## 13. CI (GitHub Actions)

On push and PR: install, lint, typecheck, then tests against a `postgres:16` service container (run `prisma migrate deploy`, which applies the `no_overlap` migration). Fail the build on any of them.

---

## 14. Risks and how we handle them

| Risk | Mitigation |
| --- | --- |
| EAS dev build and native Razorpay module is fiddly | Do the dev build on **day 29**, before any other mobile work, with a hello-world screen |
| Webhook can't reach local machine | Use the deployed Render URL for real payments; use signed fixtures in tests |
| Prisma migration drops the exclusion constraint | Keep it in a dedicated raw SQL migration, never use `db push`, add a CI test that the constraint exists |
| Render free tier cold starts / sleeping kills the sweeper | Accept for demo; note the limit in the README; reconciliation script is the backstop |
| Webhook delivered before the booking commit is visible | Order is created after commit, so the booking always exists first |
| Timezone bugs in slots | Pure function with explicit tz, unit tests around midnight, store everything UTC |
| Running behind | Follow the cut list; Monday 21 Dec and Monday 4 Jan are buffer days |

---

## 15. Assumptions to confirm

These are not in the brief. I will use these defaults unless you say otherwise.

1. **Slot step:** start times every 30 minutes within availability windows.
2. **Cancel policy:** customers can cancel a `CONFIRMED` booking any time before start for a full refund (no fee tiers).
3. **Who cancels:** only the customer cancels; providers can only complete.
4. **Providers register** through the same `/auth/register` with `role: PROVIDER`, which also creates the `providers` row.
5. **Single city**, so `city` is stored but not filtered on.
6. **Lead time:** bookings must start at least 1 hour from now.
7. **Complete** is allowed only after `start_at` has passed.

---

## 16. Definition of done (whole project)

- [ ] `docker compose up` plus 4 more commands runs the API and seeded DB locally
- [ ] Five tests green in CI; the race test visible in the demo
- [ ] API deployed on Render with Neon; webhook registered; one real test payment confirmed via webhook
- [ ] Reconciliation script works against a stale pending order
- [ ] Paid booking works on a real phone; cancel shows `REFUNDED`
- [ ] Provider can set availability, see bookings, and complete them
- [ ] Push on confirm (plus cancel and complete if time allows)
- [ ] README with architecture diagram, screenshots, design decisions
- [ ] 2-minute demo video, GitHub release, EAS preview APK, resume updated

---

## 17. Resume bullets (replace numbers with your real ones)

- Prevented double-booking at the database level with a Postgres exclusion constraint and transactional booking creation; verified by a test firing 20 concurrent requests at one slot.
- Integrated Razorpay (test mode) with signature-verified webhooks and an idempotency table, so duplicate or late events can't confirm or charge twice; late payments are refunded automatically.
- Built a booking state machine, customer and provider roles with JWT refresh rotation, Expo push notifications, and CI running integration tests against Postgres.

---

## 18. Next step

Superseded: see section 20 for where things stand and what is next.

---

## 19. Progress log

### Day 1 (Tue 15 Dec): done
Monorepo, strict TS, ESLint, docker-compose, GitHub Actions workflow, `/health`.

### Day 2 (Wed 16 Dec): done
- Prisma 7 schema, 4 migrations: `init`, `booking_no_overlap` (raw SQL), `check_constraints` (raw SQL), `updated_at_db_default`.
- `no_overlap` proven in `psql` (`apps/api/scripts/sql/prove_no_overlap.sql`) and guarded by an integration test.
- `/health` now checks the database (503 if it is down).

### Day 3 (Thu 17 Dec): done
- Re-runnable seed (`apps/api/prisma/seed.ts`): 3 categories, 10 services, 8 providers, 2 customers. Logins are `<first name>@fixo.test` (for example `asha@fixo.test`) with password `Password123!`; set `SEED_PASSWORD` to change it (required when `NODE_ENV=production`).
- `POST /auth/register` and `POST /auth/login` (bcrypt, 15-minute JWT). Both return `{ user, accessToken }`; the refresh token comes on Day 4.
- Request schemas live in `packages/shared/src/schemas/auth.ts`.
- Fixed: `npm run dev:api` crashed because nothing loaded `.env`.

### Day 4 (Fri 18 Dec): done
- Refresh tokens: opaque 256-bit random string, only its SHA-256 hash is stored. Register and login now also return `refreshToken`.
- `POST /auth/refresh` rotates on every use. Presenting a revoked token revokes the whole `family_id`. The claim is one atomic `UPDATE ... WHERE revoked_at IS NULL`, so of two parallel refreshes with one token exactly one wins (the loser triggers family revocation, so a client must never refresh from two places at once).
- `authenticate` and `requireRole()` in `src/middleware/auth.ts`; `GET /me` (includes provider details for providers).
- A valid access token for a deleted user gets 401 on `/me`. Access tokens are stateless, so a revoked refresh family still has up to 15 minutes of access token left.

### Day 5 (Sat 19 Dec): done
- `GET /services` (optional `?category=`) and `GET /services/:id/providers`. Both are public. Providers come best-rated first with their own price; no user details leak.
- `domain/slots.ts`: pure `computeSlots()`, 30 unit tests. Beyond the spec'd signature it takes `now` (injected, so the function stays pure) and `minLeadMin` (assumption 6, lead time).
- Start times sit on a grid anchored at **local midnight** (09:00, 09:30, ...), so a booking ending at 10:15 leaves 10:30 as the next slot, not 10:15.
- The time zone is honoured via `Intl`, including DST; the tests cover Asia/Kolkata, UTC and America/New_York. Rules are not DST-shifted within a day (irrelevant for IST).
- I broke the code on purpose four ways to check the tests notice; three are caught. The fourth turned out to be a behaviour-neutral change.

### Day 6 (Sun 20 Dec): done
- `GET /providers/:id/slots?serviceId=&date=` (public). 404 if the provider does not offer the service; 400 for bad ids, impossible dates, or a date more than 60 days ahead.
- Business constants (zone, 30-minute step, 60-minute lead, 60-day horizon) live in `domain/bookingPolicy.ts` so booking creation reuses them.
- `createApp(env, { now })` accepts a clock override; tests use it to pin "now".
- Bruno collection in `api-collection/` (8 requests that chain tokens and ids). **Not opened in Bruno itself**: I replayed the same request chain with a script against a seeded server and every step returned the expected status.
- A booking in `PENDING_PAYMENT` hides its slot until the sweeper expires it (Day 24), exactly like the `no_overlap` constraint behaves.

### Day 7 (Mon 21 Dec, buffer): done
Checked CI portability (lockfile has Linux and Windows embedded-Postgres packages, `npm ci` is consistent). No code changes needed.

### Day 8 (Tue 22 Dec): done
- `POST /bookings` (CUSTOMER only, `Idempotency-Key` header required). Price and end time come from the database. The availability check ignores other bookings on purpose: overlap is decided only by the `no_overlap` constraint (Postgres `23P01` maps to `409 SLOT_TAKEN`). A time outside availability, off the 30-minute grid, inside the 1-hour lead time, or over 60 days ahead is `409 SLOT_UNAVAILABLE`.
- Same key and same request returns the original booking (`200`); same key with a different request is `409 IDEMPOTENCY_CONFLICT`. Five parallel requests with one key create one booking.
- Also added `GET /bookings` and `GET /bookings/:id` (ownership enforced; someone else's booking is a 404).
- **The race test exists and passes** (20 parallel requests: one `201`, nineteen `409 SLOT_TAKEN`). I checked it depends on the database: with `no_overlap` dropped, all 20 succeed.

### Day 9 (Wed 23 Dec): done
- `domain/bookingStateMachine.ts`: one transition table (with the actor allowed to cause each move) and `transition(tx, id, to, actor)`, which locks the row with `SELECT ... FOR UPDATE`. A unit test checks the table against the plan's list, written out by hand.
- `POST /bookings/:id/cancel` (customer, own bookings) and `POST /bookings/:id/complete` (provider, own bookings, only after the start time). Two parallel cancels: one `200`, one `409`.
- Plan test 5 passes: completing a cancelled booking returns `409 ILLEGAL_TRANSITION`.
- **Not done yet:** cancelling a `CONFIRMED` booking returns `501`. It needs the Razorpay refund (Day 27); marking it `REFUNDED` without refunding would be wrong.
- A booking that leaves `PENDING_PAYMENT` gets `expires_at = NULL`.

### Day 10 (Thu 24 Dec): done
- `jobs/sweeper.ts`: `sweepExpiredBookings(now)` plus a `node-cron` task (every minute, also once at startup, skips a run if the last is still going). Started from `index.ts`, never from `createApp`, so tests don't start it.
- Each booking is expired in its own transaction through `transition()`, re-checking its status under the lock. Test: a booking paid while the sweep waits for the lock stays `CONFIRMED`. Removing the re-check makes two tests fail.

### Day 11 (Fri 25 Dec): done
- `lib/razorpay.ts`: a `PaymentGateway` interface (`createOrder`, `refundPayment`, `fetchOrderPayments`) with a real implementation over `fetch` and Razorpay's REST API. Tests inject a fake (`tests/helpers/fakeGateway.ts`); `createApp(env, { gateway })`.
- `POST /bookings` now creates the Razorpay order **after** the booking commits and returns `{ booking, payment: { orderId, amountPaise, currency } }`. If Razorpay fails, the booking is cancelled at once (slot freed) and the API returns `502 PAYMENT_PROVIDER_ERROR`. A retry with the same `Idempotency-Key` returns the same order, or creates one if the first attempt died before saving it.
- `POST /payments/verify`: checks the checkout signature (HMAC-SHA256 of `order_id|payment_id` with the key secret, constant-time compare) and returns the booking's current status. **It never changes anything**; tests prove the booking and payment rows stay untouched.
- New error codes: `PAYMENT_PROVIDER_ERROR` (502), and `INVALID_SIGNATURE` is now used (400).

### Day 12 (Sat 26 Dec): done (webhook; refunds and reconciliation moved to Day 13)
- `POST /payments/webhook`, mounted before `express.json()` with `express.raw()` so the signature covers the exact bytes. The signature is checked before anything is parsed or stored.
- The event id goes into `webhook_events` with `ON CONFLICT DO NOTHING` **in the same transaction** as the state change. A replay changes nothing (not even `updated_at`); if processing fails, the insert rolls back too, so Razorpay's retry is processed. If the event-id header is missing, a hash of the body is used.
- `payment.captured` on a `PENDING_PAYMENT` booking with the right amount: booking `CONFIRMED`, payment `CAPTURED` with its payment id. Any other event type is recorded and acknowledged.
- **Plan tests 2 and 3 pass:** the same event three times gives three `200`s and one change; a tampered body gives `400` and changes nothing. Disabling the signature check makes 4 tests fail; removing the dedupe makes 3 fail.
- **Half done:** a capture for an `EXPIRED` or `CANCELLED` booking (or with a wrong amount) leaves the booking alone and marks the payment `REFUND_REQUESTED`, **but no refund is issued yet**. That is Day 13.

### Day 13 (Sun 27 Dec): done (refunds, plan test 4, reconcile)
- **Refund design chosen: record the intent first, then call Razorpay.** Cancelling a `CONFIRMED` booking moves it to `REFUNDED` and its payment to `REFUND_REQUESTED` in one transaction (slot frees at once); only after commit does `issueRefund()` call Razorpay and set the payment `REFUNDED` with `refund_id`. If Razorpay fails the response is still `200` with `refundPending: true`, and the payment stays `REFUND_REQUESTED` for reconcile. Trade-off: for a moment the booking says `REFUNDED` while the money is still on its way.
- `modules/payments/refunds.ts`: `issueRefund()` locks the payment row (`FOR UPDATE SKIP LOCKED`, only if `REFUND_REQUESTED`) across the Razorpay call, so two callers never both refund. It never throws on a gateway failure. It sends **no amount**, so Razorpay refunds exactly what it captured (the order amount would over-refund a wrong-amount payment). `PaymentGateway.refundPayment` now takes an optional amount.
- `modules/payments/capture.ts`: `applyCapture()` is the one confirm path, shared by the webhook and reconcile. It re-reads the payment under the booking lock.
- The webhook now refunds late payments after the event is committed, and still answers `200` if Razorpay is down. **Plan test 4 passes** (stays `EXPIRED`, one refund, payment `REFUNDED`; replayed event still one refund; cancelled booking and wrong amount covered).
- `modules/payments/reconcile.ts` plus `scripts/reconcile.ts` (`npm run reconcile -w @fixo/api -- --older-than-min=5 --lookback-hours=24`): checks `CREATED` orders older than N minutes with Razorpay, applies captures through `applyCapture()` (including bookings that have since expired, which get refunded), then retries every `REFUND_REQUESTED` payment. One bad order does not stop the run; exit code 1 if anything failed. **Not yet run against real Razorpay.**
- 215 tests pass (up from 190). I broke the code two ways to check the tests notice: the webhook not refunding (5 tests fail), and `issueRefund` ignoring the status guard (first missed, so I added guard tests; now 2 fail).

### Day 14 (Mon 28 Dec): code done, deploy waiting on you
- `Dockerfile` (repo root, multi-stage, runs `prisma migrate deploy` then the API), `.dockerignore`, `render.yaml` (web service only; the reconcile cron was removed because Render has no free cron plan and asks for a card, so reconcile is run by hand). **Not built with Docker** (not installed). What I did check: `npm run build -w @fixo/api` produces `dist/index.js`, and running it with `NODE_ENV=production` against the local database answers `/health` and `/services`.
- **Still needs you:** Razorpay test keys, a Render account, a Neon database (use its direct, non-pooler connection string), then register the webhook URL for `payment.captured` and make one real payment.

### Week 4 backend, pulled forward (done while Day 14 waits on accounts)
These are the API halves of plan days Tue 5 to Sat 9 Jan. The mobile screens for them are still to do.
- **Provider availability** (`modules/provider`): `GET` and `PUT /provider/availability`. PUT replaces the whole week; overlapping or empty windows are `400` (touching windows such as 9-12 and 12-17 are fine). Existing bookings are never touched. A test checks the public slots endpoint changes accordingly. A provider's bookings list was already `GET /bookings`.
- **Reviews**: `POST /bookings/:id/review` (customer, own `COMPLETED` booking, once). New code `REVIEW_NOT_ALLOWED` (409, `details.reason` is `NOT_COMPLETED` or `ALREADY_REVIEWED`). The provider's `rating_avg` and `rating_count` are recomputed from the reviews table in the same transaction under a lock on the provider row; 8 parallel reviews give the exact average, and removing the lock fails that test.
- **Push** (`lib/push.ts`, `modules/push/notify.ts`): `POST /me/push-token`; Expo's HTTP API through a `PushSender` interface (faked in tests). Pushes: booking confirmed (customer and provider), paid booking cancelled (provider), job complete (customer). Sent after commit, never blocks or fails the request, replayed webhooks do not push twice, dead tokens (`DeviceNotRegistered`) are deleted. Reconcile also notifies.
- **Hardening**: `helmet`; rate limit on `/auth/*` (`AUTH_RATE_LIMIT_MAX`, default 20 per 15 minutes per IP, `429 RATE_LIMITED` in the normal error shape; `TRUST_PROXY=1` on Render so clients are counted separately); `pino` JSON logging with `pino-http` (Authorization and the Razorpay signature are redacted; `/health` not logged; every `console` call replaced).
- **OpenAPI**: `/openapi.json` and Swagger UI at `/docs`. Request bodies are generated from the same zod schemas the routes use. A test fails if a documented route does not exist. **Swagger UI loads from the unpkg CDN**, so `/docs` needs internet; only that page gets a looser CSP.
- 254 tests pass at this point. Mutation checks done on the review lock, the cancel-notification rule, dead-token cleanup and proxy handling; each makes a test fail.

### README (plan day Sun 10), written
Root `README.md` has the architecture and state diagrams (Mermaid), local setup, the five tests table, design decisions and known limits. **Still missing: screenshots and real numbers for the resume bullets.** `docker-compose.yml` now also creates the `fixo_test` database (via `docker/initdb`) so the tests run against Docker Postgres too (untested).

### Mobile app, written without a device (plan days Tue 29 Dec to Mon 4 Jan, and the provider screens of week 4)
All screens exist in `apps/mobile` (Expo SDK 58, Expo Router, TanStack Query). **None of it has run on a phone or emulator**: there is no device here and no Expo or EAS account. What was verified instead:
- `tsc` is clean, `expo-doctor` passes 20 of 20, and `expo export --platform android` bundles all 1,387 modules to Hermes bytecode. CI now runs that export so a broken import or route fails the build.
- 33 unit tests (Vitest) for the pure logic: the API client, money and Indian-time formatting, the hold countdown, booking rules, and the availability editor.
- `apps/api/tests/integration/mobile-client.test.ts` runs the **real mobile client against the real API over HTTP**: expired token with three parallel requests (exactly one refresh, session survives; removing the single-flight makes it fail), a refresh token already used elsewhere (signed out), and the full customer journey (slots, book, a second customer gets `SLOT_TAKEN`, idempotent retry, webhook confirms, cancel refunds).
- What exists: login and register (customer or provider), services list with category filter, providers list, **slot picker** (14-day date strip, time chips, address, summary), booking with an `Idempotency-Key` per distinct request, **10-minute hold countdown**, Razorpay checkout, then `/payments/verify` and polling until the webhook confirms (45 s, then an honest "still confirming" message), slots refresh on `SLOT_TAKEN`, my bookings, booking detail with **cancel and refund**, reviews; provider jobs list with **mark complete**, **weekly hours editor** (30-minute steppers), push registration and tap-to-open. Offline at launch keeps the saved session and offers a retry. Loading, error and empty states are on every list.
- **API change for the app**: booking responses now carry `serviceName`, `providerName`, `customerName` and `reviewed`.
- Pinned `react` and `react-native` with root `overrides`: `react-native-razorpay`'s peer range had pulled a second React Native into the root, which Expo's doctor rejects.

**Known gaps in the app**
- Leaving the pay screen does not release the hold and there is no "resume payment" (the order id is only returned by `POST /bookings`). The hold lapses in 10 minutes; My bookings offers "Release slot".
- Layout and look have never been seen on a screen. Expect spacing and keyboard fixes on the first real run. Tab icons are text only.
- Razorpay checkout, push delivery and the secure-store token flow have never executed. The Razorpay result shape comes from the package's own types; the `razorpay_signature` field is optional there, so the app skips `/payments/verify` if it is missing (the webhook still confirms).
- `eas.json` has a placeholder API URL and there is no EAS project id yet (`eas init` writes it; push needs it).
- The root ESLint ignores `apps/mobile`; there is no lint for the app beyond `tsc`.

### Browser preview of the app (added Dec 15)
`apps/mobile` also runs in a browser so the screens can be looked at without a phone:
`npm run db:local -w @fixo/api`, `npm run dev:api` with `CORS_ORIGINS=http://localhost:8081`, then
`npx expo start --web --port 8081` in `apps/mobile` (do **not** set `CI=1`: it turns off file watching and the
server keeps serving stale code). Login with `asha@fixo.test` / the seed password.
Limits: payments cannot run (Razorpay is native; `checkout.web.ts` throws a clear message), push is skipped, tokens
live in localStorage. It is a preview, not a replacement for a test on a real phone.
Bug found by running it: after login the screen stayed blank until a reload (fixed in `HomeRedirect.tsx` and by
remounting the navigator on sign-in/out in `_layout.tsx`).

### Deployment progress and decisions (Tue 15 Dec)
- **Done:** GitHub repo `https://github.com/nikhil-khulbe/service-booking` (public; first CI run passed). Razorpay test keys made (IP whitelist turned off so Render can call Razorpay; the test Key Id is in `apps/mobile/eas.json`, the secret only in Render and the gitignored `apps/api/.env`). Neon database created. API live on Render at **`https://fixo-api-op8g.onrender.com`** (`/health` returns `db: up`), seeded with 10 services, 8 providers, 2 customers. Razorpay webhook registered for `payment.captured`.
- **Deploy fixes:** the reconcile cron was removed from `render.yaml` (Render has no free cron plan and asked for a card; run `npm run reconcile -w @fixo/api` by hand). The Dockerfile now sets a placeholder `DATABASE_URL` for `prisma generate` only, because Render does not pass env vars to the build.
- **App bug fixed:** `useBooking` ran with an empty id on the booking screen and hit the list endpoint; it now waits for an id.
- **Expo Go cannot take payments:** `react-native-razorpay` is a native module. Payments need an EAS development build (steps 7 and 8).
- **Decision: Option B, later (not now).** For step 6 and the portfolio link we will build the real app's **web build with a working Razorpay web checkout** (`checkout.web.ts` loads Razorpay's checkout script instead of throwing) and host it on **Netlify**. The same page serves step 6 (one test payment through the deployed webhook) and becomes the public demo link. To do when we start it:
  1. Write the web checkout in `apps/mobile/src/lib/checkout.web.ts` and test it with Razorpay's test card.
  2. Add `netlify.toml` (Expo web export as the build, the output folder as the publish dir, a redirect so deep links like `/booking/123` do not 404) and set `EXPO_PUBLIC_API_URL` to the Render URL and `EXPO_PUBLIC_RAZORPAY_KEY_ID` to the test Key Id.
  3. Put the Netlify address in `CORS_ORIGINS` on Render.
  4. Make one test payment and check the booking turns `CONFIRMED`; run `npm run reconcile` once against real Razorpay.
  5. On the page, show the demo login (`asha@fixo.test`), the Razorpay test card, and a note that the first load can take about 30 seconds (Render sleeps).
  The plain one-page payment tester (option A) is not planned.
- **Open until then:** step 6 (one real test payment), steps 7 to 13. The Netlify site is not created yet.
- `INTERVIEW.md` (kept local, deliberately not committed) holds interview questions and answers for this project; update its "hard and honest questions" section once the phone and payment checks are done.

### Deviations from the original spec (decided while building)
| Change | Why |
| --- | --- |
| `availability_rules` uses `start_minute` / `end_minute` (ints, minutes since local midnight) instead of `start_time` / `end_time` | Simpler slot maths; avoids Prisma `time` to JS `Date` pitfalls |
| `updated_at` has a DB default (`@default(now()) @updatedAt`) | Raw SQL inserts for the booking transaction would otherwise fail on a null `updated_at` (found by the proof script) |
| `refresh_tokens` has `family_id` | Needed to revoke the whole chain when a rotated token is reused |
| Local Postgres runs on port **5433**, not 5432 | A system PostgreSQL 16 service already owns 5432 on this machine |
| Extra error codes `EMAIL_TAKEN` (409) and `PAYMENT_PROVIDER_ERROR` (502) | Duplicate registration and a Razorpay outage each need their own code |
| Razorpay is called with `fetch`, not the `razorpay` npm package | Fewer dependencies, and one small interface is easy to fake in tests |
| `Idempotency-Key` is required on `POST /bookings` | Retry safety is the point of the key |
| Dates more than 60 days ahead are rejected | Keeps the slot picker bounded |
| Providers must send `city` when registering | `providers.city` is required |
| Local dev DB is `embedded-postgres` (real Postgres, no Docker) | Docker is not installed here. Data lives in `%LOCALAPPDATA%\fixo-pgdata`, deliberately outside OneDrive |

### Local dev quick start
```
npm install
npm run db:local -w @fixo/api        # terminal 1: starts Postgres on :5433 (keep running)
cd apps/api && cp .env.example .env  # then:
npm run db:generate -w @fixo/api     # generate the Prisma client
npm run db:deploy -w @fixo/api       # apply migrations
npm run db:seed -w @fixo/api         # demo data
npm run dev:api                      # API on :3000
npm test                             # runs against the fixo_test database
```
Note: local embedded Postgres is a newer major version than CI's `postgres:16`. CI is the source of truth.

---

## 20. Status: what is done and where to resume

**Last updated:** Tue 15 Dec 2026. Work is running ahead of the calendar: plan days up to **Sun 27 Dec** are done (13 of 28), Day 14 is half done (code yes, deploy waits on you), and the API side of week 4 is also done.

### How much is done

| Measure | Done | Remaining |
| --- | --- | --- |
| Schedule days (13 of 28) | **46%** | **54%** |
| Backend (weeks 1, 2 and the API side of 4) | about 97% | deploy and a real payment only |
| Mobile app (week 3 plus provider screens) | code written and bundled, **0% run on a device** | run it on your phone, fix what that shows |
| Provider mode, polish, shipping (week 4) | provider API and screens written | README, screenshots, APK, demo video |
| Definition of done (section 16) | 0 of 9 boxes ticked | 9 of 9 |

No box in section 16 is ticked yet because each one needs something that has not happened: CI running, a deployment, a phone. Mobile and shipping carry the most risk (EAS dev build, native Razorpay module, a real device).

### Done so far

| Plan day | Task | Status |
| --- | --- | --- |
| Tue 15 to Mon 21 | Monorepo, schema, seed, auth, refresh rotation, catalog, slots, API collection | Done |
| Tue 22 | `POST /bookings`, idempotency, 409 mapping, race test | Done |
| Wed 23 | State-transition table, cancel and complete | Done |
| Thu 24 | Expiry sweeper and its tests | Done |
| Fri 25 | Razorpay order creation, `/payments/verify` | Done |
| Sat 26 | Webhook, raw body, signature, `webhook_events`, replay and bad-signature tests | Done |
| Sun 27 | Refund on cancel, auto-refund for late payments, plan test 4, reconcile script | Done |

### The five tests from section 10

| # | Test | State |
| --- | --- | --- |
| 1 | Race: 20 parallel requests, one `201`, nineteen `409 SLOT_TAKEN` | Passing (proved to depend on `no_overlap`) |
| 2 | Webhook replay: three deliveries, one state change | Passing |
| 3 | Bad signature: `400`, nothing changes | Passing |
| 4 | Late payment: stays `EXPIRED`, refund issued once | Passing |
| 5 | Illegal transition: completing a cancelled booking is `409` | Passing |

### What exists in the repo
- `apps/api`: Express 5 app, env parsing, error handler, `/health`, Prisma schema and 4 migrations, local Postgres script, `no_overlap` proof script, `scripts/reconcile.ts`.
- `src/modules/`: `auth`, `catalog`, `slots`, `bookings` (create, list, get, cancel with refund, complete), `payments` (orders, verify, webhook, `capture.ts`, `refunds.ts`, `reconcile.ts`).
- `src/domain/`: `slots.ts` (pure slot maths), `bookingStateMachine.ts` (the only place statuses change), `bookingPolicy.ts`.
- `src/jobs/sweeper.ts`: every-minute expiry of unpaid holds.
- `src/lib/razorpay.ts`: gateway interface plus real implementation.
- `packages/shared`: error codes, schemas, DTO types.
- `apps/mobile`: the Expo app (see its README), `Dockerfile`, `render.yaml`, `README.md`.
- `api-collection/`: Bruno collection (8 requests).
- **257 API tests and 33 mobile tests passing** (lint and typecheck clean): unit tests for slots, the state table and signatures; integration tests against a real Postgres for auth, catalog, slots, bookings (including the race), lifecycle, sweeper, payments, webhook, refunds, reconcile, provider hours, reviews, push, hardening, and the real mobile client against the real API.

### Not verified yet (read this before trusting the "done" column)
- **CI has never run.** Nothing is pushed to GitHub and there are no commits yet.
- **Real Razorpay calls are untested.** No test keys have been used. Order creation, refund (sent without an amount) and fetch-payments are written against Razorpay's documented REST API but only ever ran against a fake. The signature maths is tested; Razorpay's actual webhook payloads are assumed to match the documented shape.
- **`docker-compose.yml`, the `Dockerfile` and `render.yaml` are untested** (Docker is not installed). The production bundle itself was built and run against the local database.
- **The Bruno collection was never opened in Bruno.** The same request chain was replayed with a script and worked.
- **`apps/mobile` has never run on a device** (see the mobile section above).

### Known gaps and shortcuts in the backend
- A refund that Razorpay accepts but whose commit then fails (crash) stays `REFUND_REQUESTED` and would be retried; Razorpay refuses to refund more than was captured, so the retry fails instead of double-paying. Nobody runs reconcile on a schedule yet (cron or Render job, Day 14).
- The reconcile script only looks at orders from the last 24 hours (`--lookback-hours`).
- Two parallel retries of one `Idempotency-Key` could each create a Razorpay order (only one is used; the other is an orphan order at Razorpay). Harmless, not prevented.
- A second, different payment against an already-paid order is logged and ignored, not refunded.
- A booking in `PENDING_PAYMENT` keeps its slot until the sweeper runs (up to a minute after expiry), same as the database constraint.
- Push has only ever run against a fake; real delivery needs a phone and an EAS project id. The rate limiter is in memory, so it resets on restart and is per instance.
- `npm audit` reports high-severity advisories (one via Prisma's tooling). Not forced-upgraded.

### Resume here: everything left needs you

All the code the plan asks for is written. What remains cannot be done without your accounts, keys or a phone. In this order:

1. **Commit and push to a new GitHub repo** so CI runs for the first time (there are no commits yet). Expect to fix a few things CI finds: it has never run, and it runs Postgres 16 while local is newer.
2. **Razorpay test keys**, a **Neon** database and a **Render** account. Deploy with `render.yaml` (web service only; no cron, see Day 14). Set `RAZORPAY_*`, `DATABASE_URL` (Neon's direct host), then register `https://<your-service>.onrender.com/payments/webhook` in Razorpay for `payment.captured`, and use the same webhook secret.
3. **Make one real test payment** through the deployed API and watch it confirm through the webhook. Then run `npm run reconcile -w @fixo/api` once to check the REST calls (fetch payments, refund) against real Razorpay.
4. **`npx eas-cli init`**, put your API URL in `eas.json`, build the development client (`eas build --profile development --platform android`), and run the app on your phone. Walk the whole journey once and write down every rough edge: this is the first time any screen runs.
5. **Screenshots, the 2-minute demo video, an EAS preview APK, the GitHub release, the resume update.** The README is written (see below); it needs screenshots and your real numbers.

Week 2 is done when all five tests pass in CI and a test payment confirms a booking through the deployed webhook.

### What still remains

| Item | Needs from you |
| --- | --- |
| Push to GitHub, first CI run | A GitHub repo |
| Render + Neon deploy, live webhook, one real test payment, reconcile against real Razorpay | Razorpay test keys, Render and Neon accounts |
| EAS dev build, first run of the app, checkout and push on a real device, fix what it shows | Expo account, a phone |
| Screenshots in the README, EAS preview APK | The phone |
| 2-minute demo video, GitHub release, resume update | You |

Cut list if behind (section 11): provider availability editor, reviews, push for cancel and complete. Never cut the five tests, the deployment or the README.

### Before you start a work session

1. Start the local database and leave it running: `npm run db:local -w @fixo/api` (port 5433).
2. Make sure `apps/api/.env` exists (copy `.env.example`). For Razorpay calls outside tests, fill in `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` and `RAZORPAY_WEBHOOK_SECRET`.
3. After pulling schema changes: `npm run db:generate -w @fixo/api` and `npm run db:deploy -w @fixo/api`.
4. Check: `npm run lint && npm run typecheck && npm test`.

### Decisions still open
- **Create the GitHub repo, commit, and push so CI can run.** This is now the biggest open risk: 13 days of work have never been through CI. Recommended before the deploy on Day 14.
- Razorpay test keys, so the real order, refund and webhook payloads can be checked against what the code assumes.
- The seven assumptions in section 15 are still defaults. They are already built in (30-minute step, 1-hour lead, customers cancel, complete only after the start time); change them now if any are wrong.
