import { describe, expect, it } from 'vitest';
import { uz } from './uz.js';
import { ru } from './ru.js';

describe('Bilingual i18n Dictionary Completeness (uz & ru)', () => {
  it('has identical top-level namespaces in uz and ru', () => {
    expect(Object.keys(ru).sort()).toEqual(Object.keys(uz).sort());
  });

  it('has no missing or empty translation keys in either uz or ru', () => {
    for (const ns of Object.keys(uz) as Array<keyof typeof uz>) {
      const uzKeys = Object.keys(uz[ns]).sort();
      const ruKeys = Object.keys(ru[ns]).sort();
      expect(ruKeys, `Namespace "${ns}" key mismatch`).toEqual(uzKeys);

      for (const k of uzKeys) {
        const uzVal = (uz[ns] as Record<string, string>)[k];
        const ruVal = (ru[ns] as Record<string, string>)[k];
        expect(uzVal.trim().length, `Empty uz value for ${ns}.${k}`).toBeGreaterThan(0);
        expect(ruVal.trim().length, `Empty ru value for ${ns}.${k}`).toBeGreaterThan(0);
      }
    }
  });
});
