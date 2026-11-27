import { Decimal } from 'decimal.js';

// Configure Decimal.js for financial and inventory precision
Decimal.set({
  precision: 28,
  rounding: Decimal.ROUND_HALF_EVEN,
});

export type DecimalInput = string | number | Decimal;

export function d(value: DecimalInput): Decimal {
  return new Decimal(value);
}

export function addMoney(a: DecimalInput, b: DecimalInput): string {
  return d(a).plus(d(b)).toFixed(4);
}

export function subMoney(a: DecimalInput, b: DecimalInput): string {
  return d(a).minus(d(b)).toFixed(4);
}

export function mulMoney(a: DecimalInput, b: DecimalInput): string {
  return d(a).times(d(b)).toFixed(4);
}

export function divMoney(a: DecimalInput, b: DecimalInput): string {
  const divisor = d(b);
  if (divisor.isZero()) {
    throw new Error('Division by zero in monetary calculation');
  }
  return d(a).div(divisor).toFixed(4);
}

export function calcAvailableStock(onHand: DecimalInput, reserved: DecimalInput): string {
  return d(onHand).minus(d(reserved)).toFixed(4);
}

export function calcLineTotal(
  quantity: DecimalInput,
  unitPrice: DecimalInput,
  discountPercent: DecimalInput = 0,
  taxPercent: DecimalInput = 0
): { subtotal: string; discountAmount: string; taxAmount: string; total: string } {
  const qty = d(quantity);
  const price = d(unitPrice);
  const gross = qty.times(price);
  const discountAmount = gross.times(d(discountPercent)).div(100);
  const net = gross.minus(discountAmount);
  const taxAmount = net.times(d(taxPercent)).div(100);
  const total = net.plus(taxAmount);

  return {
    subtotal: net.toFixed(4),
    discountAmount: discountAmount.toFixed(4),
    taxAmount: taxAmount.toFixed(4),
    total: total.toFixed(4),
  };
}

export function formatCurrency(amount: DecimalInput, currency = 'UZS', locale = 'en-US'): string {
  const num = Number(d(amount).toFixed(2));
  if (currency === 'UZS') {
    return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(num)} UZS`;
  }
  return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(num);
}
