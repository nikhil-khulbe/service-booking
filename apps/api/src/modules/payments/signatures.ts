import { createHmac, timingSafeEqual } from 'node:crypto';

function safeEqualHex(expected: string, actual: string): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(actual, 'utf8');
  // timingSafeEqual throws on unequal lengths, and a length mismatch is not a secret.
  return a.length === b.length && timingSafeEqual(a, b);
}

const hmacHex = (secret: string, data: string | Buffer) =>
  createHmac('sha256', secret).update(data).digest('hex');

/**
 * Razorpay Checkout signature: HMAC-SHA256 of "<order_id>|<payment_id>" with the KEY SECRET.
 * Only proves the app really completed checkout; the webhook is what confirms a booking.
 */
export function verifyCheckoutSignature(
  keySecret: string,
  orderId: string,
  paymentId: string,
  signature: string,
): boolean {
  return safeEqualHex(hmacHex(keySecret, `${orderId}|${paymentId}`), signature);
}

/** Webhook signature: HMAC-SHA256 of the exact raw request body with the WEBHOOK SECRET. */
export function verifyWebhookSignature(webhookSecret: string, rawBody: Buffer, signature: string): boolean {
  return safeEqualHex(hmacHex(webhookSecret, rawBody), signature);
}

/** For tests and fixtures: produces what Razorpay would send. */
export const signCheckout = (keySecret: string, orderId: string, paymentId: string) =>
  hmacHex(keySecret, `${orderId}|${paymentId}`);
export const signWebhook = (webhookSecret: string, rawBody: Buffer | string) =>
  hmacHex(webhookSecret, typeof rawBody === 'string' ? Buffer.from(rawBody) : rawBody);
