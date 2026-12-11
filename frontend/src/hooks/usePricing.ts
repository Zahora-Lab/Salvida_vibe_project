import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'react-toastify';
import i18n from '../i18n';
import { ApiError, apiClient, parseApiError } from '../lib/api';
import type { Pricing, UnitPrice, VoucherType } from '../types';

export const PRICING_KEY = ['pricing'] as const;

export function usePricing() {
  return useQuery<Pricing>({
    queryKey: PRICING_KEY,
    queryFn: () => apiClient.get<Pricing>('/api/pricing'),
  });
}

export function useUpdateUnitPrice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (amount_cents: number) =>
      apiClient.put<UnitPrice>('/api/pricing/unit-price', { amount_cents }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: PRICING_KEY });
      toast.success(i18n.t('pricing.toast.unitPriceSaved'));
    },
    onError: (error) => toast.error(parseApiError(error, i18n.t('pricing.toast.unitPriceError'))),
  });
}

export type VoucherTypeInput = Pick<
  VoucherType,
  'name' | 'services_count' | 'price_cents' | 'is_active' | 'sort_order'
>;

export function useCreateVoucherType() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: VoucherTypeInput) =>
      apiClient.post<VoucherType>('/api/pricing/voucher-types', body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: PRICING_KEY });
      toast.success(i18n.t('pricing.toast.voucherCreated'));
    },
    onError: (error) => toast.error(parseApiError(error, i18n.t('pricing.toast.voucherError'))),
  });
}

export function useUpdateVoucherType() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: Partial<VoucherTypeInput> & { id: string }) =>
      apiClient.put<VoucherType>(`/api/pricing/voucher-types/${id}`, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: PRICING_KEY });
      toast.success(i18n.t('pricing.toast.voucherSaved'));
    },
    onError: (error) => toast.error(parseApiError(error, i18n.t('pricing.toast.voucherError'))),
  });
}

export function useDeleteVoucherType() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.delete<void>(`/api/pricing/voucher-types/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: PRICING_KEY });
      toast.success(i18n.t('pricing.toast.voucherDeleted'));
    },
    onError: (error) => {
      // 409: the voucher type is already assigned to someone (#71) — it can only be deactivated.
      if (error instanceof ApiError && error.status === 409) {
        toast.error(i18n.t('pricing.toast.voucherInUse'));
        return;
      }
      toast.error(parseApiError(error, i18n.t('pricing.toast.voucherDeleteError')));
    },
  });
}
