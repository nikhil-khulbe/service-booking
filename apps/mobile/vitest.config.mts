import { defineConfig } from 'vitest/config';

// Only pure TypeScript (no React Native imports) is unit-tested here; screens are checked by
// typecheck and an Expo export.
export default defineConfig({ test: { environment: 'node', include: ['src/**/*.test.ts'] } });
