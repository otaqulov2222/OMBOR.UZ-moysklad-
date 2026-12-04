import { describe, it, expect } from 'vitest';
import {
  DEFAULT_CHART_OF_ACCOUNTS,
  validateBalancedJournalLines,
  computeAgingBucket,
  convertCurrencyAmount,
  computeFxDifference,
  computePaymentAllocationResult,
} from './finance.js';

describe('Phase 7 Finance & Accounting Domain Calculations', () => {
  it('validates balanced double-entry journal lines accurately with Decimal precision', () => {
    const valid = validateBalancedJournalLines([
      { accountId: '1010', debit: '125000.55', credit: '0' },
      { accountId: '4010', debit: '0', credit: '111607.63' },
      { accountId: '2210', debit: '0', credit: '13392.92' },
    ]);
    expect(valid.valid).toBe(true);
    expect(valid.totalDebit).toBe('125000.5500');
    expect(valid.totalCredit).toBe('125000.5500');

    const unbalanced = validateBalancedJournalLines([
      { accountId: '1010', debit: '100', credit: '0' },
      { accountId: '4010', debit: '0', credit: '99.99' },
    ]);
    expect(unbalanced.valid).toBe(false);

    const bothSides = validateBalancedJournalLines([
      { accountId: '1010', debit: '50', credit: '50' },
      { accountId: '4010', debit: '50', credit: '50' },
    ]);
    expect(bothSides.valid).toBe(false);
  });

  it('computes receivables/payables aging buckets deterministically', () => {
    const asOf = new Date('2026-12-01T12:00:00Z');
    expect(computeAgingBucket(null, asOf)).toBe('CURRENT');
    expect(computeAgingBucket(new Date('2026-12-05T12:00:00Z'), asOf)).toBe('CURRENT');
    expect(computeAgingBucket(new Date('2026-11-20T12:00:00Z'), asOf)).toBe('DAYS_0_30');
    expect(computeAgingBucket(new Date('2026-10-15T12:00:00Z'), asOf)).toBe('DAYS_31_60');
    expect(computeAgingBucket(new Date('2026-09-10T12:00:00Z'), asOf)).toBe('DAYS_61_90');
    expect(computeAgingBucket(new Date('2026-06-01T12:00:00Z'), asOf)).toBe('DAYS_90_PLUS');
  });

  it('converts currencies, detects FX gain/loss, and guards invoice overpayment', () => {
    expect(convertCurrencyAmount('100', '12850')).toBe('1285000.0000');
    expect(() => convertCurrencyAmount('100', '0')).toThrow();

    const gain = computeFxDifference('1280000', '1285000');
    expect(gain.diff).toBe('5000.0000');
    expect(gain.isGain).toBe(true);

    const loss = computeFxDifference('1285000', '1275000');
    expect(loss.diff).toBe('-10000.0000');
    expect(loss.isGain).toBe(false);

    const partial = computePaymentAllocationResult({ invoiceTotal: '500', alreadyPaid: '100', allocationAmount: '200' });
    expect(partial.valid).toBe(true);
    expect(partial.status).toBe('PARTIALLY_PAID');
    expect(partial.remaining).toBe('200.0000');

    const full = computePaymentAllocationResult({ invoiceTotal: '500', alreadyPaid: '300', allocationAmount: '200' });
    expect(full.valid).toBe(true);
    expect(full.status).toBe('PAID');

    const over = computePaymentAllocationResult({ invoiceTotal: '500', alreadyPaid: '300', allocationAmount: '250' });
    expect(over.valid).toBe(false);
  });

  it('defines unique Chart of Accounts system codes', () => {
    const codes = DEFAULT_CHART_OF_ACCOUNTS.map((a) => a.code);
    expect(new Set(codes).size).toBe(codes.length);
    expect(codes).toContain('1010');
    expect(codes).toContain('1210');
    expect(codes).toContain('2110');
    expect(codes).toContain('4010');
    expect(codes).toContain('5010');
  });
});
