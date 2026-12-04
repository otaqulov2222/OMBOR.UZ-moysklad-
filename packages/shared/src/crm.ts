import { d, type DecimalInput } from './decimal.js';

export type RfmSegmentCode =
  | 'CHAMPIONS'
  | 'LOYAL_CUSTOMERS'
  | 'POTENTIAL_LOYALISTS'
  | 'NEW_CUSTOMERS'
  | 'PROMISING'
  | 'NEED_ATTENTION'
  | 'AT_RISK'
  | 'CANNOT_LOSE_THEM'
  | 'HIBERNATING'
  | 'LOST';

export interface RfmRuleConfig {
  rulesVersion: string;
  recencyThresholdsDays: [number, number, number, number]; // <=30 -> 5, <=60 -> 4, <=90 -> 3, <=180 -> 2, >180 -> 1
  frequencyThresholds: [number, number, number, number]; // >=10 -> 5, >=6 -> 4, >=3 -> 3, >=2 -> 2, 1 -> 1
  monetaryThresholds: [number, number, number, number]; // >=5000000 -> 5, >=2000000 -> 4, >=500000 -> 3, >=100000 -> 2
}

export const DEFAULT_RFM_RULES: RfmRuleConfig = {
  rulesVersion: 'v1',
  recencyThresholdsDays: [30, 60, 90, 180],
  frequencyThresholds: [10, 6, 3, 2],
  monetaryThresholds: [5_000_000, 2_000_000, 500_000, 100_000],
};

/**
 * Normalizes phone numbers into canonical E.164 format (+998XXXXXXXXX for Uzbekistan local numbers).
 * Returns null values for blank or unparseable short strings (<7 digits).
 */
export function normalizePhone(raw?: string | null): { normalizedPhone: string | null; phoneE164: string | null } {
  if (!raw) return { normalizedPhone: null, phoneE164: null };
  const trimmed = raw.trim();
  if (!trimmed) return { normalizedPhone: null, phoneE164: null };

  const hadPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) {
    return { normalizedPhone: null, phoneE164: null };
  }

  let e164: string;
  if (digits.length === 9) {
    // Uzbekistan 9-digit local mobile/landline (e.g., 901234567)
    e164 = `+998${digits}`;
  } else if (digits.length === 10 && (digits.startsWith('0') || digits.startsWith('8'))) {
    // 0901234567 or 8901234567 -> +998901234567
    e164 = `+998${digits.slice(1)}`;
  } else if (digits.length === 12 && digits.startsWith('998')) {
    e164 = `+${digits}`;
  } else if (hadPlus) {
    e164 = `+${digits}`;
  } else {
    e164 = `+${digits}`;
  }

  return { normalizedPhone: e164, phoneE164: e164 };
}

export interface DuplicateCandidateInput {
  id: string;
  normalizedPhone?: string | null;
  phoneE164?: string | null;
  inn?: string | null;
  email?: string | null;
  isArchived?: boolean;
}

export function findDuplicateCustomer<T extends DuplicateCandidateInput>(
  existing: T[],
  candidate: { phone?: string | null; inn?: string | null; email?: string | null; excludeId?: string }
): { match: T; reason: 'PHONE' | 'INN' | 'EMAIL' } | null {
  const { phoneE164 } = normalizePhone(candidate.phone);
  const inn = candidate.inn?.trim() || null;
  const email = candidate.email?.trim().toLowerCase() || null;

  for (const row of existing) {
    if (row.isArchived) continue;
    if (candidate.excludeId && row.id === candidate.excludeId) continue;

    if (phoneE164 && (row.phoneE164 === phoneE164 || row.normalizedPhone === phoneE164)) {
      return { match: row, reason: 'PHONE' };
    }
    if (inn && row.inn && row.inn.trim() === inn) {
      return { match: row, reason: 'INN' };
    }
    if (email && row.email && row.email.trim().toLowerCase() === email) {
      return { match: row, reason: 'EMAIL' };
    }
  }
  return null;
}

export function scoreRecency(recencyDays: number, thresholds: [number, number, number, number]): number {
  if (recencyDays <= thresholds[0]) return 5;
  if (recencyDays <= thresholds[1]) return 4;
  if (recencyDays <= thresholds[2]) return 3;
  if (recencyDays <= thresholds[3]) return 2;
  return 1;
}

export function scoreHigherBetter(value: DecimalInput, thresholds: [number, number, number, number]): number {
  const val = d(value);
  if (val.greaterThanOrEqualTo(thresholds[0])) return 5;
  if (val.greaterThanOrEqualTo(thresholds[1])) return 4;
  if (val.greaterThanOrEqualTo(thresholds[2])) return 3;
  if (val.greaterThanOrEqualTo(thresholds[3])) return 2;
  return 1;
}

