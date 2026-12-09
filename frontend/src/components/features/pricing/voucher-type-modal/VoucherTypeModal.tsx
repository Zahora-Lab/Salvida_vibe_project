import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal } from '@/components/ui/modal';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { useCreateVoucherType, useUpdateVoucherType } from '@/hooks/usePricing';
import { centsToInput, formatPrice, parsePriceInput } from '@/lib/price';
import type { VoucherType } from '@/types';
import './VoucherTypeModal.css';

interface Props {
  /** Voucher type to edit; omitted to create a new one. */
  voucherType?: VoucherType;
  /** sort_order for a new voucher type (goes last). */
  nextSortOrder: number;
  onClose: () => void;
}

export default function VoucherTypeModal({ voucherType, nextSortOrder, onClose }: Props) {
  const { t } = useTranslation();
  const isEdit = Boolean(voucherType);
  const createVoucher = useCreateVoucherType();
  const updateVoucher = useUpdateVoucherType();

  const [name, setName] = useState(voucherType?.name ?? '');
  const [services, setServices] = useState(
    voucherType ? String(voucherType.services_count) : '',
  );
  const [price, setPrice] = useState(centsToInput(voucherType?.price_cents));
  const [isActive, setIsActive] = useState(voucherType?.is_active ?? false);
  const [submitted, setSubmitted] = useState(false);

  const servicesCount = Number(services);
  const priceCents = parsePriceInput(price);

  const nameError = !name.trim() ? t('pricing.voucherModal.errors.name') : undefined;
  const servicesError =
    !Number.isInteger(servicesCount) || servicesCount <= 0
      ? t('pricing.voucherModal.errors.services')
      : undefined;
  const priceError =
    price.trim() && priceCents == null
      ? t('pricing.errors.invalidPrice')
      : isActive && priceCents == null
        ? t('pricing.voucherModal.errors.activeNeedsPrice')
        : undefined;
  const hasErrors = Boolean(nameError || servicesError || priceError);

  const isPending = createVoucher.isPending || updateVoucher.isPending;

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitted(true);
    if (hasErrors) return;

    const body = {
      name: name.trim(),
      services_count: servicesCount,
      price_cents: priceCents,
      is_active: isActive,
    };
    const options = { onSuccess: onClose };
    if (voucherType) {
      updateVoucher.mutate({ id: voucherType.id, ...body }, options);
    } else {
      createVoucher.mutate({ ...body, sort_order: nextSortOrder }, options);
    }
  }

  return (
    <Modal
      open
      onCancel={onClose}
      title={t(isEdit ? 'pricing.voucherModal.editTitle' : 'pricing.voucherModal.createTitle')}
      size="sm"
      footer={
        <div className="voucher-modal__footer">
          <Button variant="ghost" onClick={onClose} disabled={isPending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="voucher-type-form" loading={isPending}>
            {t('common.save')}
          </Button>
        </div>
      }
    >
      <form id="voucher-type-form" className="voucher-modal__form" onSubmit={handleSubmit} noValidate>
        <FormField
          label={t('pricing.voucherModal.name')}
          htmlFor="voucher-name"
          required
          error={submitted ? nameError : undefined}
        >
          {(control) => (
            <Input
              {...control}
              value={name}
              maxLength={80}
              placeholder={t('pricing.voucherModal.namePlaceholder')}
              onChange={(e) => setName(e.target.value)}
            />
          )}
        </FormField>

        <FormField
          label={t('pricing.voucherModal.services')}
          htmlFor="voucher-services"
          required
          error={submitted ? servicesError : undefined}
        >
          {(control) => (
            <Input
              {...control}
              type="number"
              min={1}
              step={1}
              inputMode="numeric"
              value={services}
              onChange={(e) => setServices(e.target.value)}
            />
          )}
        </FormField>

        <FormField
          label={t('pricing.voucherModal.price')}
          htmlFor="voucher-price"
          error={submitted ? priceError : undefined}
        >
          {(control) => (
            <Input
              {...control}
              inputMode="decimal"
              value={price}
              placeholder="0,00"
              onChange={(e) => setPrice(e.target.value)}
            />
          )}
        </FormField>
        {priceCents != null && servicesCount > 0 && Number.isInteger(servicesCount) && (
          <p className="voucher-modal__hint">
            {t('pricing.perService', {
              price: formatPrice(Math.round(priceCents / servicesCount), voucherType?.currency),
            })}
          </p>
        )}

        <div className="voucher-modal__active">
          <span>{t('pricing.voucherModal.active')}</span>
          <Switch
            checked={isActive}
            onChange={setIsActive}
            label={t('pricing.voucherModal.active')}
          />
        </div>
        <p className="voucher-modal__hint">{t('pricing.voucherModal.activeHint')}</p>
      </form>
    </Modal>
  );
}
