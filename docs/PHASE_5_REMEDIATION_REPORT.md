# PHASE-5-REMEDIATION-001 — Security, Financial Integrity & Concurrency Hardening Report

**Date:** 2026-11-27  
**Predecessor Audit:** [PHASE_5_AUDIT_REPORT.md](file:///C:/Users/Firdavs/Desktop/Ombor.uz/PHASE_5_AUDIT_REPORT.md) (preserved untouched)  
**Status:** **REMEDIATED & VERIFIED (GO FOR INTERNAL / PILOT POS LEDGER OPERATIONS; External Payment Gateways & Fiscal OFD remain `NOT_CONFIGURED`)**

---

## 1. Implemented Remediations

### Database & Migration (`20261127112630_phase5_remediation_hardening`)
- Enforced single active open shift per register at PostgreSQL level via partial unique index `PosShift_one_open_per_register_idx` (`WHERE status = 'OPEN'`).
- Added optional `idempotencyKey` + unique constraint `(organizationId, idempotencyKey)` on `PosCashMovement` and `PosReturn`.
- Added `deviceId`, `hasPriceVariance`, `priceVarianceNotes` on `PosSale` and `deviceId` on `PosOfflineQueue`.

### Financial Integrity, Pricing & Validation ([pos/service.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/service.ts), [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts))
- **Strict Decimal Schemas (`strictDecimal`)**: `.superRefine()` validates non-negative/positive finite decimal values, rejecting negative strings (`"-50000"`, `"-2"`, `"-10"`), `"0"` payments, `"abc"`, `NaN`, and `Infinity` with `400 VALIDATION_ERROR` across both `/pos/sales` and `/pos/offline/sync`.
- **Proportional Order-Discount Allocation (`ADV-19`, `MED-02`)**: `orderDiscountPercent` is allocated proportionally across `PosSaleItem` lines before tax, storing actual net paid `lineTotal` per item and capping cumulative returns at `PosSale.totalAmount - returnedAmount`.
- **Authoritative Catalog Pricing, Min Price & Tax (`ADV-23`, `ADV-24`, `ADV-40`)**: Server checks `Product.salePrice`, `Product.minSalePrice`, and `Product.taxRate`; enforces `pos:price_override`, blocks below-minimum prices (`422 PRICE_BELOW_MINIMUM`), and records `PRICE_OVERRIDE` / `OFFLINE_PRICE_VARIANCE` entries in `AuditLog`.
- **Non-Cash Overpayment & Refund Method Guards (`ADV-13`, `ADV-20`)**: Rejects non-cash overpayments (`422 INVALID_PAYMENT_AMOUNT`), and requires refund method match against original payment methods unless `overrideMethod: true` with `POS_REFUND`.
- **Analytics Accuracy (`ADV-43`)**: [analytics/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/analytics/routes.ts) now includes `PARTIALLY_RETURNED` sales net of `returnedAmount` and deducts `RETURN_IN` movements from COGS.

### Concurrency & Locking Architecture (`ADV-03`, `ADV-06`, `ADV-15`, `ADV-16`, `ADV-17`, `ADV-32`, `ADV-33`, `ADV-34`)
- Established unified PostgreSQL row-lock acquisition order across all mutating POS transactions:
  `PosShift` (`FOR UPDATE`) → `PosSale` (`FOR UPDATE`) → `StockBalance` (sorted by `productId`) → `FinancialAccount` (sorted by `id`).
- Eliminated `40P01` deadlocks between concurrent `void` and `return`, blocked concurrent return races (`OVER_RETURN_QTY`), blocked concurrent `cash-out` TOCTOU overdrafts, synchronized `close` vs `sale`, and replaced unlocked read-modify-write shift counter updates with atomic SQL `{ increment }` / `{ decrement }`.
- Concurrent `/pos/offline/sync` `P2002` collisions now resolve idempotently to `SYNCED` without corrupting `PosOfflineQueue`.

### RBAC, Branch & Shift Isolation (`ADV-25`, `ADV-27`, `ADV-28`, `ADV-29`, `ADV-31`, `ADV-36`)
- Enforced `POS_OFFLINE_SYNC`, `POS_DISCOUNT`, and `POS_PRICE_OVERRIDE` inside both `/pos/offline/sync` and `processPosSale`.
- Applied `POS_X_REPORT` (and `POS_Z_REPORT` for closed shifts) to `GET /pos/shifts/:id`.
- Enforced `assertBranchAccess` (`request.auth.branchId`) and `assertShiftCashierAccess` for branch-scoped users, and validated `cashAccountId`/`cardAccountId` organization ownership on register `POST`/`PATCH`.
- Blocked offline sync mutations onto finalized `CLOSED` shifts (`ADV-31`), routing only to active `OPEN` shifts with reconciliation notes or rejecting `422 SHIFT_NOT_OPEN`.

### Frontend & Offline Hardening ([offlineSync.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/src/lib/offlineSync.ts), [PosPage.tsx](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/src/pages/PosPage.tsx))
- Added `navigator.locks` synchronization lock + persistent `deviceId`.
- Fixed `F9` offline quick-checkout receipt totals, reused `idempotencyKey` across timeout retries, raised catalog offline cache limit to `500`, aligned proportional order-discount tax display, added `idempotencyKey` on cash I/O and returns, and added bilingual Non-Fiscal Receipt & Manual Payment Gateway notices (`uz` & `ru`).

---

## 2. Post-Remediation Verification Results

- **Full Monorepo Build (`npm.cmd run build`)**: Passed (`@ombor/shared`, `@ombor/api`, `@ombor/web`).
- **Automated Test Suite (`npm.cmd run test`)**:
  - `@ombor/shared`: **6/6 passed** (`decimal.test.ts` 4/4, `i18n.test.ts` 2/2).
  - `@ombor/api`: **24/24 passed** across 7 test files, including [phase5.remediation.db.test.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/__tests__/phase5.remediation.db.test.ts) (4/4).
- **Independent 44-Scenario Post-Remediation Adversarial Re-Audit** (executed against isolated schema clone `ombor_audit_verify`, dropped after completion):
  - **44/44 PASS (`0 FAIL`, `0 PARTIAL`)** across `ADV-01` through `ADV-44`.
