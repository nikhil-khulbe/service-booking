import express, { Router } from 'express';
import type { Env } from '../../config/env';
import type { PaymentGateway } from '../../lib/razorpay';
import type { PushSender } from '../../lib/push';
import { notifyBookingEvent } from '../push/notify';
import { issueRefund } from './refunds';
import { handleWebhook } from './webhook.service';

/**
 * Mounted BEFORE express.json() in app.ts. The signature covers the exact bytes Razorpay
 * sent, so this route must see the raw Buffer, not a parsed-and-reserialised object.
 */
export function createWebhookRouter(env: Env, gateway: PaymentGateway, push: PushSender): Router {
  const router = Router();

  router.post('/payments/webhook', express.raw({ type: () => true, limit: '1mb' }), async (req, res) => {
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const result = await handleWebhook(
      env,
      body,
      req.header('x-razorpay-signature'),
      req.header('x-razorpay-event-id'),
    );
    // A late payment is refunded after the event is safely recorded. A Razorpay failure here
    // is not the webhook's failure: the payment stays REFUND_REQUESTED and reconcile retries it.
    if (result.refundPaymentRowId) await issueRefund(gateway, result.refundPaymentRowId);
    if (result.confirmedBookingId) await notifyBookingEvent(push, result.confirmedBookingId, 'confirmed');
    // Anything validly signed gets a 200, even events we ignore, so Razorpay stops retrying.
    res.status(200).json({ status: result.outcome });
  });

  return router;
}
