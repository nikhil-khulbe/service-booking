import { availabilitySchema } from '@fixo/shared';
import { describe, expect, it } from 'vitest';
import { addWindow, nudge, removeWindow, sameRules } from './availability';

const mon = (startMinute: number, endMinute: number) => ({ weekday: 1, startMinute, endMinute });

describe('availability editing', () => {
  it('moves a window edge by 30 minutes', () => {
    expect(nudge([mon(540, 720)], 0, 'startMinute', 30)).toEqual([mon(570, 720)]);
    expect(nudge([mon(540, 720)], 0, 'endMinute', -30)).toEqual([mon(540, 690)]);
  });

  it('never makes a window shorter than 30 minutes or flips it', () => {
    expect(nudge([mon(540, 570)], 0, 'startMinute', 30)).toEqual([mon(540, 570)]);
    expect(nudge([mon(540, 570)], 0, 'endMinute', -30)).toEqual([mon(540, 570)]);
  });

  it('stays inside the day', () => {
    expect(nudge([mon(0, 60)], 0, 'startMinute', -30)).toEqual([mon(0, 60)]);
    expect(nudge([mon(1380, 1440)], 0, 'endMinute', 30)).toEqual([mon(1380, 1440)]);
  });

  it('stops at the neighbouring window instead of overlapping it', () => {
    const rules = [mon(540, 720), mon(780, 1020)];
    expect(nudge(rules, 0, 'endMinute', 120)[0]).toEqual(mon(540, 780));
    expect(nudge(rules, 1, 'startMinute', -120)[1]).toEqual(mon(720, 1020));
  });

  it('does not let other weekdays block a window', () => {
    const rules = [mon(540, 720), { weekday: 2, startMinute: 600, endMinute: 660 }];
    expect(nudge(rules, 0, 'endMinute', 60)[0]).toEqual(mon(540, 780));
  });

  it('adds a first window of 9:00 to 13:00, then chains after the last', () => {
    expect(addWindow([], 3)).toEqual([{ weekday: 3, startMinute: 540, endMinute: 780 }]);
    const two = addWindow(addWindow([], 3), 3);
    expect(two.map((r) => [r.startMinute, r.endMinute])).toEqual([[540, 780], [780, 1020]]);
  });

  it('does not add past the end of the day', () => {
    const full = [mon(0, 1440)];
    expect(addWindow(full, 1)).toBe(full);
  });

  it('removes a window by index', () => {
    expect(removeWindow([mon(540, 600), mon(700, 800)], 0)).toEqual([mon(700, 800)]);
  });

  it('compares schedules ignoring order', () => {
    expect(sameRules([mon(700, 800), mon(540, 600)], [mon(540, 600), mon(700, 800)])).toBe(true);
    expect(sameRules([mon(540, 600)], [mon(540, 630)])).toBe(false);
  });

  it('always produces a schedule the API accepts', () => {
    let rules = addWindow(addWindow(addWindow([], 1), 1), 1);
    rules = nudge(rules, 0, 'endMinute', -60);
    rules = removeWindow(rules, 1);
    rules = addWindow(rules, 0);
    expect(availabilitySchema.safeParse({ rules }).success).toBe(true);
  });
});
