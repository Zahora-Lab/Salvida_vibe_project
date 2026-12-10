import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Euro, Pencil, Plus, Ticket, Trash2 } from 'lucide-react';
import Header from '../../components/layout/header/Header';
import { Button, IconButton } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { FormField } from '../../components/ui/form-field';
import { Badge } from '../../components/ui/badge';
import { Switch } from '../../components/ui/switch';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/ui/empty-state';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import VoucherTypeModal from '@/components/features/pricing/voucher-type-modal/VoucherTypeModal';
import {
  useDeleteVoucherType,
  usePricing,
  useUpdateUnitPrice,
  useUpdateVoucherType,
} from '../../hooks/usePricing';
import { centsToInput, formatPrice, parsePriceInput, voucherSavingPercent } from '../../lib/price';
import { formatLastVisit } from '../../utils';
import type { VoucherType } from '../../types';
import './Pricing.css';

type ModalState = { mode: 'create' } | { mode: 'edit'; voucherType: VoucherType } | null;

export default function Pricing() {
  const { t } = useTranslation();
  const { data, isLoading } = usePricing();
  const updateUnitPrice = useUpdateUnitPrice();
  const updateVoucher = useUpdateVoucherType();
  const deleteVoucher = useDeleteVoucherType();

  const unitPrice = data?.unit_price ?? null;
  const vouchers = data?.voucher_types ?? [];

  const [priceInput, setPriceInput] = useState('');
  const [priceTouched, setPriceTouched] = useState(false);
  const [modal, setModal] = useState<ModalState>(null);
  const [voucherToDelete, setVoucherToDelete] = useState<VoucherType | null>(null);

  // Prefill with the current price once it arrives (and after each save).
  useEffect(() => {
    setPriceInput(centsToInput(unitPrice?.amount_cents));
    setPriceTouched(false);
  }, [unitPrice?.amount_cents]);

  const parsedPrice = parsePriceInput(priceInput);
  const priceError =
    priceTouched && parsedPrice == null ? t('pricing.errors.invalidPrice') : undefined;
  const priceUnchanged = parsedPrice != null && parsedPrice === unitPrice?.amount_cents;

  function handleSavePrice(e: FormEvent) {
    e.preventDefault();
    setPriceTouched(true);
    if (parsedPrice == null || priceUnchanged) return;
    updateUnitPrice.mutate(parsedPrice);
  }

  const nextSortOrder = vouchers.reduce((max, v) => Math.max(max, v.sort_order), 0) + 10;

  return (
    <div className="pricing">
      <Header title={t('pricing.title')} subtitle={t('pricing.subtitle')} />

      <div className="pricing__content">
        {/* ── Unit price ─────────────────────────────────────────── */}
        <section className="pricing__section" aria-labelledby="pricing-unit-title">
          <div className="pricing__section-header">
            <Euro size={20} />
            <h2 id="pricing-unit-title" className="pricing__section-title">
              {t('pricing.unit.title')}
            </h2>
          </div>
          <p className="pricing__section-desc">{t('pricing.unit.description')}</p>

          {isLoading ? (
            <Skeleton height={44} width={320} />
          ) : (
            <form className="pricing__unit-form" onSubmit={handleSavePrice} noValidate>
              <FormField
                label={t('pricing.unit.label')}
                htmlFor="unit-price"
                error={priceError}
              >
                {(control) => (
                  <Input
                    {...control}
                    inputMode="decimal"
                    placeholder="0,00"
                    value={priceInput}
                    onChange={(e) => setPriceInput(e.target.value)}
                    onBlur={() => setPriceTouched(true)}
                  />
                )}
              </FormField>
              <Button
                type="submit"
                loading={updateUnitPrice.isPending}
                disabled={priceUnchanged}
              >
                {t('pricing.unit.save')}
              </Button>
            </form>
          )}

          {!isLoading && (
            <p className="pricing__meta">
              {unitPrice
                ? t('pricing.unit.current', {
                    price: formatPrice(unitPrice.amount_cents, unitPrice.currency),
                    date: formatLastVisit(unitPrice.valid_from),
                  })
                : t('pricing.unit.notConfigured')}
            </p>
          )}
        </section>

        {/* ── Voucher catalogue ──────────────────────────────────── */}
        <section className="pricing__section" aria-labelledby="pricing-vouchers-title">
          <div className="pricing__section-header pricing__section-header--split">
            <div className="pricing__section-header">
              <Ticket size={20} />
              <h2 id="pricing-vouchers-title" className="pricing__section-title">
                {t('pricing.vouchers.title')}
              </h2>
            </div>
            <Button
              variant="outline"
              size="sm"
              icon={<Plus size={16} />}
              onClick={() => setModal({ mode: 'create' })}
            >
              {t('pricing.vouchers.add')}
            </Button>
          </div>
          <p className="pricing__section-desc">{t('pricing.vouchers.description')}</p>

          {isLoading ? (
            <div className="pricing__voucher-list">
              <Skeleton height={64} />
              <Skeleton height={64} />
            </div>
          ) : vouchers.length === 0 ? (
            <EmptyState icon={<Ticket size={24} />} size="sm" bordered>
              {t('pricing.vouchers.empty')}
            </EmptyState>
          ) : (
            <ul className="pricing__voucher-list">
              {vouchers.map((v) => {
                const saving = voucherSavingPercent(
                  v.price_cents,
                  v.services_count,
                  unitPrice?.amount_cents,
                );
                return (
                  <li
                    key={v.id}
                    className={`pricing__voucher${v.is_active ? '' : ' pricing__voucher--inactive'}`}
                  >
                    <div className="pricing__voucher-info">
                      <span className="pricing__voucher-name">{v.name}</span>
                      <span className="pricing__voucher-detail">
                        {t('pricing.vouchers.services', { count: v.services_count })}
                        {v.price_cents != null && (
                          <>
                            {' · '}
                            {t('pricing.perService', {
                              price: formatPrice(
                                Math.round(v.price_cents / v.services_count),
                                v.currency,
                              ),
                            })}
                          </>
                        )}
                      </span>
                    </div>

                    <div className="pricing__voucher-price">
                      {v.price_cents != null ? (
                        <span className="pricing__voucher-amount">
                          {formatPrice(v.price_cents, v.currency)}
                        </span>
                      ) : (
                        <Badge tone="warning" size="sm">
                          {t('pricing.vouchers.noPrice')}
                        </Badge>
                      )}
                      {saving != null && saving > 0 && (
                        <Badge tone="success" size="sm">
                          {t('pricing.vouchers.saving', { percent: saving })}
                        </Badge>
                      )}
                    </div>

                    <div className="pricing__voucher-actions">
                      <Switch
                        checked={v.is_active}
                        disabled={v.price_cents == null || updateVoucher.isPending}
                        title={
                          v.price_cents == null ? t('pricing.voucherModal.errors.activeNeedsPrice') : undefined
                        }
                        onChange={(checked) =>
                          updateVoucher.mutate({ id: v.id, is_active: checked })
                        }
                        label={t('pricing.vouchers.toggleActive', { name: v.name })}
                      />
                      <IconButton
                        label={t('pricing.vouchers.edit', { name: v.name })}
                        icon={<Pencil size={16} />}
                        onClick={() => setModal({ mode: 'edit', voucherType: v })}
                      />
                      <IconButton
                        label={t('pricing.vouchers.delete', { name: v.name })}
                        icon={<Trash2 size={16} />}
                        disabled={deleteVoucher.isPending}
                        onClick={() => setVoucherToDelete(v)}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      {modal && (
        <VoucherTypeModal
          voucherType={modal.mode === 'edit' ? modal.voucherType : undefined}
          nextSortOrder={nextSortOrder}
          onClose={() => setModal(null)}
        />
      )}

      {voucherToDelete && (
        <ConfirmDialog
          open
          variant="danger"
          title={t('pricing.deleteDialog.title')}
          description={t('pricing.deleteDialog.description', { name: voucherToDelete.name })}
          confirmLabel={t('pricing.deleteDialog.confirm')}
          cancelLabel={t('common.cancel')}
          onCancel={() => setVoucherToDelete(null)}
          onConfirm={() => {
            deleteVoucher.mutate(voucherToDelete.id);
            setVoucherToDelete(null);
          }}
        />
      )}
    </div>
  );
}
