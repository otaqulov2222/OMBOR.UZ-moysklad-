import { d, type DecimalInput } from './decimal.js';

export type AccountCategoryType = 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE';

export interface DefaultAccountDef {
  code: string;
  name: string;
  nameUz: string;
  nameRu: string;
  type: AccountCategoryType;
  parentCode?: string;
}

export const DEFAULT_CHART_OF_ACCOUNTS: DefaultAccountDef[] = [
  { code: '1000', name: 'Assets', nameUz: 'Aktivlar', nameRu: 'Активы', type: 'ASSET' },
  { code: '1010', name: 'Cash on Hand', nameUz: 'Kassa naqd puli', nameRu: 'Касса (наличные)', type: 'ASSET', parentCode: '1000' },
  { code: '1020', name: 'Bank Accounts', nameUz: 'Bank hisobvaraqlari', nameRu: 'Расчётные счета в банках', type: 'ASSET', parentCode: '1000' },
  { code: '1030', name: 'Payment Systems Clearing', nameUz: 'To‘lov tizimlari (Payme/Click/Uzum)', nameRu: 'Платёжные системы', type: 'ASSET', parentCode: '1000' },
  { code: '1210', name: 'Accounts Receivable', nameUz: 'Mijozlar debitorlik qarzi', nameRu: 'Дебиторская задолженность', type: 'ASSET', parentCode: '1000' },
  { code: '1310', name: 'Merchandise Inventory', nameUz: 'Tovar zaxiralari', nameRu: 'Товарные запасы', type: 'ASSET', parentCode: '1000' },
  { code: '1320', name: 'Work in Progress (WIP)', nameUz: 'Tugallanmagan ishlab chiqarish (WIP)', nameRu: 'Незавершённое производство (НЗП)', type: 'ASSET', parentCode: '1000' },
  { code: '1410', name: 'Input VAT Receivable', nameUz: 'Kiruvchi QQS (hisobga olinadigan)', nameRu: 'Входящий НДС к зачёту', type: 'ASSET', parentCode: '1000' },

  { code: '2000', name: 'Liabilities', nameUz: 'Majburiyatlar', nameRu: 'Обязательства', type: 'LIABILITY' },
  { code: '2110', name: 'Accounts Payable', nameUz: 'Yetkazib beruvchilarga kreditorlik qarzi', nameRu: 'Кредиторская задолженность', type: 'LIABILITY', parentCode: '2000' },
  { code: '2210', name: 'VAT Payable', nameUz: 'To‘lanadigan QQS', nameRu: 'НДС к уплате', type: 'LIABILITY', parentCode: '2000' },
  { code: '2310', name: 'Customer Loyalty Liability', nameUz: 'Mijozlar bonus majburiyati', nameRu: 'Обязательства по бонусам клиентов', type: 'LIABILITY', parentCode: '2000' },

  { code: '3000', name: 'Equity', nameUz: 'Kapital', nameRu: 'Капитал', type: 'EQUITY' },
  { code: '3010', name: 'Owner Capital & Retained Earnings', nameUz: 'Ustav kapitali va taqsimlanmagan foyda', nameRu: 'Уставный капитал и нераспределённая прибыль', type: 'EQUITY', parentCode: '3000' },

  { code: '4000', name: 'Revenue', nameUz: 'Daromadlar', nameRu: 'Доходы', type: 'REVENUE' },
  { code: '4010', name: 'Sales Revenue', nameUz: 'Savdodan tushum', nameRu: 'Выручка от реализации', type: 'REVENUE', parentCode: '4000' },
  { code: '4020', name: 'Other Operating Income', nameUz: 'Boshqa operatsion daromadlar', nameRu: 'Прочие операционные доходы', type: 'REVENUE', parentCode: '4000' },
  { code: '4030', name: 'Foreign Exchange Gain', nameUz: 'Valyuta kursi foydasi', nameRu: 'Положительная курсовая разница', type: 'REVENUE', parentCode: '4000' },

  { code: '5000', name: 'Expenses', nameUz: 'Xarajatlar', nameRu: 'Расходы', type: 'EXPENSE' },
  { code: '5010', name: 'Cost of Goods Sold', nameUz: 'Sotilgan mahsulotlar tannarxi', nameRu: 'Себестоимость продаж', type: 'EXPENSE', parentCode: '5000' },
  { code: '5110', name: 'Operating Expenses', nameUz: 'Operatsion xarajatlar', nameRu: 'Операционные расходы', type: 'EXPENSE', parentCode: '5000' },
  { code: '5120', name: 'Direct Labor & Manufacturing Overhead', nameUz: 'Ishlab chiqarish mehnat va ustama xarajatlari', nameRu: 'Труд и накладные расходы производства', type: 'EXPENSE', parentCode: '5000' },
  { code: '5210', name: 'Bank Fees & Commissions', nameUz: 'Bank komissiyalari', nameRu: 'Банковские комиссии', type: 'EXPENSE', parentCode: '5000' },
  { code: '5310', name: 'Foreign Exchange Loss', nameUz: 'Valyuta kursi zarari', nameRu: 'Отрицательная курсовая разница', type: 'EXPENSE', parentCode: '5000' },
  { code: '5410', name: 'Cash Discrepancy & Write-offs', nameUz: 'Kassa tafovuti va hisobdan chiqarish', nameRu: 'Недостачи и списания', type: 'EXPENSE', parentCode: '5000' },
];

