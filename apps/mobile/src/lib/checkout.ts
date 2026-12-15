import RazorpayCheckout from 'react-native-razorpay';

export interface CheckoutOptions {
  key: string;
  orderId: string;
  amountPaise: number;
  currency: string;
  name: string;
  description: string;
  prefill: { name?: string; email?: string; contact?: string };
  color: string;
}

export interface CheckoutResult {
  razorpay_payment_id: string;
  razorpay_order_id?: string;
  razorpay_signature?: string;
}

/** Opens Razorpay's native checkout. Rejects with `{ code, description }` if the customer backs out or the payment fails. */
export async function openCheckout(o: CheckoutOptions): Promise<CheckoutResult> {
  return RazorpayCheckout.open({
    key: o.key,
    order_id: o.orderId,
    amount: o.amountPaise,
    currency: o.currency,
    name: o.name,
    description: o.description,
    prefill: o.prefill,
    theme: { color: o.color },
  });
}
