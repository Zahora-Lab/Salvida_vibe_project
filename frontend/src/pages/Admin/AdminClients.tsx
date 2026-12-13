import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Users } from 'lucide-react';
import UserSelector from '../../components/features/user/user-selector/UserSelector';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { FormField } from '../../components/ui/form-field';
import { Badge } from '../../components/ui/badge';
import { Skeleton } from '../../components/ui/skeleton';
import {
  useBillingProfile,
  useUpdateBillingProfile,
  type BillingProfileInput,
} from '../../hooks/useInvoices';

const FIELDS: { key: keyof BillingProfileInput; maxLength: number; required?: boolean; wide?: boolean; type?: 'email' }[] = [
  { key: 'legal_name', maxLength: 200, required: true, wide: true },
  { key: 'tax_id', maxLength: 30 },
  { key: 'email', maxLength: 200, type: 'email' },
  { key: 'address', maxLength: 300, wide: true },
  { key: 'postal_code', maxLength: 10 },
  { key: 'city', maxLength: 100 },
  { key: 'province', maxLength: 100 },
  { key: 'country', maxLength: 100 },
];

const EMPTY: BillingProfileInput = {
  legal_name: '',
  tax_id: '',
  email: '',
  address: '',
  postal_code: '',
  city: '',
  province: '',
  country: 'España',
};

/**
 * #70 — Fiscal data of a responsible user (invoice recipient). New invoices
 * take a snapshot of it; already issued ones are corrected with a rectificative.
 */
export default function AdminClients() {
  const { t } = useTranslation();
  const [ownerId, setOwnerId] = useState('');
  const { data: profile, isLoading } = useBillingProfile(ownerId);
  const update = useUpdateBillingProfile();
  const [form, setForm] = useState<BillingProfileInput>(EMPTY);
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    if (!profile) return;
    setForm({
      legal_name: profile.legal_name,
      tax_id: profile.tax_id,
      email: profile.email,
      address: profile.address,
      postal_code: profile.postal_code,
      city: profile.city,
      province: profile.province,
      country: profile.country,
    });
    setSubmitted(false);
  }, [profile]);

  const nameError = !form.legal_name.trim() ? t('admin.rectify.errors.required') : undefined;

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitted(true);
    if (!ownerId || nameError) return;
    const trimmed = Object.fromEntries(
      Object.entries(form).map(([k, v]) => [k, v.trim()]),
    ) as BillingProfileInput;
    update.mutate({ ownerId, ...trimmed });
  }

  return (
    <section className="admin__section" aria-labelledby="admin-clients-title">
      <h2 id="admin-clients-title" className="admin__section-title">
        <Users size={20} />
        {t('admin.clients.title')}
      </h2>
      <p className="admin__desc">{t('admin.clients.description')}</p>

      <UserSelector
        labelVariant="default"
        value={ownerId}
        onChange={(id) => setOwnerId(id)}
        onClear={() => setOwnerId('')}
        label={t('admin.clients.owner')}
      />

      {!ownerId ? (
        <p className="admin__meta">{t('admin.clients.pick')}</p>
      ) : isLoading || !profile ? (
        <Skeleton height={220} />
      ) : (
        <form className="admin__form" onSubmit={handleSubmit} noValidate>
          {!profile.saved && (
            <div className="admin__form-wide">
              <Badge tone="warning" size="sm">
                {t('admin.clients.suggested')}
              </Badge>
            </div>
          )}
          {FIELDS.map(({ key, maxLength, required, wide, type }) => (
            <FormField
              key={key}
              className={wide ? 'admin__form-wide' : undefined}
              label={t(`admin.clients.fields.${key}`)}
              htmlFor={`client-${key}`}
              required={required}
              error={submitted && key === 'legal_name' ? nameError : undefined}
            >
              {(control) => (
                <Input
                  {...control}
                  type={type ?? 'text'}
                  value={form[key]}
                  maxLength={maxLength}
                  onChange={(e) => setForm((prev) => ({ ...prev, [key]: e.target.value }))}
                />
              )}
            </FormField>
          ))}
          <p className="admin__meta admin__form-wide">{t('admin.clients.hint')}</p>
          <div className="admin__form-actions">
            <Button type="submit" loading={update.isPending}>
              {t('common.save')}
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
