# Phase 4 Engineering Report — Sales Management, Customer Orders & Revenue Operations

**Date**: 2026-11-27
**Status**: COMPLETE

## 1. Implemented Scope
- **Database Migration**: Applied additive versioned Prisma migration `20261127082801_phase4_sales_revenue_ops` without data loss:
  - Extended `Customer`, `CustomerOrder`, `SalesInvoice`.
  - Added `Quotation`, `QuotationItem`, `Shipment`, `ShipmentItem`, `CustomerPayment`, `CustomerPaymentAllocation`, `CustomerReturn`, `CustomerReturnItem`.
- **RBAC & Localization**:
  - Added 6 granular Sales permissions in [permissions.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/packages/shared/src/permissions.ts).
  - Added full `uz` (default) & `ru` translations (`sales.*` and `OVER_SHIPMENT` error code) with `i18n.test.ts` key-parity verification.
- **Backend APIs ([sales/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/sales/routes.ts))**:
  - **Customers**: Profile CRUD, search, 8-tab Customer Detail (`/customers/:id`) with derived `debtBalance` & `totalSpent`.
  - **Quotations**: `DRAFT -> ACCEPTED -> CONVERTED` into `CustomerOrder`, auto-resolving customer price lists.
  - **Customer Orders & Shipments**: Stock reservation & release on cancel, partial/multiple `Shipment`s (`PARTIALLY_SHIPPED -> SHIPPED`) with `OVER_SHIPMENT` guard and Phase 2 `applyStockMovement` (`ISSUE`) integration.
  - **Invoices & Payments**: Multi-invoice / partial payments (`CASH`, `BANK`, `CARD`, `QR`) integrated directly into Phase 1 `FinancialAccount` & `FinancialTransaction` ledger (`INCOME`), with idempotency keys and customer balance updates.
  - **Sales Returns & Reports**: Partial/full returns (`RESTOCK` -> `RETURN_IN` or `WRITE_OFF`), over-return guard, and real DB-aggregated Sales Reports (`/sales/reports`).
- **Frontend UI**:
  - [SalesHubPage.tsx](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/src/pages/SalesHubPage.tsx) (`/sales`, `/sales/quotations`, `/sales/orders/:id`, `/sales/shipments`, `/sales/invoices`, `/sales/payments`, `/sales/returns`, `/sales/reports`).
  - [CustomersDetailPage.tsx](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/src/pages/CustomersDetailPage.tsx) (`/customers`, `/customers/:id`).

## 2. Build & Automated Test Results
- `npm.cmd run build`: Passed across `@ombor/shared`, `@ombor/api`, `@ombor/web`.
- `@ombor/shared`: **6/6 passed** (`decimal.test.ts` 4/4, `i18n.test.ts` 2/2).
- `@ombor/api`: **18/18 passed** against live PostgreSQL 16 (`api.test.ts` 4/4, `integration.db.test.ts` 4/4, `phase2.db.test.ts` 5/5, `phase3.db.test.ts` 3/3, `phase4.db.test.ts` 2/2).

## 3. Live Browser E2E Verification (`http://localhost:5173`)
Verified in a real browser with **0 console errors** and **0 HTTP >= 400 errors**:
- Registered `Phase4 E2E LLC`, created `Smart Monitor 24` (`100,000` / `150,000`), received `20` units.
- Created customer `Anvar Retail`, created & accepted Quotation `QT-000001` (`10` units), converted to `SO-000001`.
- Reserved stock (`RESERVED`), shipped `4` (`PARTIALLY_SHIPPED`), shipped `6` (`SHIPPED`).
- Created Invoice `INV-000001` (`1,500,000 UZS`), recorded partial payment `600,000` (`CASH`) & remaining `900,000` (`BANK`), verifying `INV-000001` became `PAID`.
- Completed partial return `CRN-000001` (`2` units @ `150,000`), verifying Sales Reports (`1,200,000 UZS`), Inventory (`12.0000` onHand), and `Рус` / `O'zb` switching.

## 4. Next Phase Recommendation
Phase 4 is **COMPLETE**. Proceed to **Phase 5 — Point of Sale (POS) Hardening, X/Z Reports, Returns & Offline IndexedDB Sync**.
