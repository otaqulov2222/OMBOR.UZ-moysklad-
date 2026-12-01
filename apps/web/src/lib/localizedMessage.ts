import type { TranslationDict } from '@ombor/shared';
import { ApiClientError } from './api';

export type ReactiveMessage =
  | { kind: 'dict'; select: (t: TranslationDict) => string }
  | { kind: 'error'; code?: string; fallback?: string };

export function dictMessage(select: (t: TranslationDict) => string): ReactiveMessage {
  return { kind: 'dict', select };
}

export function apiErrorMessage(
  err: unknown,
  selectFallback: (t: TranslationDict) => string = (t) => t.common.errorOccurred
): ReactiveMessage {
  if (err instanceof ApiClientError) {
    return { kind: 'error', code: err.code, fallback: err.message };
  }
  if (err instanceof Error && err.message) {
    return { kind: 'error', fallback: err.message };
  }
  return { kind: 'dict', select: selectFallback };
}

export function resolveMessage(
  msg: ReactiveMessage | null | undefined,
  t: TranslationDict,
  tError: (code?: string, fallback?: string) => string
): string | null {
  if (!msg) return null;
  if (msg.kind === 'dict') {
    return msg.select(t);
  }
  return tError(msg.code, msg.fallback);
}
