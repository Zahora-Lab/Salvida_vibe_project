import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'react-toastify';
import i18n from '../i18n';
import { ApiError, apiClient, parseApiError } from '../lib/api';
import type { Booking, Voucher, VoucherBalance, VoucherMovement } from '../types';
import { BOOKINGS_KEY } from './useBookings';

// #71 — vouchers (bonos) assigned to responsible users.

export const VOUCHERS_KEY = ['vouchers'] as const;

/** Omit ownerId to get your own vouchers; admins can pass any owner. */
function ownerQuery(ownerId?: string) {
  return ownerId ? `?owner_id=${encodeURIComponent(ownerId)}` : '';
}

export function useVouchers(ownerId?: string, enabled = true) {
  return useQuery<Voucher[]>({
    queryKey: [...VOUCHERS_KEY, 'list', ownerId ?? 'me'],
    queryFn: () => apiClient.get<Voucher[]>(`/api/vouchers${ownerQuery(ownerId)}`),
    enabled,
  });
}

export function useVoucherBalance(ownerId?: string, enabled = true) {
  return useQuery<VoucherBalance>({
    queryKey: [...VOUCHERS_KEY, 'balance', ownerId ?? 'me'],
    queryFn: () => apiClient.get<VoucherBalance>(`/api/vouchers/balance${ownerQuery(ownerId)}`),
    enabled,
  });
}

export function useVoucherMovements(voucherId: string | null) {
  return useQuery<VoucherMovement[]>({
    queryKey: [...VOUCHERS_KEY, 'movements', voucherId],
    queryFn: () => apiClient.get<VoucherMovement[]>(`/api/vouchers/${voucherId}/movements`),
    enabled: Boolean(voucherId),
  });
}

/** Spanish message for the 4xx answers of the voucher endpoints. */
export function voucherErrorMessage(error: unknown, fallbackKey: string): string {
  if (error instanceof ApiError) {
    const detail = parseApiError(error, '');
    if (detail.includes('already has an active voucher')) return i18n.t('vouchers.errors.alreadyActive');
    if (detail.includes('No voucher services left')) return i18n.t('vouchers.errors.noBalance');
    if (detail.includes('Voucher type is not available')) return i18n.t('vouchers.errors.typeUnavailable');
    if (detail.includes('already returned')) return i18n.t('vouchers.errors.alreadyRefunded');
    if (detail.includes('must be cancelled first')) return i18n.t('vouchers.errors.notCancelled');
  }
  return i18n.t(fallbackKey);
}

export function useAssignVoucher() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { owner_id: string; voucher_type_id: string; notes?: string | null }) =>
      apiClient.post<Voucher>('/api/vouchers', body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: VOUCHERS_KEY });
      toast.success(i18n.t('vouchers.toast.assigned'));
    },
    onError: (error) => toast.error(voucherErrorMessage(error, 'vouchers.toast.assignError')),
  });
}

export function useCancelVoucher() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, note }: { id: string; note?: string | null }) =>
      apiClient.post<Voucher>(`/api/vouchers/${id}/cancel`, { note }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: VOUCHERS_KEY });
      toast.success(i18n.t('vouchers.toast.cancelled'));
    },
    onError: (error) => toast.error(voucherErrorMessage(error, 'vouchers.toast.cancelError')),
  });
}

/** Admin confirms that a cancelled voucher-paid booking gets its service back. */
export function useRefundBookingVoucher() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ bookingId, note }: { bookingId: string; note?: string | null }) =>
      apiClient.post<Booking>(`/api/bookings/${bookingId}/voucher-refund`, { note }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: BOOKINGS_KEY });
      qc.invalidateQueries({ queryKey: VOUCHERS_KEY });
      toast.success(i18n.t('vouchers.toast.refunded'));
    },
    onError: (error) => toast.error(voucherErrorMessage(error, 'vouchers.toast.refundError')),
  });
}
