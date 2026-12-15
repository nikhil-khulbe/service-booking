import { z } from 'zod';

const rule = z
  .object({
    weekday: z.number().int().min(0).max(6),
    startMinute: z.number().int().min(0).max(1440),
    endMinute: z.number().int().min(0).max(1440),
  })
  .refine((r) => r.endMinute > r.startMinute, { path: ['endMinute'], message: 'End must be after start' });

/**
 * The provider's whole weekly schedule; PUT replaces everything.
 * Rules on the same weekday may not overlap (touching is fine: 9-12 and 12-17).
 */
export const availabilitySchema = z
  .object({ rules: z.array(rule).max(50) })
  .superRefine(({ rules }, ctx) => {
    for (let day = 0; day <= 6; day++) {
      const sorted = rules.filter((r) => r.weekday === day).sort((a, b) => a.startMinute - b.startMinute);
      for (let i = 1; i < sorted.length; i++) {
        if (sorted[i]!.startMinute < sorted[i - 1]!.endMinute) {
          ctx.addIssue({ code: 'custom', path: ['rules'], message: `Overlapping rules on weekday ${day}` });
          return;
        }
      }
    }
  });

export type AvailabilityInput = z.input<typeof availabilitySchema>;
