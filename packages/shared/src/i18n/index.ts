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

const SYSTEM_NAME_MAP: Record<string, { uz: string; ru: string }> = {
  'main branch': { uz: 'Asosiy filial', ru: 'Основной филиал' },
  'asosiy filial': { uz: 'Asosiy filial', ru: 'Основной филиал' },
  'основной филиал': { uz: 'Asosiy filial', ru: 'Основной филиал' },
  'main warehouse': { uz: 'Asosiy ombor', ru: 'Основной склад' },
  'asosiy ombor': { uz: 'Asosiy ombor', ru: 'Основной склад' },
  'основной склад': { uz: 'Asosiy ombor', ru: 'Основной склад' },
  'main cash register': { uz: 'Asosiy kassa', ru: 'Основная касса' },
  'asosiy kassa': { uz: 'Asosiy kassa', ru: 'Основная касса' },
  'основная касса': { uz: 'Asosiy kassa', ru: 'Основная касса' },
  'kassa #1': { uz: 'Kassa #1', ru: 'Касса #1' },
  'касса #1': { uz: 'Kassa #1', ru: 'Касса #1' },
  piece: { uz: 'Dona', ru: 'Штука' },
  kilogram: { uz: 'Kilogramm', ru: 'Килограмм' },
  liter: { uz: 'Litr', ru: 'Литр' },
  meter: { uz: 'Metr', ru: 'Метр' },
  'vat 12%': { uz: 'QQS 12%', ru: 'НДС 12%' },
  'qqs 12%': { uz: 'QQS 12%', ru: 'НДС 12%' },
  'ндс 12%': { uz: 'QQS 12%', ru: 'НДС 12%' },
  'walk-in': { uz: 'Oddiy mijoz', ru: 'Случайный покупатель' },
};

