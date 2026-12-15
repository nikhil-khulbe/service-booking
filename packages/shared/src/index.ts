export const ERROR_CODES = [
  'VALIDATION_ERROR',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'SLOT_TAKEN',
  'SLOT_UNAVAILABLE',
  'ILLEGAL_TRANSITION',
  'INVALID_SIGNATURE',
  'IDEMPOTENCY_CONFLICT',
  'RATE_LIMITED',
  'EMAIL_TAKEN',
  'PAYMENT_PROVIDER_ERROR',
  'REVIEW_NOT_ALLOWED',
  'INTERNAL_ERROR',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export const BOOKING_STATUSES = [
  'PENDING_PAYMENT',
  'CONFIRMED',
  'COMPLETED',
  'CANCELLED',
  'REFUNDED',
  'EXPIRED',
] as const;

export type BookingStatus = (typeof BOOKING_STATUSES)[number];

import type { Role } from './roles';

export * from './roles';
export * from './schemas/auth';
export * from './schemas/refresh';
export * from './schemas/booking';
export * from './schemas/provider';
export * from './schemas/review';
export * from './schemas/push';

export interface UserDto {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  role: Role;
}

export interface AuthResponse {
  user: UserDto;
  accessToken: string;
  /** Opaque; send to POST /auth/refresh. Replaced on every use. */
  refreshToken: string;
}

export interface ServiceDto {
  id: string;
  name: string;
  category: string;
  durationMin: number;
  basePricePaise: number;
}

export interface ProviderListItemDto {
  id: string;
  name: string;
  bio: string;
  city: string;
  ratingAvg: number;
  ratingCount: number;
  /** What this provider charges for the service, in paise. */
  pricePaise: number;
}

export interface SlotsResponse {
  /** The local date asked for, `YYYY-MM-DD`. */
  date: string;
  tz: string;
  serviceId: string;
  durationMin: number;
  /** Free start times as UTC ISO strings, ascending. */
  slots: string[];
}

export interface BookingDto {
  id: string;
  customerId: string;
  providerId: string;
  serviceId: string;
  serviceName: string;
  customerName: string;
  providerName: string;
  startAt: string;
  endAt: string;
  status: BookingStatus;
  amountPaise: number;
  address: string;
  /** When an unpaid hold lapses; null once the booking is no longer pending. */
  expiresAt: string | null;
  /** True once the customer has left a review. */
  reviewed: boolean;
  createdAt: string;
}

export interface PaymentDto {
  /** Pass to Razorpay Checkout as `order_id`. */
  orderId: string;
  amountPaise: number;
  currency: 'INR';
}

/** Response of POST /bookings. `payment` is null if the booking is no longer awaiting payment. */
export interface CancelBookingResponse {
  booking: BookingDto;
  /** True while a refund is owed but Razorpay has not confirmed it yet. */
  refundPending: boolean;
}

export interface CreateBookingResponse {
  booking: BookingDto;
  payment: PaymentDto | null;
}

export interface VerifyPaymentResponse {
  verified: true;
  /** The booking as it is NOW. It only becomes CONFIRMED once the webhook arrives. */
  booking: BookingDto;
}

export interface AvailabilityRuleDto {
  /** 0 = Sunday .. 6 = Saturday, in Asia/Kolkata. */
  weekday: number;
  /** Minutes since local midnight, 0..1440. */
  startMinute: number;
  endMinute: number;
}

export interface AvailabilityResponse {
  rules: AvailabilityRuleDto[];
}

export interface ReviewDto {
  id: string;
  bookingId: string;
  rating: number;
  comment: string;
  createdAt: string;
}

export interface ApiErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    details?: unknown;
  };
}
