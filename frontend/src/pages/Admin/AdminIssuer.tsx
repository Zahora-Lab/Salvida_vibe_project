import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Building2 } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { FormField } from '../../components/ui/form-field';
import { Skeleton } from '../../components/ui/skeleton';
import { useBillingSettings, useUpdateBillingSettings } from '../../hooks/useInvoices';
import type { BillingSettings } from '../../types';

type TextKey = Exclude<keyof BillingSettings, 'vat_rate'>;

const FIELDS: { key: TextKey; maxLength: number; required?: boolean; wide?: boolean; type?: 'email' | 'tel' }[] = [
  { key: 'issuer_name', maxLength: 200, required: true },
  { key: 'issuer_tax_id', maxLength: 30, required: true },
  { key: 'issuer_address', maxLength: 300, wide: true },
  { key: 'issuer_postal_code', maxLength: 10 },
  { key: 'issuer_city', maxLength: 100 },
  { key: 'issuer_province', maxLength: 100 },
  { key: 'issuer_phone', maxLength: 30, type: 'tel' },
  { key: 'issuer_email', maxLength: 200, type: 'email' },
];

const SERIES_RE = /^[A-Z0-9]{1,5}$/;

/** #70 — Issuer data printed on new invoices, VAT rate and numbering series. */
export default function AdminIssuer() {
  const { t } = useTranslation();
  const { data, isLoading } = useBillingSettings();
  const update = useUpdateBillingSettings();
  const [form, setForm] = useState<Record<TextKey, string> | null>(null);
  const [vat, setVat] = useState('');
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    if (!data) return;
    const { vat_rate, ...rest } = data;
    setForm(rest);
    setVat(String(vat_rate).replace('.', ','));
  }, [data]);

  if (isLoading || !form) {
    return (
      <section className="admin__section">
        <Skeleton height={24} width={240} />
        <Skeleton height={220} />
      </section>
    );
  }

  const vatRate = Number(vat.replace(',', '.'));
  const errors: Partial<Record<TextKey | 'vat_rate', string>> = {};
  FIELDS.forEach(({ key, required }) => {
    if (required && !form[key].trim()) errors[key] = t('admin.rectify.errors.required');
  });
  if (!vat.trim() || !Number.isFinite(vatRate) || vatRate < 0 || vatRate >= 100) {
    errors.vat_rate = t('admin.issuer.errors.vat');
  }
  (['invoice_series', 'rectificative_series'] as const).forEach((key) => {
    if (!SERIES_RE.test(form[key])) errors[key] = t('admin.issuer.errors.series');
  });
  if (!errors.rectificative_series && form.invoice_series === form.rectificative_series) {
    errors.rectificative_series = t('admin.issuer.errors.seriesDiffer');
  }

  function set(key: TextKey, value: string) {
    setForm((prev) => (prev ? { ...prev, [key]: value } : prev));
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitted(true);
    if (!form || Object.keys(errors).length > 0) return;
    const trimmed = Object.fromEntries(
      Object.entries(form).map(([k, v]) => [k, v.trim()]),
    ) as Record<TextKey, string>;
    update.mutate({ ...trimmed, vat_rate: vatRate });
  }

  return (
    <section className="admin__section" aria-labelledby="admin-issuer-title">
      <h2 id="admin-issuer-title" className="admin__section-title">
        <Building2 size={20} />
        {t('admin.issuer.title')}
      </h2>
      <p className="admin__desc">{t('admin.issuer.description')}</p>

      <form className="admin__form" onSubmit={handleSubmit} noValidate>
        {FIELDS.map(({ key, maxLength, required, wide, type }) => (
          <FormField
            key={key}
            className={wide ? 'admin__form-wide' : undefined}
            label={t(`admin.issuer.fields.${key}`)}
            htmlFor={`issuer-${key}`}
            required={required}
            error={submitted ? errors[key] : undefined}
          >
            {(control) => (
              <Input
                {...control}
                type={type ?? 'text'}
                value={form[key]}
                maxLength={maxLength}
                onChange={(e) => set(key, e.target.value)}
              />
            )}
          </FormField>
        ))}

        <FormField
          label={t('admin.issuer.fields.vat_rate')}
          htmlFor="issuer-vat"
          required
          error={submitted ? errors.vat_rate : undefined}
        >
          {(control) => (
            <Input {...control} inputMode="decimal" value={vat} onChange={(e) => setVat(e.target.value)} />
          )}
        </FormField>
        <div />
        {(['invoice_series', 'rectificative_series'] as const).map((key) => (
          <FormField
            key={key}
            label={t(`admin.issuer.fields.${key}`)}
            htmlFor={`issuer-${key}`}
            required
            error={submitted ? errors[key] : undefined}
          >
            {(control) => (
              <Input
                {...control}
                value={form[key]}
                maxLength={5}
                onChange={(e) => set(key, e.target.value.toUpperCase())}
              />
            )}
          </FormField>
        ))}

        <p className="admin__meta admin__form-wide">{t('admin.issuer.hint')}</p>

        <div className="admin__form-actions">
          <Button type="submit" loading={update.isPending}>
            {t('common.save')}
          </Button>
        </div>
      </form>
    </section>
  );
}
