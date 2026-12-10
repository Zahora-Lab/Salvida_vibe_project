import { Send } from 'lucide-react';
import { toast } from 'react-toastify';
import { useNavigate, useLocation } from 'react-router-dom';
import { useState, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import PrmAddressPicker from '../../components/features/prm/prm-address-picker/PrmAddressPicker';
import UserSelector from '../../components/features/user/user-selector/UserSelector';
import { DateInput } from '../../components/ui/date-input';
import { TimeInput } from '../../components/ui/time-input';
import { useCreateBooking } from '../../hooks/useBookings';
import { usePricing } from '../../hooks/usePricing';
import { useVoucherBalance } from '../../hooks/useVouchers';
import { formatPrice } from '../../lib/price';
import { usePrms } from '../../hooks/usePrms';
import { useAuthStore } from '../../store/useAuthStore';
import { todayIso, cardState } from '../../utils';
import type { Address, PaymentMethod, UserProfile } from '../../types';
import { Button, BackButton } from '../../components/ui/button';
import { Avatar } from '@/components/ui/avatar';
import { Spinner } from '@/components/ui/spinner';
import './NewBooking.css';

const OBSERVATIONS_MAX_LENGTH = 1000;

export default function NewBooking() {
  const navigate = useNavigate();
  const location = useLocation();
  const { t } = useTranslation();
  const createBooking = useCreateBooking();
  const isAdmin = useAuthStore((s) => s.user?.role === 'admin' || s.user?.role === 'superadmin');

  const [address, setAddress] = useState<Partial<Address>>({});
  const [date, setDate] = useState(() => (location.state as { date?: string } | null)?.date || todayIso());
  const [time, setTime] = useState('');
  const [observations, setObservations] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('single');

  // Admin: selected user
  const [selectedOwnerId, setSelectedOwnerId] = useState('');
  const [selectedOwner, setSelectedOwner] = useState<UserProfile | null>(null);

  // PRM dropdown
  const { data: prms = [] } = usePrms(undefined, selectedOwnerId || undefined, 'Activo');
  const [manualPrm, setManualPrm] = useState<{ id: string; name: string; avatar?: string; dni?: string } | null>(null);
  const [prmDropdownOpen, setPrmDropdownOpen] = useState(false);

  const [submitAttempted, setSubmitAttempted] = useState(false);

  // #71 — payment: single payment or one service of the owner's voucher.
  const balanceOwnerId = isAdmin ? selectedOwnerId : undefined;
  const { data: pricing } = usePricing();
  const { data: voucherBalance } = useVoucherBalance(balanceOwnerId, !isAdmin || Boolean(selectedOwnerId));
  const servicesLeft = voucherBalance?.services_remaining ?? 0;
  const canUseVoucher = servicesLeft > 0;
  // Falls back to single payment if the selected owner has no voucher balance.
  const effectivePayment: PaymentMethod = paymentMethod === 'voucher' && canUseVoucher ? 'voucher' : 'single';

  // Auto-select when only one PRM; invalidate manual selection if it no longer exists
  const selectedPrm = useMemo(() => {
    if (manualPrm && prms.some((p) => p.id === manualPrm.id)) return manualPrm;
    if (prms.length === 1) return prms[0];
    return null;
  }, [manualPrm, prms]);

  const missingFields = [
    isAdmin && !selectedOwnerId && t('booking.responsible'),
    !selectedPrm && t('booking.prm'),
    !address.full_address && t('booking.locationDetails'),
    (!date || !time) && t('booking.dateTime'),
  ].filter(Boolean) as string[];

  const canSubmit = missingFields.length === 0;

  async function handleSubmit() {
    if (!canSubmit) {
      setSubmitAttempted(true);
      return;
    }
    try {
      await createBooking.mutateAsync({
        prmId: selectedPrm!.id,
        date,
        startTime: time,
        endTime: time,
        address: address.full_address!,
        addressId: address.id,
        lat: address.lat,
        lng: address.lng,
        payment_method: effectivePayment,
        ...(isAdmin ? { observations: observations.trim() || null } : {}),
      });
      navigate(-1);
    } catch {
      toast.error(t('booking.errorCreate'));
    }
  }

  return (
    <div className="new-booking">
      <div className="new-booking__header">
        <BackButton className="new-booking__back-btn" onClick={() => navigate(-1)} />
        <h2 className="new-booking__title">{t('booking.title')}</h2>
      </div>

      <div className="new-booking__body">
        <div className="new-booking__inner">

          {/* Responsable (admin only) */}
          {isAdmin && (
            <div className={`field-card ${cardState(selectedOwnerId, submitAttempted)}`}>
              <div className="field-card__header">
                <span className="field-card__icon">👤</span>
                <span className="field-card__label">{t('booking.responsible')}</span>
              </div>
              <div className="field-card__content">
                {selectedOwner ? (
                  <div className="prm-selected-card">
                    <Avatar tone="solid" size="2.25rem" src={selectedOwner.avatar} alt={selectedOwner.firstName}>
                        {`${selectedOwner.firstName[0]}${selectedOwner.lastName[0]}`}
                      </Avatar>
                    <div className="prm-selected-card__info">
                      <span className="prm-selected-card__name">{selectedOwner.firstName} {selectedOwner.lastName}</span>
                      {selectedOwner.email && (
                        <span className="prm-selected-card__dni">{selectedOwner.email}</span>
                      )}
                    </div>
                    <Button
                      variant="outline"
                      tone="primary"
                      size="xs"
                      onClick={() => { setSelectedOwnerId(''); setSelectedOwner(null); setManualPrm(null); setAddress({}); }}
                    >
                      {t('booking.changePrm')}
                    </Button>
                  </div>
                ) : (
                  <UserSelector
                    value={selectedOwnerId}
                    label=""
                    placeholder={t('booking.responsibleSelect')}
                    onChange={(id, user) => {
                      setSelectedOwnerId(id);
                      setSelectedOwner(user);
                      setManualPrm(null);
                      setAddress({});
                    }}
                  />
                )}
              </div>
            </div>
          )}

          {/* PRM */}
          <div className={`field-card ${cardState(selectedPrm, submitAttempted)}`}>
            <div className="field-card__header">
              <span className="field-card__icon">♿</span>
              <span className="field-card__label">{t('booking.prm')}</span>
            </div>
            <div className="field-card__content">
              {isAdmin && !selectedOwnerId ? (
                <button type="button" disabled className="field-card-placeholder">
                  {t('booking.prmWaitingOwner')}
                </button>
              ) : (
              <>
                {prms.length === 0 ? (
                    <p className="new-booking__muted">
                      {isAdmin ? t('booking.noPrmsForUser') : t('booking.noPrms')}
                    </p>
                  ) : selectedPrm ? (
                    <div className="prm-selected-card">
                      <Avatar tone="solid" size="2.25rem" src={selectedPrm.avatar} alt={selectedPrm.name}>{selectedPrm.name[0]}</Avatar>
                      <div className="prm-selected-card__info">
                        <span className="prm-selected-card__name">{selectedPrm.name}</span>
                        {selectedPrm.dni && (
                          <span className="prm-selected-card__dni">
                            {t('prms.newPrm.dni')}: {selectedPrm.dni}
                          </span>
                        )}
                      </div>
                      {prms.length > 1 && (
                        <Button
                          variant="outline"
                          tone="primary"
                          size="xs"
                          onClick={() => { setManualPrm(null); setAddress({}); }}
                        >
                          {t('booking.changePrm')}
                        </Button>
                      )}
                    </div>
                  ) : (
                    <div className="prm-dropdown">
                      <button
                        type="button"
                        className="field-card-placeholder"
                        onClick={() => setPrmDropdownOpen((o) => !o)}
                        onBlur={() => setTimeout(() => setPrmDropdownOpen(false), 150)}
                      >
                        {t('booking.prmSelect')}
                      </button>
                      {prmDropdownOpen && (
                        <ul className="prm-dropdown-list">
                          {prms.map((p) => (
                            <li key={p.id}>
                              <button
                                type="button"
                                className="prm-dropdown-option"
                                onMouseDown={() => {
                                  setManualPrm(p);
                                  setPrmDropdownOpen(false);
                                  setAddress({});
                                }}
                              >
                                <Avatar size="1.75rem" src={p.avatar} alt={p.name}>{p.name[0]}</Avatar>
                                <div>
                                  <div className="prm-dropdown-option__name">{p.name}</div>
                                  {p.dni && (
                                    <div className="prm-dropdown-option__dni">
                                      {t('prms.newPrm.dni')}: {p.dni}
                                    </div>
                                  )}
                                </div>
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Dirección */}
          <div className={`field-card ${cardState(address.full_address, submitAttempted)}`}>
            <div className="field-card__header">
              <span className="field-card__icon">📍</span>
              <span className="field-card__label">{t('booking.locationDetails')}</span>
            </div>
            <div className="field-card__content">
              <PrmAddressPicker
                prmId={selectedPrm?.id ?? null}
                value={address}
                onChange={setAddress}
              />
            </div>
          </div>

          {/* Fecha y hora */}
          <div className={`field-card ${cardState(date && time, submitAttempted)}`}>
            <div className="field-card__header">
              <span className="field-card__icon">📅</span>
              <span className="field-card__label">{t('booking.dateTime')}</span>
            </div>
            <div className="field-card__content">
              <div className="datetime-card__row">
                <div className="datetime-card__field">
                  <DateInput
                    value={date}
                    min={todayIso()}
                    onChange={setDate}
                    placeholder={t('booking.assistDate')}
                  />
                </div>
                <div className="datetime-card__field">
                  <TimeInput
                    value={time}
                    onChange={setTime}
                    placeholder={t('booking.assistTime')}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Forma de pago (#71) */}
          <div className="field-card bc-filled">
            <div className="field-card__header">
              <span className="field-card__icon">💳</span>
              <span className="field-card__label" id="booking-payment-label">{t('booking.payment.title')}</span>
            </div>
            <div className="field-card__content">
              <div className="payment-options" role="radiogroup" aria-labelledby="booking-payment-label">
                <label className={`payment-option${effectivePayment === 'single' ? ' payment-option--selected' : ''}`}>
                  <input
                    type="radio"
                    name="booking-payment"
                    value="single"
                    checked={effectivePayment === 'single'}
                    onChange={() => setPaymentMethod('single')}
                  />
                  <span className="payment-option__text">
                    <span className="payment-option__title">{t('booking.payment.single')}</span>
                    <span className="payment-option__hint">
                      {pricing?.unit_price
                        ? t('booking.payment.singleHint', {
                            price: formatPrice(pricing.unit_price.amount_cents, pricing.unit_price.currency),
                          })
                        : t('booking.payment.singleNoPrice')}
                    </span>
                  </span>
                </label>
                <label
                  className={`payment-option${effectivePayment === 'voucher' ? ' payment-option--selected' : ''}${canUseVoucher ? '' : ' payment-option--disabled'}`}
                >
                  <input
                    type="radio"
                    name="booking-payment"
                    value="voucher"
                    checked={effectivePayment === 'voucher'}
                    disabled={!canUseVoucher}
                    onChange={() => setPaymentMethod('voucher')}
                  />
                  <span className="payment-option__text">
                    <span className="payment-option__title">{t('booking.payment.voucher')}</span>
                    <span className="payment-option__hint">
                      {isAdmin && !selectedOwnerId
                        ? t('booking.payment.voucherPickOwner')
                        : canUseVoucher
                          ? t('booking.payment.voucherHint', {
                              count: servicesLeft,
                              name: voucherBalance?.voucher?.name ?? '',
                            })
                          : t('booking.payment.voucherNone')}
                    </span>
                  </span>
                </label>
              </div>
            </div>
          </div>

          {/* Observaciones (opcional, solo admin/superadmin) */}
          {isAdmin && (
            <div className={`field-card ${cardState(observations.trim(), false)}`}>
              <div className="field-card__header">
                <span className="field-card__icon">📝</span>
                <label className="field-card__label" htmlFor="booking-observations">{t('booking.observations')}</label>
              </div>
              <div className="field-card__content">
                <textarea
                  id="booking-observations"
                  className="field-card__textarea"
                  rows={3}
                  maxLength={OBSERVATIONS_MAX_LENGTH}
                  value={observations}
                  onChange={(event) => setObservations(event.target.value)}
                  placeholder={t('booking.observationsPlaceholder')}
                />
                <span className="field-card__counter">
                  {t('booking.observationsCounter', { current: observations.length, max: OBSERVATIONS_MAX_LENGTH })}
                </span>
              </div>
            </div>
          )}

        </div>
      </div>

      {/* Bottom Actions */}
      <div className="booking-actions">
        <div className="booking-actions__inner booking-actions__inner--stacked">
          <div className="booking-actions__row">
            <Button
              variant="ghost"
              size="lg"
              className="booking-actions__cancel"
              onClick={() => navigate(-1)}
            >
              {t('booking.cancel')}
            </Button>
            <Button
              size="lg"
              className={`booking-actions__submit${!canSubmit || createBooking.isPending ? ' booking-actions__submit--disabled' : ''}`}
              onClick={handleSubmit}
              disabled={createBooking.isPending}
              aria-disabled={!canSubmit || createBooking.isPending}
            >
              {createBooking.isPending ? (
                <>
                  <Spinner size={18} tone="current" />
                  <span>{t('booking.submitting')}</span>
                </>
              ) : (
                <>
                  <span>{t('booking.submit')}</span>
                  <Send size={18} />
                </>
              )}
            </Button>
          </div>
          {submitAttempted && missingFields.length > 0 && (
            <div className="booking-submit__hint">
              {t('booking.missingFields')}: <strong>{missingFields.join(', ')}</strong>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
