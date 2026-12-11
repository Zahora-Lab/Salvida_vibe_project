import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal } from '../../components/ui/modal';
import { FormField } from '../../components/ui/form-field';
import { Input } from '../../components/ui/input';
import { Button } from '../../components/ui/button';
import { useCancelInvoice } from '../../hooks/useInvoices';
import { formatPrice } from '../../lib/price';
import { formatDateShort } from '../../utils';
import type { Invoice } from '../../types';

interface Props {
  invoice: Invoice;
  onClose: () => void;
}

/** #70 — Cancels an issued invoice with a rectificative of the opposite amount. */
export default function CancelInvoiceModal({ invoice, onClose }: Props) {
  const { t } = useTranslation();
  const cancel = useCancelInvoice();
  const [reason, setReason] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const reasonError = reason.trim().length < 3 ? t('admin.rectify.errors.reason') : undefined;

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitted(true);
    if (reasonError) return;
    cancel.mutate({ id: invoice.id, reason: reason.trim() }, { onSuccess: onClose });
  }

  return (
    <Modal
      open
      onCancel={onClose}
      title={t('admin.cancelInvoice.title', { number: invoice.invoice_number })}
      size="md"
      role="alertdialog"
      footer={
        <div className="admin__modal-footer">
          <Button variant="ghost" onClick={onClose} disabled={cancel.isPending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="cancel-invoice-form" variant="danger" loading={cancel.isPending}>
            {t('admin.cancelInvoice.submit')}
          </Button>
        </div>
      }
    >
      <form id="cancel-invoice-form" className="admin__modal-form" onSubmit={handleSubmit} noValidate>
        <p className="admin__modal-original">
          {t('admin.rectify.original', {
            number: invoice.invoice_number,
            date: formatDateShort(invoice.issue_date),
            total: formatPrice(invoice.total_cents, invoice.currency),
          })}
          <br />
          {t('admin.cancelInvoice.explanation', {
            total: formatPrice(-invoice.total_cents, invoice.currency),
          })}
        </p>
        <FormField
          label={t('admin.rectify.reason')}
          htmlFor="cancel-reason"
          required
          error={submitted ? reasonError : undefined}
        >
          {(control) => (
            <Input
              {...control}
              value={reason}
              maxLength={500}
              placeholder={t('admin.cancelInvoice.reasonPlaceholder')}
              onChange={(e) => setReason(e.target.value)}
            />
          )}
        </FormField>
      </form>
    </Modal>
  );
}