/**
 * Classifies R/F/M scores (1..5) into standard 10-segment CRM taxonomy.
 */
export function classifyRfmSegment(r: number, f: number, m: number, frequencyCount: number): RfmSegmentCode {
  if (frequencyCount <= 0) return 'LOST';
  if (r >= 4 && f >= 4 && m >= 4) return 'CHAMPIONS';
  if (r >= 3 && f >= 3 && m >= 3) return 'LOYAL_CUSTOMERS';
  if (r >= 4 && f === 1) return 'NEW_CUSTOMERS';
  if (r >= 4 && f >= 2) return 'POTENTIAL_LOYALISTS';
  if (r === 3 && f === 1) return 'PROMISING';
  if (r === 3 && f >= 2) return 'NEED_ATTENTION';
  if (r <= 2 && f >= 4 && m >= 4) return 'CANNOT_LOSE_THEM';
  if (r === 2 && f >= 2) return 'AT_RISK';
  if (r === 2 || (r === 1 && f >= 2)) return 'HIBERNATING';
  return 'LOST';
}

export function computeRfmEvaluation(
  params: {
    lastPurchaseAt: Date | null;
    frequency: number;
    netMonetary: DecimalInput;
    now?: Date;
  },
  config: RfmRuleConfig = DEFAULT_RFM_RULES
): {
  segment: RfmSegmentCode;
  rScore: number;
  fScore: number;
  mScore: number;
  rfmCode: string;
  recencyDays: number;
  frequency: number;
  monetary: string;
  rulesVersion: string;
} {
  const now = params.now ?? new Date();
  const monetaryDec = d(params.netMonetary).greaterThan(0) ? d(params.netMonetary) : d(0);
  const recencyDays = params.lastPurchaseAt
    ? Math.max(0, Math.floor((now.getTime() - params.lastPurchaseAt.getTime()) / (1000 * 60 * 60 * 24)))
    : 9999;

  if (params.frequency <= 0 || !params.lastPurchaseAt) {
    return {
      segment: 'LOST',
      rScore: 1,
      fScore: 1,
      mScore: 1,
      rfmCode: '111',
      recencyDays,
      frequency: 0,
      monetary: monetaryDec.toFixed(4),
      rulesVersion: config.rulesVersion,
    };
  }

  const r = scoreRecency(recencyDays, config.recencyThresholdsDays);
  const f = scoreHigherBetter(params.frequency, config.frequencyThresholds);
  const m = scoreHigherBetter(monetaryDec, config.monetaryThresholds);

  return {
    segment: classifyRfmSegment(r, f, m, params.frequency),
    rScore: r,
    fScore: f,
    mScore: m,
    rfmCode: `${r}${f}${m}`,
    recencyDays,
    frequency: params.frequency,
    monetary: monetaryDec.toFixed(4),
    rulesVersion: config.rulesVersion,
  };
}

export function computeLoyaltyEarnPoints(params: {
  eligibleAmount: DecimalInput;
  totalAmount: DecimalInput;
  minPurchaseAmount: DecimalInput;
  earnPercent: DecimalInput;
}): string {
  const total = d(params.totalAmount);
  const eligible = d(params.eligibleAmount);
  const minPurchase = d(params.minPurchaseAmount);
  const pct = d(params.earnPercent);

  if (total.lessThan(minPurchase) || eligible.lessThanOrEqualTo(0) || pct.lessThanOrEqualTo(0)) {
    return '0.0000';
  }
  return eligible.times(pct).div(100).toFixed(4);
}

export function computeProportionalLoyaltyClawback(params: {
  originalEarnedPoints: DecimalInput;
  alreadyReversedPoints: DecimalInput;
  refundAmount: DecimalInput;
  originalSaleTotal: DecimalInput;
  isFullReturn: boolean;
}): string {
  const earned = d(params.originalEarnedPoints);
  const alreadyReversed = d(params.alreadyReversedPoints);
  const remainingEarned = earned.minus(alreadyReversed);
  if (remainingEarned.lessThanOrEqualTo(0)) return '0.0000';

  if (params.isFullReturn) {
    return remainingEarned.toFixed(4);
  }
  const saleTotal = d(params.originalSaleTotal);
  const refundAmt = d(params.refundAmount);
  if (saleTotal.lessThanOrEqualTo(0) || refundAmt.lessThanOrEqualTo(0)) return '0.0000';

  const ratio = refundAmt.div(saleTotal);
  const rawClawback = d(earned.times(ratio).toFixed(4));
  const clamped = rawClawback.greaterThan(remainingEarned) ? remainingEarned : rawClawback;
  return clamped.toFixed(4);
}
