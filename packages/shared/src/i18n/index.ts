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
  dona: { uz: 'Dona', ru: 'Штука' },
  штука: { uz: 'Dona', ru: 'Штука' },
  kilogram: { uz: 'Kilogramm', ru: 'Килограмм' },
  kilogramm: { uz: 'Kilogramm', ru: 'Килограмм' },
  килограмм: { uz: 'Kilogramm', ru: 'Килограмм' },
  liter: { uz: 'Litr', ru: 'Литр' },
  litr: { uz: 'Litr', ru: 'Литр' },
  литр: { uz: 'Litr', ru: 'Литр' },
  meter: { uz: 'Metr', ru: 'Метр' },
  metr: { uz: 'Metr', ru: 'Метр' },
  метр: { uz: 'Metr', ru: 'Метр' },
  'vat 12%': { uz: 'QQS 12%', ru: 'НДС 12%' },
  'qqs 12%': { uz: 'QQS 12%', ru: 'НДС 12%' },
  'ндс 12%': { uz: 'QQS 12%', ru: 'НДС 12%' },
  'walk-in': { uz: 'Oddiy mijoz', ru: 'Случайный покупатель' },
  'oddiy mijoz': { uz: 'Oddiy mijoz', ru: 'Случайный покупатель' },
  'случайный покупатель': { uz: 'Oddiy mijoz', ru: 'Случайный покупатель' },
};

const UNIT_SHORT_NAME_MAP: Record<string, { uz: string; ru: string }> = {
  dona: { uz: 'dona', ru: 'шт' },
  шт: { uz: 'dona', ru: 'шт' },
  pcs: { uz: 'dona', ru: 'шт' },
  kg: { uz: 'kg', ru: 'кг' },
  кг: { uz: 'kg', ru: 'кг' },
  l: { uz: 'l', ru: 'л' },
  л: { uz: 'l', ru: 'л' },
  m: { uz: 'm', ru: 'м' },
  м: { uz: 'm', ru: 'м' },
};

