-- Issues #70 / #98 — Invoices (facturas).
--
-- Business rules (agreed with the client, 2026-12-11):
--   * Two kinds of payment, two kinds of invoice:
--       - single payment  → one invoice per service, issued when the booking
--                           is completed (kind = 'service').
--       - voucher (bono)  → one invoice for the voucher purchase, issued when
--                           the voucher is assigned, showing the voucher type
--                           and its price (kind = 'voucher').
--   * Prices are VAT included; the invoice shows base + VAT (rate in
--     billing_settings, 21 % for now — to be confirmed with the accountant).
--   * Correlative numbering per series and year: F-2026-00001, R-2026-00001.
--   * An issued invoice is never edited nor deleted. It is corrected with a
--     rectifying invoice (kind = 'rectificative'):
--       - 'substitution'  → the rectificative replaces the original with the
--                           corrected data (recipient, concept, amount).
--       - 'cancellation'  → the rectificative cancels the original (negative
--                           amounts).
--     The original is then marked status = 'rectified'.
--   * Issuer data and the recipient's fiscal data are editable by admins;
--     every invoice keeps a snapshot taken when it was issued.
--   * Verifactu (record hash chain, QR, submission to AEAT) is pending (#98).

-- -----------------------------------------------------------------
-- billing_settings: single row with the issuer data and numbering series.
-- -----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.billing_settings (
  id                    SMALLINT     PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  issuer_name           TEXT         NOT NULL,
  issuer_tax_id         TEXT         NOT NULL,
  issuer_address        TEXT         NOT NULL DEFAULT '',
  issuer_postal_code    TEXT         NOT NULL DEFAULT '',
  issuer_city           TEXT         NOT NULL DEFAULT '',
  issuer_province       TEXT         NOT NULL DEFAULT '',
  issuer_phone          TEXT         NOT NULL DEFAULT '',
  issuer_email          TEXT         NOT NULL DEFAULT '',
  vat_rate              NUMERIC(5,2) NOT NULL DEFAULT 21 CHECK (vat_rate >= 0 AND vat_rate < 100),
  invoice_series        TEXT         NOT NULL DEFAULT 'F' CHECK (invoice_series ~ '^[A-Z0-9]{1,5}$'),
  rectificative_series  TEXT         NOT NULL DEFAULT 'R' CHECK (rectificative_series ~ '^[A-Z0-9]{1,5}$'),
  updated_at            TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_by            UUID         NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  CONSTRAINT billing_series_differ CHECK (invoice_series <> rectificative_series)
);

-- Placeholder issuer data until the client gives the real ones (editable in Administración).
INSERT INTO public.billing_settings (id, issuer_name, issuer_tax_id, issuer_city, issuer_province, issuer_phone, issuer_email)
VALUES (1, 'Salvida S.L.', 'B12345678', 'San Fernando', 'Cádiz', '644572604', 'info@salvida.es')
ON CONFLICT (id) DO NOTHING;

-- -----------------------------------------------------------------
-- billing_profiles: fiscal data of each responsible user (invoice recipient).
-- If missing, invoices fall back to the profile name + DNI.
-- -----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.billing_profiles (
  owner_id     UUID        PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  legal_name   TEXT        NOT NULL CHECK (length(btrim(legal_name)) > 0),
  tax_id       TEXT        NOT NULL DEFAULT '',
  address      TEXT        NOT NULL DEFAULT '',
  postal_code  TEXT        NOT NULL DEFAULT '',
  city         TEXT        NOT NULL DEFAULT '',
  province     TEXT        NOT NULL DEFAULT '',
  country      TEXT        NOT NULL DEFAULT 'España',
  email        TEXT        NOT NULL DEFAULT '',
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by   UUID        NULL REFERENCES public.profiles(id) ON DELETE SET NULL
);

-- -----------------------------------------------------------------
-- invoices
-- -----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.invoices (
  id                    UUID         PRIMARY KEY DEFAULT uuid_generate_v4(),
  series                TEXT         NOT NULL,
  year                  INTEGER      NOT NULL,
  number                INTEGER      NOT NULL CHECK (number > 0),
  invoice_number        TEXT         NOT NULL UNIQUE,
  kind                  TEXT         NOT NULL CHECK (kind IN ('service', 'voucher', 'rectificative')),
  rectification_type    TEXT         NULL CHECK (rectification_type IN ('substitution', 'cancellation')),
  status                TEXT         NOT NULL DEFAULT 'issued' CHECK (status IN ('issued', 'rectified')),
  issue_date            DATE         NOT NULL,
  -- RESTRICT: a client with invoices can't be deleted (fiscal records must be kept).
  owner_id              UUID         NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  booking_id            UUID         NULL REFERENCES public.bookings(id) ON DELETE RESTRICT,
  voucher_id            UUID         NULL REFERENCES public.vouchers(id) ON DELETE RESTRICT,
  rectifies_invoice_id  UUID         NULL REFERENCES public.invoices(id) ON DELETE RESTRICT,
  rectification_reason  TEXT         NULL,
  -- issuer snapshot
  issuer_name           TEXT         NOT NULL,
  issuer_tax_id         TEXT         NOT NULL,
  issuer_address        TEXT         NOT NULL,
  issuer_phone          TEXT         NOT NULL,
  issuer_email          TEXT         NOT NULL,
  -- recipient snapshot
  recipient_name        TEXT         NOT NULL,
  recipient_tax_id      TEXT         NOT NULL,
  recipient_address     TEXT         NOT NULL,
  recipient_email       TEXT         NOT NULL,
  -- content and amounts (cents)
  concept               TEXT         NOT NULL,
  detail                TEXT         NULL,
  base_cents            INTEGER      NOT NULL,
  vat_rate              NUMERIC(5,2) NOT NULL,
  vat_cents             INTEGER      NOT NULL,
  total_cents           INTEGER      NOT NULL,
  currency              TEXT         NOT NULL DEFAULT 'EUR',
  -- No FK on purpose: removing an admin must not touch issued invoices.
  created_by            UUID         NULL,
  created_at            TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  CONSTRAINT invoices_number_unique UNIQUE (series, year, number),
  CONSTRAINT invoices_amounts_add_up CHECK (base_cents + vat_cents = total_cents),
  CONSTRAINT invoices_kind_links CHECK (
    (kind = 'service'       AND booking_id IS NOT NULL AND rectifies_invoice_id IS NULL AND rectification_type IS NULL) OR
    (kind = 'voucher'       AND voucher_id IS NOT NULL AND rectifies_invoice_id IS NULL AND rectification_type IS NULL) OR
    (kind = 'rectificative' AND rectifies_invoice_id IS NOT NULL AND rectification_type IS NOT NULL)
  )
);

-- One original invoice per booking / voucher, and only one valid ('issued') at a time.
CREATE UNIQUE INDEX IF NOT EXISTS invoices_one_service_per_booking
  ON public.invoices (booking_id) WHERE kind = 'service';
CREATE UNIQUE INDEX IF NOT EXISTS invoices_one_voucher_invoice
  ON public.invoices (voucher_id) WHERE kind = 'voucher';
CREATE UNIQUE INDEX IF NOT EXISTS invoices_one_valid_per_booking
  ON public.invoices (booking_id) WHERE status = 'issued' AND booking_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS invoices_one_valid_per_voucher
  ON public.invoices (voucher_id) WHERE status = 'issued' AND voucher_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_invoices_owner ON public.invoices (owner_id, issue_date DESC);
CREATE INDEX IF NOT EXISTS idx_invoices_issue_date ON public.invoices (issue_date DESC, number DESC);

-- -----------------------------------------------------------------
-- Immutability: an invoice can't be deleted, and the only change allowed is
-- issued → rectified (done by the rectification functions).
-- -----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.invoices_guard_immutable()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'INVOICE_IMMUTABLE';
  END IF;
  IF NEW.status = 'rectified' AND OLD.status = 'issued'
     AND (to_jsonb(NEW) - 'status') = (to_jsonb(OLD) - 'status') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'INVOICE_IMMUTABLE';
END;
$$;

DROP TRIGGER IF EXISTS invoices_guard_immutable ON public.invoices;
CREATE TRIGGER invoices_guard_immutable
  BEFORE UPDATE OR DELETE ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.invoices_guard_immutable();

-- -----------------------------------------------------------------
-- Internal helpers
-- -----------------------------------------------------------------

-- Today in Spain (invoices are dated in local time).
CREATE OR REPLACE FUNCTION public._invoice_today()
RETURNS DATE
LANGUAGE sql
STABLE
SET search_path = ''
AS $$ SELECT (NOW() AT TIME ZONE 'Europe/Madrid')::date $$;

-- Next number of a series in a year. Must be called inside the issuing
-- transaction: the advisory lock serialises concurrent issuers.
CREATE OR REPLACE FUNCTION public._next_invoice_number(p_series TEXT, p_year INTEGER)
RETURNS INTEGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_next INTEGER;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('invoices:' || p_series || ':' || p_year::text));
  SELECT COALESCE(MAX(number), 0) + 1 INTO v_next
  FROM public.invoices WHERE series = p_series AND year = p_year;
  RETURN v_next;
