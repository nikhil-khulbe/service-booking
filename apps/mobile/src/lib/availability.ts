import type { AvailabilityRuleDto } from '@fixo/shared';

export const STEP = 30;
export const DAY_END = 1440;
/** Mon..Sun, the order people read a week in. Weekday numbers follow the API: 0 = Sunday. */
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;
export const WEEKDAY_NAME = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** Moves one end of one window by `delta` minutes, keeping at least one step of length and no overlap with its neighbours. */
export function nudge(
  rules: AvailabilityRuleDto[],
  index: number,
  edge: 'startMinute' | 'endMinute',
  delta: number,
): AvailabilityRuleDto[] {
  const rule = rules[index];
  if (!rule) return rules;
  const sameDay = rules
    .map((r, i) => ({ r, i }))
    .filter(({ r, i }) => r.weekday === rule.weekday && i !== index)
    .map(({ r }) => r);
  const before = Math.max(0, ...sameDay.filter((r) => r.endMinute <= rule.startMinute).map((r) => r.endMinute));
  const after = Math.min(DAY_END, ...sameDay.filter((r) => r.startMinute >= rule.endMinute).map((r) => r.startMinute));
  const next = { ...rule };
  if (edge === 'startMinute') next.startMinute = clamp(rule.startMinute + delta, before, rule.endMinute - STEP);
  else next.endMinute = clamp(rule.endMinute + delta, rule.startMinute + STEP, after);
  return rules.map((r, i) => (i === index ? next : r));
}

/** Adds a window right after the day's last one (or 9:00 to 13:00 on an empty day). Returns the same list if the day is full. */
export function addWindow(rules: AvailabilityRuleDto[], weekday: number): AvailabilityRuleDto[] {
  const last = Math.max(-1, ...rules.filter((r) => r.weekday === weekday).map((r) => r.endMinute));
  const startMinute = last < 0 ? 540 : last;
  if (startMinute + STEP > DAY_END) return rules;
  const endMinute = Math.min(startMinute + 240, DAY_END);
  return sortRules([...rules, { weekday, startMinute, endMinute }]);
}

export function removeWindow(rules: AvailabilityRuleDto[], index: number): AvailabilityRuleDto[] {
  return rules.filter((_, i) => i !== index);
}

export function sortRules(rules: AvailabilityRuleDto[]): AvailabilityRuleDto[] {
  return [...rules].sort((a, b) => a.weekday - b.weekday || a.startMinute - b.startMinute);
}

export const sameRules = (a: AvailabilityRuleDto[], b: AvailabilityRuleDto[]) =>
  JSON.stringify(sortRules(a)) === JSON.stringify(sortRules(b));
