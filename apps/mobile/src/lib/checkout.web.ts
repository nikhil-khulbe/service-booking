import type { CheckoutOptions, CheckoutResult } from './checkout';

/**
 * Browser version of the checkout: Razorpay's hosted checkout.js (works with test keys).
 * Same contract as the native one: resolves with the payment ids, rejects with `{ code, description }`
 * when the customer closes the window or the payment fails. The webhook, not this result, confirms the booking.
 */
const SCRIPT_URL = 'https://checkout.razorpay.com/v1/checkout.js';

interface RazorpayInstance {
  open(): void;
  on(event: 'payment.failed', handler: (res: { error?: { description?: string; code?: string } }) => void): void;
}
type RazorpayCtor = new (options: Record<string, unknown>) => RazorpayInstance;

let loading: Promise<RazorpayCtor> | null = null;

function loadScript(): Promise<RazorpayCtor> {
  const existing = (globalThis as { Razorpay?: RazorpayCtor }).Razorpay;
  if (existing) return Promise.resolve(existing);
  if (loading) return loading;
  loading = new Promise<RazorpayCtor>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = () => {
      const ctor = (globalThis as { Razorpay?: RazorpayCtor }).Razorpay;
      if (ctor) resolve(ctor);
      else reject({ code: 0, description: 'Razorpay checkout did not load.' });
    };
    script.onerror = () => {
      loading = null; // let the next attempt try again
      reject({ code: 0, description: 'Could not load Razorpay checkout. Check your connection and try again.' });
    };
    document.head.appendChild(script);
  });
  return loading;
}

export async function openCheckout(o: CheckoutOptions): Promise<CheckoutResult> {
  const Razorpay = await loadScript();
  return new Promise<CheckoutResult>((resolve, reject) => {
    const rzp = new Razorpay({
      key: o.key,
      order_id: o.orderId,
      amount: o.amountPaise,
      currency: o.currency,
      name: o.name,
      description: o.description,
      prefill: o.prefill,
      theme: { color: o.color },
      handler: (res: CheckoutResult) => resolve(res),
      modal: { ondismiss: () => reject({ code: 2, description: 'Payment was cancelled.' }) },
    });
    rzp.on('payment.failed', (res) =>
      reject({ code: 1, description: res.error?.description ?? 'Payment failed.' }),
    );
    rzp.open();
  });
}
