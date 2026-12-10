import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Ban, Ticket } from 'lucide-react';
import UserSelector from '../../components/features/user/user-selector/UserSelector';
import { Button } from '../../components/ui/button';
import { Badge } from '../../components/ui/badge';
import { FormField } from '../../components/ui/form-field';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { ConfirmDialog } from '../../components/ui/confirm-dialog';
import { EmptyState } from '../../components/ui/empty-state';
import { Skeleton } from '../../components/ui/skeleton';
import { usePricing } from '../../hooks/usePricing';
import {
  useAssignVoucher,
  useCancelVoucher,
  useVoucherMovements,
  useVouchers,
} from '../../hooks/useVouchers';
import { formatPrice } from '../../lib/price';
import { formatDateShort } from '../../utils';
import type { Voucher } from '../../types';
import './SettingsVouchers.css';

interface Props {
  isAdmin: boolean;
  /** Responsible user preselected from /app/settings?userId=… (admins). */
  initialOwnerId?: string;
}

function voucherStatus(v: Voucher): 'active' | 'exhausted' | 'cancelled' {
  if (v.cancelled_at) return 'cancelled';
  return v.services_remaining > 0 ? 'active' : 'exhausted';
}

const STATUS_TONE = { active: 'success', exhausted: 'neutral', cancelled: 'danger' } as const;

/**
 * #71 — Vouchers (bonos) of a responsible user.
 * Admins pick the responsible user, assign a voucher from the catalogue and can cancel it.
 * Everyone else sees their own vouchers and movements, read-only.
 */
