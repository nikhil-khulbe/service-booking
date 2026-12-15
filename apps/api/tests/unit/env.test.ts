import { describe, expect, it } from 'vitest';
import { loadEnv } from '../../src/config/env';

describe('loadEnv', () => {
  it('applies defaults', () => {
    const env = loadEnv({
      DATABASE_URL: 'postgresql://x',
      JWT_ACCESS_SECRET: '0123456789abcdef',
    });
    expect(env.PORT).toBe(3000);
    expect(env.BOOKING_HOLD_MINUTES).toBe(10);
  });

  it('rejects a short JWT secret', () => {
    expect(() =>
      loadEnv({ DATABASE_URL: 'postgresql://x', JWT_ACCESS_SECRET: 'short' }),
    ).toThrow(/Invalid environment/);
  });
});
