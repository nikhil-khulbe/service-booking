/**
 * Reconciles payments with Razorpay: confirms bookings whose webhook never arrived and
 * retries refunds that failed. Safe to run any time, and to run twice.
 *
 *   npm run reconcile -w @fixo/api -- [--older-than-min=5] [--lookback-hours=24]
 */
import 'dotenv/config'; // must stay first: later imports read process.env
import { loadEnv } from '../src/config/env';
import { prisma } from '../src/lib/prisma';
import { createExpoPushSender } from '../src/lib/push';
import { createRazorpayGateway } from '../src/lib/razorpay';
import { DEFAULT_RECONCILE, reconcile } from '../src/modules/payments/reconcile';

/* eslint-disable no-console */
function numberArg(name: string, fallback: number): number {
  const raw = process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) throw new Error(`--${name} must be a non-negative number`);
  return value;
}

async function main() {
  const env = loadEnv();
  const report = await reconcile(createRazorpayGateway(env), new Date(), {
    olderThanMin: numberArg('older-than-min', DEFAULT_RECONCILE.olderThanMin),
    lookbackHours: numberArg('lookback-hours', DEFAULT_RECONCILE.lookbackHours),
  }, createExpoPushSender());
  console.log('Reconcile finished:', report);
  process.exitCode = report.errors > 0 || report.refundsFailed > 0 ? 1 : 0;
}

main()
  .catch((err) => {
    console.error('Reconcile crashed:', err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
