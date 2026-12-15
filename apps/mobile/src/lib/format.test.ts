import { describe, expect, it } from 'vitest';
import { canCancel, canComplete, sortBookings } from './booking';
import { formatCountdown, formatMinute, formatMoney, formatTime, localDate, nextDates, secondsLeft } from './format';

describe('formatMoney', () => {
  it('shows rupees, with paise only when needed', () => {
    expect(formatMoney(50000)).toBe('₹500');
    expect(formatMoney(129900)).toBe('₹1,299');
    expect(formatMoney(150)).toBe('₹1.50');
    expect(formatMoney(0)).toBe('₹0');
  });
});

describe('time zones', () => {
  it('shows Indian time whatever the phone zone is', () => {
    expect(formatTime('2027-01-04T04:30:00Z')).toBe('10:00 am');
    expect(formatTime('2027-01-04T18:29:00Z')).toBe('11:59 pm');
  });

  it('puts an instant on the right Indian calendar day around midnight', () => {
    expect(localDate(new Date('2027-01-04T18:29:00Z'))).toBe('2027-01-04'); // 23:59 IST
    expect(localDate(new Date('2027-01-04T18:30:00Z'))).toBe('2027-01-05'); // 00:00 IST
  });

  it('builds a date strip starting today in India', () => {
    const strip = nextDates(new Date('2027-01-04T20:00:00Z'), 3); // already the 5th in India
    expect(strip.map((d) => d.date)).toEqual(['2027-01-05', '2027-01-06', '2027-01-07']);
    expect(strip[0]).toMatchObject({ day: 5, month: 'Jan' });
  });
});

describe('hold countdown', () => {
  const now = new Date('2027-01-04T10:00:00Z');
  it('counts whole seconds down and stops at zero', () => {
    expect(secondsLeft('2027-01-04T10:10:00Z', now)).toBe(600);
    expect(secondsLeft('2027-01-04T10:00:00.400Z', now)).toBe(1);
    expect(secondsLeft('2027-01-04T09:59:00Z', now)).toBe(0);
    expect(secondsLeft(null, now)).toBe(0);
  });
  it('formats as m:ss', () => {
    expect(formatCountdown(600)).toBe('10:00');
    expect(formatCountdown(125)).toBe('2:05');
    expect(formatCountdown(0)).toBe('0:00');
  });
});

describe('formatMinute', () => {
  it('formats minutes since midnight', () => {
    expect(formatMinute(0)).toBe('12:00 am');
    expect(formatMinute(540)).toBe('9:00 am');
    expect(formatMinute(750)).toBe('12:30 pm');
    expect(formatMinute(1020)).toBe('5:00 pm');
    expect(formatMinute(1440)).toBe('12:00 am');
  });
});

describe('booking helpers', () => {
  it('lets the customer cancel only live bookings', () => {
    expect(canCancel('PENDING_PAYMENT')).toBe(true);
    expect(canCancel('CONFIRMED')).toBe(true);
    for (const s of ['COMPLETED', 'CANCELLED', 'REFUNDED', 'EXPIRED'] as const) expect(canCancel(s)).toBe(false);
  });

  it('lets the provider complete only a paid booking that has started', () => {
    const now = new Date('2027-01-04T10:00:00Z');
    expect(canComplete('CONFIRMED', '2027-01-04T09:00:00Z', now)).toBe(true);
    expect(canComplete('CONFIRMED', '2027-01-04T10:00:00Z', now)).toBe(true);
    expect(canComplete('CONFIRMED', '2027-01-04T11:00:00Z', now)).toBe(false);
    expect(canComplete('PENDING_PAYMENT', '2027-01-04T09:00:00Z', now)).toBe(false);
  });

  it('puts upcoming live bookings first (soonest first) and history after (newest first)', () => {
    const { active, past } = sortBookings([
      { id: 'a', status: 'CONFIRMED' as const, startAt: '2027-02-02T00:00:00Z' },
      { id: 'b', status: 'COMPLETED' as const, startAt: '2027-01-01T00:00:00Z' },
      { id: 'c', status: 'PENDING_PAYMENT' as const, startAt: '2027-01-10T00:00:00Z' },
      { id: 'd', status: 'REFUNDED' as const, startAt: '2027-01-05T00:00:00Z' },
    ]);
    expect(active.map((b) => b.id)).toEqual(['c', 'a']);
    expect(past.map((b) => b.id)).toEqual(['d', 'b']);
  });
});
