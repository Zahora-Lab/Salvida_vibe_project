import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FileSpreadsheet, FileText, BarChart3 } from 'lucide-react';
import UserSelector from '../../components/features/user/user-selector/UserSelector';
import { Button } from '../../components/ui/button';
import { Select } from '../../components/ui/select';
import { FormField } from '../../components/ui/form-field';
import { DateInput } from '../../components/ui/date-input';
import { Skeleton } from '../../components/ui/skeleton';
import { EmptyState } from '../../components/ui/empty-state';
import { usePrms } from '../../hooks/usePrms';
import {
  useBookingReportPreview,
  useDownloadBookingReport,
  type BookingReportFilters,
  type ReportLayout,
} from '../../hooks/useReports';
import { formatPrice } from '../../lib/price';
import type { Booking, ServiceReason } from '../../types';

const STATUSES: Booking['status'][] = ['Pending', 'SignPending', 'Approved', 'Completed', 'Cancelled'];
const REASONS: ServiceReason[] = [
  'medical_appointment',
  'physiotherapy',
  'dialysis',
  'hospital_admission',
  'administrative',
  'other',
];

/** First and last day of the current month, as YYYY-MM-DD. */
function currentMonth(): { from: string; to: string } {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const last = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const ym = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
  return { from: `${ym}-01`, to: `${ym}-${pad(last)}` };
}

/** Debounced copy of a value, so the preview isn't refetched on every change. */
function useDebounced<T>(value: T, ms = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return debounced;
}

/**
 * #68 — Bookings report: filters, a preview of the totals per service user,
 * and download as Excel (detail + summary sheet) or PDF.
 */
