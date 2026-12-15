import { describe, expect, it } from 'vitest';
import { BOOKING_STATUSES } from '@fixo/shared';
import type { BookingStatus } from '@fixo/shared';
import { canTransition } from '../../src/domain/bookingStateMachine';
import type { Actor } from '../../src/domain/bookingStateMachine';

const ACTORS: Actor[] = ['customer', 'provider', 'system', 'webhook'];

// Written out by hand from PLAN.md section 5, deliberately NOT derived from the table under test.
const ALLOWED = new Set([
  'PENDING_PAYMENT>CONFIRMED by webhook',
  'PENDING_PAYMENT>EXPIRED by system',
  'PENDING_PAYMENT>CANCELLED by customer',
  'PENDING_PAYMENT>CANCELLED by system',
  'CONFIRMED>COMPLETED by provider',
  'CONFIRMED>REFUNDED by customer',
]);

describe('booking state machine', () => {
  const cases: [BookingStatus, BookingStatus, Actor][] = [];
  for (const from of BOOKING_STATUSES)
    for (const to of BOOKING_STATUSES) for (const actor of ACTORS) cases.push([from, to, actor]);

  it('allows exactly the transitions in the plan, for exactly the plan’s actors', () => {
    const allowed = cases.filter(([f, t, a]) => canTransition(f, t, a)).map(([f, t, a]) => `${f}>${t} by ${a}`);
    expect(new Set(allowed)).toEqual(ALLOWED);
    expect(allowed).toHaveLength(ALLOWED.size);
  });

  it.each(['COMPLETED', 'CANCELLED', 'REFUNDED', 'EXPIRED'] as const)('%s is terminal', (from) => {
    for (const to of BOOKING_STATUSES) for (const actor of ACTORS) {
      expect(canTransition(from, to, actor)).toBe(false);
    }
  });

  it('never lets a booking move to the status it already has', () => {
    for (const s of BOOKING_STATUSES) for (const a of ACTORS) expect(canTransition(s, s, a)).toBe(false);
  });
});
