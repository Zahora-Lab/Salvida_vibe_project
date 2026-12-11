import { useTranslation } from 'react-i18next';
import { CheckCircle2, ClipboardList, FileCheck } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { Badge } from '../../components/ui/badge';
import { Skeleton } from '../../components/ui/skeleton';
import { EmptyState } from '../../components/ui/empty-state';
import { useIssueInvoice, usePendingInvoices } from '../../hooks/useInvoices';
import { formatPrice } from '../../lib/price';
import { formatDateShort } from '../../utils';
import type { PendingInvoice } from '../../types';

function pendingKey(item: PendingInvoice): string {
  return item.booking_id ? `b-${item.booking_id}` : `v-${item.voucher_id}`;
}

/**
 * #70 — Completed single-payment bookings and assigned vouchers without an
 * invoice (e.g. the automatic issue failed, or they predate invoicing).
 */
export default function AdminPending() {
  const { t } = useTranslation();
  const { data: items = [], isLoading } = usePendingInvoices();
  const issue = useIssueInvoice();
  const issuingKey = issue.isPending && issue.variables
    ? 'booking_id' in issue.variables
      ? `b-${issue.variables.booking_id}`
      : `v-${issue.variables.voucher_id}`
    : null;

  return (
    <section className="admin__section" aria-labelledby="admin-pending-title">
      <h2 id="admin-pending-title" className="admin__section-title">
        <ClipboardList size={20} />
        {t('admin.pending.title')}
      </h2>
      <p className="admin__desc">{t('admin.pending.description')}</p>

      {isLoading ? (
        <div className="admin__list">
          <Skeleton height={64} />
          <Skeleton height={64} />
        </div>
      ) : items.length === 0 ? (
        <EmptyState icon={<CheckCircle2 size={24} />} size="sm" bordered>
          {t('admin.pending.empty')}
        </EmptyState>
      ) : (
        <ul className="admin__list">
          {items.map((item) => {
            const key = pendingKey(item);
            return (
              <li key={key} className="admin__item">
                <div className="admin__item-main">
                  <div className="admin__item-top">
                    <span className="admin__item-number">{item.description}</span>
                    <Badge tone="neutral" size="sm">
                      {t(`invoices.kind.${item.kind}`)}
                    </Badge>
                  </div>
                  <span className="admin__item-sub">
                    {formatDateShort(item.date)}
                    {item.owner_name ? ` · ${item.owner_name}` : ''}
                  </span>
                </div>
                <span className="admin__item-amount">
                  {formatPrice(item.total_cents, item.currency)}
                </span>
                <Button
                  size="sm"
                  icon={<FileCheck size={16} />}
                  loading={issuingKey === key}
                  disabled={issue.isPending && issuingKey !== key}
                  onClick={() =>
                    issue.mutate(
                      item.booking_id ? { booking_id: item.booking_id } : { voucher_id: item.voucher_id! },
                    )
                  }
                >
                  {t('admin.pending.issue')}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
