# Finance & Accounting Architecture — Ombor.uz ERP (Phase 7)

## 1. Dual-Ledger Enterprise Design
Ombor.uz pairs a real-time **Treasury Subledger** (`FinancialAccount`, `FinancialTransaction`) with an **Immutable Double-Entry General Ledger** (`AccountingAccount`, `JournalEntry`, `JournalLine`, `AccountingPeriod`).

- **Treasury Subledger (Cash & Bank Balances):** Tracks liquid balances per cash box (`CASH`), bank account (`BANK`), and payment system (`PAYMENT_SYSTEM`), protected by PostgreSQL `SELECT ... FOR UPDATE` row locks (`lockFinancialAccount`), idempotency keys (`organizationId_idempotencyKey`), and strict Decimal precision (`Decimal(19, 4)`).
- **Double-Entry General Ledger:** Every posted treasury movement, POS sale/return/void, sales invoice/payment/return, supplier invoice/payment/return, bank commission (`5210`), cash count variance (`4020`/`5410`), and manual journal entry generates a balanced `JournalEntry` (`SUM(debit) === SUM(credit)`) with base-currency equivalence (`baseDebit`, `baseCredit` at `exchangeRate` `Decimal(19, 6)`).

## 2. Backend Service Layers
| Layer | File | Responsibility |
|---|---|---|
| Shared Domain | `packages/shared/src/finance.ts` | Default 23-account COA definition, `validateBalancedJournalLines`, `computeAgingBucket`, `convertCurrencyAmount`, `computeFxDifference`, `computePaymentAllocationResult` |
| Accounting Engine | `apps/api/src/modules/finance/accounting.service.ts` | COA auto-seeding, open period enforcement (`assertOpenAccountingPeriod`), `FOR UPDATE` locking, `postJournalByCodes`, `postDraftJournalEntry`, `reversePostedJournalEntry`, FX lookup |
| Treasury Engine | `apps/api/src/modules/finance/treasury.service.ts` | Branch scope checks, atomic cash/bank tx posting, approval workflows (`PENDING_APPROVAL` -> `POSTED`/`REJECTED`), shared `applyBankFeePosting` (`5210`) |
| Reports Engine | `apps/api/src/modules/finance/reports.service.ts` | Dashboard KPIs + P&L, Balance Sheet, Cash Flow, Trial Balance, General & Account Ledgers, AR/AP Aging, Customer/Supplier Debts, Branch Profitability, Daily/Monthly, Tax/VAT Summary |
| REST API Routes | `apps/api/src/modules/finance/routes.ts` | Dashboard, Cash Box Open/Close, Cash Count Audit, Categories, Transactions/Approve/Reverse/Transfer, Bank CSV Statement Import/Reconcile, Recurring Expenses, COA CRUD, Journals Draft/Post/Reverse, Periods Create/Close/Reopen, FX Rates/Convert, Tax Config, AR/AP & Payment Reversals, 15 Reports + CSV Export |

## 3. Concurrency, Immutability & Compliance Guards
1. **No Deleted Financial Records:** Posted `FinancialTransaction` and `JournalEntry` rows are never deleted or mutated in place; corrections require `POST /*/reverse` creating counter-entries (`REVERSED` + `REVERSAL`).
2. **Closed Period Protection:** `assertOpenAccountingPeriod` throws `409 ConflictError('ACCOUNTING_PERIOD_CLOSED')` if `entryDate` or `occurredAt` falls within a `CLOSED` or `LOCKED` `AccountingPeriod`.
3. **Strict Reopen Control:** Reopening a closed period requires `FINANCE_PERIOD_REOPEN`, a mandatory reason (`min 2 chars`), and records an `AuditLog` entry.
4. **Honest External Adapters:** External tax/payment/FX providers (`Didox E-Invoice`, `E-IMZO`, `Payme/Click/Uzum`, `Bank API`, `CBU Exchange Rates API`) explicitly report `NOT_CONFIGURED` until live credentials are provisioned in Phase 9+.
