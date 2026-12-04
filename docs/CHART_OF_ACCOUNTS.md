# Chart of Accounts — Ombor.uz ERP

Seeded automatically on organization registration via `ensureDefaultChartOfAccounts` (`packages/shared/src/finance.ts`), localized in Uzbek (`nameUz`) and Russian (`nameRu`).

| Code | Type | Parent | English Name | O‘zbekcha nomi | Русское название | System |
|---|---|---|---|---|---|---|
| `1000` | `ASSET` | — | Assets | Aktivlar | Активы | Yes |
| `1010` | `ASSET` | `1000` | Cash on Hand | Kassa naqd puli | Касса (наличные) | Yes |
| `1020` | `ASSET` | `1000` | Bank Accounts | Bank hisobvaraqlari | Расчётные счета в банках | Yes |
| `1030` | `ASSET` | `1000` | Payment Systems Clearing | To‘lov tizimlari (Payme/Click/Uzum) | Платёжные системы | Yes |
| `1210` | `ASSET` | `1000` | Accounts Receivable | Mijozlar debitorlik qarzi | Дебиторская задолженность | Yes |
| `1310` | `ASSET` | `1000` | Merchandise Inventory | Tovar zaxiralari | Товарные запасы | Yes |
| `1410` | `ASSET` | `1000` | Input VAT Receivable | Kiruvchi QQS (hisobga olinadigan) | Входящий НДС к зачёту | Yes |
| `2000` | `LIABILITY` | — | Liabilities | Majburiyatlar | Обязательства | Yes |
| `2110` | `LIABILITY` | `2000` | Accounts Payable | Yetkazib beruvchilarga kreditorlik qarzi | Кредиторская задолженность | Yes |
| `2210` | `LIABILITY` | `2000` | VAT Payable | To‘lanadigan QQS | НДС к уплате | Yes |
| `2310` | `LIABILITY` | `2000` | Customer Loyalty Liability | Mijozlar bonus majburiyati | Обязательства по бонусам клиентов | Yes |
| `3000` | `EQUITY` | — | Equity | Kapital | Капитал | Yes |
| `3010` | `EQUITY` | `3000` | Owner Capital & Retained Earnings | Ustav kapitali va taqsimlanmagan foyda | Уставный капитал и нераспределённая прибыль | Yes |
| `4000` | `REVENUE` | — | Revenue | Daromadlar | Доходы | Yes |
| `4010` | `REVENUE` | `4000` | Sales Revenue | Savdodan tushum | Выручка от реализации | Yes |
| `4020` | `REVENUE` | `4000` | Other Operating Income | Boshqa operatsion daromadlar | Прочие операционные доходы | Yes |
| `4030` | `REVENUE` | `4000` | Foreign Exchange Gain | Valyuta kursi foydasi | Положительная курсовая разница | Yes |
| `5000` | `EXPENSE` | — | Expenses | Xarajatlar | Расходы | Yes |
| `5010` | `EXPENSE` | `5000` | Cost of Goods Sold | Sotilgan mahsulotlar tannarxi | Себестоимость продаж | Yes |
| `5110` | `EXPENSE` | `5000` | Operating Expenses | Operatsion xarajatlar | Операционные расходы | Yes |
| `5210` | `EXPENSE` | `5000` | Bank Fees & Commissions | Bank komissiyalari | Банковские комиссии | Yes |
| `5310` | `EXPENSE` | `5000` | Foreign Exchange Loss | Valyuta kursi zarari | Отрицательная курсовая разница | Yes |
| `5410` | `EXPENSE` | `5000` | Cash Discrepancy & Write-offs | Kassa tafovuti va hisobdan chiqarish | Недостачи и списания | Yes |

Custom organization accounts can be added via `POST /api/v1/finance/coa` (`FINANCE_ACCOUNTS_MANAGE`); system accounts (`isSystem = true`) cannot be deactivated (`PATCH /finance/coa/:id`).
