import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Ban, FileDown, FilePen, FileText } from 'lucide-react';
import UserSelector from '../../components/features/user/user-selector/UserSelector';
import { Button, IconButton } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { FormField } from '../../components/ui/form-field';
import { DateInput } from '../../components/ui/date-input';
import { Badge } from '../../components/ui/badge';
import { Skeleton } from '../../components/ui/skeleton';
import { EmptyState } from '../../components/ui/empty-state';
import { useDownloadInvoice, useInvoices, type InvoiceFilters } from '../../hooks/useInvoices';
import { formatPrice } from '../../lib/price';
import { formatDateShort } from '../../utils';
import type { Invoice, InvoiceKind, InvoiceStatus } from '../../types';
import RectifyInvoiceModal from './RectifyInvoiceModal';
import CancelInvoiceModal from './CancelInvoiceModal';

const PAGE_SIZE = 25;

type Action = { type: 'rectify' | 'cancel'; invoice: Invoice } | null;

function invoiceKindLabel(invoice: Invoice, t: (key: string) => string): string {
  if (invoice.kind === 'rectificative') {
    return t(
      invoice.rectification_type === 'cancellation'
        ? 'invoices.kind.cancellation'
        : 'invoices.kind.substitution',
    );
  }
  return t(`invoices.kind.${invoice.kind}`);
}

/** Debounced value, so typing in the search box doesn't fire a request per key. */
function useDebounced<T>(value: T, ms = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return debounced;
}

