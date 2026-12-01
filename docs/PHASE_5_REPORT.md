# Phase 5 Engineering Report — Professional POS, Cash Management & Offline-First System

**Date**: 2026-11-27 (Updated: 2026-12-01)
**Status**: COMPLETE (`PASS`) — `10/10` Shared, `26/26` API/DB & Playwright Chrome Offline E2E `FC-01..FC-03` (`1/1`) Verified (see [PHASE_5_PLAYWRIGHT_FINAL_REPORT.md](file:///C:/Users/Firdavs/Desktop/Ombor.uz/docs/PHASE_5_PLAYWRIGHT_FINAL_REPORT.md) and [PHASE_5_FINAL_CLOSURE_REPORT.md](file:///C:/Users/Firdavs/Desktop/Ombor.uz/PHASE_5_FINAL_CLOSURE_REPORT.md))

## 1. Implemented Scope
- **Database Migration**: Applied additive versioned Prisma migration `20261127091249_phase5_pos_cash_offline` without data loss:
  - Extended `PosRegister`, `PosShift`, `PosSale`, `PosSaleItem`, `PosPayment`.
  - Added `PosCashMovement`, `PosReturn`, `PosReturnItem`, `PosOfflineQueue`.
- **RBAC & Localization**:
  - Added granular POS permissions (`pos:discount`, `pos:price_override`, `pos:void`, `pos:return`, `pos:cash_io`, `pos:x_report`, `pos:z_report`, `pos:settings`, `pos:offline_sync`) in [permissions.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/packages/shared/src/permissions.ts) and updated `Cashier` role permissions.
  - Added full `uz` (default) and `ru` translations (`pos.*` and POS error codes) in [uz.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/packages/shared/src/i18n/uz.ts) and [ru.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/packages/shared/src/i18n/ru.ts).
  - Auto-seeds default `Kassa #1` (`POS-01`) register on organization registration in [service.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/iam/service.ts).
- **Backend APIs ([pos/service.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/service.ts) & [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts))**:
  - **Registers**: `GET/POST/PATCH /pos/registers` linking branch, warehouse, cash/card financial accounts, and thermal receipt width (`58mm`/`80mm`) + header/footer.
  - **Barcode/Product Lookup**: `GET /pos/lookup` resolving product barcodes, SKUs, tax rates, and warehouse-specific available stock.
  - **Shift Lifecycle & Cash Control**: `POST /pos/shifts/open`, `POST /pos/shifts/:id/cash-in`, `POST /pos/shifts/:id/cash-out` (with `INSUFFICIENT_CASH` drawer guard and `FinancialTransaction` ledger posting), `GET /pos/shifts/:id/x-report`, `POST /pos/shifts/:id/close` (expected cash vs counted cash discrepancy + Z-Report), `GET /pos/shifts/:id/z-report`.
  - **Sales, Split Payments, Voids & Returns**: `POST /pos/sales` (idempotent, multi-method split payments, line/order discount permissions, tax, change calculation, stock `ISSUE`, `FinancialTransaction` posting), `POST /pos/sales/:id/void` (`RETURN_IN` + `REFUND`), `POST /pos/returns` (partial/full return with `OVER_RETURN_QTY` guard and `RESTOCK`/`WRITE_OFF`), `GET /pos/sales/:id/receipt`.
  - **Offline Sync**: Idempotent batch sync endpoint `POST /pos/offline/sync` backed by `PosOfflineQueue`.
- **Frontend UI**:
  - [offlineSync.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/src/lib/offlineSync.ts): Native IndexedDB (`ombor_pos_v1`) caching POS catalog & queuing offline sales (`PENDING_SYNC`) with online auto-sync.
  - [PosPage.tsx](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/src/pages/PosPage.tsx): Dual-pane POS terminal with barcode `Enter` scan, category tabs, cart qty/discount controls, split-payment checkout modal, Cash In/Out, X/Z Reports, Void/Return workflows, 58mm/80mm receipt preview & print, offline sync banner, and keyboard shortcuts (`F2`, `F4`, `F8`, `F9`).
  - [PosSettingsPage.tsx](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/src/pages/PosSettingsPage.tsx): Register CRUD, Shift History with X/Z report viewer, and POS Returns log (`/pos/settings`).

## 2. Build & Automated Test Results
- `npm.cmd run build`: Passed across `@ombor/shared`, `@ombor/api`, `@ombor/web`.
- `@ombor/shared`: **6/6 passed** (`decimal.test.ts` 4/4, `i18n.test.ts` 2/2).
- `@ombor/api`: **20/20 passed** across 6 test files against PostgreSQL 16 (`api.test.ts` 4/4, `integration.db.test.ts` 4/4, `phase2.db.test.ts` 5/5, `phase3.db.test.ts` 3/3, `phase4.db.test.ts` 2/2, [phase5.db.test.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/__tests__/phase5.db.test.ts) 2/2).

## 3. Live Browser E2E Verification (`http://localhost:5173`)
Verified in a real browser with **0 console errors** and **0 unexpected HTTP >= 400 errors**:
- Registered `Phase 5 E2E Store`, created `Cola 1L` (`8,000` / `12,000`), received `20` units in Main Warehouse.
- Opened shift `SHF-000001` (`100,000 UZS` opening cash) on `Kassa #1`.
- Completed split-payment sale `CHK-000001` (3x `Cola 1L`, 10% discount = `32,400 UZS`; `20,000` Cash + `12,400` Card), verified thermal receipt preview and stock `17`.
- Recorded Cash In `50,000 UZS` -> verified X-Report (`170,000 UZS` expected cash).
- Created quick Cash sale `CHK-000002` (`12,000 UZS`) -> voided it (`VOIDED`, stock restored to `17`).
- Processed partial return `PRET-000001` on `CHK-000001` (1 unit, `12,000 UZS`, `PARTIALLY_RETURNED`, stock restored to `18`).
- Closed shift with counted cash `158,000 UZS` (discrepancy `0 UZS`) and verified Z-Report modal.
- Verified `/pos/settings` (Registers, Shift History, Returns tabs) and `O'zb` / `Рус` bilingual switching.

## 4. External Integrations Status
- Payme, Click, Uzum, and QR payment methods are supported inside Ombor.uz POS checkout and recorded in the internal `PosPayment` & `FinancialTransaction` ledgers; live third-party merchant API webhooks and fiscal OFD hardware drivers remain `NOT_CONFIGURED` until live merchant credentials are configured in Phase 9.
