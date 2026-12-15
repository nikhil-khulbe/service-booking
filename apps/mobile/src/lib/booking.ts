import type { BookingStatus } from '@fixo/shared';

export const STATUS_LABEL: Record<BookingStatus, string> = {
  PENDING_PAYMENT: 'Awaiting payment',
  CONFIRMED: 'Confirmed',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
  REFUNDED: 'Refunded',
  EXPIRED: 'Expired',
};

/** Can the customer still cancel? (The server decides for real; this only hides the button.) */
export const canCancel = (status: BookingStatus) => status === 'PENDING_PAYMENT' || status === 'CONFIRMED';

/** The provider may complete a paid booking once it has started. */
export const canComplete = (status: BookingStatus, startAt: string, now: Date) =>
  status === 'CONFIRMED' && new Date(startAt).getTime() <= now.getTime();

/** Upcoming first for bookings that are still live, newest-first history after. */
export function sortBookings<T extends { status: BookingStatus; startAt: string }>(items: T[]): { active: T[]; past: T[] } {
  const live: BookingStatus[] = ['PENDING_PAYMENT', 'CONFIRMED'];
  const active = items.filter((b) => live.includes(b.status)).sort((a, b) => a.startAt.localeCompare(b.startAt));
  const past = items.filter((b) => !live.includes(b.status)).sort((a, b) => b.startAt.localeCompare(a.startAt));
  return { active, past };
}
