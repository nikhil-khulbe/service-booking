import { describe, expect, it } from 'vitest';
import { computeSlots } from '../../src/domain/slots';
import type { AvailabilityRuleInput, BookedRange } from '../../src/domain/slots';

// 2027-03-01 is a Monday (weekday 1). All times below are IST unless noted.
const DAY = '2027-03-01';
const MONDAY = 1;
const ist = (hhmm: string, date = DAY) => new Date(`${date}T${hhmm}:00+05:30`);
const range = (from: string, to: string, date = DAY): BookedRange => ({
  start: ist(from, date),
  end: ist(to, date),
});
const rule = (from: string, to: string, weekday = MONDAY): AvailabilityRuleInput => {
  const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  return { weekday, startMinute: mins(from), endMinute: mins(to) };
};

const longAgo = new Date('2027-01-01T00:00:00Z');

/** Slots as IST "HH:MM" strings, for readable assertions. */
function slots(overrides: Partial<Parameters<typeof computeSlots>[0]> = {}): string[] {
  const out = computeSlots({
    rules: [rule('09:00', '12:00')],
    bookedRanges: [],
    serviceDurationMin: 60,
    date: DAY,
    now: longAgo,
    ...overrides,
  });
  return out.map((d) =>
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(d),
  );
}

describe('computeSlots', () => {
  it('lists every start where the whole service fits', () => {
    expect(slots()).toEqual(['09:00', '09:30', '10:00', '10:30', '11:00']);
  });

  it('returns UTC instants', () => {
    const [first] = computeSlots({
      rules: [rule('09:00', '10:00')],
      bookedRanges: [],
      serviceDurationMin: 60,
      date: DAY,
      now: longAgo,
    });
    expect(first?.toISOString()).toBe('2027-03-01T03:30:00.000Z');
  });

  it('returns nothing on a date with no rules', () => {
    expect(slots({ rules: [] })).toEqual([]);
    expect(slots({ rules: [rule('09:00', '12:00', 2)] })).toEqual([]); // Tuesday only
  });

  it('keeps back-to-back bookings apart without blocking the edges', () => {
    // 10:00-11:00 is taken. 09:00 ends exactly at 10:00, 11:00 starts exactly at 11:00.
    expect(slots({ bookedRanges: [range('10:00', '11:00')] })).toEqual(['09:00', '11:00']);
  });

  it('returns nothing when the service is longer than every gap', () => {
    expect(slots({ bookedRanges: [range('10:00', '11:00')], serviceDurationMin: 120 })).toEqual([]);
  });

  it('uses a gap that is exactly as long as the service', () => {
    expect(
      slots({ bookedRanges: [range('09:00', '10:00'), range('11:00', '12:00')] }),
    ).toEqual(['10:00']);
  });

  it('ignores a booking that starts exactly when the rule ends', () => {
    expect(
      slots({ rules: [rule('09:00', '10:00')], bookedRanges: [range('10:00', '11:00')] }),
    ).toEqual(['09:00']);
  });

  it('ignores a booking that ends exactly when the rule starts', () => {
    expect(slots({ bookedRanges: [range('08:00', '09:00')] })).toEqual([
      '09:00', '09:30', '10:00', '10:30', '11:00',
    ]);
  });

  it('keeps start times on the grid after an off-grid booking', () => {
    // Booking ends 10:15, but customers still see 10:30, 11:00, 11:30.
    expect(
      slots({ bookedRanges: [range('09:00', '10:15')], serviceDurationMin: 30 }),
    ).toEqual(['10:30', '11:00', '11:30']);
  });

  it('supports a service duration that is not a multiple of the step', () => {
    // 10:30 is out: 10:30 + 45 min = 11:15, past the end of the rule.
    expect(slots({ rules: [rule('09:00', '11:00')], serviceDurationMin: 45 })).toEqual([
      '09:00', '09:30', '10:00',
    ]);
  });

  it('handles split shifts', () => {
    expect(
      slots({ rules: [rule('08:00', '10:00'), rule('14:00', '16:00')] }),
    ).toEqual(['08:00', '08:30', '09:00', '14:00', '14:30', '15:00']);
  });

  it('does not duplicate slots when rules overlap or repeat', () => {
    expect(
      slots({ rules: [rule('09:00', '11:00'), rule('10:00', '12:00'), rule('09:00', '11:00')] }),
    ).toEqual(['09:00', '09:30', '10:00', '10:30', '11:00']);
  });

  it('copes with unsorted and overlapping booked ranges', () => {
    expect(
      slots({
        rules: [rule('09:00', '14:00')],
        bookedRanges: [range('11:00', '12:00'), range('09:30', '10:30'), range('10:00', '11:30')],
        serviceDurationMin: 30,
      }),
    ).toEqual(['09:00', '12:00', '12:30', '13:00', '13:30']);
  });

  it('respects the step', () => {
    expect(slots({ stepMin: 60 })).toEqual(['09:00', '10:00', '11:00']);
    expect(slots({ stepMin: 15, rules: [rule('09:00', '10:00')], serviceDurationMin: 30 })).toEqual([
      '09:00', '09:15', '09:30',
    ]);
  });

  describe('around midnight', () => {
    it('lets a slot end exactly at midnight but not run past it', () => {
      expect(slots({ rules: [rule('22:00', '24:00')] })).toEqual(['22:00', '22:30', '23:00']);
    });

    it('starts at 00:00 for a rule that begins at midnight', () => {
      const out = computeSlots({
        rules: [rule('00:00', '01:00')],
        bookedRanges: [],
        serviceDurationMin: 60,
        date: DAY,
        now: longAgo,
      });
      // 00:00 IST is 18:30 UTC the previous day.
      expect(out.map((d) => d.toISOString())).toEqual(['2027-02-28T18:30:00.000Z']);
    });

    it('is blocked by a booking that began the previous evening', () => {
      // 23:30 Sunday to 00:30 Monday blocks 00:00 but not 00:30.
      const out = slots({
        rules: [rule('00:00', '02:00')],
        bookedRanges: [range('23:30', '24:00', '2027-02-28'), range('00:00', '00:30')],
        serviceDurationMin: 30,
      });
      expect(out).toEqual(['00:30', '01:00', '01:30']);
    });

    it('picks the right weekday near the date line', () => {
      // Sunday 2027-02-28 has no Monday rule applied to it.
      expect(slots({ date: '2027-02-28' })).toEqual([]);
      expect(slots({ date: '2027-03-08' })).toEqual(['09:00', '09:30', '10:00', '10:30', '11:00']);
    });
  });

  describe('time of day', () => {
    it('drops slots that have already started', () => {
      expect(slots({ now: ist('10:10') })).toEqual(['10:30', '11:00']);
    });

    it('still allows a slot that starts exactly now', () => {
      expect(slots({ now: ist('10:00') })).toEqual(['10:00', '10:30', '11:00']);
    });

    it('applies the minimum lead time', () => {
      expect(
        slots({ rules: [rule('09:00', '14:00')], now: ist('10:10'), minLeadMin: 60 }),
      ).toEqual(['11:30', '12:00', '12:30', '13:00']);
    });

    it('returns nothing for a day that is entirely in the past', () => {
      expect(slots({ now: ist('00:00', '2027-03-02') })).toEqual([]);
    });
  });

  describe('time zones', () => {
    it('reads the rules in the zone given', () => {
      const out = computeSlots({
        rules: [rule('09:00', '10:00')],
        bookedRanges: [],
        serviceDurationMin: 60,
        date: DAY,
        tz: 'UTC',
        now: longAgo,
      });
      expect(out.map((d) => d.toISOString())).toEqual(['2027-03-01T09:00:00.000Z']);
    });

    it('follows daylight saving time', () => {
      // New York springs forward on 2027-03-14: 09:00 is UTC-4 afterwards, UTC-5 before.
      const at = (date: string) =>
        computeSlots({
          rules: [rule('09:00', '10:00', new Date(`${date}T12:00:00Z`).getUTCDay())],
          bookedRanges: [],
          serviceDurationMin: 60,
          date,
          tz: 'America/New_York',
          now: longAgo,
        })[0]?.toISOString();
      expect(at('2027-03-13')).toBe('2027-03-13T14:00:00.000Z');
      expect(at('2027-03-15')).toBe('2027-03-15T13:00:00.000Z');
    });
  });

  describe('bad input', () => {
    it.each(['2027-02-30', '2027-13-01', '01-03-2027', 'tomorrow', ''])('rejects the date %j', (date) => {
      expect(() => slots({ date })).toThrow(RangeError);
    });

    it('rejects a non-positive duration or step', () => {
      expect(() => slots({ serviceDurationMin: 0 })).toThrow(RangeError);
      expect(() => slots({ stepMin: 0 })).toThrow(RangeError);
    });
  });
});
