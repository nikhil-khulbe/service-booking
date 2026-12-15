import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    globalSetup: ['tests/globalSetup.ts'],
    fileParallelism: false, // integration tests share one database
    env: {
      NODE_ENV: 'test',
      AUTH_RATE_LIMIT_MAX: '100000', // the rate-limit test builds its own env with a small limit
      JWT_ACCESS_SECRET: 'test-secret-change-me-0123456789',
      // Fake credentials: tests never reach Razorpay, they only sign and verify locally.
      RAZORPAY_KEY_ID: 'rzp_test_unit',
      RAZORPAY_KEY_SECRET: 'test-key-secret-0123456789',
      RAZORPAY_WEBHOOK_SECRET: 'test-webhook-secret-0123456789',
      DATABASE_URL: process.env.DATABASE_URL ?? 'postgresql://fixo:fixo@localhost:5433/fixo_test',
    },
  },
});
