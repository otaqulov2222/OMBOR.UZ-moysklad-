import { uz } from './uz.js';
import { ru } from './ru.js';

export type AppLocale = 'uz' | 'ru';

export const dictionaries = { uz, ru } as const;

export function getDictionary(locale: AppLocale) {
  return dictionaries[locale] ?? dictionaries.uz;
}

export function translateErrorCode(locale: AppLocale, code?: string, fallback?: string): string {
  const dict = getDictionary(locale);
  if (code && code in dict.errors) {
    return dict.errors[code as keyof typeof dict.errors];
  }
  return fallback || dict.common.errorOccurred;
}

export * from './uz.js';
export * from './ru.js';
