export type BarcodeFormat = 'EAN13' | 'EAN8' | 'UPCA' | 'CODE128' | 'INTERNAL';

export function computeEanCheckDigit(digitsWithoutCheck: string): string {
  const digits = digitsWithoutCheck.split('').map(Number);
  const len = digits.length;
  let sum = 0;
  for (let i = 0; i < len; i++) {
    // From right to left, odd positions (1-indexed) get weight 3
    const posFromRight = len - i;
    sum += digits[i] * (posFromRight % 2 === 1 ? 3 : 1);
  }
  const mod = sum % 10;
  return String(mod === 0 ? 0 : 10 - mod);
}

export function isValidBarcode(code: string, format: BarcodeFormat): boolean {
  const trimmed = code.trim();
  if (!trimmed) return false;
  switch (format) {
    case 'EAN13':
      if (!/^\d{13}$/.test(trimmed)) return false;
      return computeEanCheckDigit(trimmed.slice(0, 12)) === trimmed[12];
    case 'EAN8':
      if (!/^\d{8}$/.test(trimmed)) return false;
      return computeEanCheckDigit(trimmed.slice(0, 7)) === trimmed[7];
    case 'UPCA':
      if (!/^\d{12}$/.test(trimmed)) return false;
      return computeEanCheckDigit(trimmed.slice(0, 11)) === trimmed[11];
    case 'CODE128':
    case 'INTERNAL':
      return trimmed.length >= 3 && trimmed.length <= 64;
  }
}

export function generateInternalEan13(prefix = '200'): string {
  const random9 = String(Math.floor(100000000 + Math.random() * 900000000));
  const body = (prefix + random9).slice(0, 12);
  return body + computeEanCheckDigit(body);
}
