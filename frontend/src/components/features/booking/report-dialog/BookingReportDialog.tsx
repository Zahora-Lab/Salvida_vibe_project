import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FileSpreadsheet, FileText } from 'lucide-react';
import { Modal } from '@/components/ui/modal';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { DateInput } from '@/components/ui/date-input';
import { Select } from '@/components/ui/select';
import {
  useBookingReportPreview,
  useDownloadBookingReport,
  type BookingReportFilters,
  type ReportLayout,
} from '@/hooks/useReports';
import type { Booking } from '@/types';
import './BookingReportDialog.css';

interface Props {
  open: boolean;
  onClose: () => void;
  /** Initial period (YYYY-MM-DD): the selected day in the calendar, or the list range. */
  dateFrom: string;
  dateTo: string;
  /** Filters active on the bookings page; the report applies them too. */
  statuses: Booking['status'][];
  ownerIds: string[];
  prmIds: string[];
}

/**
 * #68 — Download a report from the bookings page (admins): the day sheet for
 * daily tasks or the full bookings report, with the page's filters.
 */
export default function BookingReportDialog({
  open,
  onClose,
  dateFrom,
  dateTo,
  statuses,
  ownerIds,
  prmIds,
}: Props) {
  return open ? (
    <DialogContent
      onClose={onClose}
      initialFrom={dateFrom}
      initialTo={dateTo}
      statuses={statuses}
      ownerIds={ownerIds}
      prmIds={prmIds}
    />
  ) : null;
}

function DialogContent({
  onClose,
  initialFrom,
  initialTo,
  statuses,
  ownerIds,
  prmIds,
}: Omit<Props, 'open' | 'dateFrom' | 'dateTo'> & { initialFrom: string; initialTo: string }) {
  const { t } = useTranslation();
  const [layout, setLayout] = useState<ReportLayout>('daily');
  const [from, setFrom] = useState(initialFrom);
  const [to, setTo] = useState(initialTo);
  const invalidRange = Boolean(from && to && from > to);

  const filters: BookingReportFilters = {
    date_from: from,
    date_to: to,
    status: statuses,
    owner_id: ownerIds,
    prm_id: prmIds,
  };
  const { data: preview, isFetching } = useBookingReportPreview(filters, layout, !invalidRange);
  const download = useDownloadBookingReport();
  const downloading = download.isPending ? download.variables?.format : null;
  const pageFilters = statuses.length + ownerIds.length + prmIds.length;

  return (
    <Modal
      open
      onCancel={onClose}
      title={t('reports.dialogTitle')}
      size="md"
      footer={
        <div className="report-dialog__footer">
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="outline"
            icon={<FileText size={16} />}
            loading={downloading === 'pdf'}
            disabled={invalidRange || (download.isPending && downloading !== 'pdf')}
            onClick={() => download.mutate({ filters, format: 'pdf', layout })}
          >
            PDF
          </Button>
          <Button
            icon={<FileSpreadsheet size={16} />}
            loading={downloading === 'xlsx'}
            disabled={invalidRange || (download.isPending && downloading !== 'xlsx')}
            onClick={() => download.mutate({ filters, format: 'xlsx', layout })}
          >
            Excel
          </Button>
        </div>
      }
    >
      <div className="report-dialog">
        <FormField label={t('reports.layout')} htmlFor="report-dialog-layout">
          {(control) => (
            <Select {...control} value={layout} onChange={(e) => setLayout(e.target.value as ReportLayout)}>
              <option value="daily">{t('reports.layouts.daily')}</option>
              <option value="detail">{t('reports.layouts.detail')}</option>
            </Select>
          )}
        </FormField>
        <p className="report-dialog__hint">{t(`reports.layoutHints.${layout}`)}</p>

        <div className="report-dialog__dates">
          <FormField label={t('admin.invoices.from')} htmlFor="report-dialog-from">
            <DateInput id="report-dialog-from" value={from} onChange={setFrom} />
          </FormField>
          <FormField
            label={t('admin.invoices.to')}
            htmlFor="report-dialog-to"
            error={invalidRange ? t('admin.reports.invalidRange') : undefined}
          >
            <DateInput id="report-dialog-to" value={to} min={from || undefined} onChange={setTo} />
          </FormField>
        </div>

        {pageFilters > 0 && (
          <p className="report-dialog__hint">{t('reports.pageFilters', { count: pageFilters })}</p>
        )}

        {!invalidRange && preview && (
          <p className="report-dialog__count" aria-live="polite" aria-busy={isFetching}>
            {t(layout === 'daily' ? 'reports.countDaily' : 'reports.countDetail', { count: preview.total })}
          </p>
        )}
      </div>
    </Modal>
  );
}
