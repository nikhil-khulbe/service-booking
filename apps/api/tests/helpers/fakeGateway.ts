import { randomUUID } from 'node:crypto';
import type { GatewayPayment, PaymentGateway } from '../../src/lib/razorpay';

/** In-memory stand-in for Razorpay. Records calls and can be told to fail. */
export function fakeGateway() {
  const gw = {
    orders: [] as { id: string; amountPaise: number; receipt: string }[],
    refunds: [] as { id: string; paymentId: string; amountPaise: number | undefined; receipt: string | undefined }[],
    paymentsByOrder: {} as Record<string, GatewayPayment[]>,
    failCreateOrder: false,
    failRefund: false,
  } satisfies Record<string, unknown>;

  const gateway: PaymentGateway = {
    async createOrder({ amountPaise, receipt }) {
      if (gw.failCreateOrder) throw new Error('Razorpay is down');
      const order = { id: `order_${randomUUID().slice(0, 14)}`, amountPaise, receipt };
      gw.orders.push(order);
      return { id: order.id };
    },
    async refundPayment({ paymentId, amountPaise, receipt }) {
      if (gw.failRefund) throw new Error('Razorpay refund failed');
      const refund = { id: `rfnd_${randomUUID().slice(0, 14)}`, paymentId, amountPaise, receipt };
      gw.refunds.push(refund);
      return { id: refund.id };
    },
    async fetchOrderPayments(orderId) {
      return gw.paymentsByOrder[orderId] ?? [];
    },
  };
  return Object.assign(gw, { gateway });
}