export default function AdminReports() {
  const { t } = useTranslation();
  const month = currentMonth();
  const [filters, setFilters] = useState<BookingReportFilters>({
    date_from: month.from,
    date_to: month.to,
    status: '',
    owner_id: '',
    prm_id: '',
    reason: '',
    payment_method: '',
  });
  const [layout, setLayout] = useState<ReportLayout>('detail');
  const set = <K extends keyof BookingReportFilters>(key: K, value: BookingReportFilters[K]) =>
    setFilters((prev) => ({ ...prev, [key]: value }));

  const invalidRange = Boolean(filters.date_from && filters.date_to && filters.date_from > filters.date_to);
  const debounced = useDebounced(filters);
  const { data: preview, isLoading, isFetching } = useBookingReportPreview(debounced, layout, !invalidRange);
  const { data: prms = [] } = usePrms(undefined, typeof filters.owner_id === 'string' && filters.owner_id ? filters.owner_id : undefined);
  const download = useDownloadBookingReport();
  const downloading = download.isPending ? download.variables?.format : null;

  return (
    <section className="admin__section" aria-labelledby="admin-reports-title">
      <h2 id="admin-reports-title" className="admin__section-title">
        <BarChart3 size={20} />
        {t('admin.reports.title')}
      </h2>
      <p className="admin__desc">{t('admin.reports.description')}</p>

      <div className="admin__filters admin__filters--reports-people">
        <FormField label={t('reports.layout')} htmlFor="report-layout">
          {(control) => (
            <Select {...control} value={layout} onChange={(e) => setLayout(e.target.value as ReportLayout)}>
              <option value="detail">{t('reports.layouts.detail')}</option>
              <option value="daily">{t('reports.layouts.daily')}</option>
            </Select>
          )}
        </FormField>
        <p className="admin__meta admin__layout-hint">{t(`reports.layoutHints.${layout}`)}</p>
      </div>

      <div className="admin__filters admin__filters--reports">
        <FormField label={t('admin.invoices.from')} htmlFor="report-from">
          <DateInput id="report-from" value={filters.date_from ?? ''} onChange={(v) => set('date_from', v)} />
        </FormField>
        <FormField
          label={t('admin.invoices.to')}
          htmlFor="report-to"
          error={invalidRange ? t('admin.reports.invalidRange') : undefined}
        >
          <DateInput
            id="report-to"
            value={filters.date_to ?? ''}
            min={filters.date_from || undefined}
            onChange={(v) => set('date_to', v)}
          />
        </FormField>
        <FormField label={t('admin.invoices.status')} htmlFor="report-status">
          {(control) => (
            <Select
              {...control}
              value={typeof filters.status === 'string' ? filters.status : ''}
              onChange={(e) => set('status', e.target.value as BookingReportFilters['status'])}
            >
              <option value="">{t('admin.invoices.all')}</option>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`bookingStatuses.${s}`)}
                </option>
              ))}
            </Select>
          )}
        </FormField>
        <FormField label={t('booking.serviceReason')} htmlFor="report-reason">
          {(control) => (
            <Select
              {...control}
              value={filters.reason}
              onChange={(e) => set('reason', e.target.value as BookingReportFilters['reason'])}
            >
              <option value="">{t('admin.invoices.all')}</option>
              {REASONS.map((r) => (
                <option key={r} value={r}>
                  {t(`booking.reasons.${r}`)}
                </option>
              ))}
            </Select>
          )}
        </FormField>
        <FormField label={t('bookingDetail.paymentMethod')} htmlFor="report-payment">
          {(control) => (
            <Select
              {...control}
              value={filters.payment_method}
              onChange={(e) =>
                set('payment_method', e.target.value as BookingReportFilters['payment_method'])
              }
            >
              <option value="">{t('admin.invoices.all')}</option>
              <option value="single">{t('bookingDetail.methodSingle')}</option>
              <option value="voucher">{t('bookingDetail.methodVoucher')}</option>
            </Select>
          )}
        </FormField>
      </div>

      <div className="admin__filters admin__filters--reports-people">
        <UserSelector
          labelVariant="default"
          value={typeof filters.owner_id === 'string' ? filters.owner_id : ''}
          onChange={(id) => setFilters((prev) => ({ ...prev, owner_id: id, prm_id: '' }))}
          onClear={() => setFilters((prev) => ({ ...prev, owner_id: '', prm_id: '' }))}
          label={t('admin.reports.owner')}
        />
        <FormField label={t('admin.reports.serviceUser')} htmlFor="report-prm">
          {(control) => (
            <Select {...control} value={typeof filters.prm_id === 'string' ? filters.prm_id : ''} onChange={(e) => set('prm_id', e.target.value)}>
              <option value="">{t('admin.invoices.all')}</option>
              {prms.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          )}
        </FormField>
      </div>

      <div className="admin__report-actions">
        <Button
          icon={<FileSpreadsheet size={16} />}
          loading={downloading === 'xlsx'}
          disabled={invalidRange || (download.isPending && downloading !== 'xlsx')}
          onClick={() => download.mutate({ filters, format: 'xlsx', layout })}
        >
          {t('admin.reports.downloadExcel')}
        </Button>
        <Button
          variant="outline"
          icon={<FileText size={16} />}
          loading={downloading === 'pdf'}
          disabled={invalidRange || (download.isPending && downloading !== 'pdf')}
          onClick={() => download.mutate({ filters, format: 'pdf', layout })}
        >
          {t('admin.reports.downloadPdf')}
        </Button>
      </div>

      {invalidRange ? null : isLoading ? (
        <Skeleton height={160} />
      ) : !preview || preview.total === 0 ? (
        <EmptyState icon={<BarChart3 size={24} />} size="sm" bordered>
          {t('admin.reports.empty')}
        </EmptyState>
      ) : (
        <div className="admin__report-preview" aria-busy={isFetching}>
          <p className="admin__meta">
            {t('admin.reports.summary', {
              total: preview.total,
              completed: preview.completed,
              open: preview.open,
              cancelled: preview.cancelled,
              amount: formatPrice(preview.single_completed_cents),
            })}
          </p>
          <div className="admin__table-wrap">
            <table className="admin__table">
              <caption className="admin__sr-only">{t('admin.reports.perUser')}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('admin.reports.serviceUser')}</th>
                  <th scope="col">{t('admin.reports.owner')}</th>
                  <th scope="col" className="admin__num">{t('admin.reports.cols.total')}</th>
                  <th scope="col" className="admin__num">{t('admin.reports.cols.completed')}</th>
                  <th scope="col" className="admin__num">{t('admin.reports.cols.open')}</th>
                  <th scope="col" className="admin__num">{t('admin.reports.cols.cancelled')}</th>
                </tr>
              </thead>
              <tbody>
                {preview.service_users.map((u) => (
                  <tr key={`${u.prm_name}-${u.owner_name}`}>
                    <td>{u.prm_name}</td>
                    <td>{u.owner_name}</td>
                    <td className="admin__num">{u.total}</td>
                    <td className="admin__num">{u.completed}</td>
                    <td className="admin__num">{u.open}</td>
                    <td className="admin__num">{u.cancelled}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
