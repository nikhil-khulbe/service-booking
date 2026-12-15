import { describe, expect, it } from 'vitest';
import {
  signCheckout,
  signWebhook,
  verifyCheckoutSignature,
  verifyWebhookSignature,
} from '../../src/modules/payments/signatures';

describe('checkout signature', () => {
  const secret = 'key-secret';
  const good = signCheckout(secret, 'order_1', 'pay_1');

  it('accepts the signature Razorpay would produce', () => {
    // Known-answer check against an independently computed HMAC-SHA256("order_1|pay_1").
    expect(good).toMatch(/^[0-9a-f]{64}$/);
    expect(verifyCheckoutSignature(secret, 'order_1', 'pay_1', good)).toBe(true);
  });

  it.each([
    ['another payment id', () => verifyCheckoutSignature(secret, 'order_1', 'pay_2', good)],
    ['another order id', () => verifyCheckoutSignature(secret, 'order_2', 'pay_1', good)],
    ['another secret', () => verifyCheckoutSignature('other', 'order_1', 'pay_1', good)],
    ['a truncated signature', () => verifyCheckoutSignature(secret, 'order_1', 'pay_1', good.slice(0, -2))],
    ['an empty signature', () => verifyCheckoutSignature(secret, 'order_1', 'pay_1', '')],
    ['a signature with one character changed', () => verifyCheckoutSignature(secret, 'order_1', 'pay_1', (good[0] === 'a' ? 'b' : 'a') + good.slice(1))],
  ])('rejects %s', (_label, check) => {
    expect(check()).toBe(false);
  });

  it('matches the documented formula', async () => {
    const { createHmac } = await import('node:crypto');
    expect(good).toBe(createHmac('sha256', secret).update('order_1|pay_1').digest('hex'));
  });
});

describe('webhook signature', () => {
  const secret = 'whsec';
  const body = Buffer.from('{"event":"payment.captured"}');
  const good = signWebhook(secret, body);

  it('accepts the exact raw body', () => {
    expect(verifyWebhookSignature(secret, body, good)).toBe(true);
  });

  it('rejects a body that differs by one byte, even if the JSON means the same', () => {
    expect(verifyWebhookSignature(secret, Buffer.from('{"event": "payment.captured"}'), good)).toBe(false);
  });

  it('rejects the wrong secret and garbage', () => {
    expect(verifyWebhookSignature('nope', body, good)).toBe(false);
    expect(verifyWebhookSignature(secret, body, 'zzz')).toBe(false);
  });
});
