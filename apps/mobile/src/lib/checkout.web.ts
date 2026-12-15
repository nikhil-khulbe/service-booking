import type { CheckoutOptions, CheckoutResult } from './checkout';

/** Razorpay's checkout is a native module, so the browser preview cannot take payments. */
export async function openCheckout(_o: CheckoutOptions): Promise<CheckoutResult> {
  throw { code: 0, description: 'Payments only work in the phone app, not in the browser preview.' };
}
