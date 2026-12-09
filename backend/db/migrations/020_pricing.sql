-- Issue #69 — Pricing model: unit service price + voucher catalogue (bonos).
--
-- Business rules (agreed with the client, 2026-12):
--   * One fixed price per service, the same for every service_reason.
--   * Prices are final, VAT included.
--   * Vouchers (bonos) of N services are the volume discount. Initially 5 and 10
--     services; more types will be added from the admin screen.
--   * The price is frozen on each booking when it is created, so later tariff
--     changes never alter existing bookings (or their receipts, #70).
--   * Assigning/consuming vouchers and choosing the payment method on a booking
--     are out of scope here (#71).
--
-- Amounts are stored as integer cents + ISO-4217 currency code. This avoids
-- floating-point rounding and matches what payment gateways (Stripe, Redsys)
-- expect, so a future online payment integration needs no data migration.

-- -----------------------------------------------------------------
-- service_prices: insert-only history of the unit price.
-- The current price is the row with the latest valid_from <= now().
-- -----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.service_prices (
  id            UUID        PRIMARY KEY DEFAULT uuid_generate_v4(),
  amount_cents  INTEGER     NOT NULL CHECK (amount_cents > 0),
  currency      TEXT        NOT NULL DEFAULT 'EUR' CHECK (currency ~ '^[A-Z]{3}$'),
  valid_from    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by    UUID        REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_service_prices_valid_from
  ON public.service_prices (valid_from DESC);

-- -----------------------------------------------------------------
-- voucher_types: catalogue of bonos (N services for a fixed price).
-- Never deleted once #71 references them: deactivate instead.
-- price_cents may be NULL only while the type is inactive (the seeded types
-- below wait for the admin to set their real price).
-- -----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.voucher_types (
  id              UUID        PRIMARY KEY DEFAULT uuid_generate_v4(),
  name            TEXT        NOT NULL CHECK (length(btrim(name)) > 0),
  services_count  INTEGER     NOT NULL CHECK (services_count > 0),
  price_cents     INTEGER     NULL CHECK (price_cents IS NULL OR price_cents > 0),
  currency        TEXT        NOT NULL DEFAULT 'EUR' CHECK (currency ~ '^[A-Z]{3}$'),
  is_active       BOOLEAN     NOT NULL DEFAULT FALSE,
  sort_order      INTEGER     NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT voucher_types_active_needs_price
    CHECK (is_active = FALSE OR price_cents IS NOT NULL)
);

-- Own trigger function: public.update_updated_at_column() from 001 does not
-- exist in every environment (production only has storage's internal one).
CREATE OR REPLACE FUNCTION public.voucher_types_set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS voucher_types_set_updated_at ON public.voucher_types;
CREATE TRIGGER voucher_types_set_updated_at
  BEFORE UPDATE ON public.voucher_types
  FOR EACH ROW EXECUTE FUNCTION public.voucher_types_set_updated_at();

-- Seed the two initial voucher types, inactive and without price.
INSERT INTO public.voucher_types (name, services_count, sort_order)
SELECT v.name, v.services_count, v.sort_order
FROM (VALUES ('Bono 5 servicios', 5, 10), ('Bono 10 servicios', 10, 20)) AS v(name, services_count, sort_order)
WHERE NOT EXISTS (SELECT 1 FROM public.voucher_types);

-- -----------------------------------------------------------------
-- bookings: price frozen at creation time.
-- NULL = booking created before #69 or while no price was configured.
-- -----------------------------------------------------------------
ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS unit_price_cents INTEGER NULL CHECK (unit_price_cents IS NULL OR unit_price_cents > 0),
  ADD COLUMN IF NOT EXISTS currency         TEXT    NULL CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$');

-- -----------------------------------------------------------------
-- API-only access (same policy as bookings in 019): the FastAPI backend
-- uses the service-role key; clients cannot touch these tables directly.
-- -----------------------------------------------------------------
ALTER TABLE public.service_prices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.voucher_types  ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.service_prices FROM anon, authenticated;
REVOKE ALL ON TABLE public.voucher_types  FROM anon, authenticated;
