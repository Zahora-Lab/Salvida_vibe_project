import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal } from '../../components/ui/modal';
import { FormField } from '../../components/ui/form-field';
import { Input } from '../../components/ui/input';
import { Button } from '../../components/ui/button';
import { useRectifyInvoice, type InvoiceRectifyInput } from '../../hooks/useInvoices';
import { centsToInput, formatPrice, parsePriceInput } from '../../lib/price';
import { formatDateShort } from '../../utils';
import type { Invoice } from '../../types';

interface Props {
  invoice: Invoice;
  onClose: () => void;
}

type TextField =
  | 'recipient_name'
  | 'recipient_tax_id'
  | 'recipient_address'
  | 'recipient_email'
  | 'concept'
  | 'detail';

const TEXT_FIELDS: { key: TextField; maxLength: number; required?: boolean }[] = [
  { key: 'recipient_name', maxLength: 200, required: true },
  { key: 'recipient_tax_id', maxLength: 30 },
  { key: 'recipient_address', maxLength: 300 },
  { key: 'recipient_email', maxLength: 200 },
  { key: 'concept', maxLength: 200, required: true },
  { key: 'detail', maxLength: 500 },
];

/**
 * #70 — Corrects an issued invoice with a substitution rectificative.
 * The original is never edited: it is marked as rectified and a new invoice
 * in the rectificative series carries the corrected data.
 */
export default function RectifyInvoiceModal({ invoice, onClose }: Props) {
  const { t } = useTranslation();
  const rectify = useRectifyInvoice();
  const [reason, setReason] = useState('');
  const [values, setValues] = useState<Record<TextField, string>>({
    recipient_name: invoice.recipient_name,
    recipient_tax_id: invoice.recipient_tax_id,
    recipient_address: invoice.recipient_address,
    recipient_email: invoice.recipient_email,
    concept: invoice.concept,
    detail: invoice.detail ?? '',
  });
  const [total, setTotal] = useState(centsToInput(invoice.total_cents));
  const [submitted, setSubmitted] = useState(false);

  const totalCents = parsePriceInput(total);
  const changes: Partial<InvoiceRectifyInput> = {};
  TEXT_FIELDS.forEach(({ key }) => {
    const value = values[key].trim();
    const original = (key === 'detail' ? invoice.detail ?? '' : invoice[key]).trim();
    if (value !== original) changes[key] = value;
  });
  if (totalCents != null && totalCents !== invoice.total_cents) changes.total_cents = totalCents;

  const reasonError =
    reason.trim().length < 3 ? t('admin.rectify.errors.reason') : undefined;
  const totalError = totalCents == null ? t('pricing.errors.invalidPrice') : undefined;
  const requiredError = (key: TextField) =>
    TEXT_FIELDS.find((f) => f.key === key)?.required && !values[key].trim()
      ? t('admin.rectify.errors.required')
      : undefined;
  const noChanges = Object.keys(changes).length === 0;
  const hasErrors =
    Boolean(reasonError || totalError) || TEXT_FIELDS.some(({ key }) => requiredError(key));

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitted(true);
    if (hasErrors || noChanges) return;
    rectify.mutate({ id: invoice.id, reason: reason.trim(), ...changes }, { onSuccess: onClose });
  }

  return (
    <Modal
      open
      onCancel={onClose}
      title={t('admin.rectify.title', { number: invoice.invoice_number })}
      size="lg"
      footer={
        <div className="admin__modal-footer">
          <Button variant="ghost" onClick={onClose} disabled={rectify.isPending}>
            {t('common.cancel')}
          </Button>
          <Button
            type="submit"
            form="rectify-invoice-form"
            loading={rectify.isPending}
            disabled={submitted && noChanges}
          >
            {t('admin.rectify.submit')}
          </Button>
        </div>
      }
    >
      <form id="rectify-invoice-form" className="admin__modal-form" onSubmit={handleSubmit} noValidate>
        <p className="admin__modal-original">
          {t('admin.rectify.original', {
            number: invoice.invoice_number,
            date: formatDateShort(invoice.issue_date),
            total: formatPrice(invoice.total_cents, invoice.currency),
          })}
          <br />
          {t('admin.rectify.explanation')}
        </p>

        <FormField
          label={t('admin.rectify.reason')}
          htmlFor="rectify-reason"
          required
          error={submitted ? reasonError : undefined}
        >
          {(control) => (
            <Input
              {...control}
              value={reason}
              maxLength={500}
              placeholder={t('admin.rectify.reasonPlaceholder')}
              onChange={(e) => setReason(e.target.value)}
            />
          )}
        </FormField>

        {TEXT_FIELDS.map(({ key, maxLength, required }) => (
          <FormField
            key={key}
            label={t(`admin.rectify.fields.${key}`)}
            htmlFor={`rectify-${key}`}
            required={required}
            error={submitted ? requiredError(key) : undefined}
          >
            {(control) => (
              <Input
                {...control}
                type={key === 'recipient_email' ? 'email' : 'text'}
                value={values[key]}
                maxLength={maxLength}
                onChange={(e) => setValues((prev) => ({ ...prev, [key]: e.target.value }))}
              />
            )}
          </FormField>
        ))}

        <FormField
          label={t('admin.rectify.fields.total')}
          htmlFor="rectify-total"
          required
          error={submitted ? totalError : undefined}
        >
          {(control) => (
            <Input
              {...control}
              inputMode="decimal"
              placeholder="0,00"
              value={total}
              onChange={(e) => setTotal(e.target.value)}
            />
          )}
        </FormField>
        <p className="admin__meta">{t('admin.rectify.vatHint', { rate: invoice.vat_rate })}</p>

        {submitted && noChanges && (
          <p className="admin__meta" role="alert">
            {t('admin.rectify.errors.noChanges')}
          </p>
        )}
      </form>
    </Modal>
  );
}
