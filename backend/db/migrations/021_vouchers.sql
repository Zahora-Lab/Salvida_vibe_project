-- Issue #71 — Assigned vouchers (bonos) consumed by bookings.
--
-- Business rules (agreed with the client, 2026-12):
--   * A voucher belongs to the responsible user (profiles row that owns the
--     bookings, bookings.created_by) and is assigned by an admin from the
--     voucher_types catalogue (#69). It covers every service user in their care.
--   * Vouchers never expire.
--   * Only one active voucher per owner: a new one can't be assigned while the
--     owner still has a non-cancelled voucher with services left.
--   * When booking, the owner picks the payment method: single payment
--     (recorded only, no payment gateway) or charge to the voucher.
--   * A voucher service is consumed when the booking is created.
--   * If a voucher-paid booking is cancelled or the service doesn't happen, the
--     unit is NOT returned automatically: an admin confirms the return.
--   * A voucher type that was ever assigned can't be deleted (ON DELETE
--     RESTRICT below); the API answers 409 and the admin deactivates it.
--   * Every change of balance is logged in voucher_movements (audit, and the
--     base for receipts in #70).
--
-- All balance changes go through the SECURITY DEFINER functions below so they
-- are atomic (row locks + one transaction). Only the backend (service_role)
-- may call them.

-- -----------------------------------------------------------------
-- vouchers: one row per voucher assigned to an owner.
-- name / services_total / price_cents are a snapshot of the voucher type at
-- assignment time, so later catalogue changes don't alter sold vouchers.
-- -----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.vouchers (
  id               UUID        PRIMARY KEY DEFAULT uuid_generate_v4(),
  owner_id         UUID        NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  voucher_type_id  UUID        NOT NULL REFERENCES public.voucher_types(id) ON DELETE RESTRICT,
  name             TEXT        NOT NULL,
  services_total   INTEGER     NOT NULL CHECK (services_total > 0),
  services_used    INTEGER     NOT NULL DEFAULT 0,
  price_cents      INTEGER     NOT NULL CHECK (price_cents > 0),
  currency         TEXT        NOT NULL DEFAULT 'EUR' CHECK (currency ~ '^[A-Z]{3}$'),
  notes            TEXT        NULL,
  assigned_by      UUID        NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  cancelled_at     TIMESTAMPTZ NULL,
  cancelled_by     UUID        NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT vouchers_used_in_range CHECK (services_used BETWEEN 0 AND services_total)
);

CREATE INDEX IF NOT EXISTS idx_vouchers_owner ON public.vouchers (owner_id, created_at);

CREATE OR REPLACE FUNCTION public.vouchers_set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS vouchers_set_updated_at ON public.vouchers;
CREATE TRIGGER vouchers_set_updated_at
  BEFORE UPDATE ON public.vouchers
  FOR EACH ROW EXECUTE FUNCTION public.vouchers_set_updated_at();

-- -----------------------------------------------------------------
-- bookings: payment method and voucher link.
-- payment_method NULL = booking created before #71.
-- -----------------------------------------------------------------
ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS payment_method      TEXT        NULL CHECK (payment_method IN ('single', 'voucher')),
  ADD COLUMN IF NOT EXISTS voucher_id          UUID        NULL REFERENCES public.vouchers(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS voucher_refunded_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS voucher_refunded_by UUID        NULL REFERENCES public.profiles(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_bookings_voucher ON public.bookings (voucher_id) WHERE voucher_id IS NOT NULL;

-- -----------------------------------------------------------------
-- voucher_movements: audit log of every balance change.
-- units > 0 adds services to the voucher, units < 0 takes them.
-- -----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.voucher_movements (
  id          UUID        PRIMARY KEY DEFAULT uuid_generate_v4(),
  voucher_id  UUID        NOT NULL REFERENCES public.vouchers(id) ON DELETE RESTRICT,
  booking_id  UUID        NULL REFERENCES public.bookings(id) ON DELETE SET NULL,
  kind        TEXT        NOT NULL CHECK (kind IN ('assign', 'consume', 'refund', 'cancel')),
  units       INTEGER     NOT NULL,
  note        TEXT        NULL,
  created_by  UUID        NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_voucher_movements_voucher ON public.voucher_movements (voucher_id, created_at);

-- -----------------------------------------------------------------
-- assign_voucher: admin assigns a voucher type to an owner.
-- Errors (raised as exceptions, mapped to HTTP by the API):
--   VOUCHER_TYPE_UNAVAILABLE  type missing, inactive or without price
--   VOUCHER_ALREADY_ACTIVE    owner still has services left in a voucher
-- -----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.assign_voucher(
  p_owner_id UUID,
  p_voucher_type_id UUID,
  p_actor_id UUID,
  p_notes TEXT DEFAULT NULL
)
RETURNS public.vouchers
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_type    public.voucher_types;
  v_voucher public.vouchers;
BEGIN
  -- Serialise every balance change of the same owner.
  PERFORM pg_advisory_xact_lock(hashtext('vouchers:' || p_owner_id::text));

  SELECT * INTO v_type FROM public.voucher_types WHERE id = p_voucher_type_id;
  IF NOT FOUND OR NOT v_type.is_active OR v_type.price_cents IS NULL THEN
    RAISE EXCEPTION 'VOUCHER_TYPE_UNAVAILABLE';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.vouchers
    WHERE owner_id = p_owner_id
      AND cancelled_at IS NULL
      AND services_used < services_total
  ) THEN
    RAISE EXCEPTION 'VOUCHER_ALREADY_ACTIVE';
  END IF;

  INSERT INTO public.vouchers (
    owner_id, voucher_type_id, name, services_total, price_cents, currency, notes, assigned_by
  ) VALUES (
    p_owner_id, v_type.id, v_type.name, v_type.services_count, v_type.price_cents,
    v_type.currency, NULLIF(btrim(p_notes), ''), p_actor_id
  )
  RETURNING * INTO v_voucher;

  INSERT INTO public.voucher_movements (voucher_id, kind, units, created_by)
  VALUES (v_voucher.id, 'assign', v_voucher.services_total, p_actor_id);

  RETURN v_voucher;
END;
$$;

-- -----------------------------------------------------------------
-- consume_voucher_for_booking: charges one service of the owner's voucher to
-- a booking that was just created. Oldest voucher with services left first
-- (normally there is only one; an older one can get a unit back by refund).
-- Errors: BOOKING_NOT_FOUND, BOOKING_ALREADY_PAID, NO_VOUCHER_BALANCE
-- -----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.consume_voucher_for_booking(
  p_booking_id UUID,
  p_actor_id UUID
)
RETURNS public.vouchers
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_booking public.bookings;
  v_voucher public.vouchers;
BEGIN
  SELECT * INTO v_booking FROM public.bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'BOOKING_NOT_FOUND';
  END IF;
  IF v_booking.voucher_id IS NOT NULL THEN
    RAISE EXCEPTION 'BOOKING_ALREADY_PAID';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('vouchers:' || v_booking.created_by::text));

  SELECT * INTO v_voucher
  FROM public.vouchers
  WHERE owner_id = v_booking.created_by
    AND cancelled_at IS NULL
    AND services_used < services_total
  ORDER BY created_at
  LIMIT 1
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NO_VOUCHER_BALANCE';
  END IF;

  UPDATE public.vouchers
  SET services_used = services_used + 1
  WHERE id = v_voucher.id
  RETURNING * INTO v_voucher;

  UPDATE public.bookings
  SET payment_method = 'voucher', voucher_id = v_voucher.id
  WHERE id = p_booking_id;

  INSERT INTO public.voucher_movements (voucher_id, booking_id, kind, units, created_by)
  VALUES (v_voucher.id, p_booking_id, 'consume', -1, p_actor_id);

  RETURN v_voucher;
END;
$$;

-- -----------------------------------------------------------------
-- refund_voucher_for_booking: admin confirms that the service of a cancelled
-- voucher-paid booking goes back to its voucher. Only once per booking.
-- Errors: BOOKING_NOT_FOUND, BOOKING_NOT_VOUCHER, BOOKING_NOT_CANCELLED,
--         BOOKING_ALREADY_REFUNDED
-- -----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.refund_voucher_for_booking(
  p_booking_id UUID,
  p_actor_id UUID,
  p_note TEXT DEFAULT NULL
)
RETURNS public.vouchers
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_booking public.bookings;
  v_voucher public.vouchers;
BEGIN
  SELECT * INTO v_booking FROM public.bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'BOOKING_NOT_FOUND';
  END IF;
  IF v_booking.voucher_id IS NULL THEN
    RAISE EXCEPTION 'BOOKING_NOT_VOUCHER';
  END IF;
  IF v_booking.status <> 'Cancelled' THEN
    RAISE EXCEPTION 'BOOKING_NOT_CANCELLED';
  END IF;
  IF v_booking.voucher_refunded_at IS NOT NULL THEN
    RAISE EXCEPTION 'BOOKING_ALREADY_REFUNDED';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('vouchers:' || v_booking.created_by::text));

  UPDATE public.vouchers
  SET services_used = services_used - 1
  WHERE id = v_booking.voucher_id
  RETURNING * INTO v_voucher;

  UPDATE public.bookings
  SET voucher_refunded_at = NOW(), voucher_refunded_by = p_actor_id
  WHERE id = p_booking_id;

  INSERT INTO public.voucher_movements (voucher_id, booking_id, kind, units, note, created_by)
  VALUES (v_voucher.id, p_booking_id, 'refund', 1, NULLIF(btrim(p_note), ''), p_actor_id);

  RETURN v_voucher;
END;
$$;

-- -----------------------------------------------------------------
-- cancel_voucher: admin cancels a voucher (e.g. assigned by mistake).
-- Remaining services are written off in the movements log.
-- Errors: VOUCHER_NOT_FOUND, VOUCHER_ALREADY_CANCELLED
-- -----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cancel_voucher(
  p_voucher_id UUID,
  p_actor_id UUID,
  p_note TEXT DEFAULT NULL
)
RETURNS public.vouchers
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_voucher public.vouchers;
BEGIN
  SELECT * INTO v_voucher FROM public.vouchers WHERE id = p_voucher_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'VOUCHER_NOT_FOUND';
  END IF;
  IF v_voucher.cancelled_at IS NOT NULL THEN
    RAISE EXCEPTION 'VOUCHER_ALREADY_CANCELLED';
  END IF;

  UPDATE public.vouchers
  SET cancelled_at = NOW(), cancelled_by = p_actor_id
  WHERE id = p_voucher_id
  RETURNING * INTO v_voucher;

  INSERT INTO public.voucher_movements (voucher_id, kind, units, note, created_by)
  VALUES (
    v_voucher.id, 'cancel', -(v_voucher.services_total - v_voucher.services_used),
    NULLIF(btrim(p_note), ''), p_actor_id
  );

  RETURN v_voucher;
END;
$$;

-- -----------------------------------------------------------------
-- API-only access: no client access to the tables, functions callable only by
-- the backend (service_role).
-- -----------------------------------------------------------------
ALTER TABLE public.vouchers          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.voucher_movements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.vouchers          FROM anon, authenticated;
REVOKE ALL ON TABLE public.voucher_movements FROM anon, authenticated;

REVOKE ALL ON FUNCTION public.assign_voucher(UUID, UUID, UUID, TEXT)          FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.consume_voucher_for_booking(UUID, UUID)         FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.refund_voucher_for_booking(UUID, UUID, TEXT)    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cancel_voucher(UUID, UUID, TEXT)                FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assign_voucher(UUID, UUID, UUID, TEXT)       TO service_role;
GRANT EXECUTE ON FUNCTION public.consume_voucher_for_booking(UUID, UUID)      TO service_role;
GRANT EXECUTE ON FUNCTION public.refund_voucher_for_booking(UUID, UUID, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.cancel_voucher(UUID, UUID, TEXT)             TO service_role;
