import { Router } from 'express';
import { z } from 'zod';
import type { VerifyPaymentResponse } from '@fixo/shared';
import type { Env } from '../../config/env';
import { Errors } from '../../lib/errors';
import { prisma } from '../../lib/prisma';
import { authenticate, requireRole } from '../../middleware/auth';
import { bookingInclude, toBookingDto } from '../bookings/bookings.dto';
import { verifyCheckoutSignature } from './signatures';

const verifySchema = z.object({
  razorpay_order_id: z.string().min(1).max(100),
  razorpay_payment_id: z.string().min(1).max(100),
  razorpay_signature: z.string().min(1).max(200),
});

export function createPaymentsRouter(env: Env): Router {
  const router = Router();

  /**
   * Called by the app right after Razorpay Checkout returns, so the screen can react quickly.
   * It checks the checkout signature and reports the booking's CURRENT status. It never
   * changes anything: only the signed webhook confirms a booking.
   */
  router.post('/payments/verify', authenticate(env), requireRole('CUSTOMER'), async (req, res) => {
    const body = verifySchema.parse(req.body);
    const payment = await prisma.payment.findUnique({
      where: { razorpayOrderId: body.razorpay_order_id },
      include: { booking: { include: bookingInclude } },
    });
    // Another customer's order looks the same as an unknown one.
    if (!payment || payment.booking.customerId !== req.auth!.userId) {
      throw Errors.notFound('Order not found');
    }
    if (!env.RAZORPAY_KEY_SECRET) throw Errors.paymentProvider('Razorpay keys are not configured');

    const ok = verifyCheckoutSignature(
      env.RAZORPAY_KEY_SECRET,
      body.razorpay_order_id,
      body.razorpay_payment_id,
      body.razorpay_signature,
    );
    if (!ok) throw Errors.invalidSignature();

    const response: VerifyPaymentResponse = { verified: true, booking: toBookingDto(payment.booking) };
    res.json(response);
  });

  return router;
}
