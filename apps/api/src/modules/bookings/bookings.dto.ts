import type { BookingDto } from '@fixo/shared';
import type { Prisma } from '../../generated/prisma/client';
import { prisma } from '../../lib/prisma';

/** What a booking response needs from other tables, so the app never shows a bare id. */
export const bookingInclude = {
  service: { select: { name: true } },
  customer: { select: { name: true } },
  provider: { select: { user: { select: { name: true } } } },
  review: { select: { id: true } },
} satisfies Prisma.BookingInclude;

export type BookingRow = Prisma.BookingGetPayload<{ include: typeof bookingInclude }>;

export function toBookingDto(b: BookingRow): BookingDto {
  return {
    id: b.id,
    customerId: b.customerId,
    providerId: b.providerId,
    serviceId: b.serviceId,
    serviceName: b.service.name,
    customerName: b.customer.name,
    providerName: b.provider.user.name,
    startAt: b.startAt.toISOString(),
    endAt: b.endAt.toISOString(),
    status: b.status,
    amountPaise: b.amountPaise,
    address: b.address,
    expiresAt: b.expiresAt?.toISOString() ?? null,
    reviewed: b.review !== null,
    createdAt: b.createdAt.toISOString(),
  };
}

/** Reads a booking fresh (after a change) in the shape every response uses. */
export async function loadBookingDto(id: string): Promise<BookingDto> {
  return toBookingDto(await prisma.booking.findUniqueOrThrow({ where: { id }, include: bookingInclude }));
}
