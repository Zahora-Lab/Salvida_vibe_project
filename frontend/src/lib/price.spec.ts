import { describe, expect, it } from 'vitest';
import { centsToInput, formatPrice, parsePriceInput, voucherSavingPercent } from './price';

describe('parsePriceInput', () => {
  it('accepts integers and 1-2 decimals with comma or dot', () => {
    expect(parsePriceInput('45')).toBe(4500);
    expect(parsePriceInput('45,5')).toBe(4550);
    expect(parsePriceInput('45.50')).toBe(4550);
    expect(parsePriceInput(' 30 € ')).toBe(3000);
  });

  it('accepts a thousands dot with a decimal comma', () => {
    expect(parsePriceInput('1.234,56')).toBe(123456);
  });

  it('rejects empty, zero, text and more than 2 decimals', () => {
    expect(parsePriceInput('')).toBeNull();
    expect(parsePriceInput('0')).toBeNull();
    expect(parsePriceInput('abc')).toBeNull();
    expect(parsePriceInput('12,345')).toBeNull();
  });
});

describe('formatting', () => {
  it('formats cents as euros for display and for inputs', () => {
    expect(formatPrice(4550)).toMatch(/^45,50\s€$/);
    expect(centsToInput(4500)).toBe('45,00');
    expect(centsToInput(null)).toBe('');
  });
});

describe('voucherSavingPercent', () => {
  it('compares the voucher with paying each service at the unit price', () => {
    expect(voucherSavingPercent(20000, 5, 4500)).toBe(11);
  });

  it('returns null when it cannot compare', () => {
    expect(voucherSavingPercent(null, 5, 4500)).toBeNull();
    expect(voucherSavingPercent(20000, 5, null)).toBeNull();
  });
});