export default function SettingsVouchers({ isAdmin, initialOwnerId }: Props) {
  const { t } = useTranslation();
  const [ownerId, setOwnerId] = useState(initialOwnerId ?? '');
  // Admins look at the selected owner; users at themselves (no owner_id).
  const queryOwner = isAdmin ? ownerId : undefined;
  const ready = !isAdmin || Boolean(ownerId);

  const { data: vouchers = [], isLoading } = useVouchers(queryOwner, ready);
  const { data: pricing } = usePricing();
  const assignVoucher = useAssignVoucher();
  const cancelVoucher = useCancelVoucher();

  const [typeId, setTypeId] = useState('');
  const [notes, setNotes] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState<Voucher | null>(null);

  const active = vouchers.find((v) => v.is_active) ?? null;
  const shown = vouchers.find((v) => v.id === selectedId) ?? active ?? vouchers[0] ?? null;
  const { data: movements = [], isLoading: loadingMovements } = useVoucherMovements(shown?.id ?? null);

  const assignableTypes = (pricing?.voucher_types ?? []).filter((vt) => vt.is_active && vt.price_cents != null);

  function handleAssign() {
    if (!ownerId || !typeId) return;
    assignVoucher.mutate(
      { owner_id: ownerId, voucher_type_id: typeId, notes: notes.trim() || null },
      {
        onSuccess: () => {
          setTypeId('');
          setNotes('');
          setSelectedId(null);
        },
      },
    );
  }

  return (
    <div className="settings-vouchers">
      <h3 className="settings-profile__title">{t('vouchers.title')}</h3>
      <p className="settings-vouchers__desc">
        {isAdmin ? t('vouchers.descAdmin') : t('vouchers.descUser')}
      </p>

      {isAdmin && (
        <UserSelector
          value={ownerId}
          onChange={(id) => {
            setOwnerId(id);
            setSelectedId(null);
          }}
          onClear={() => {
            setOwnerId('');
            setSelectedId(null);
          }}
          label={t('vouchers.owner')}
          placeholder={t('settings.searchUserPlaceholder')}
        />
      )}

      {!ready ? (
        <EmptyState bordered size="sm">{t('vouchers.pickOwner')}</EmptyState>
      ) : isLoading ? (
        <Skeleton height={96} />
      ) : (
        <>
          {/* Active voucher */}
          {active ? (
            <section className="settings-vouchers__active" aria-label={t('vouchers.active')}>
              <div className="settings-vouchers__active-head">
                <Ticket size={20} />
                <span className="settings-vouchers__active-name">{active.name}</span>
                <Badge tone="success">{t('vouchers.status.active')}</Badge>
              </div>
              <p className="settings-vouchers__balance">
                {t('vouchers.balance', { remaining: active.services_remaining, total: active.services_total })}
              </p>
              <div
                className="settings-vouchers__bar"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={active.services_total}
                aria-valuenow={active.services_remaining}
                aria-label={t('vouchers.balance', { remaining: active.services_remaining, total: active.services_total })}
              >
                <span style={{ width: `${(active.services_remaining / active.services_total) * 100}%` }} />
              </div>
              <p className="settings-vouchers__meta">
                {t('vouchers.assignedOn', {
                  date: formatDateShort(active.created_at.slice(0, 10)),
                  price: formatPrice(active.price_cents, active.currency),
                })}
                {active.notes && ` · ${active.notes}`}
              </p>
              {isAdmin && (
                <Button
                  variant="outline"
                  tone="danger"
                  size="sm"
                  icon={<Ban size={16} />}
                  onClick={() => setConfirmCancel(active)}
                >
                  {t('vouchers.cancel')}
                </Button>
              )}
            </section>
          ) : (
            <EmptyState bordered size="sm" icon={<Ticket size={24} />}>
              {t('vouchers.noActive')}
            </EmptyState>
          )}

          {/* Assign (admin, only when there is no active voucher) */}
          {isAdmin && !active && (
            <section className="settings-vouchers__assign" aria-label={t('vouchers.assign')}>
              <h4 className="settings-vouchers__subtitle">{t('vouchers.assign')}</h4>
              {assignableTypes.length === 0 ? (
                <p className="settings-vouchers__meta">{t('vouchers.noTypes')}</p>
              ) : (
                <>
                  <FormField label={t('vouchers.type')} htmlFor="voucher-type" required>
                    {(control) => (
                      <Select {...control} value={typeId} onChange={(e) => setTypeId(e.target.value)}>
                        <option value="">{t('vouchers.typePlaceholder')}</option>
                        {assignableTypes.map((vt) => (
                          <option key={vt.id} value={vt.id}>
                            {vt.name} — {formatPrice(vt.price_cents ?? 0, vt.currency)}
                          </option>
                        ))}
                      </Select>
                    )}
                  </FormField>
                  <FormField label={t('vouchers.notes')} htmlFor="voucher-notes">
                    {(control) => (
                      <Input
                        {...control}
                        value={notes}
                        maxLength={500}
                        placeholder={t('vouchers.notesPlaceholder')}
                        onChange={(e) => setNotes(e.target.value)}
                      />
                    )}
                  </FormField>
                  <div>
                    <Button onClick={handleAssign} disabled={!typeId} loading={assignVoucher.isPending}>
                      {t('vouchers.assignButton')}
                    </Button>
                  </div>
                </>
              )}
            </section>
          )}

          {/* History */}
          {vouchers.length > 0 && (
            <section aria-label={t('vouchers.history')}>
              <h4 className="settings-vouchers__subtitle">{t('vouchers.history')}</h4>
              <ul className="settings-vouchers__list">
                {vouchers.map((v) => {
                  const st = voucherStatus(v);
                  return (
                    <li key={v.id}>
                      <button
                        type="button"
                        className={`settings-vouchers__item${shown?.id === v.id ? ' settings-vouchers__item--selected' : ''}`}
                        aria-pressed={shown?.id === v.id}
                        onClick={() => setSelectedId(v.id)}
                      >
                        <span className="settings-vouchers__item-name">{v.name}</span>
                        <span className="settings-vouchers__meta">
                          {formatDateShort(v.created_at.slice(0, 10))} ·{' '}
                          {t('vouchers.usedOf', { used: v.services_used, total: v.services_total })}
                        </span>
                        <Badge tone={STATUS_TONE[st]} size="sm">{t(`vouchers.status.${st}`)}</Badge>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {/* Movements of the selected voucher */}
          {shown && (
            <section aria-label={t('vouchers.movements', { name: shown.name })}>
              <h4 className="settings-vouchers__subtitle">{t('vouchers.movements', { name: shown.name })}</h4>
              {loadingMovements ? (
                <Skeleton height={64} />
              ) : (
                <ul className="settings-vouchers__movements">
                  {movements.map((m) => (
                    <li key={m.id} className="settings-vouchers__movement">
                      <span className={`settings-vouchers__units${m.units > 0 ? ' settings-vouchers__units--plus' : ''}`}>
                        {m.units > 0 ? `+${m.units}` : m.units}
                      </span>
                      <span className="settings-vouchers__movement-text">
                        <span>{t(`vouchers.kind.${m.kind}`)}</span>
                        <span className="settings-vouchers__meta">
                          {formatDateShort(m.created_at.slice(0, 10))}
                          {m.booking_date &&
                            ` · ${t('vouchers.bookingOf', { prm: m.prm_name ?? '', date: formatDateShort(m.booking_date) })}`}
                          {m.created_by_name && ` · ${m.created_by_name}`}
                          {m.note && ` · ${m.note}`}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </>
      )}

      {confirmCancel && (
        <ConfirmDialog
          open
          variant="danger"
          title={t('vouchers.cancelDialog.title')}
          description={t('vouchers.cancelDialog.description', {
            name: confirmCancel.name,
            count: confirmCancel.services_remaining,
          })}
          confirmLabel={t('vouchers.cancelDialog.confirm')}
          cancelLabel={t('common.cancel')}
          onCancel={() => setConfirmCancel(null)}
          onConfirm={() => {
            cancelVoucher.mutate({ id: confirmCancel.id });
            setConfirmCancel(null);
          }}
        />
      )}
    </div>
  );
}
