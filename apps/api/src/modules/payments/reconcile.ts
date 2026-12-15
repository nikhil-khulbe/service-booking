import type { PaymentGateway } from '../../lib/razorpay';
import type { PushSender } from '../../lib/push';
import { notifyBookingEvent } from '../push/notify';
import { prisma } from '../../lib/prisma';
import { applyCapture } from './capture';
import { issueRefund } from './refunds';
import { logger } from '../../lib/logger';

export interface ReconcileOptions {
  /** Only look at payments at least this old, so an in-flight webhook is not raced. */
  olderThanMin: number;
  /** Do not look further back than this (bounds the number of Razorpay calls). */
  lookbackHours: number;
}

export interface ReconcileReport {
  checked: number;
  confirmed: number;
  refundRequested: number;
  refundsRetried: number;
  refundsFailed: number;
  errors: number;
}

export const DEFAULT_RECONCILE: ReconcileOptions = { olderThanMin: 5, lookbackHours: 24 };

/**
 * Backstop for webhooks that never arrived (or arrived while we were down).
 *
 * 1. Orders still CREATED after `olderThanMin` minutes: ask Razorpay what happened. A captured
 *    payment goes through applyCapture(), the same path the webhook uses, so the result is
 *    identical and running this twice is harmless. This includes bookings that have meanwhile
 *    expired or been cancelled: that money is marked for refund exactly like a late webhook.
 * 2. Payments stuck in REFUND_REQUESTED (Razorpay was down when the refund was first tried):
 *    try the refund again.
 *
 * One bad order never stops the run.
 */
export async function reconcile(
  gateway: PaymentGateway,
  now: Date,
  options: ReconcileOptions = DEFAULT_RECONCILE,
  push?: PushSender,
): Promise<ReconcileReport> {
  const report: ReconcileReport = {
    checked: 0, confirmed: 0, refundRequested: 0, refundsRetried: 0, refundsFailed: 0, errors: 0,
  };
  const newest = new Date(now.getTime() - options.olderThanMin * 60_000);
  const oldest = new Date(now.getTime() - options.lookbackHours * 3_600_000);

  const unpaid = await prisma.payment.findMany({
    where: { status: 'CREATED', createdAt: { lte: newest, gte: oldest } },
    orderBy: { createdAt: 'asc' },
  });
  const toRefund: string[] = [];

  for (const p of unpaid) {
    report.checked += 1;
    try {
      const captured = (await gateway.fetchOrderPayments(p.razorpayOrderId)).find((g) => g.status === 'captured');
      if (!captured) continue;
      const result = await prisma.$transaction((tx) =>
        applyCapture(tx, { orderId: p.razorpayOrderId, paymentId: captured.id, amountPaise: captured.amountPaise }),
      );
      if (result.outcome === 'confirmed') {
        report.confirmed += 1;
        if (push && result.confirmedBookingId) await notifyBookingEvent(push, result.confirmedBookingId, 'confirmed');
      }
      if (result.outcome === 'refund_requested') {
        report.refundRequested += 1;
        if (result.refundPaymentRowId) toRefund.push(result.refundPaymentRowId);
      }
    } catch (err) {
      report.errors += 1;
      logger.error({ err, orderId: p.razorpayOrderId }, 'reconcile: order failed');
    }
  }

  // Refunds that were requested earlier but never completed (includes the ones just found above).
  const stuck = await prisma.payment.findMany({
    where: { status: 'REFUND_REQUESTED', razorpayPaymentId: { not: null } },
    select: { id: true },
  });
  for (const id of new Set([...toRefund, ...stuck.map((s) => s.id)])) {
    const outcome = await issueRefund(gateway, id);
    if (outcome === 'refunded') report.refundsRetried += 1;
    if (outcome === 'failed') report.refundsFailed += 1;
  }
  return report;
}
