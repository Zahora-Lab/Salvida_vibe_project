/**
 * Prices travel as integer cents + ISO-4217 currency (see migration 020).
 * These helpers are the only place that converts to/from what the user types.
 */

const DEFAULT_CURRENCY = 'EUR';

/** 4500 → "45,00 €" */
export function formatPrice(cents: number, currency: string = DEFAULT_CURRENCY): string {
  return new Intl.NumberFormat('es-ES', { style: 'currency', currency }).format(cents / 100);
}

/** 4500 → "45,00" (for prefilling an input) */
export function centsToInput(cents: number | null | undefined): string {
  if (cents == null) return '';
  return (cents / 100).toFixed(2).replace('.', ',');
}

/**
 * Parses what the user typed in euros ("45", "45,5", "45.50", "1.234,56") into cents.
 * Returns null when it is not a valid positive amount with at most 2 decimals.
 */
export function parsePriceInput(raw: string): number | null {
  let v = raw.trim().replace(/\s|€/g, '');
  if (!v) return null;
  // "1.234,56" → thousands dot + decimal comma
  if (v.includes(',') && v.includes('.')) v = v.replace(/\./g, '');
  v = v.replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(v)) return null;
  const cents = Math.round(Number(v) * 100);
  return cents > 0 ? cents : null;
}

/** % saved per service with a voucher vs paying the unit price. Null if not comparable. */
export function voucherSavingPercent(
  voucherPriceCents: number | null,
  servicesCount: number,
  unitPriceCents: number | null | undefined,
): number | null {
  if (voucherPriceCents == null || !unitPriceCents || servicesCount <= 0) return null;
  const full = unitPriceCents * servicesCount;
  return Math.round(((full - voucherPriceCents) / full) * 100);
}