END;
$$;

CREATE OR REPLACE FUNCTION public._join_address(VARIADIC parts TEXT[])
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$ SELECT COALESCE(string_agg(btrim(p), ', '), '') FROM unnest(parts) AS p WHERE btrim(COALESCE(p, '')) <> '' $$;

-- Inserts an invoice with the next number of its series, taking the issuer
-- snapshot from billing_settings and the recipient snapshot from the owner's
-- billing profile (fallback: profile name + DNI).
CREATE OR REPLACE FUNCTION public._insert_invoice(
  p_series TEXT,
  p_kind TEXT,
  p_rectification_type TEXT,
  p_owner_id UUID,
  p_booking_id UUID,
  p_voucher_id UUID,
  p_rectifies UUID,
  p_reason TEXT,
  p_recipient_name TEXT,
  p_recipient_tax_id TEXT,
  p_recipient_address TEXT,
  p_recipient_email TEXT,
  p_concept TEXT,
  p_detail TEXT,
  p_total_cents INTEGER,
  p_vat_rate NUMERIC,
  p_actor UUID
)
RETURNS public.invoices
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_settings public.billing_settings;
  v_today    DATE := public._invoice_today();
  v_year     INTEGER := EXTRACT(YEAR FROM public._invoice_today())::int;
  v_number   INTEGER;
  v_base     INTEGER;
  v_invoice  public.invoices;
