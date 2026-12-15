import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AvailabilityResponse,
  AvailabilityRuleDto,
  BookingDto,
  CancelBookingResponse,
  CreateBookingInput,
  CreateBookingResponse,
  ProviderListItemDto,
  ServiceDto,
  SlotsResponse,
  VerifyPaymentResponse,
} from '@fixo/shared';
import { api } from './client';

export const useServices = () =>
  useQuery({
    queryKey: ['services'],
    queryFn: async () => (await api.request<{ services: ServiceDto[] }>('/services', { auth: false })).services,
  });

export const useServiceProviders = (serviceId: string) =>
  useQuery({
    queryKey: ['service-providers', serviceId],
    queryFn: () =>
      api.request<{ service: ServiceDto; providers: ProviderListItemDto[] }>(`/services/${serviceId}/providers`, { auth: false }),
  });

export const useSlots = (providerId: string, serviceId: string, date: string) =>
  useQuery({
    queryKey: ['slots', providerId, serviceId, date],
    queryFn: () =>
      api.request<SlotsResponse>(`/providers/${providerId}/slots`, { auth: false, query: { serviceId, date } }),
    // A slot someone else just took should not stay on screen for long.
    staleTime: 15_000,
  });

export const useBookings = () =>
  useQuery({
    queryKey: ['bookings'],
    queryFn: async () => (await api.request<{ bookings: BookingDto[] }>('/bookings')).bookings,
  });

export const useBooking = (id: string, refetchMs?: number | false) =>
  useQuery({
    queryKey: ['booking', id],
    queryFn: async () => (await api.request<{ booking: BookingDto }>(`/bookings/${id}`)).booking,
    refetchInterval: refetchMs ?? false,
    // An empty id would request GET /bookings/ (the list) and come back without a `booking`.
    enabled: id !== '',
  });

export function useCreateBooking() {
  return useMutation({
    mutationFn: (v: { input: CreateBookingInput; idempotencyKey: string }) =>
      api.request<CreateBookingResponse>('/bookings', {
        method: 'POST',
        body: v.input,
        headers: { 'Idempotency-Key': v.idempotencyKey },
      }),
  });
}

export function useVerifyPayment() {
  return useMutation({
    mutationFn: (body: { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string }) =>
      api.request<VerifyPaymentResponse>('/payments/verify', { method: 'POST', body }),
  });
}

function useBookingAction<T>(path: (id: string) => string, body?: (v: never) => unknown) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string } & Record<string, unknown>) =>
      api.request<T>(path(v.id), { method: 'POST', body: body ? body(v as never) : undefined }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['bookings'] });
      void qc.invalidateQueries({ queryKey: ['booking'] });
    },
  });
}

export const useCancelBooking = () => useBookingAction<CancelBookingResponse>((id) => `/bookings/${id}/cancel`);
export const useCompleteBooking = () => useBookingAction<{ booking: BookingDto }>((id) => `/bookings/${id}/complete`);
export const useReviewBooking = () =>
  useBookingAction<unknown>(
    (id) => `/bookings/${id}/review`,
    (v: { rating: number; comment: string }) => ({ rating: v.rating, comment: v.comment }),
  );

export const useAvailability = () =>
  useQuery({
    queryKey: ['availability'],
    queryFn: () => api.request<AvailabilityResponse>('/provider/availability'),
  });

export function useSaveAvailability() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (rules: AvailabilityRuleDto[]) =>
      api.request<AvailabilityResponse>('/provider/availability', { method: 'PUT', body: { rules } }),
    onSuccess: (data) => qc.setQueryData(['availability'], data),
  });
}
