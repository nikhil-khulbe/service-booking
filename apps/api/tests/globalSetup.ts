import { execSync } from 'node:child_process';

/** Applies all migrations (including the raw-SQL no_overlap one) to the test DB. */
export default function setup() {
  const url =
    process.env.DATABASE_URL ?? 'postgresql://fixo:fixo@localhost:5433/fixo_test';
  execSync('npx prisma migrate deploy', {
    cwd: new URL('..', import.meta.url),
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'pipe',
  });
}
