import type { PaymentGateway } from '../../lib/razorpay';
import { prisma } from '../../lib/prisma';
import { logger } from '../../lib/logger';

export type RefundOutcome =
  | 'refunded' //  Razorpay accepted the refund and it is recorded
  | 'skipped' //   nothing to do: not in REFUND_REQUESTED, or another worker holds it
  | 'failed'; //   Razorpay refused or was unreachable; stays REFUND_REQUESTED for a retry

// The transaction stays open across one HTTP call (10 s timeout in the gateway).
const TX_OPTIONS = { maxWait: 5_000, timeout: 20_000 } as const;

/**
 * Pays back a payment that is in REFUND_REQUESTED, and records the Razorpay refund id.
 *
 * The decision to refund is made (and committed) elsewhere: cancel and the webhook set
 * REFUND_REQUESTED in their own transaction. This function only carries it out, so a crash
 * or a Razorpay outage never loses the intent. The reconcile script retries what is left.
 *
 * The payment row is locked with SKIP LOCKED for the duration of the call: if the webhook
 * and the reconcile script reach the same payment together, one refunds and the other skips.
 * (Razorpay also refuses to refund more than was captured, which covers the one gap left:
 * a crash after Razorpay accepts but before we commit.)
 *
 * Never throws for a gateway problem; the caller is usually a webhook that must still answer 200.
 */
export async function issueRefund(gateway: PaymentGateway, paymentRowId: string): Promise<RefundOutcome> {
  try {
    return await prisma.$transaction(async (tx): Promise<RefundOutcome> => {
      const rows = await tx.$queryRaw<{ razorpayPaymentId: string | null }[]>`
        SELECT razorpay_payment_id AS "razorpayPaymentId"
        FROM payments
        WHERE id = ${paymentRowId}::uuid AND status = 'REFUND_REQUESTED'
        FOR UPDATE SKIP LOCKED`;
      const row = rows[0];
      if (!row) return 'skipped';
      if (!row.razorpayPaymentId) return 'skipped'; // nothing was captured, so nothing to give back

      // No amount: refund whatever Razorpay captured. We only know the order amount, which is
      // wrong when the customer paid a different sum, and over-refunding is worse than a full refund.
      const refund = await gateway.refundPayment({ paymentId: row.razorpayPaymentId, receipt: paymentRowId });
      await tx.payment.update({
        where: { id: paymentRowId },
        data: { status: 'REFUNDED', refundId: refund.id },
      });
      return 'refunded';
    }, TX_OPTIONS);
  } catch (err) {
    logger.error({ err, paymentRowId }, 'refund failed; payment stays REFUND_REQUESTED');
    return 'failed';
  }
}
