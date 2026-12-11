import type { ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CalendarDays, Clock, FileDown, MapPin, Receipt, StickyNote, Ticket, User } from 'lucide-react';
import { BackButton, Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Avatar } from '@/components/ui/avatar';
import { Skeleton } from '@/components/ui/skeleton';
import { STATUS_TONE } from '@/components/features/booking/booking-card/statusTone';
import { useBooking } from '@/hooks/useBookings';
import { useDownloadInvoice } from '@/hooks/useInvoices';
import { useAuthStore } from '@/store/useAuthStore';
import { formatPrice } from '@/lib/price';
import { formatDateShort } from '@/utils';
import './BookingDetail.css';

function Row({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <div className="booking-detail__row">
      <dt className="booking-detail__label">
        {icon}
        {label}
      </dt>
      <dd className="booking-detail__value">{children}</dd>
    </div>
  );
}

/**
 * #70 — Read-only page of a booking: service data and how it was paid.
 * Single payment: download the service invoice. Voucher: the service number
 * within the voucher and the voucher's invoice.
 */
export default function BookingDetail() {
  const { id = '' } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { data: booking, isLoading } = useBooking(id);
  const download = useDownloadInvoice();
  const isAdmin = useAuthStore((s) => s.user?.role === 'admin' || s.user?.role === 'superadmin');

  const header = (
    <div className="booking-detail__header">
      <BackButton onClick={() => navigate(-1)} />
      <h2 className="booking-detail__title">{t('bookingDetail.title')}</h2>
    </div>
  );

  if (isLoading) {
    return (
      <div className="booking-detail">
        {header}
        <Skeleton height="14rem" radius="12px" />
        <Skeleton height="8rem" radius="12px" />
      </div>
    );
  }

  if (!booking) {
    return (
      <div className="booking-detail">
        {header}
        <p className="booking-detail__empty">{t('booking.notFound')}</p>
      </div>
    );
  }

  const paidWithVoucher = booking.payment_method === 'voucher';
  const canEdit = booking.status !== 'Completed' && booking.status !== 'Cancelled';
  const invoice = booking.invoice_id
    ? { id: booking.invoice_id, invoice_number: booking.invoice_number }
    : null;

  return (
    <div className="booking-detail">
      {header}

      {/* ── Service ─────────────────────────────────────────────── */}
      <section className="booking-detail__section" aria-labelledby="booking-detail-service">
        <div className="booking-detail__section-header">
          <div className="booking-detail__prm">
            <Avatar tone="solid" size="2.5rem" src={booking.prmAvatar} alt={booking.prmName}>
              {booking.prmName?.[0] ?? '?'}
            </Avatar>
            <h3 id="booking-detail-service" className="booking-detail__prm-name">
              {booking.prmName}
            </h3>
          </div>
          <Badge tone={STATUS_TONE[booking.status]}>{t(`bookingStatuses.${booking.status}`)}</Badge>
        </div>

        <dl className="booking-detail__list">
          <Row icon={<CalendarDays size={15} />} label={t('bookingDetail.date')}>
            {formatDateShort(booking.date)}
          </Row>
          <Row icon={<Clock size={15} />} label={t('bookingDetail.time')}>
            {booking.endTime ? `${booking.startTime} – ${booking.endTime}` : booking.startTime}
          </Row>
          <Row icon={<MapPin size={15} />} label={t('bookingDetail.address')}>
            {booking.address || '—'}
          </Row>
          {booking.service_reason && (
            <Row icon={<StickyNote size={15} />} label={t('booking.serviceReason')}>
              {t(`booking.reasons.${booking.service_reason}`)}
              {booking.service_reason_notes ? ` · ${booking.service_reason_notes}` : ''}
            </Row>
          )}
          {isAdmin && booking.owner_name && (
            <Row icon={<User size={15} />} label={t('bookingDetail.owner')}>
              {booking.owner_name}
            </Row>
          )}
          {isAdmin && booking.observations && (
            <Row icon={<StickyNote size={15} />} label={t('bookingDetail.observations')}>
              {booking.observations}
            </Row>
          )}
        </dl>

        {canEdit && (
          <div className="booking-detail__actions">
            <Button variant="outline" size="sm" onClick={() => navigate(`/app/bookings/${booking.id}/edit`)}>
              {t('dashboard.actions.editBooking')}
            </Button>
          </div>
        )}
      </section>

      {/* ── Payment and invoice ─────────────────────────────────── */}
      <section className="booking-detail__section" aria-labelledby="booking-detail-payment">
        <div className="booking-detail__section-header">
          <h3 id="booking-detail-payment" className="booking-detail__section-title">
            {paidWithVoucher ? <Ticket size={18} /> : <Receipt size={18} />}
            {t('bookingDetail.payment')}
          </h3>
        </div>

        <dl className="booking-detail__list">
          <Row icon={null} label={t('bookingDetail.paymentMethod')}>
            {paidWithVoucher
              ? t('bookingDetail.methodVoucher')
              : booking.payment_method === 'single'
                ? t('bookingDetail.methodSingle')
                : '—'}
          </Row>
          {paidWithVoucher ? (
            <>
              <Row icon={null} label={t('bookingDetail.voucher')}>
                {booking.voucher_name ?? '—'}
              </Row>
              <Row icon={null} label={t('bookingDetail.voucherService')}>
                {booking.voucher_service_number && booking.voucher_services_total
                  ? t('invoices.voucherServiceLong', {
                      number: booking.voucher_service_number,
                      total: booking.voucher_services_total,
                    })
                  : '—'}
              </Row>
            </>
          ) : (
            booking.unit_price_cents != null && (
              <Row icon={null} label={t('bookingDetail.price')}>
                {formatPrice(booking.unit_price_cents, booking.currency ?? undefined)}
              </Row>
            )
          )}
          <Row icon={null} label={t('bookingDetail.invoice')}>
            {invoice?.invoice_number ?? t(paidWithVoucher ? 'bookingDetail.voucherInvoicePending' : 'bookingDetail.invoicePending')}
          </Row>
        </dl>

        {invoice && (
          <div className="booking-detail__actions">
            <Button
              size="sm"
              icon={<FileDown size={16} />}
              loading={download.isPending}
              onClick={() => download.mutate(invoice)}
            >
              {paidWithVoucher ? t('invoices.downloadVoucher') : t('invoices.download')}
            </Button>
          </div>
        )}
      </section>
    </div>
  );
}
