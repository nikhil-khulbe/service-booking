import type { PushMessage, PushSender } from '../../src/lib/push';

/** Records pushes instead of calling Expo. Can be told to fail or to report dead tokens. */
export function fakePush() {
  const state = {
    sent: [] as { tokens: string[]; message: PushMessage }[],
    fail: false,
    dead: [] as string[],
  };
  const sender: PushSender = {
    async send(tokens, message) {
      if (state.fail) throw new Error('Expo is down');
      state.sent.push({ tokens, message });
      return { invalidTokens: tokens.filter((t) => state.dead.includes(t)) };
    },
  };
  return Object.assign(state, { sender });
}
