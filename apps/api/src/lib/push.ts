import { logger } from './logger';

export interface PushMessage {
  title: string;
  body: string;
  data?: Record<string, unknown>;
}

/** Sends a push to Expo tokens. Tests inject a fake; production calls Expo's HTTP API. */
export interface PushSender {
  /** Returns the tokens Expo says are dead (app uninstalled), so the caller can forget them. */
  send(tokens: string[], message: PushMessage): Promise<{ invalidTokens: string[] }>;
}

const EXPO_URL = 'https://exp.host/--/api/v2/push/send';
const TIMEOUT_MS = 4_000;

export function createExpoPushSender(): PushSender {
  return {
    async send(tokens, message) {
      if (tokens.length === 0) return { invalidTokens: [] };
      const res = await fetch(EXPO_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(tokens.map((to) => ({ to, sound: 'default', ...message }))),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`Expo push failed: ${res.status}`);
      const json = (await res.json()) as { data?: { status: string; details?: { error?: string } }[] };
      const invalidTokens = (json.data ?? []).flatMap((ticket, i) =>
        ticket.status === 'error' && ticket.details?.error === 'DeviceNotRegistered' ? [tokens[i]!] : [],
      );
      if (invalidTokens.length > 0) logger.info({ count: invalidTokens.length }, 'push: dropping dead tokens');
      return { invalidTokens };
    },
  };
}