const STATUS_MAP: Record<string, { uz: string; ru: string }> = {
  ACTIVE: { uz: 'Faol', ru: 'Активен' },
  INACTIVE: { uz: 'Nofaol', ru: 'Неактивен' },
  PENDING: { uz: 'Kutilmoqda', ru: 'Ожидается' },
  DRAFT: { uz: 'Qoralama', ru: 'Черновик' },
  SUBMITTED: { uz: 'Yuborilgan', ru: 'Отправлено' },
  PENDING_APPROVAL: { uz: 'Tasdiq kutilmoqda', ru: 'Ожидает подтверждения' },
  ACCEPTED: { uz: 'Qabul qilingan', ru: 'Принят' },
  CONFIRMED: { uz: 'Tasdiqlangan', ru: 'Подтверждён' },
  APPROVED: { uz: 'Tasdiqlangan', ru: 'Утверждён' },
  CONVERTED: { uz: 'Buyurtmaga aylantirilgan', ru: 'Преобразован' },
  CONVERTED_TO_PO: { uz: 'Xarid buyurtmasiga aylantirilgan', ru: 'Преобразован в заказ' },
  RESERVED: { uz: 'Band qilingan', ru: 'Зарезервирован' },
  RESERVATION: { uz: 'Band qilish', ru: 'Резервирование' },
  RELEASED: { uz: "Bo'shatilgan", ru: 'Освобождён' },
  SENT_TO_SUPPLIER: { uz: 'Yuborilgan', ru: 'Отправлен поставщику' },
  PARTIALLY_RECEIVED: { uz: 'Qisman qabul qilingan', ru: 'Частично принят' },
  FULLY_RECEIVED: { uz: "To'liq qabul qilingan", ru: 'Полностью принят' },
  RECEIVED: { uz: 'Qabul qilingan', ru: 'Принят' },
  PARTIALLY_SHIPPED: { uz: 'Qisman yuklangan', ru: 'Частично отгружен' },
  DISPATCHED: { uz: "Jo'natilgan", ru: 'Отправлен' },
  SHIPPED: { uz: 'Yuklangan', ru: 'Отгружен' },
  FULFILLED: { uz: 'Bajarilgan', ru: 'Выполнен' },
  COMPLETED: { uz: 'Yakunlangan', ru: 'Завершён' },
  PARTIALLY_PAID: { uz: "Qisman to'langan", ru: 'Частично оплачен' },
  PAID: { uz: "To'langan", ru: 'Оплачен' },
  PARTIALLY_RETURNED: { uz: 'Qisman qaytarilgan', ru: 'Частичный возврат' },
  RETURNED: { uz: 'Qaytarilgan', ru: 'Возвращён' },
  VOIDED: { uz: 'Bekor qilingan', ru: 'Аннулирован' },
  CANCELLED: { uz: 'Bekor qilingan', ru: 'Отменён' },
  REJECTED: { uz: 'Rad etilgan', ru: 'Отклонён' },
  FAILED: { uz: 'Xatolik', ru: 'Ошибка' },
  VALID: { uz: "To'g'ri", ru: 'Корректно' },
  INVALID: { uz: "Noto'g'ri", ru: 'Некорректно' },
  IN_STOCK: { uz: 'Omborda mavjud', ru: 'В наличии' },
  OPEN: { uz: 'Ochiq', ru: 'Открыта' },
  CLOSED: { uz: 'Yopiq', ru: 'Закрыта' },
  POSTED: { uz: "O'tkazilgan", ru: 'Проведён' },
  REVERSED: { uz: 'Bekor qilingan (Storno)', ru: 'Сторнирован' },
  REVERSAL: { uz: 'Storno (bekor qilish)', ru: 'Сторно' },
  PENDING_SYNC: { uz: 'Sinxronlash kutilmoqda', ru: 'Ожидает синхронизации' },
  SYNCED: { uz: 'Sinxronlangan', ru: 'Синхронизирован' },
  SYNC_FAILED: { uz: 'Sinxronlash xatosi', ru: 'Ошибка синхронизации' },
  MAIN: { uz: 'Asosiy', ru: 'Основной' },
  RETAIL: { uz: 'Chakana savdo', ru: 'Розничный' },
  TRANSIT: { uz: 'Tranzit', ru: 'Транзитный' },
  MANUFACTURING: { uz: 'Ishlab chiqarish', ru: 'Производственный' },
  BRANCH: { uz: 'Filial', ru: 'Филиал' },
  WAREHOUSE: { uz: 'Ombor', ru: 'Склад' },
  AISLE: { uz: 'Qator', ru: 'Ряд' },
  RACK: { uz: 'Stellaj', ru: 'Стеллаж' },
  SHELF: { uz: 'Polka', ru: 'Полка' },
  BIN: { uz: 'Katak', ru: 'Ячейка' },
  RECEIVING: { uz: 'Qabul zonasi', ru: 'Зона приёмки' },
  STORAGE: { uz: 'Saqlash zonasi', ru: 'Зона хранения' },
  SHIPPING: { uz: "Jo'natish zonasi", ru: 'Зона отгрузки' },
  QUARANTINE: { uz: 'Karantin zonasi', ru: 'Зона карантина' },
  PICKING: { uz: 'Yig‘ish zonasi', ru: 'Зона комплектации' },
  CASH: { uz: 'Naqd kassa', ru: 'Наличная касса' },
  BANK: { uz: 'Bank hisobi', ru: 'Банковский счёт' },
  CARD: { uz: 'Karta', ru: 'Карта' },
  LOYALTY: { uz: 'Bonus ball', ru: 'Бонусные баллы' },
  PAYMENT_SYSTEM: { uz: "To'lov tizimi", ru: 'Платёжная система' },
  INTERNAL: { uz: 'Ichki hisob', ru: 'Внутренний счёт' },
  INCOME: { uz: 'Kirim', ru: 'Приход' },
  EXPENSE: { uz: 'Chiqim', ru: 'Расход' },
  TRANSFER: { uz: "O'tkazma", ru: 'Перевод' },
  TRANSFER_IN: { uz: "O'tkazma (kirim)", ru: 'Перевод (приход)' },
  TRANSFER_OUT: { uz: "O'tkazma (chiqim)", ru: 'Перевод (расход)' },
  CASH_IN: { uz: 'Naqd kirim', ru: 'Внесение наличных' },
  CASH_OUT: { uz: 'Naqd chiqim', ru: 'Изъятие наличных' },
  REFUND: { uz: 'Qaytarish', ru: 'Возврат' },
  RECEIPT: { uz: 'Kirim', ru: 'Приёмка' },
  ISSUE: { uz: 'Chiqim', ru: 'Списание / Расход' },
  RETURN_IN: { uz: 'Qaytarish (kirim)', ru: 'Возврат на склад' },
  RETURN_OUT: { uz: 'Qaytarish (chiqim)', ru: 'Возврат поставщику' },
  PRODUCTION_IN: { uz: 'Ishlab chiqarish (kirim)', ru: 'Выпуск продукции' },
  PRODUCTION_OUT: { uz: 'Ishlab chiqarish (sarflash)', ru: 'Списание в производство' },
  ADJUSTMENT: { uz: 'Tuzatish', ru: 'Корректировка' },
  WRITE_OFF: { uz: 'Hisobdan chiqarish', ru: 'Списание' },
  RESERVE: { uz: 'Band qilish', ru: 'Резерв' },
  RELEASE: { uz: "Bo'shatish", ru: 'Снятие резерва' },
  RESTOCK: { uz: 'Omborga qaytarish', ru: 'Вернуть на склад' },
  GOODS_RECEIPT: { uz: 'Omborga kirim', ru: 'Оприходование' },
  GOODS_ISSUE: { uz: 'Ombordan chiqarish', ru: 'Списание' },
  INTERNAL_TRANSFER: { uz: "Omborlararo ko'chirish", ru: 'Перемещение' },
  INVENTORY_COUNT: { uz: 'Inventarizatsiya', ru: 'Инвентаризация' },
  PRODUCTION_ORDER: { uz: 'Ishlab chiqarish buyurtmasi', ru: 'Производственный заказ' },
  PURCHASE_ORDER: { uz: 'Xarid buyurtmasi', ru: 'Заказ на закупку' },
  PURCHASE_RETURN: { uz: 'Yetkazib beruvchiga qaytarish', ru: 'Возврат поставщику' },
  CUSTOMER_ORDER: { uz: 'Mijoz buyurtmasi', ru: 'Заказ клиента' },
  CUSTOMER_PAYMENT: { uz: "Mijoz to'lovi", ru: 'Оплата клиента' },
  CUSTOMER_RETURN: { uz: 'Mijozdan qaytarish', ru: 'Возврат клиента' },
  SUPPLIER_PAYMENT: { uz: "Yetkazib beruvchiga to'lov", ru: 'Оплата поставщику' },
  SHIPMENT: { uz: 'Yuklash', ru: 'Отгрузка' },
  POS_SALE: { uz: 'POS sotuv', ru: 'Продажа POS' },
  POS_RETURN: { uz: 'POS qaytarish', ru: 'Возврат POS' },
  POS_VOID: { uz: 'POS bekor qilish', ru: 'Аннулирование POS' },
  POS_CASH_IN: { uz: 'Kassaga kirim', ru: 'Внесение в кассу' },
  POS_CASH_OUT: { uz: 'Kassadan chiqim', ru: 'Изъятие из кассы' },
  SIMPLE: { uz: 'Oddiy mahsulot', ru: 'Простой товар' },
  VARIANT_PARENT: { uz: 'Variantli mahsulot', ru: 'Товар с вариантами' },
  BUNDLE: { uz: "To'plam", ru: 'Комплект' },
  SERVICE: { uz: 'Xizmat', ru: 'Услуга' },
  MATERIAL: { uz: 'Xom ashyo / Material', ru: 'Материал / Сырьё' },
  FINISHED_GOOD: { uz: 'Tayyor mahsulot', ru: 'Готовая продукция' },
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

const ROLE_NAME_MAP: Record<string, { uz: string; ru: string }> = {
  'organization owner': { uz: 'Tashkilot egasi', ru: 'Владелец организации' },
  owner: { uz: 'Tashkilot egasi', ru: 'Владелец организации' },
  'tashkilot egasi': { uz: 'Tashkilot egasi', ru: 'Владелец организации' },
  владелец: { uz: 'Tashkilot egasi', ru: 'Владелец организации' },
  'владелец организации': { uz: 'Tashkilot egasi', ru: 'Владелец организации' },
  egasi: { uz: 'Tashkilot egasi', ru: 'Владелец организации' },
  administrator: { uz: 'Administrator', ru: 'Администратор' },
  admin: { uz: 'Administrator', ru: 'Администратор' },
  администратор: { uz: 'Administrator', ru: 'Администратор' },
  'branch manager': { uz: 'Filial menejeri', ru: 'Менеджер филиала' },
  'filial menejeri': { uz: 'Filial menejeri', ru: 'Менеджер филиала' },
  'менеджер филиала': { uz: 'Filial menejeri', ru: 'Менеджер филиала' },
  manager: { uz: 'Menejer', ru: 'Менеджер' },
  menejer: { uz: 'Menejer', ru: 'Менеджер' },
  менеджер: { uz: 'Menejer', ru: 'Менеджер' },
  'warehouse manager': { uz: 'Ombor mudiri', ru: 'Завскладом' },
  warehouse_manager: { uz: 'Ombor mudiri', ru: 'Завскладом' },
  'ombor mudiri': { uz: 'Ombor mudiri', ru: 'Завскладом' },
  завскладом: { uz: 'Ombor mudiri', ru: 'Завскладом' },
  'warehouse operator': { uz: 'Ombor operatori', ru: 'Оператор склада' },
  warehouse_operator: { uz: 'Ombor operatori', ru: 'Оператор склада' },
  'ombor operatori': { uz: 'Ombor operatori', ru: 'Оператор склада' },
  'оператор склада': { uz: 'Ombor operatori', ru: 'Оператор склада' },
  'procurement manager': { uz: 'Xaridlar menejeri', ru: 'Менеджер закупок' },
  procurement_manager: { uz: 'Xaridlar menejeri', ru: 'Менеджер закупок' },
  'xaridlar menejeri': { uz: 'Xaridlar menejeri', ru: 'Менеджер закупок' },
  'менеджер закупок': { uz: 'Xaridlar menejeri', ru: 'Менеджер закупок' },
  'sales manager': { uz: 'Savdo menejeri', ru: 'Менеджер продаж' },
  sales_manager: { uz: 'Savdo menejeri', ru: 'Менеджер продаж' },
  'savdo menejeri': { uz: 'Savdo menejeri', ru: 'Менеджер продаж' },
  'менеджер продаж': { uz: 'Savdo menejeri', ru: 'Менеджер продаж' },
  salesperson: { uz: 'Sotuvchi', ru: 'Продавец' },
  sotuvchi: { uz: 'Sotuvchi', ru: 'Продавец' },
  продавец: { uz: 'Sotuvchi', ru: 'Продавец' },
  cashier: { uz: 'Kassir', ru: 'Кассир' },
  kassir: { uz: 'Kassir', ru: 'Кассир' },
  кассир: { uz: 'Kassir', ru: 'Кассир' },
  accountant: { uz: 'Buxgalter', ru: 'Бухгалтер' },
  buxgalter: { uz: 'Buxgalter', ru: 'Бухгалтер' },
  бухгалтер: { uz: 'Buxgalter', ru: 'Бухгалтер' },
  'production manager': { uz: 'Ishlab chiqarish menejeri', ru: 'Менеджер производства' },
  production_manager: { uz: 'Ishlab chiqarish menejeri', ru: 'Менеджер производства' },
  'ishlab chiqarish menejeri': { uz: 'Ishlab chiqarish menejeri', ru: 'Менеджер производства' },
  'менеджер производства': { uz: 'Ishlab chiqarish menejeri', ru: 'Менеджер производства' },
  auditor: { uz: 'Auditor', ru: 'Аудитор' },
  аудитор: { uz: 'Auditor', ru: 'Аудитор' },
  analyst: { uz: 'Tahlilchi', ru: 'Аналитик' },
  tahlilchi: { uz: 'Tahlilchi', ru: 'Аналитик' },
  аналитик: { uz: 'Tahlilchi', ru: 'Аналитик' },
};

export function localizeSystemName(name: string | null | undefined, locale: AppLocale): string {
  if (!name) return '';
  const hit = SYSTEM_NAME_MAP[name.trim().toLowerCase()];
  return hit ? hit[locale] : name;
}

export function localizeUnitShortName(shortName: string | null | undefined, locale: AppLocale): string {
  if (!shortName) return '';
  const hit = UNIT_SHORT_NAME_MAP[shortName.trim().toLowerCase()];
  return hit ? hit[locale] : shortName;
}

export function localizeRoleName(roleName: string | null | undefined, locale: AppLocale): string {
  if (!roleName) return '—';
  const hit = ROLE_NAME_MAP[roleName.trim().toLowerCase()];
  return hit ? hit[locale] : roleName;
}

export function localizeStatus(status: string | null | undefined, locale: AppLocale): string {
  if (!status) return '—';
  const hit = STATUS_MAP[status.trim().toUpperCase()];
  if (hit) return hit[locale];
  const roleHit = ROLE_NAME_MAP[status.trim().toLowerCase()];
  return roleHit ? roleHit[locale] : status;
}

export * from './uz.js';
export * from './ru.js';