BEGIN
  SELECT * INTO v_settings FROM public.billing_settings WHERE id = 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'BILLING_NOT_CONFIGURED';
  END IF;

  v_number := public._next_invoice_number(p_series, v_year);
  v_base := ROUND(p_total_cents / (1 + p_vat_rate / 100.0))::int;

  INSERT INTO public.invoices (
    series, year, number, invoice_number, kind, rectification_type, issue_date,
    owner_id, booking_id, voucher_id, rectifies_invoice_id, rectification_reason,
    issuer_name, issuer_tax_id, issuer_address, issuer_phone, issuer_email,
    recipient_name, recipient_tax_id, recipient_address, recipient_email,
    concept, detail, base_cents, vat_rate, vat_cents, total_cents, created_by
  ) VALUES (
    p_series, v_year, v_number,
    p_series || '-' || v_year::text || '-' || lpad(v_number::text, 5, '0'),
    p_kind, p_rectification_type, v_today,
    p_owner_id, p_booking_id, p_voucher_id, p_rectifies, NULLIF(btrim(p_reason), ''),
    v_settings.issuer_name, v_settings.issuer_tax_id,
    public._join_address(v_settings.issuer_address, btrim(v_settings.issuer_postal_code || ' ' || v_settings.issuer_city),
                         v_settings.issuer_province),
    v_settings.issuer_phone, v_settings.issuer_email,
    p_recipient_name, COALESCE(p_recipient_tax_id, ''), COALESCE(p_recipient_address, ''), COALESCE(p_recipient_email, ''),
    p_concept, p_detail, v_base, p_vat_rate, p_total_cents - v_base, p_total_cents, p_actor
  )
  RETURNING * INTO v_invoice;
  RETURN v_invoice;
END;
$$;

