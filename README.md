<div align="center">

# 🔧 Fixo: Home-Service Booking

**A home-service booking app with payments, built so a slot can never be booked twice.**

![React Native](https://img.shields.io/badge/React_Native-Expo-000020?style=flat-square&logo=expo&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Express](https://img.shields.io/badge/Express-5-000000?style=flat-square&logo=express&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Neon-4169E1?style=flat-square&logo=postgresql&logoColor=white)
![Prisma](https://img.shields.io/badge/Prisma-2D3748?style=flat-square&logo=prisma&logoColor=white)
![Razorpay](https://img.shields.io/badge/Razorpay-Test_mode-0C2451?style=flat-square&logo=razorpay&logoColor=white)
![CI](https://img.shields.io/badge/CI-GitHub_Actions-2088FF?style=flat-square&logo=githubactions&logoColor=white)

[🌐 Live demo](https://serviceboking.netlify.app/) · [📖 Run it locally](#%EF%B8%8F-setup-and-installation) · [🧪 The five tests that matter](#the-five-tests-that-matter)

</div>

---

## 📌 Project Description

**Fixo** lets customers pick a home service, choose a provider and a time slot, pay with Razorpay and track the booking, while providers set their weekly hours and complete jobs.

**Core objectives**

- **Correctness under concurrency:** the database, not the app code, guarantees that no slot is booked twice.
- **Trustworthy payments:** bookings are confirmed by signed webhooks, never by the client, and late payments are refunded automatically.
- **Clear business rules:** one booking state machine, retry-safe requests and refresh-token rotation for customer and provider roles.

## ✨ Key Features

- 🔒 **No double booking:** a Postgres exclusion constraint rejects overlapping bookings. Of 20 concurrent requests for one slot, exactly one succeeds.
- 💳 **Razorpay payments (test mode)** with signature-verified, idempotent webhooks: replayed events cannot confirm a booking twice.
- 💸 **Automatic refunds** for payments that arrive after the hold expired, with a reconcile script as backstop.
- 🔁 **Booking state machine** with illegal transitions rejected as 409 errors.
- 🔑 **JWT auth with refresh-token rotation** for customer and provider roles.
- 🔔 Push notifications, reviews with an exactly-maintained rating average, a provider availability editor, rate limiting and OpenAPI docs at /docs.
- 🧪 **250+ API tests** run against a real Postgres, with GitHub Actions CI.

## 🛠️ Tech Stack

| Layer | Technology |
|---|---|
| Mobile app | React Native (Expo SDK 58), Expo Router, TanStack Query, TypeScript |
| Backend API | Node.js, Express 5, TypeScript (strict), zod, node-cron, pino |
| Database | PostgreSQL with Prisma 7 (raw SQL where Postgres does the work) |
| Payments | Razorpay (test mode) |
| Shared code | A shared package of zod schemas, DTO types and error codes |
| CI and hosting | GitHub Actions, Render (API), Neon (Postgres), Netlify (web demo) |

## 🖼️ Live Demo

Open the [live demo](https://serviceboking.netlify.app/) to try the booking flow. It runs on free hosting, so the first request can take up to a minute.

---

## 🧭 Overview

Customers pick a home service, choose a provider and a time slot, pay with Razorpay, and track the booking. Providers set their weekly hours and complete jobs.

**The idea:** the database, not the app code, guarantees that no slot is booked twice. A Postgres exclusion constraint rejects overlapping bookings, and a test fires 20 parallel requests at one slot to prove it: exactly one `201`, nineteen `409 SLOT_TAKEN`.

**Status:** the API is complete and tested, and a live demo is deployed. See PLAN.md section 20 for exactly what is verified and what is not.

## What is in it

- **No double booking, enforced by Postgres.** `EXCLUDE USING gist (provider_id WITH =, tstzrange(start_at, end_at) WITH &&) WHERE status IN ('PENDING_PAYMENT','CONFIRMED')`. Expired and cancelled bookings drop out of the constraint, so their slots free up by themselves.
- **Payments confirmed by webhook, never by the client.** The Razorpay webhook is verified against the raw request body, deduplicated through a `webhook_events` table in the same transaction as the state change, and replays change nothing. `/payments/verify` only speeds up the screen.
- **One state machine.** A single transition table and one function, `transition()`, apply every status change under a row lock. Illegal moves are `409 ILLEGAL_TRANSITION`.
- **No lost money.** A payment that arrives after the hold expired is refunded automatically. Cancelling a paid booking records the refund intent in the same transaction and then calls Razorpay; if Razorpay is down the refund is retried. A reconcile script covers webhooks that never arrive.
- **Retry-safe booking.** `POST /bookings` takes an `Idempotency-Key`; repeating it returns the original booking.
- **Auth with refresh-token rotation.** Each refresh token works once; presenting a used one revokes the whole chain.
- Push notifications (Expo), reviews with an exactly-maintained rating average, provider availability editor, rate limiting, `helmet`, structured logs, OpenAPI docs at `/docs`.

## Architecture

```mermaid
sequenceDiagram
    participant App as Customer app
    participant API
    participant DB as Postgres
    participant RZP as Razorpay
    App->>API: POST /bookings (Idempotency-Key)
    API->>DB: tx: check availability, INSERT PENDING_PAYMENT
    DB-->>API: ok, or no_overlap violation
    API-->>App: 409 SLOT_TAKEN (if overlap)
    API->>RZP: create order (after commit)
    API-->>App: 201 booking + order id
    App->>RZP: Checkout
    RZP-->>API: webhook payment.captured (signed)
    API->>DB: tx: verify signature, insert webhook_events, CONFIRMED
    API-->>App: push "Booking confirmed"
    Note over API,DB: Every minute the sweeper expires unpaid holds (10 min).<br/>Reconcile re-checks orders whose webhook never came.
```

```mermaid
stateDiagram-v2
    [*] --> PENDING_PAYMENT
    PENDING_PAYMENT --> CONFIRMED: webhook payment.captured
    PENDING_PAYMENT --> EXPIRED: sweeper
    PENDING_PAYMENT --> CANCELLED: customer / order creation failed
    CONFIRMED --> COMPLETED: provider
    CONFIRMED --> REFUNDED: customer cancels (refund issued)
```

A payment captured for an `EXPIRED` booking does not change the booking; the payment is marked for refund and refunded.

```
apps/api        Express 5, TypeScript (strict), Prisma 7, zod, node-cron, pino
apps/mobile     Expo SDK 58, Expo Router, TanStack Query, react-native-razorpay
packages/shared zod schemas, DTO types and error codes used by both
api-collection  Bruno collection
```

## ⚙️ Setup and Installation

### Run it locally

You need Node 20+ and either Docker or the bundled embedded Postgres.

```bash
npm install
npm run db:up                               # Postgres on :5433 (no Docker? run: npm run db:local -w @fixo/api, in its own terminal)
cp apps/api/.env.example apps/api/.env
npm run db:generate -w @fixo/api && npm run db:deploy -w @fixo/api && npm run db:seed -w @fixo/api
npm run dev:api                             # API on :3000, docs at http://localhost:3000/docs
```

Seeded logins use the password `Password123!`: customers `asha@fixo.test` and `vikram@fixo.test`, providers such as `ravi@fixo.test` and `priya@fixo.test`.

Tests (they use the `fixo_test` database on the same Postgres):

```bash
npm run lint && npm run typecheck && npm test
```

For real Razorpay calls fill `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` and `RAZORPAY_WEBHOOK_SECRET` in `apps/api/.env` (test mode keys). Webhooks cannot reach your laptop; use the deployed URL for real payments.

The mobile app needs an EAS development build because Razorpay is a native module: see [apps/mobile/README.md](apps/mobile/README.md).

## The five tests that matter

All run against a real Postgres, with Razorpay faked at the client boundary.

| # | Test | File |
| --- | --- | --- |
| 1 | 20 parallel bookings for one slot: one `201`, nineteen `409 SLOT_TAKEN` | `tests/integration/bookings.test.ts` |
| 2 | The same webhook three times: one state change, three `200`s | `tests/integration/webhook.test.ts` |
| 3 | A tampered webhook body: `400`, nothing changes | `tests/integration/webhook.test.ts` |
| 4 | Payment after expiry: booking stays `EXPIRED`, refunded once | `tests/integration/refunds.test.ts` |
| 5 | Completing a cancelled booking: `409 ILLEGAL_TRANSITION` | `tests/integration/lifecycle.test.ts` |

The tests are checked by breaking the code on purpose: dropping `no_overlap` makes all 20 bookings succeed; removing the signature check or the webhook dedupe fails the replay and signature tests.

## Design decisions

- **Constraint over code.** A check-then-insert in the app is a race. The exclusion constraint is the only thing that can be right under concurrency, so availability checks in code ignore other bookings on purpose.
- **Money is integer paise, times are UTC `timestamptz`.** Availability rules are minutes since local midnight in Asia/Kolkata, interpreted by one pure function (`domain/slots.ts`) that is unit-tested around midnight and across time zones.
- **Webhook first.** The client can lie or crash; Razorpay's signed event cannot be forged without the secret. The app only watches for the result.
- **Record intent, then call out.** For refunds the database state changes first and Razorpay is called after commit, with the payment row locked so two workers never both refund. A crash leaves a `REFUND_REQUESTED` row that reconcile finishes, instead of an untracked refund.
- **Razorpay through a small interface.** `PaymentGateway` has three methods and a `fetch` implementation; tests inject a fake, so the booking logic is tested without the network.
- **Prisma for schema and CRUD, raw SQL where Postgres does the work.** The booking insert, row locks and the constraint are raw SQL. The constraint lives in its own migration; never run `prisma db push` here, it would drop it.

## Known limits

- Never run against real Razorpay or on a real phone yet (see PLAN.md).
- Render's free tier sleeps, which pauses the sweeper; the reconcile script (run by hand, since Render's free plan has no cron jobs) and the sweeper's startup run are the backstop.
- The auth rate limiter is in memory (per instance).
- A booking hold cannot be resumed after leaving the pay screen; it lapses in 10 minutes.
- Single city, no chat, no coupons, no provider KYC.
