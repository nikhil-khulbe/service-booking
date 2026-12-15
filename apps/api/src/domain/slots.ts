/**
 * Pure slot computation: no database, no clock, no I/O.
 *
 * Availability rules are weekly windows in the provider's local time zone
 * (minutes since local midnight). This turns them into the concrete UTC start
 * times a customer can book on one local calendar date.
 *
 * Time ranges are half-open [start, end), the same as the `no_overlap`
 * constraint, so a booking that ends at 11:00 does not block one starting at 11:00.
 */

export interface AvailabilityRuleInput {
  /** 0 = Sunday .. 6 = Saturday, in the local time zone. */
  weekday: number;
  /** Minutes since local midnight, 0..1440. */
  startMinute: number;
  endMinute: number;
}

export interface BookedRange {
  start: Date;
  end: Date;
}

export interface ComputeSlotsInput {
  rules: AvailabilityRuleInput[];
  /** Active (PENDING_PAYMENT or CONFIRMED) bookings for the provider. Order does not matter. */
  bookedRanges: BookedRange[];
  serviceDurationMin: number;
  /** Local calendar date, `YYYY-MM-DD`. */
  date: string;
  /** IANA zone the rules and `date` are written in. */
  tz?: string;
  /** Start times fall on multiples of this many minutes after local midnight. */
  stepMin?: number;
  /** The current time. Injected so the function stays pure and testable. */
  now: Date;
  /** Earliest bookable start is `now + minLeadMin`. */
  minLeadMin?: number;
}

export const DEFAULT_TZ = 'Asia/Kolkata';

const MIN = 60_000;

type Range = [startMs: number, endMs: number];

/** Returns the free start times (UTC instants) in ascending order. */
export function computeSlots(input: ComputeSlotsInput): Date[] {
  const { rules, bookedRanges, serviceDurationMin, date, now } = input;
  const tz = input.tz ?? DEFAULT_TZ;
  const stepMin = input.stepMin ?? 30;
  const minLeadMin = input.minLeadMin ?? 0;
  if (!(serviceDurationMin > 0)) throw new RangeError('serviceDurationMin must be positive');
  if (!(stepMin > 0)) throw new RangeError('stepMin must be positive');

  const { midnightMs, weekday } = localDay(date, tz);
  const durationMs = serviceDurationMin * MIN;
  const stepMs = stepMin * MIN;
  const earliestMs = now.getTime() + minLeadMin * MIN;

  const windows = mergeRanges(
    rules
      .filter((r) => r.weekday === weekday && r.endMinute > r.startMinute)
      .map((r): Range => [midnightMs + r.startMinute * MIN, midnightMs + r.endMinute * MIN]),
  );
  const booked = mergeRanges(
    bookedRanges.map((b): Range => [b.start.getTime(), b.end.getTime()]),
  );

  const slots: Date[] = [];
  for (const [freeStart, freeEnd] of subtract(windows, booked)) {
    // First grid point at or after freeStart, counted from local midnight.
    const firstK = Math.ceil((freeStart - midnightMs) / stepMs);
    for (let t = midnightMs + firstK * stepMs; t + durationMs <= freeEnd; t += stepMs) {
      if (t >= earliestMs) slots.push(new Date(t));
    }
  }
  return slots;
}

/** Sorts and joins overlapping or touching ranges. */
function mergeRanges(ranges: Range[]): Range[] {
  const sorted = ranges.filter(([s, e]) => e > s).sort((a, b) => a[0] - b[0]);
  const merged: Range[] = [];
  for (const [s, e] of sorted) {
    const last = merged[merged.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else merged.push([s, e]);
  }
  return merged;
}

/** `windows` minus `booked`. Both must be sorted and non-overlapping. */
function subtract(windows: Range[], booked: Range[]): Range[] {
  const free: Range[] = [];
  for (const [ws, we] of windows) {
    let cursor = ws;
    for (const [bs, be] of booked) {
      if (be <= cursor) continue;
      if (bs >= we) break;
      if (bs > cursor) free.push([cursor, bs]);
      cursor = Math.max(cursor, be);
      if (cursor >= we) break;
    }
    if (cursor < we) free.push([cursor, we]);
  }
  return free;
}

/** The local calendar date (`YYYY-MM-DD`) of an instant in `tz`. */
export function localDateString(instant: Date, tz: string): string {
  // The en-CA locale formats dates as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(instant);
}

/** UTC instant of local midnight on `date`, plus that date's weekday. */
export function localDay(date: string, tz: string): { midnightMs: number; weekday: number } {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const y = Number(m?.[1]);
  const mo = Number(m?.[2]);
  const d = Number(m?.[3]);
  const asUtc = Date.UTC(y, mo - 1, d);
  const check = new Date(asUtc);
  if (!m || check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) {
    throw new RangeError(`Invalid date: ${date}`);
  }
  // Two passes so the offset is read at the right side of a DST change.
  const first = asUtc - offsetMs(asUtc, tz);
  const midnightMs = asUtc - offsetMs(first, tz);
  // The weekday of a calendar date does not depend on the zone.
  return { midnightMs, weekday: check.getUTCDay() };
}

/** How far `tz` is ahead of UTC at the given instant, in ms. */
function offsetMs(utcMs: number, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(utcMs));
  const get = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  const localAsUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
  return localAsUtc - Math.floor(utcMs / 1000) * 1000;
}