-- Recipient snapshot of an owner: (name, tax_id, address, email).
CREATE OR REPLACE FUNCTION public._invoice_recipient(p_owner_id UUID)
RETURNS TABLE (name TEXT, tax_id TEXT, address TEXT, email TEXT)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT
    COALESCE(NULLIF(btrim(bp.legal_name), ''), NULLIF(btrim(concat_ws(' ', p.first_name, p.last_name)), ''), 'Cliente'),
    COALESCE(NULLIF(btrim(bp.tax_id), ''), p.dni, ''),
    COALESCE(public._join_address(bp.address, btrim(COALESCE(bp.postal_code, '') || ' ' || COALESCE(bp.city, '')),
                                  bp.province, bp.country), ''),
    COALESCE(NULLIF(btrim(bp.email), ''), p.email, '')
  FROM public.profiles p
  LEFT JOIN public.billing_profiles bp ON bp.owner_id = p.id
  WHERE p.id = p_owner_id
$$;

-- -----------------------------------------------------------------
-- issue_service_invoice: invoice of a completed single-payment booking.
-- Idempotent: returns the existing one if already issued.
-- Errors: BOOKING_NOT_FOUND, BOOKING_NOT_COMPLETED, BOOKING_PAID_WITH_VOUCHER,
--         BOOKING_NO_PRICE
-- -----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.issue_service_invoice(p_booking_id UUID, p_actor_id UUID)
RETURNS public.invoices
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  b          public.bookings;
  v_existing public.invoices;
  v_settings public.billing_settings;
  r          RECORD;
  v_prm_name TEXT;
BEGIN
  SELECT * INTO b FROM public.bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'BOOKING_NOT_FOUND'; END IF;

  SELECT * INTO v_existing FROM public.invoices WHERE booking_id = p_booking_id AND kind = 'service';
  IF FOUND THEN RETURN v_existing; END IF;

  IF b.status <> 'Completed' THEN RAISE EXCEPTION 'BOOKING_NOT_COMPLETED'; END IF;
  IF b.payment_method = 'voucher' THEN RAISE EXCEPTION 'BOOKING_PAID_WITH_VOUCHER'; END IF;
  IF b.unit_price_cents IS NULL THEN RAISE EXCEPTION 'BOOKING_NO_PRICE'; END IF;

  SELECT * INTO v_settings FROM public.billing_settings WHERE id = 1;
  SELECT * INTO r FROM public._invoice_recipient(b.created_by);
  SELECT name INTO v_prm_name FROM public.prms WHERE id = b.prm_id;

  RETURN public._insert_invoice(
    v_settings.invoice_series, 'service', NULL, b.created_by, b.id, NULL, NULL, NULL,
    r.name, r.tax_id, r.address, r.email,
    'Servicio de acompañamiento y movilización',
    'Servicio del ' || to_char(b.date, 'DD/MM/YYYY') || ', ' || left(b.start_time::text, 5) || '-' || left(b.end_time::text, 5)
      || COALESCE('. Usuario del servicio: ' || v_prm_name, ''),
    b.unit_price_cents, v_settings.vat_rate, p_actor_id
  );
END;
$$;

-- -----------------------------------------------------------------
-- issue_voucher_invoice: invoice of a voucher purchase.
-- Idempotent. Errors: VOUCHER_NOT_FOUND
-- -----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.issue_voucher_invoice(p_voucher_id UUID, p_actor_id UUID)
RETURNS public.invoices
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v          public.vouchers;
  v_existing public.invoices;
  v_settings public.billing_settings;
  r          RECORD;
BEGIN
  SELECT * INTO v FROM public.vouchers WHERE id = p_voucher_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'VOUCHER_NOT_FOUND'; END IF;

  SELECT * INTO v_existing FROM public.invoices WHERE voucher_id = p_voucher_id AND kind = 'voucher';
  IF FOUND THEN RETURN v_existing; END IF;

  SELECT * INTO v_settings FROM public.billing_settings WHERE id = 1;
  SELECT * INTO r FROM public._invoice_recipient(v.owner_id);

  RETURN public._insert_invoice(
    v_settings.invoice_series, 'voucher', NULL, v.owner_id, NULL, v.id, NULL, NULL,
    r.name, r.tax_id, r.address, r.email,
    v.name,
    'Bono de ' || v.services_total || ' servicios de acompañamiento y movilización',
    v.price_cents, v_settings.vat_rate, p_actor_id
  );
END;
$$;

