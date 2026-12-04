import { describe, expect, it } from 'vitest';
import {
  computeLoyaltyEarnPoints,
  computeProportionalLoyaltyClawback,
  computeRfmEvaluation,
  findDuplicateCustomer,
  normalizePhone,
} from './crm.js';

describe('CRM Shared Domain Helpers (Phone, Dedup, RFM, Loyalty)', () => {
  it('normalizes Uzbekistan and international phone numbers to E.164', () => {
    expect(normalizePhone('+998 90 123-45-67')).toEqual({
      normalizedPhone: '+998901234567',
      phoneE164: '+998901234567',
    });
    expect(normalizePhone('998901234567')).toEqual({
      normalizedPhone: '+998901234567',
      phoneE164: '+998901234567',
    });
    expect(normalizePhone('901234567')).toEqual({
      normalizedPhone: '+998901234567',
      phoneE164: '+998901234567',
    });
    expect(normalizePhone('0901234567')).toEqual({
      normalizedPhone: '+998901234567',
      phoneE164: '+998901234567',
    });
    expect(normalizePhone('123')).toEqual({
      normalizedPhone: null,
      phoneE164: null,
    });
  });

  it('detects duplicate customers by normalized phone, INN, or email while ignoring archived/self', () => {
    const existing = [
      { id: '1', phoneE164: '+998901112233', inn: '301112233', email: 'a@corp.uz', isArchived: false },
      { id: '2', phoneE164: '+998909998877', inn: '309998877', email: 'old@corp.uz', isArchived: true },
    ];

    expect(findDuplicateCustomer(existing, { phone: '90 111 22 33' })?.reason).toBe('PHONE');
    expect(findDuplicateCustomer(existing, { inn: '301112233' })?.reason).toBe('INN');
    expect(findDuplicateCustomer(existing, { email: 'A@CORP.UZ' })?.reason).toBe('EMAIL');
    expect(findDuplicateCustomer(existing, { phone: '90 111 22 33', excludeId: '1' })).toBeNull();
    expect(findDuplicateCustomer(existing, { phone: '+998909998877' })).toBeNull();
  });

  it('computes RFM scores and segments deterministically across tiers', () => {
    const now = new Date('2026-12-01T00:00:00Z');
    const champ = computeRfmEvaluation({
      lastPurchaseAt: new Date('2026-11-25T00:00:00Z'),
      frequency: 12,
      netMonetary: '6000000',
      now,
    });
    expect(champ.segment).toBe('CHAMPIONS');
    expect(champ.rfmCode).toBe('555');

    const newCust = computeRfmEvaluation({
      lastPurchaseAt: new Date('2026-11-28T00:00:00Z'),
      frequency: 1,
      netMonetary: '250000',
      now,
    });
    expect(newCust.segment).toBe('NEW_CUSTOMERS');

    const cannotLose = computeRfmEvaluation({
      lastPurchaseAt: new Date('2026-03-01T00:00:00Z'),
      frequency: 11,
      netMonetary: '7000000',
      now,
    });
    expect(cannotLose.segment).toBe('CANNOT_LOSE_THEM');

    const lost = computeRfmEvaluation({
      lastPurchaseAt: null,
      frequency: 0,
      netMonetary: '0',
      now,
    });
    expect(lost.segment).toBe('LOST');
  });

  it('calculates loyalty earn and proportional partial-return clawback in Decimal', () => {
    expect(
      computeLoyaltyEarnPoints({
        eligibleAmount: '100000',
        totalAmount: '100000',
        minPurchaseAmount: '50000',
        earnPercent: '5',
      })
    ).toBe('5000.0000');

    expect(
      computeLoyaltyEarnPoints({
        eligibleAmount: '40000',
        totalAmount: '40000',
        minPurchaseAmount: '50000',
        earnPercent: '5',
      })
    ).toBe('0.0000');

    expect(
      computeProportionalLoyaltyClawback({
        originalEarnedPoints: '5000',
        alreadyReversedPoints: '0',
        refundAmount: '25000',
        originalSaleTotal: '100000',
        isFullReturn: false,
      })
    ).toBe('1250.0000');

    // Cap prevents over-clawback after cumulative partial returns
    expect(
      computeProportionalLoyaltyClawback({
        originalEarnedPoints: '5000',
        alreadyReversedPoints: '4500',
        refundAmount: '50000',
        originalSaleTotal: '100000',
        isFullReturn: true,
      })
    ).toBe('500.0000');
  });
});
