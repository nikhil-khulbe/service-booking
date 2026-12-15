import type { Env } from '../config/env';
import { AppError } from './errors';

/** Everything the app needs from Razorpay. Tests inject a fake; production uses the REST API. */
export interface PaymentGateway {
  createOrder(input: { amountPaise: number; receipt: string }): Promise<{ id: string }>;
  /**
   * Refunds a captured payment. With no amount, Razorpay refunds everything that was captured,
   * which is what we want even when the customer paid a different amount than the order.
   * Returns the Razorpay refund id.
   */
  refundPayment(input: { paymentId: string; amountPaise?: number; receipt?: string }): Promise<{ id: string }>;
  /** Payments attempted against an order; used by the reconciliation script. */
  fetchOrderPayments(orderId: string): Promise<GatewayPayment[]>;
}

export interface GatewayPayment {
  id: string;
  status: 'created' | 'authorized' | 'captured' | 'refunded' | 'failed';
  amountPaise: number;
}

const API = 'https://api.razorpay.com/v1';
const TIMEOUT_MS = 10_000;

export function createRazorpayGateway(env: Pick<Env, 'RAZORPAY_KEY_ID' | 'RAZORPAY_KEY_SECRET'>): PaymentGateway {
  const { RAZORPAY_KEY_ID: keyId, RAZORPAY_KEY_SECRET: keySecret } = env;

  async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    if (!keyId || !keySecret) {
      throw new AppError(503, 'PAYMENT_PROVIDER_ERROR', 'Razorpay keys are not configured');
    }
    const res = await fetch(`${API}${path}`, {
      method,
      headers: {
        authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`,
        'content-type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      // The response text can help debugging; the credentials are never in it.
      throw new Error(`Razorpay ${method} ${path} failed: ${res.status} ${(await res.text()).slice(0, 300)}`);
    }
    return (await res.json()) as T;
  }

  return {
    async createOrder({ amountPaise, receipt }) {
      const order = await call<{ id: string }>('POST', '/orders', {
        amount: amountPaise,
        currency: 'INR',
        receipt,
      });
      return { id: order.id };
    },

    async refundPayment({ paymentId, amountPaise, receipt }) {
      const refund = await call<{ id: string }>('POST', `/payments/${encodeURIComponent(paymentId)}/refund`, {
        ...(amountPaise === undefined ? {} : { amount: amountPaise }),
        speed: 'normal',
        ...(receipt ? { receipt } : {}),
      });
      return { id: refund.id };
    },

    async fetchOrderPayments(orderId) {
      const res = await call<{ items: { id: string; status: GatewayPayment['status']; amount: number }[] }>(
        'GET',
        `/orders/${encodeURIComponent(orderId)}/payments`,
      );
      return res.items.map((p) => ({ id: p.id, status: p.status, amountPaise: p.amount }));
    },
  };
}