-- -----------------------------------------------------------------
-- rectify_invoice: corrects an issued invoice with a substitution
-- rectificative. NULL arguments keep the original value.
-- Errors: INVOICE_NOT_FOUND, INVOICE_NOT_ISSUED, INVALID_AMOUNT
-- -----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rectify_invoice(
  p_invoice_id UUID,
  p_actor_id UUID,
  p_reason TEXT,
  p_recipient_name TEXT DEFAULT NULL,
  p_recipient_tax_id TEXT DEFAULT NULL,
  p_recipient_address TEXT DEFAULT NULL,
  p_recipient_email TEXT DEFAULT NULL,
  p_concept TEXT DEFAULT NULL,
  p_detail TEXT DEFAULT NULL,
  p_total_cents INTEGER DEFAULT NULL
)
RETURNS public.invoices
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  o          public.invoices;
  v_settings public.billing_settings;
  v_new      public.invoices;
BEGIN
  SELECT * INTO o FROM public.invoices WHERE id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'INVOICE_NOT_FOUND'; END IF;
  IF o.status <> 'issued' THEN RAISE EXCEPTION 'INVOICE_NOT_ISSUED'; END IF;
  IF p_total_cents IS NOT NULL AND p_total_cents < 0 THEN RAISE EXCEPTION 'INVALID_AMOUNT'; END IF;

  SELECT * INTO v_settings FROM public.billing_settings WHERE id = 1;

  UPDATE public.invoices SET status = 'rectified' WHERE id = o.id;

  v_new := public._insert_invoice(
    v_settings.rectificative_series, 'rectificative', 'substitution',
    o.owner_id, o.booking_id, o.voucher_id, o.id, p_reason,
    COALESCE(NULLIF(btrim(p_recipient_name), ''), o.recipient_name),
    COALESCE(p_recipient_tax_id, o.recipient_tax_id),
    COALESCE(p_recipient_address, o.recipient_address),
    COALESCE(p_recipient_email, o.recipient_email),
    COALESCE(NULLIF(btrim(p_concept), ''), o.concept),
    COALESCE(p_detail, o.detail),
    COALESCE(p_total_cents, o.total_cents),
    o.vat_rate, p_actor_id
  );
  RETURN v_new;
END;
$$;

-- -----------------------------------------------------------------
-- cancel_invoice: cancels an issued invoice with a rectificative of the
-- opposite amounts. Errors: INVOICE_NOT_FOUND, INVOICE_NOT_ISSUED
-- -----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cancel_invoice(p_invoice_id UUID, p_actor_id UUID, p_reason TEXT)
RETURNS public.invoices
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  o          public.invoices;
  v_settings public.billing_settings;
BEGIN
  SELECT * INTO o FROM public.invoices WHERE id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'INVOICE_NOT_FOUND'; END IF;
  IF o.status <> 'issued' THEN RAISE EXCEPTION 'INVOICE_NOT_ISSUED'; END IF;

  SELECT * INTO v_settings FROM public.billing_settings WHERE id = 1;

  UPDATE public.invoices SET status = 'rectified' WHERE id = o.id;

  RETURN public._insert_invoice(
    v_settings.rectificative_series, 'rectificative', 'cancellation',
    o.owner_id, o.booking_id, o.voucher_id, o.id, p_reason,
    o.recipient_name, o.recipient_tax_id, o.recipient_address, o.recipient_email,
    o.concept, o.detail, -o.total_cents, o.vat_rate, p_actor_id
  );
END;
$$;

-- -----------------------------------------------------------------
-- API-only access
-- -----------------------------------------------------------------
ALTER TABLE public.billing_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.billing_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoices         ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.billing_settings FROM anon, authenticated;
REVOKE ALL ON TABLE public.billing_profiles FROM anon, authenticated;
REVOKE ALL ON TABLE public.invoices         FROM anon, authenticated;

REVOKE ALL ON FUNCTION public._next_invoice_number(TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._insert_invoice(TEXT, TEXT, TEXT, UUID, UUID, UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, INTEGER, NUMERIC, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._invoice_recipient(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.issue_service_invoice(UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.issue_voucher_invoice(UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rectify_invoice(UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cancel_invoice(UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.issue_service_invoice(UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.issue_voucher_invoice(UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.rectify_invoice(UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.cancel_invoice(UUID, UUID, TEXT) TO service_role;
