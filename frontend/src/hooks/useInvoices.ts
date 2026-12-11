import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'react-toastify';
import i18n from '../i18n';
import { ApiError, apiClient, downloadFile, parseApiError } from '../lib/api';
import type {
  BillingProfile,
  BillingSettings,
  Invoice,
  InvoiceKind,
  InvoicePage,
  InvoiceStatus,
  PendingInvoice,
} from '../types';

// #70 — Invoices (facturas) and billing data.

export const INVOICES_KEY = ['invoices'] as const;
export const BILLING_KEY = ['billing'] as const;

export interface InvoiceFilters {
  q?: string;
  kind?: InvoiceKind | '';
  status?: InvoiceStatus | '';
  owner_id?: string;
  date_from?: string;
  date_to?: string;
  limit?: number;
  offset?: number;
}

function toQuery(filters: InvoiceFilters): string {
  const params = new URLSearchParams();
  Object.entries(filters).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
  });
  const query = params.toString();
  return query ? `?${query}` : '';
}

/** Turns the API error codes into a readable message. */
function invoiceErrorMessage(error: unknown, fallbackKey: string): string {
  const detail = parseApiError(error, '');
  const codes: Record<string, string> = {
    INVOICE_NOT_ISSUED: 'invoices.errors.notIssued',
    BOOKING_NOT_COMPLETED: 'invoices.errors.notCompleted',
    BOOKING_PAID_WITH_VOUCHER: 'invoices.errors.paidWithVoucher',
    BOOKING_NO_PRICE: 'invoices.errors.noPrice',
    'No invoice for this booking yet': 'invoices.errors.noInvoiceYet',
  };
  const match = Object.entries(codes).find(([code]) => detail.includes(code));
  if (match) return i18n.t(match[1]);
  if (error instanceof ApiError && error.status === 404) return i18n.t('invoices.errors.notFound');
  return detail || i18n.t(fallbackKey);
}

function invalidateAll(qc: ReturnType<typeof useQueryClient>) {
  qc.invalidateQueries({ queryKey: INVOICES_KEY });
  qc.invalidateQueries({ queryKey: ['bookings'] });
}

// ---- Queries ----

export function useInvoices(filters: InvoiceFilters, enabled = true) {
  return useQuery<InvoicePage>({
    queryKey: [...INVOICES_KEY, 'search', filters],
    queryFn: () => apiClient.get<InvoicePage>(`/api/invoices${toQuery(filters)}`),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function usePendingInvoices(enabled = true) {
  return useQuery<PendingInvoice[]>({
    queryKey: [...INVOICES_KEY, 'pending'],
    queryFn: () => apiClient.get<PendingInvoice[]>('/api/invoices/pending'),
    enabled,
  });
}

export function useInvoice(id: string | null | undefined) {
  return useQuery<Invoice>({
    queryKey: [...INVOICES_KEY, 'detail', id],
    queryFn: () => apiClient.get<Invoice>(`/api/invoices/${id}`),
    enabled: Boolean(id),
  });
}

// ---- Downloads (any user can download their own invoices) ----

export function useDownloadInvoice() {
  return useMutation({
    mutationFn: (invoice: { id: string; invoice_number?: string | null }) =>
      downloadFile(
        `/api/invoices/${invoice.id}/pdf`,
        `factura-${invoice.invoice_number ?? invoice.id}.pdf`,
      ),
    onError: (error) => toast.error(invoiceErrorMessage(error, 'invoices.errors.download')),
  });
}

/** Valid invoice of a single-payment booking. */
export function useDownloadBookingInvoice() {
  return useMutation({
    mutationFn: (bookingId: string) =>
      downloadFile(`/api/bookings/${bookingId}/invoice`, `factura-${bookingId}.pdf`),
    onError: (error) => toast.error(invoiceErrorMessage(error, 'invoices.errors.download')),
  });
}

// ---- Admin mutations ----

export function useIssueInvoice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { booking_id: string } | { voucher_id: string }) =>
      apiClient.post<Invoice>('/api/invoices', body),
    onSuccess: (invoice) => {
      invalidateAll(qc);
      toast.success(i18n.t('invoices.toast.issued', { number: invoice.invoice_number }));
    },
    onError: (error) => toast.error(invoiceErrorMessage(error, 'invoices.errors.issue')),
  });
}

export interface InvoiceRectifyInput {
  id: string;
  reason: string;
  recipient_name?: string;
  recipient_tax_id?: string;
  recipient_address?: string;
  recipient_email?: string;
  concept?: string;
  detail?: string;
  total_cents?: number;
}

export function useRectifyInvoice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: InvoiceRectifyInput) =>
      apiClient.post<Invoice>(`/api/invoices/${id}/rectify`, body),
    onSuccess: (invoice) => {
      invalidateAll(qc);
      toast.success(i18n.t('invoices.toast.rectified', { number: invoice.invoice_number }));
    },
    onError: (error) => toast.error(invoiceErrorMessage(error, 'invoices.errors.rectify')),
  });
}

export function useCancelInvoice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      apiClient.post<Invoice>(`/api/invoices/${id}/cancel`, { reason }),
    onSuccess: (invoice) => {
      invalidateAll(qc);
      toast.success(i18n.t('invoices.toast.cancelled', { number: invoice.invoice_number }));
    },
    onError: (error) => toast.error(invoiceErrorMessage(error, 'invoices.errors.cancel')),
  });
}

// ---- Billing data (admin) ----

export function useBillingSettings(enabled = true) {
  return useQuery<BillingSettings>({
    queryKey: [...BILLING_KEY, 'settings'],
    queryFn: () => apiClient.get<BillingSettings>('/api/billing/settings'),
    enabled,
  });
}

export function useUpdateBillingSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: BillingSettings) =>
      apiClient.put<BillingSettings>('/api/billing/settings', body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [...BILLING_KEY, 'settings'] });
      toast.success(i18n.t('admin.issuer.saved'));
    },
    onError: (error) => toast.error(parseApiError(error, i18n.t('admin.issuer.saveError'))),
  });
}

export function useBillingProfile(ownerId: string) {
  return useQuery<BillingProfile>({
    queryKey: [...BILLING_KEY, 'profile', ownerId],
    queryFn: () => apiClient.get<BillingProfile>(`/api/billing/profiles/${ownerId}`),
    enabled: Boolean(ownerId),
  });
}

export type BillingProfileInput = Omit<BillingProfile, 'owner_id' | 'saved'>;

export function useUpdateBillingProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ ownerId, ...body }: BillingProfileInput & { ownerId: string }) =>
      apiClient.put<BillingProfile>(`/api/billing/profiles/${ownerId}`, body),
    onSuccess: (_data, variables) => {
      qc.invalidateQueries({ queryKey: [...BILLING_KEY, 'profile', variables.ownerId] });
      toast.success(i18n.t('admin.clients.saved'));
    },
    onError: (error) => toast.error(parseApiError(error, i18n.t('admin.clients.saveError'))),
  });
}
