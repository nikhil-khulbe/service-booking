import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { Env } from '../../config/env';
import type { Prisma } from '../../generated/prisma/client';
import { AppError, Errors } from '../../lib/errors';
import { prisma } from '../../lib/prisma';
import { applyCapture } from './capture';
import type { CaptureResult } from './capture';
import { verifyWebhookSignature } from './signatures';

const envelope = z.object({ event: z.string().min(1) });

const capturedEvent = z.object({
  payload: z.object({
    payment: z.object({
      entity: z.object({
        id: z.string().min(1),
        order_id: z.string().min(1),
        amount: z.number().int(),
      }),
    }),
  }),
});

export type WebhookOutcome = CaptureResult['outcome'] | 'duplicate'; // duplicate: this event id was already handled

export interface WebhookResult {
  outcome: WebhookOutcome;
  /** Set when a payment needs a refund; the caller issues it after the transaction commits. */
  refundPaymentRowId?: string;
  /** Set when the booking was just confirmed; the caller notifies after commit. */
  confirmedBookingId?: string;
}

/**
 * Handles one Razorpay webhook delivery.
 *
 * 1. The signature is checked against the exact raw bytes, before anything is parsed or stored.
 * 2. The event id is inserted into webhook_events with ON CONFLICT DO NOTHING in the SAME
 *    transaction as the state change. A replay hits the conflict and does nothing; and if
 *    processing fails, the insert rolls back too, so Razorpay's retry is processed properly.
 */
export async function handleWebhook(
  env: Env,
  rawBody: Buffer,
  signature: string | undefined,
  eventIdHeader: string | undefined,
): Promise<WebhookResult> {
  if (!env.RAZORPAY_WEBHOOK_SECRET) {
    throw new AppError(503, 'PAYMENT_PROVIDER_ERROR', 'Webhook secret is not configured');
  }
  if (!signature || !verifyWebhookSignature(env.RAZORPAY_WEBHOOK_SECRET, rawBody, signature)) {
    throw Errors.invalidSignature();
  }

  let json: unknown;
  try {
    json = JSON.parse(rawBody.toString('utf8'));
  } catch {
    throw Errors.validation({ reason: 'Body is not JSON' });
  }
  const { event } = envelope.parse(json);
  // Razorpay sends a unique id per event. If a proxy ever strips it, an identical body is
  // still recognised as a replay.
  const eventId = eventIdHeader?.trim() || `body:${createHash('sha256').update(rawBody).digest('hex')}`;

  return prisma.$transaction(async (tx) => {
    const inserted = await tx.$queryRaw<{ event_id: string }[]>`
      INSERT INTO webhook_events (event_id, type, payload)
      VALUES (${eventId}, ${event}, ${JSON.stringify(json)}::jsonb)
      ON CONFLICT (event_id) DO NOTHING
      RETURNING event_id`;
    if (inserted.length === 0) return { outcome: 'duplicate' };

    const result = event === 'payment.captured' ? await applyCaptured(tx, json) : { outcome: 'ignored' as const };

    await tx.webhookEvent.update({ where: { eventId }, data: { processedAt: new Date() } });
    return result;
  });
}

async function applyCaptured(tx: Prisma.TransactionClient, json: unknown): Promise<WebhookResult> {
  const { id, order_id, amount } = capturedEvent.parse(json).payload.payment.entity;
  return applyCapture(tx, { orderId: order_id, paymentId: id, amountPaise: amount });
}
