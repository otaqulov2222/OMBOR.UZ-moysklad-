# OMBOR.UZ — PHASE 7 IMPLEMENTATION PLAN
## Enterprise Finance, Double-Entry Accounting, Cash/Bank, AR/AP & Multi-Currency

**Prerequisites:** Phase 6 COMPLETE (`14/14` shared, `30/30` API, `2/2` Playwright E2E, `0` global ledger discrepancies).

---

## 1. Architecture Strategy

Phase 7 builds the authoritative multi-tenant Financial & Accounting Core on top of the Phase 1–6 immutable `FinancialAccount`/`FinancialTransaction` cash ledger without breaking existing POS, Sales, Procurement, or CRM transactions:

1. **Treasury Ledger (`FinancialAccount` + `FinancialTransaction`):** Real-time cash/bank balances, cash counts (`CashCount`), bank statement CSV reconciliation (`BankStatementLine`), expense approval & recurring schedules (`RecurringExpense`).
2. **Double-Entry General Ledger (`AccountingAccount` + `JournalEntry` + `JournalLine`):** Balanced `TOTAL DEBIT = TOTAL CREDIT` accounting ledger (`DRAFT -> POSTED -> REVERSED`) with period enforcement (`AccountingPeriod`).
3. **Module Auto-Postings:** Atomic journal entries recorded inside DB transactions across POS Sales/Voids/Returns/Cash-IO, Sales Invoices/Customer Payments/Returns, Purchase Receipts/Supplier Invoices/Payments/Returns, Cash/Bank Transfers, and Approved Income/Expenses.
4. **15 Financial Reports & Uzbekistan Readiness:** Real PostgreSQL decimal aggregations for P&L, Balance Sheet, Cash Flow, Trial Balance, General Ledger, Account Ledger, Category Cash Flow, AR/AP Aging, Customer/Supplier Debt, Branch Profitability, Daily/Monthly reports, and Tax Summary. External payment gateways, Bank APIs, FX feed, Didox, and E-IMZO declare explicit `NOT_CONFIGURED` provider adapter boundaries.

---

## 2. Role & Parallel Execution Map

- **Lead Architect:** [schema.prisma](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/prisma/schema.prisma) migration `phase7_finance_accounting`, [permissions.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/packages/shared/src/permissions.ts), [finance.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/packages/shared/src/finance.ts).
- **Accounting Engine (`accounting.service.ts`):** COA hierarchy, `JournalEntry` `DRAFT/POST/REVERSE`, `AccountingPeriod` close/lock/reopen, FX rates.
- **Cash, Bank & AR/AP (`treasury.service.ts`, `reports.service.ts`, `routes.ts`):** Cash boxes, counts, bank CSV reconciliation, expense approvals, AR/AP aging (`0-30`, `31-60`, `61-90`, `90+`), 15 reports, adapter readiness.
- **ERP Integration Hooks:** `pos/service.ts`, `pos/routes.ts`, `sales/routes.ts`, `procurement/routes.ts`, `iam/service.ts`.
- **Frontend (`FinancePages.tsx`, `FinanceHubPage.tsx`, `uz.ts`/`ru.ts`):** Tabbed Finance Control Center + mobile-responsive UI.
- **QA & Security:** Shared unit tests (`finance.test.ts`), PostgreSQL integration & security tests (`phase7.db.test.ts`), Playwright E2E (`phase7-finance.spec.ts`), and SQL reconciliation.
