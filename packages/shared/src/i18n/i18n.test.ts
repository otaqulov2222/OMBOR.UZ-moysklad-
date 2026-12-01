import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_ROLE_DEFINITIONS } from '../permissions.js';
import {
  localizeRoleName,
  localizeStatus,
  localizeSystemName,
  localizeUnitShortName,
} from './index.js';
import { uz } from './uz.js';
import { ru } from './ru.js';

const ALLOWED_IDENTICAL_KEYS = new Set([
  'common.appName',
  'auth.title',
  'pos.qr',
  'pos.payme',
  'pos.click',
  'pos.uzum',
]);

function walkTsFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkTsFiles(full));
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

describe('Bilingual i18n Dictionary Completeness (uz & ru)', () => {
  it('has identical top-level namespaces in uz and ru', () => {
    expect(Object.keys(ru).sort()).toEqual(Object.keys(uz).sort());
  });

  it('has no missing, empty, or wrong-script translation keys in uz or ru', () => {
    for (const ns of Object.keys(uz) as Array<keyof typeof uz>) {
      const uzKeys = Object.keys(uz[ns]).sort();
      const ruKeys = Object.keys(ru[ns]).sort();
      expect(ruKeys, `Namespace "${ns}" key mismatch`).toEqual(uzKeys);

      for (const k of uzKeys) {
        const uzVal = (uz[ns] as Record<string, string>)[k];
        const ruVal = (ru[ns] as Record<string, string>)[k];
        const fullKey = `${String(ns)}.${k}`;
        expect(uzVal.trim().length, `Empty uz value for ${fullKey}`).toBeGreaterThan(0);
        expect(ruVal.trim().length, `Empty ru value for ${fullKey}`).toBeGreaterThan(0);
        expect(/[а-яА-ЯёЁ]/.test(uzVal), `Cyrillic leaked into uz.${fullKey}`).toBe(false);
        if (!ALLOWED_IDENTICAL_KEYS.has(fullKey)) {
          expect(ruVal, `Untranslated identical value in ru.${fullKey}`).not.toBe(uzVal);
          expect(/[а-яА-ЯёЁ]/.test(ruVal), `Expected Russian Cyrillic in ru.${fullKey}`).toBe(true);
        }
      }
    }
  });

  it('localizes all system role names and aliases into both uz and ru', () => {
    for (const roleKey of Object.keys(DEFAULT_ROLE_DEFINITIONS)) {
      const uzName = localizeRoleName(roleKey, 'uz');
      const ruName = localizeRoleName(roleKey, 'ru');
      expect(uzName.length).toBeGreaterThan(0);
      expect(ruName.length).toBeGreaterThan(0);
      expect(ruName).not.toBe(roleKey);
    }
    expect(localizeRoleName('Tashkilot egasi', 'ru')).toBe('Владелец организации');
    expect(localizeRoleName('Владелец', 'uz')).toBe('Tashkilot egasi');
  });

  it('localizes seeded system names and unit short names cleanly in both uz and ru', () => {
    const names = [
      ['Asosiy filial', 'Asosiy filial', 'Основной филиал'],
      ['Asosiy ombor', 'Asosiy ombor', 'Основной склад'],
      ['Asosiy kassa', 'Asosiy kassa', 'Основная касса'],
      ['Kassa #1', 'Kassa #1', 'Касса #1'],
      ['Dona', 'Dona', 'Штука'],
      ['Килограмм', 'Kilogramm', 'Килограмм'],
      ['QQS 12%', 'QQS 12%', 'НДС 12%'],
    ] as const;
    for (const [raw, expectedUz, expectedRu] of names) {
      expect(localizeSystemName(raw, 'uz')).toBe(expectedUz);
      expect(localizeSystemName(raw, 'ru')).toBe(expectedRu);
    }
    expect(localizeUnitShortName('dona', 'ru')).toBe('шт');
    expect(localizeUnitShortName('шт', 'uz')).toBe('dona');
    expect(localizeUnitShortName('kg', 'ru')).toBe('кг');
    expect(localizeUnitShortName('кг', 'uz')).toBe('kg');
  });

  it('translates all domain status, enum, movement, and document type codes into both uz and ru', () => {
    const codes = [
      'ACTIVE',
      'INACTIVE',
      'PENDING',
      'DRAFT',
      'SUBMITTED',
      'PENDING_APPROVAL',
      'ACCEPTED',
      'CONFIRMED',
      'APPROVED',
      'CONVERTED',
      'CONVERTED_TO_PO',
      'RESERVED',
      'RESERVATION',
      'RELEASED',
      'COMPLETED',
      'PAID',
      'VOIDED',
      'CANCELLED',
      'SIMPLE',
      'VARIANT_PARENT',
      'BUNDLE',
      'SERVICE',
      'MATERIAL',
      'FINISHED_GOOD',
      'RECEIPT',
      'ISSUE',
      'RETURN_IN',
      'RETURN_OUT',
      'PRODUCTION_IN',
      'PRODUCTION_OUT',
      'GOODS_RECEIPT',
      'PURCHASE_ORDER',
      'CUSTOMER_ORDER',
      'INDIVIDUAL',
      'COMPANY',
      'CASH',
      'BANK',
      'CARD',
    ];
    for (const code of codes) {
      expect(localizeStatus(code, 'uz'), `uz status missing for ${code}`).not.toBe(code);
      expect(localizeStatus(code, 'ru'), `ru status missing for ${code}`).not.toBe(code);
    }
  });

  it('keeps all API error codes mapped in uz/ru dictionaries and avoids hardcoded UI leaks in web pages', () => {
    const repoRoot = path.resolve(process.cwd(), '../..');
    const apiSrcDir = path.join(repoRoot, 'apps/api/src');
    const webSrcDir = path.join(repoRoot, 'apps/web/src');

    for (const file of walkTsFiles(apiSrcDir)) {
      if (file.includes('__tests__')) continue;
      const src = fs.readFileSync(file, 'utf8');
      const re =
        /(?:ConflictError|BadRequestError|ForbiddenError|NotFoundError|UnprocessableError|UnauthorizedError|ValidationError|AppError)\(\s*(?:\d+\s*,\s*)?['"]([A-Z0-9_]+)['"]/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(src))) {
        const code = m[1];
        expect(code in uz.errors, `Missing uz.errors.${code}`).toBe(true);
        expect(code in ru.errors, `Missing ru.errors.${code}`).toBe(true);
      }
    }

    for (const file of walkTsFiles(path.join(webSrcDir, 'pages'))) {
      const src = fs.readFileSync(file, 'utf8');
      const lines = src.split('\n');
      lines.forEach((line, idx) => {
        const trimmed = line.trim();
        if (trimmed.startsWith('//') || trimmed.startsWith('import ')) return;
        // Guard against Cyrillic except explicit language toggle / font / locale labels
        if (/[а-яА-ЯёЁ]{2,}/.test(line) && !/>Рус<|ru-RU/.test(line) && trimmed !== 'Рус') {
          throw new Error(`Hardcoded Russian text found at ${file}:${idx + 1}: ${trimmed}`);
        }
        // Guard against raw untranslated enum <option> labels
        if (/<option value="(?:SIMPLE|BUNDLE|SERVICE|MATERIAL|CASH|BANK|CARD)">(?:SIMPLE|BUNDLE|SERVICE|MATERIAL|CASH|BANK|CARD)<\/option>/.test(trimmed)) {
          throw new Error(`Hardcoded enum option found at ${file}:${idx + 1}: ${trimmed}`);
        }
      });
    }
  });
});
