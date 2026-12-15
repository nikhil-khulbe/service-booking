import type { ErrorCode } from '@fixo/shared';

export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: ErrorCode,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const Errors = {
  validation: (details?: unknown) =>
    new AppError(400, 'VALIDATION_ERROR', 'Invalid request', details),
  unauthorized: (message = 'Authentication required') =>
    new AppError(401, 'UNAUTHORIZED', message),
  forbidden: (message = 'Not allowed') => new AppError(403, 'FORBIDDEN', message),
  notFound: (message = 'Not found') => new AppError(404, 'NOT_FOUND', message),
  emailTaken: () => new AppError(409, 'EMAIL_TAKEN', 'That email is already registered'),
  paymentProvider: (message = 'The payment provider is unavailable, please try again') =>
    new AppError(502, 'PAYMENT_PROVIDER_ERROR', message),
  rateLimited: () => new AppError(429, 'RATE_LIMITED', 'Too many attempts, please try again later'),
  reviewNotAllowed: (reason: 'NOT_COMPLETED' | 'ALREADY_REVIEWED') =>
    new AppError(
      409,
      'REVIEW_NOT_ALLOWED',
      reason === 'ALREADY_REVIEWED' ? 'This booking was already reviewed' : 'Only completed bookings can be reviewed',
      { reason },
    ),
  invalidSignature: () => new AppError(400, 'INVALID_SIGNATURE', 'Invalid signature'),
  slotUnavailable: () =>
    new AppError(409, 'SLOT_UNAVAILABLE', 'That time is outside the provider\'s availability'),
  idempotencyConflict: () =>
    new AppError(409, 'IDEMPOTENCY_CONFLICT', 'This Idempotency-Key was already used for a different request'),
  slotTaken: () => new AppError(409, 'SLOT_TAKEN', 'That slot was just taken'),
  illegalTransition: (from: string, to: string) =>
    new AppError(409, 'ILLEGAL_TRANSITION', `Cannot move booking from ${from} to ${to}`),
};