export default function AdminInvoices() {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const [ownerId, setOwnerId] = useState('');
  const [kind, setKind] = useState<InvoiceKind | ''>('');
  const [status, setStatus] = useState<InvoiceStatus | ''>('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [offset, setOffset] = useState(0);
  const [action, setAction] = useState<Action>(null);

  const search = useDebounced(q.trim());

  /** Changing a filter goes back to the first page. */
  function filterSetter<T>(setter: (value: T) => void) {
    return (value: T) => {
      setter(value);
      setOffset(0);
    };
  }

  const filters: InvoiceFilters = {
    q: search,
    owner_id: ownerId || undefined,
    kind,
    status,
    date_from: dateFrom,
    date_to: dateTo,
    limit: PAGE_SIZE,
    offset,
  };


  const { data, isLoading, isFetching } = useInvoices(filters);
  const download = useDownloadInvoice();
  const items = data?.items ?? [];
  const total = data?.total ?? 0;

  return (
    <section className="admin__section" aria-labelledby="admin-invoices-title">
      <h2 id="admin-invoices-title" className="admin__section-title">
        <FileText size={20} />
        {t('admin.invoices.title')}
      </h2>
      <p className="admin__desc">{t('admin.invoices.description')}</p>

      {/* #113: two searches — the client (with suggestions as you type) and the invoice */}
      <div className="admin__filters admin__filters--search">
        <UserSelector
          labelVariant="default"
          value={ownerId}
          onChange={(id) => filterSetter(setOwnerId)(id)}
          onClear={() => filterSetter(setOwnerId)('')}
          label={t('admin.invoices.client')}
        />
        <FormField label={t('admin.invoices.search')} htmlFor="invoice-search">
          {(control) => (
            <Input
              {...control}
              type="search"
              value={q}
              maxLength={100}
              placeholder={t('admin.invoices.searchPlaceholder')}
              onChange={(e) => filterSetter(setQ)(e.target.value)}
            />
          )}
        </FormField>
      </div>

      <div className="admin__filters admin__filters--invoices">
        <FormField label={t('admin.invoices.kind')} htmlFor="invoice-kind">
          {(control) => (
            <Select {...control} value={kind} onChange={(e) => filterSetter(setKind)(e.target.value as InvoiceKind | '')}>
              <option value="">{t('admin.invoices.all')}</option>
              <option value="service">{t('invoices.kind.service')}</option>
              <option value="voucher">{t('invoices.kind.voucher')}</option>
              <option value="rectificative">{t('invoices.kind.rectificative')}</option>
            </Select>
          )}
        </FormField>
        <FormField label={t('admin.invoices.status')} htmlFor="invoice-status">
          {(control) => (
            <Select {...control} value={status} onChange={(e) => filterSetter(setStatus)(e.target.value as InvoiceStatus | '')}>
              <option value="">{t('admin.invoices.all')}</option>
              <option value="issued">{t('invoices.status.issued')}</option>
              <option value="rectified">{t('invoices.status.rectified')}</option>
            </Select>
          )}
        </FormField>
        <FormField label={t('admin.invoices.from')} htmlFor="invoice-from">
          <DateInput id="invoice-from" value={dateFrom} onChange={filterSetter(setDateFrom)} />
        </FormField>
        <FormField label={t('admin.invoices.to')} htmlFor="invoice-to">
          <DateInput id="invoice-to" value={dateTo} min={dateFrom || undefined} onChange={filterSetter(setDateTo)} />
        </FormField>
      </div>

      {isLoading ? (
        <div className="admin__list">
          <Skeleton height={64} />
          <Skeleton height={64} />
          <Skeleton height={64} />
        </div>
      ) : items.length === 0 ? (
        <EmptyState icon={<FileText size={24} />} size="sm" bordered>
          {t('admin.invoices.empty')}
        </EmptyState>
      ) : (
        <ul className="admin__list" aria-busy={isFetching}>
          {items.map((invoice) => {
            const issued = invoice.status === 'issued';
            return (
              <li
                key={invoice.id}
                className={`admin__item${issued ? '' : ' admin__item--muted'}`}
              >
                <div className="admin__item-main">
                  <div className="admin__item-top">
                    <span className="admin__item-number">{invoice.invoice_number}</span>
                    <Badge tone={invoice.kind === 'rectificative' ? 'warning' : 'neutral'} size="sm">
                      {invoiceKindLabel(invoice, t)}
                    </Badge>
                    {!issued && (
                      <Badge tone="danger" size="sm">
                        {t('invoices.status.rectified')}
                      </Badge>
                    )}
                  </div>
                  <span className="admin__item-sub">
                    {formatDateShort(invoice.issue_date)} · {invoice.recipient_name}
                    {invoice.recipient_tax_id ? ` (${invoice.recipient_tax_id})` : ''} · {invoice.concept}
                  </span>
                  {invoice.rectifies_invoice_number && (
                    <span className="admin__item-sub">
                      {t('admin.invoices.rectifies', { number: invoice.rectifies_invoice_number })}
                      {invoice.rectification_reason ? ` · ${invoice.rectification_reason}` : ''}
                    </span>
                  )}
                </div>

                <span
                  className={`admin__item-amount${invoice.total_cents < 0 ? ' admin__item-amount--negative' : ''}`}
                >
                  {formatPrice(invoice.total_cents, invoice.currency)}
                </span>

                <div className="admin__item-actions">
                  <IconButton
                    label={t('admin.invoices.download', { number: invoice.invoice_number })}
                    icon={<FileDown size={16} />}
                    onClick={() => download.mutate(invoice)}
                  />
                  {issued && (
                    <>
                      <IconButton
                        label={t('admin.invoices.rectify', { number: invoice.invoice_number })}
                        icon={<FilePen size={16} />}
                        onClick={() => setAction({ type: 'rectify', invoice })}
                      />
                      <IconButton
                        label={t('admin.invoices.cancel', { number: invoice.invoice_number })}
                        icon={<Ban size={16} />}
                        onClick={() => setAction({ type: 'cancel', invoice })}
                      />
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {total > PAGE_SIZE && (
        <div className="admin__pagination">
          <span className="admin__meta">
            {t('admin.invoices.range', {
              from: offset + 1,
              to: Math.min(offset + PAGE_SIZE, total),
              total,
            })}
          </span>
          <div className="admin__item-actions">
            <Button
              variant="outline"
              size="sm"
              disabled={offset === 0}
              onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
            >
              {t('admin.invoices.prev')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={offset + PAGE_SIZE >= total}
              onClick={() => setOffset(offset + PAGE_SIZE)}
            >
              {t('admin.invoices.next')}
            </Button>
          </div>
        </div>
      )}

      {action?.type === 'rectify' && (
        <RectifyInvoiceModal invoice={action.invoice} onClose={() => setAction(null)} />
      )}
      {action?.type === 'cancel' && (
        <CancelInvoiceModal invoice={action.invoice} onClose={() => setAction(null)} />
      )}
    </section>
  );
}
