import { z } from 'zod';

/** An Expo push token, as returned by Notifications.getExpoPushTokenAsync(). */
export const pushTokenSchema = z.object({
  token: z.string().trim().regex(/^Expo(nent)?PushToken\[[^\]\s]+\]$/, 'Not an Expo push token'),
});

export type PushTokenInput = z.input<typeof pushTokenSchema>;
