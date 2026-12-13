import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { toast } from 'react-toastify';
import i18n from '../i18n';
import { apiClient, downloadFile, parseApiError } from '../lib/api';
import type { Booking, ServiceReason } from '../types';

// #68 — Bookings reports (admin): preview totals and Excel / PDF download.

type BookingStatus = Booking['status'];

/** detail: every booking + summary per service user. daily: day sheet for daily tasks. */
export type ReportLayout = 'detail' | 'daily';
export type ReportFormat = 'xlsx' | 'pdf';

/** Single values or lists (the bookings page filters are multi-select). */
export interface BookingReportFilters {
  date_from?: string;
  date_to?: string;
  status?: BookingStatus | BookingStatus[] | '';
  owner_id?: string | string[];
  prm_id?: string | string[];
  reason?: ServiceReason | '';
  payment_method?: 'single' | 'voucher' | '';
}

export interface BookingReportPreview {
  total: number;
  completed: number;
  open: number;
  cancelled: number;
  single_completed_cents: number;
  service_users: {
    prm_name: string;
    owner_name: string;
    total: number;
    completed: number;
    open: number;
    cancelled: number;
  }[];
}

function reportQuery(
  filters: BookingReportFilters,
  format: ReportFormat | 'json',
  layout: ReportLayout,
): string {
  const params = new URLSearchParams({ format, layout });
  Object.entries(filters).forEach(([key, value]) => {
    if (Array.isArray(value)) value.forEach((v) => v && params.append(key, v));
    else if (value) params.set(key, String(value));
  });
  return `/api/reports/bookings?${params}`;
}

export function useBookingReportPreview(
  filters: BookingReportFilters,
  layout: ReportLayout = 'detail',
  enabled = true,
) {
  return useQuery<BookingReportPreview>({
    queryKey: ['reports', 'bookings', layout, filters],
    queryFn: () => apiClient.get<BookingReportPreview>(reportQuery(filters, 'json', layout)),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useDownloadBookingReport() {
  return useMutation({
    mutationFn: ({
      filters,
      format,
      layout = 'detail',
    }: {
      filters: BookingReportFilters;
      format: ReportFormat;
      layout?: ReportLayout;
    }) =>
      downloadFile(
        reportQuery(filters, format, layout),
        `${layout === 'daily' ? 'hoja-servicios' : 'reservas'}.${format}`,
      ),
    onError: (error) => toast.error(parseApiError(error, i18n.t('admin.reports.downloadError'))),
  });
}
