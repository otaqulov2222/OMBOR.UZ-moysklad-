import { describe, expect, it } from 'vitest';
import {
  addMoney,
  calcAvailableStock,
  calcLineTotal,
  divMoney,
  mulMoney,
  subMoney,
} from './decimal.js';

describe('Decimal & Financial Math', () => {
  it('avoids floating-point drift on 0.1 + 0.2', () => {
    expect(addMoney('0.1', '0.2')).toBe('0.3000');
  });

  it('subtracts, multiplies, and divides with 4dp precision', () => {
    expect(subMoney('1000.50', '0.25')).toBe('1000.2500');
    expect(mulMoney('12.345', '3')).toBe('37.0350');
    expect(divMoney('100', '3')).toBe('33.3333');
  });

  it('calculates available stock accurately', () => {
    expect(calcAvailableStock('150.5', '25.25')).toBe('125.2500');
  });

  it('calculates line totals with discount and VAT', () => {
    const res = calcLineTotal(10, 1000, 10, 12);
    // 10 * 1000 = 10000; 10% discount = 1000 -> net = 9000; 12% VAT = 1080 -> total = 10080
    expect(res.discountAmount).toBe('1000.0000');
    expect(res.subtotal).toBe('9000.0000');
    expect(res.taxAmount).toBe('1080.0000');
    expect(res.total).toBe('10080.0000');
  });
});