export interface JournalLineInput {
  accountId: string;
  debit?: DecimalInput;
  credit?: DecimalInput;
  description?: string;
}

export function validateBalancedJournalLines(lines: JournalLineInput[]): {
  valid: boolean;
  totalDebit: string;
  totalCredit: string;
  error?: string;
} {
  if (!lines || lines.length < 2) {
    return { valid: false, totalDebit: '0.0000', totalCredit: '0.0000', error: 'At least 2 journal lines required' };
  }
  let totalDebit = d(0);
  let totalCredit = d(0);
  for (const line of lines) {
    const dr = d(line.debit ?? 0);
    const cr = d(line.credit ?? 0);
    if (dr.isNegative() || cr.isNegative()) {
      return { valid: false, totalDebit: '0.0000', totalCredit: '0.0000', error: 'Negative debit/credit is forbidden' };
    }
    if ((dr.greaterThan(0) && cr.greaterThan(0)) || (dr.isZero() && cr.isZero())) {
      return {
        valid: false,
        totalDebit: totalDebit.toFixed(4),
        totalCredit: totalCredit.toFixed(4),
        error: 'Each line must have strictly either a positive debit or a positive credit',
      };
    }
    totalDebit = totalDebit.plus(dr);
    totalCredit = totalCredit.plus(cr);
  }
  if (!totalDebit.equals(totalCredit)) {
    return {
      valid: false,
      totalDebit: totalDebit.toFixed(4),
      totalCredit: totalCredit.toFixed(4),
      error: `Unbalanced journal entry: debit ${totalDebit.toFixed(4)} != credit ${totalCredit.toFixed(4)}`,
    };
  }
  return {
    valid: true,
    totalDebit: totalDebit.toFixed(4),
    totalCredit: totalCredit.toFixed(4),
  };
}

export type AgingBucket = 'CURRENT' | 'DAYS_0_30' | 'DAYS_31_60' | 'DAYS_61_90' | 'DAYS_90_PLUS';

export function computeAgingBucket(dueDate: Date | null | undefined, asOf: Date = new Date()): AgingBucket {
  if (!dueDate) return 'CURRENT';
  const diffDays = Math.floor((asOf.getTime() - dueDate.getTime()) / 86_400_000);
  if (diffDays <= 0) return 'CURRENT';
  if (diffDays <= 30) return 'DAYS_0_30';
  if (diffDays <= 60) return 'DAYS_31_60';
  if (diffDays <= 90) return 'DAYS_61_90';
  return 'DAYS_90_PLUS';
}

export function convertCurrencyAmount(amount: DecimalInput, exchangeRate: DecimalInput): string {
  const amt = d(amount);
  const rate = d(exchangeRate);
  if (rate.lessThanOrEqualTo(0)) {
    throw new Error('Exchange rate must be positive');
  }
  return amt.times(rate).toFixed(4);
}

export function computeFxDifference(originalBase: DecimalInput, settledBase: DecimalInput): {
  diff: string;
  isGain: boolean;
} {
  const delta = d(settledBase).minus(d(originalBase));
  return {
    diff: delta.toFixed(4),
    isGain: delta.greaterThanOrEqualTo(0),
  };
}

export function computePaymentAllocationResult(params: {
  invoiceTotal: DecimalInput;
  alreadyPaid: DecimalInput;
  allocationAmount: DecimalInput;
}) {
  const total = d(params.invoiceTotal);
  const paid = d(params.alreadyPaid);
  const req = d(params.allocationAmount);
  if (req.lessThanOrEqualTo(0)) {
    throw new Error('Allocation amount must be positive');
  }
  const newPaid = paid.plus(req);
  if (newPaid.greaterThan(total)) {
    return { valid: false, nextPaid: newPaid.toFixed(4), remaining: total.minus(paid).toFixed(4) };
  }
  return {
    valid: true,
    nextPaid: newPaid.toFixed(4),
    remaining: total.minus(newPaid).toFixed(4),
    status: newPaid.greaterThanOrEqualTo(total) ? 'PAID' : 'PARTIALLY_PAID',
  };
}