const STATUS_MAP: Record<string, { uz: string; ru: string }> = {
  DRAFT: { uz: 'Qoralama', ru: 'Черновик' },
  PENDING_APPROVAL: { uz: 'Tasdiq kutilmoqda', ru: 'Ожидает подтверждения' },
  CONFIRMED: { uz: 'Tasdiqlangan', ru: 'Подтверждён' },
  APPROVED: { uz: 'Tasdiqlangan', ru: 'Утверждён' },
  RESERVED: { uz: 'Band qilingan', ru: 'Зарезервирован' },
  SENT_TO_SUPPLIER: { uz: 'Yuborilgan', ru: 'Отправлен поставщику' },
  PARTIALLY_RECEIVED: { uz: 'Qisman qabul qilingan', ru: 'Частично принят' },
  FULLY_RECEIVED: { uz: "To'liq qabul qilingan", ru: 'Полностью принят' },
  RECEIVED: { uz: 'Qabul qilingan', ru: 'Принят' },
  PARTIALLY_SHIPPED: { uz: 'Qisman yuklangan', ru: 'Частично отгружен' },
  SHIPPED: { uz: 'Yuklangan', ru: 'Отгружен' },
  COMPLETED: { uz: 'Yakunlangan', ru: 'Завершён' },
  PARTIALLY_PAID: { uz: "Qisman to'langan", ru: 'Частично оплачен' },
  PAID: { uz: "To'langan", ru: 'Оплачен' },
  PARTIALLY_RETURNED: { uz: 'Qisman qaytarilgan', ru: 'Частичный возврат' },
  RETURNED: { uz: 'Qaytarilgan', ru: 'Возвращён' },
  VOIDED: { uz: 'Bekor qilingan', ru: 'Аннулирован' },
  CANCELLED: { uz: 'Bekor qilingan', ru: 'Отменён' },
  REJECTED: { uz: 'Rad etilgan', ru: 'Отклонён' },
  OPEN: { uz: 'Ochiq', ru: 'Открыта' },
  CLOSED: { uz: 'Yopiq', ru: 'Закрыта' },
  POSTED: { uz: "O'tkazilgan", ru: 'Проведён' },
  REVERSED: { uz: 'Bekor qilingan (Storno)', ru: 'Сторнирован' },
  PENDING_SYNC: { uz: 'Sinxronlash kutilmoqda', ru: 'Ожидает синхронизации' },
  SYNCED: { uz: 'Sinxronlangan', ru: 'Синхронизирован' },
  SYNC_FAILED: { uz: 'Sinxronlash xatosi', ru: 'Ошибка синхронизации' },
  MAIN: { uz: 'Asosiy', ru: 'Основной' },
  BRANCH: { uz: 'Filial', ru: 'Филиал' },
  WAREHOUSE: { uz: 'Ombor', ru: 'Склад' },
  CASH: { uz: 'Naqd kassa', ru: 'Наличная касса' },
  BANK: { uz: 'Bank hisobi', ru: 'Банковский счёт' },
  PAYMENT_SYSTEM: { uz: "To'lov tizimi", ru: 'Платёжная система' },
  INTERNAL: { uz: 'Ichki hisob', ru: 'Внутренний счёт' },
  INCOME: { uz: 'Kirim', ru: 'Приход' },
  EXPENSE: { uz: 'Chiqim', ru: 'Расход' },
  TRANSFER_IN: { uz: "O'tkazma (kirim)", ru: 'Перевод (приход)' },
  TRANSFER_OUT: { uz: "O'tkazma (chiqim)", ru: 'Перевод (расход)' },
  REFUND: { uz: 'Qaytarish', ru: 'Возврат' },
  RECEIPT: { uz: 'Kirim', ru: 'Приёмка' },
  ISSUE: { uz: 'Chiqim', ru: 'Списание / Расход' },
  RETURN_IN: { uz: 'Qaytarish (kirim)', ru: 'Возврат на склад' },
  ADJUSTMENT: { uz: 'Tuzatish', ru: 'Корректировка' },
  WRITE_OFF: { uz: 'Hisobdan chiqarish', ru: 'Списание' },
  RESERVE: { uz: 'Band qilish', ru: 'Резерв' },
  RELEASE: { uz: "Bo'shatish", ru: 'Снятие резерва' },
  RESTOCK: { uz: 'Omborga qaytarish', ru: 'Вернуть на склад' },
  INDIVIDUAL: { uz: 'Jismoniy shaxs', ru: 'Физ. лицо' },
  COMPANY: { uz: 'Yuridik shaxs', ru: 'Юр. лицо' },
  POS: { uz: 'Kassa (POS)', ru: 'Касса (POS)' },
  WEB: { uz: 'Veb', ru: 'Веб' },
  DIRECT: { uz: "To'g'ridan-to'g'ri", ru: 'Прямая продажа' },
  TODO: { uz: 'Rejalashtirilgan', ru: 'К выполнению' },
  IN_PROGRESS: { uz: 'Jarayonda', ru: 'В работе' },
  DONE: { uz: 'Bajarilgan', ru: 'Выполнено' },
  LOW: { uz: 'Past', ru: 'Низкий' },
  MEDIUM: { uz: "O'rta", ru: 'Средний' },
  HIGH: { uz: 'Yuqori', ru: 'Высокий' },
  URGENT: { uz: 'Shoshilinch', ru: 'Срочный' },
  OWNER: { uz: 'Egasi', ru: 'Владелец' },
  ADMIN: { uz: 'Administrator', ru: 'Администратор' },
  MANAGER: { uz: 'Menejer', ru: 'Менеджер' },
  CASHIER: { uz: 'Kassir', ru: 'Кассир' },
  WAREHOUSE_MANAGER: { uz: 'Ombor mudiri', ru: 'Завскладом' },
  ACCOUNTANT: { uz: 'Buxgalter', ru: 'Бухгалтер' },
  SALES_MANAGER: { uz: 'Savdo menejeri', ru: 'Менеджер продаж' },
  ANALYST: { uz: 'Tahlilchi', ru: 'Аналитик' },
};

export function localizeSystemName(name: string | null | undefined, locale: AppLocale): string {
  if (!name) return '';
  const hit = SYSTEM_NAME_MAP[name.trim().toLowerCase()];
  return hit ? hit[locale] : name;
}

export function localizeStatus(status: string | null | undefined, locale: AppLocale): string {
  if (!status) return '—';
  const hit = STATUS_MAP[status.trim().toUpperCase()];
  return hit ? hit[locale] : status;
}

export * from './uz.js';
export * from './ru.js';
