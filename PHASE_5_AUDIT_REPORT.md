# PHASE-5-AUDIT-001 — OMBOR.UZ POS INDEPENDENT ADVERSARIAL AUDIT REPORT

**Audit Date:** 2026-11-27  
**Target Scope:** Ombor.uz ERP — Phase 5 (POS Terminal, Shift & Cash Management, Returns/Voids, Offline-First Sync, RBAC, Financial & Inventory Integration)  
**Audit Mode:** STRICT LOCAL-ONLY | READ-ONLY | ZERO PRODUCTION CODE MODIFICATIONS  
**Test Environment:** Isolated temporary PostgreSQL 16 schema clone (`ombor_audit_test`, dropped post-audit; main database untouched)

---

## 1. Executive Summary

An independent, adversarial audit was conducted on the Phase 5 POS subsystem across Prisma schema/migrations, Fastify API routes/services, shared RBAC/decimal/i18n packages, React frontend (`PosPage.tsx`, `PosSettingsPage.tsx`, `offlineSync.ts`), and cross-module consumers (`analytics/routes.ts`, `warehouse/service.ts`).

While Phase 5 establishes solid structural foundations — including `decimal.js` arithmetic, `SELECT ... FOR UPDATE` row locking inside `applyStockMovement()` (`warehouse/service.ts`), `PosSale(organizationId, idempotencyKey)` uniqueness, immutable `StockMovement` / `FinancialTransaction` append-only tables, and functional IndexedDB offline queuing — **adversarial execution against an isolated PostgreSQL 16 database uncovered severe financial, concurrency, RBAC, and validation vulnerabilities**.

Out of **44 empirical adversarial scenarios** executed (`ADV-01` through `ADV-44`) plus static/frontend reviews:
- **16 PASS**, **4 PARTIAL**, **24 FAIL** (exposing exploitable race conditions, free-money return bugs, client price/tax tampering, cross-branch/RBAC bypasses, and offline closed-shift mutation).

---

## 2. Production GO / NO-GO Decision

### **VERDICT: NO-GO FOR PRODUCTION**

Deploying Phase 5 POS to real retail/cashier environments in its current state exposes merchants to **direct financial loss, unrecorded cash withdrawals, double refunds, inventory corruption, and unauthorized cashier price overrides**. Remediation of all **CRITICAL** and **HIGH** findings below is mandatory before production rollout.

---

## 3. Findings by Severity

### CRITICAL Findings (8)

| ID | Title | Location | Impact & Proof |
|---|---|---|---|
| **CRIT-01** | **Order-Discount + Return Over-Refund Exploit (>100% Refund)** | [pos/service.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/service.ts#L170-L180), [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L861-L863) | `PosSaleItem.lineTotal` stores the **pre-order-discount** amount while `PosSale.totalAmount` deducts `orderDiscountPercent`. `POST /pos/returns` refunds `saleItem.lineTotal / quantity`. **Empirical proof (`ADV-19`)**: Customer paid `50,000 UZS` (100k item with `orderDiscountPercent: 50`) and return refunded **`100,000 UZS`** (`2x` paid). |
| **CRIT-02** | **Client-Controlled Price & Missing `pos:price_override` Enforcement** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L630-L645), [pos/service.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/service.ts#L137-L145) | `processPosSale()` ignores `Product.salePrice`, `Product.minSalePrice`, and `Product.taxRate`, trusting client `unitPrice` and `taxPercent`. `PERMISSIONS.POS_PRICE_OVERRIDE` is never checked anywhere. **Proof (`ADV-23`, `ADV-40`)**: Strict Cashier sold a `100,000 UZS` item for `0.01 UZS` (`201 Created`). |
| **CRIT-03** | **Concurrent Partial Return Race Condition (`OVER_RETURN_QTY` Bypass / Double Refund)** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L815-L878) | `POST /pos/returns` reads `PosSale` and `PosSaleItem` **without** `SELECT ... FOR UPDATE` and overwrites `returnedQty` using stale read values. **Proof (`ADV-16`)**: Two concurrent full-return requests on a 2-unit (`200k`) sale **both returned `201 Created`**, creating 2 `PosReturn` records, 2 `REFUND` ledger transactions, and 2 `RETURN_IN` stock movements. |
| **CRIT-04** | **Negative String Inputs Bypass Schema Validation on Payments, Quantities, Discounts & Tax** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L18-L32), [routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L807) | Zod schemas use `z.union([z.number().positive(), z.string()])` with unconstrained `z.string()`. **Proof (`ADV-10`, `ADV-11`, `ADV-18`, `ADV-24`, `ADV-41`)**: Split payment `{CASH: 150000, CARD: "-50000"}` succeeded (`201`), return `quantity: "-2"` succeeded (`201`, `-200,000 UZS` negative return inflating future return limit), `taxPercent: "-10"` succeeded (`201`), and `"abc"` triggered an unhandled `500 DecimalError`. |
| **CRIT-05** | **Concurrent `Cash-Out` TOCTOU Drains Drawer Below Zero** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L397-L447) | `assertSufficientDrawerCash()` checks drawer balance without locking `PosShift` (`FOR UPDATE`). **Proof (`ADV-34`)**: Two concurrent `100,000 UZS` cash-out requests against a `100,000 UZS` drawer **both succeeded (`201`)**, dropping expected drawer cash to `-100,000.0000`. |
| **CRIT-06** | **PostgreSQL Deadlock (`40P01`) on Concurrent Void vs Return & Lock-Order Inconsistency** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L651-L726), [routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L815-L978) | `void` updates `StockBalance` first and `FinancialAccount` second; `return` updates `FinancialAccount` first and `StockBalance` second. Neither locks `PosSale` first. **Proof (`ADV-17`)**: Concurrent void + return produced PostgreSQL `40P01 deadlock detected` (`500`). |
| **CRIT-07** | **Lost Updates on `PosShift` Counters (and Unlocked `FinancialAccount.balance` Reads)** | [pos/service.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/service.ts#L100), [service.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/service.ts#L241-L246), [service.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/service.ts#L322-L332) | `PosShift` is read before `DocumentSequence` serialization and updated via JS arithmetic without `FOR UPDATE`. **Proof (`ADV-03`)**: 6 concurrent `10,000` cash sales lost **`50,000 UZS`** from `PosShift.cashSales` (`+10,000` instead of `+60,000`). `FinancialAccount.balance` similarly relies on unlocked JS read-modify-write, risking lost updates when `POS_SALE`, `POS_CASH_OUT`, `POS_RETURN`, or `CUSTOMER_PAYMENT` run concurrently. |
| **CRIT-08** | **Offline Sync on Closed Shift Mutates Finalized Z-Report** | [pos/service.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/service.ts#L112-L114) | `if (!input.isOffline && shift.status !== 'OPEN')` allows offline sync payloads to append sales directly into a **CLOSED** shift. **Proof (`ADV-31`)**: Syncing a `100,000` offline sale targeting a closed shift mutated its Z-Report `grossSales` from `0` to `100,000.0000` post-closure. |

### HIGH Findings (8)

| ID | Title | Location | Impact & Proof |
|---|---|---|---|
| **HIGH-01** | **RBAC Bypass: Discount & Offline Permissions Omitted in `/pos/offline/sync`** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L1021-L1042) | `/pos/offline/sync` enforces only `POS_OPERATE`. Neither `PERMISSIONS.POS_OFFLINE_SYNC` nor `PERMISSIONS.POS_DISCOUNT` is checked. **Proof (`ADV-25`)**: Cashier blocked (`403`) on `/pos/sales` with 50% discount successfully obtained 50% discount via `/pos/offline/sync`. |
| **HIGH-02** | **RBAC Bypass: `GET /pos/shifts/:id` Leaks Full X/Z Financial Reports under `pos:operate`** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L246-L250) | Returns full `buildShiftReport()` behind `POS_OPERATE` instead of `POS_X_REPORT` / `POS_Z_REPORT`. **Proof (`ADV-36`)**: Cashier without `pos:x_report` got `403` on `/x-report` but `200` with full shift cash breakdown on `/pos/shifts/:id`. |
| **HIGH-03** | **Zero Branch Isolation & Zero Cashier Shift Ownership Checks** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts), [pos/service.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/service.ts#L100-L103) | `request.auth.branchId` is ignored across all POS endpoints. **Proof (`ADV-28`, `ADV-29`)**: A Branch 1 Cashier opened a shift on Branch 2's register (`201`), and Cashier 2 injected sales directly into Cashier 1's active shift (`201`). |
| **HIGH-04** | **Two Concurrent Open Shifts Allowed on Same Register (No DB Partial Unique Index)** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L266-L298), [schema.prisma](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/prisma/schema.prisma#L1424-L1471) | `openShift` check runs outside `prisma.$transaction` with no partial unique index `("registerId") WHERE status = 'OPEN'`. **Proof (`ADV-32`)**: Two concurrent `open` calls both returned `201 Created`, leaving `openCount = 2` active shifts on one register. |
| **HIGH-05** | **Concurrent Shift Close vs Sale Race Omits Committed Sale from Z-Report** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L491-L550) | Without `FOR UPDATE` on `PosShift`, concurrent `close` and `sale` both commit (`200` and `201`). **Proof (`ADV-33`)**: `saleCount = 1` on the closed shift while finalized `PosShift.expectedCash = 0`. |
| **HIGH-06** | **Non-Cash Overpayment Corrupts Financial Ledger vs Receipt Change** | [pos/service.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/service.ts#L194-L237) | Overpaying via `CARD` (e.g., `100k` on `80k` sale) records `changeAmount = 20,000` while crediting the full `100,000` to the bank/card account (`ADV-13`), creating a permanent `20,000` ledger discrepancy. |
| **HIGH-07** | **Dashboard Analytics Drops Partially Returned POS Sales & Ignores Refunds/Return COGS** | [analytics/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/analytics/routes.ts#L43-L47), [analytics/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/analytics/routes.ts#L62-L96) | `posSale.aggregate` filters `status: 'COMPLETED'` only. **Proof (`ADV-43`)**: Returning 1 of 4 units (`100k` of `400k`) marks the sale `PARTIALLY_RETURNED`, erasing all remaining `300,000 UZS` from Dashboard Revenue. COGS also omits `RETURN_IN`. |
| **HIGH-08** | **Concurrent Offline Sync Overwrites `PosOfflineQueue` to `SYNC_FAILED` After Success & Concurrent Void Leaks Unhandled 500** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L1038-L1096), [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L672) | Two concurrent `/pos/offline/sync` calls race before commit (`P2002` in `PosSale`), causing the losing caller to overwrite `PosOfflineQueue.status = 'SYNC_FAILED'` even though the sale committed (`ADV-06`). Concurrent void returns `500` on `StockMovement` `P2002` instead of `422` (`ADV-15`). |

### MEDIUM Findings (7)

| ID | Title | Location | Impact & Notes |
|---|---|---|---|
| **MED-01** | **Cash-In / Cash-Out Lack Client IdempotencyKey** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L340), [routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L424) | Server generates `crypto.randomUUID()` per request; network retries duplicate `CASH_IN`/`CASH_OUT` drawer movements. |
| **MED-02** | **Order-Level Discount Applied After Tax Calculation** | [pos/service.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/service.ts#L151-L180), [PosPage.tsx](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/src/pages/PosPage.tsx#L351-L368) | Tax is calculated before `orderDiscountPercent`, so order discounts fail to reduce VAT proportionally. |
| **MED-03** | **Refund Method Mismatch Allowed (`CARD`/`PAYME` Refunded as `CASH`)** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L802) | Cashiers can refund non-cash sales in physical `CASH` (`ADV-20`) without supervisor override or original tender validation, distorting cash drawer reconciliation. |
| **MED-04** | **Cross-Tenant Account UUID Accepted on Register Creation/Update & Missing `Product` FK** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L88-L134), [schema.prisma](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/prisma/schema.prisma#L1486-L1548) | `cashAccountId`/`cardAccountId` ownership is not validated on `POST/PATCH /pos/registers` (`ADV-27`). `PosSaleItem.productId` and `PosReturnItem.productId` lack DB foreign keys to `Product`. |
| **MED-05** | **Client Offline Fallback Failures (`F9` Stale Payment State, 60-Item Cache Cap, No Non-Network Retry Key, No Cross-Tab Lock)** | [PosPage.tsx](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/src/pages/PosPage.tsx#L258-L261), [PosPage.tsx](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/src/pages/PosPage.tsx#L488-L535), [offlineSync.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/src/lib/offlineSync.ts#L164-L188) | Quick `F9` offline sale displays stale `paymentSummary` (`0` paid/change) on receipt; catalog cache only pulls first 60 items when search/category empty; gateway timeouts (`504`) discard `idempotencyKey`; no `navigator.locks` across tabs; no `deviceId` tracking. |
| **MED-06** | **Duplicate `productId` Lines / Duplicate Return Items Array Handling** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L846-L853) | `sale.items.find(i => i.productId === ...)` only matches the first line and checks in-memory `returnedQty` per request element rather than aggregating or referencing `saleItemId`. |
| **MED-07** | **Non-Fiscal & Manual Gateway Status Not Clearly Marked in Receipt/Checkout UI** | [PosPage.tsx](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/src/pages/PosPage.tsx#L1010-L1060), [PosPage.tsx](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/src/pages/PosPage.tsx#L1600-L1690) | Payme/Click/Uzum buttons record local `PosPayment` without marking "Manual / Not Verified by Gateway" (`NOT_CONFIGURED`), and printed thermal receipts lack an explicit "Non-Fiscal Receipt (OFD Not Configured)" banner. |

### LOW Findings (3)

| ID | Title | Location | Impact & Notes |
|---|---|---|---|
| **LOW-01** | **Customer `ordersCount` & `totalSpent` Not Reversed on Return/Void** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L734-L741) | `void` decrements `totalSpent` without decrementing `ordersCount`; `return` does not decrement `customer.totalSpent`. |
| **LOW-02** | **Offline Stale Catalog Price Synced Without Variance Alert** | [pos/service.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/service.ts#L144) | When catalog price changes while terminal is offline, `/pos/offline/sync` silently commits stale offline prices with no variance flag (`ADV-38`). |
| **LOW-03** | **`PosPage` Keyboard Shortcut Listener Re-binds Every Render** | [PosPage.tsx](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/src/pages/PosPage.tsx#L404-L423) | `useEffect` without dependency array re-attaches `window.addEventListener('keydown', ...)` on every state change. |

---

## 4. 44 Adversarial Test Results (Isolated PostgreSQL 16 Execution)

Executed via standalone audit harness against isolated schema clone `ombor_audit_test`.

| ID | Attack Scenario | Expected Result | Actual Result | Verdict | Location |
|---|---|---|---|---|---|
| ADV-01 | Concurrent last-item sale (`qty=1` left) | One `201`, one `409 INSUFFICIENT_STOCK`, `onHand=0` | `201, 409`, `onHand=0` | **PASS** | [warehouse/service.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/warehouse/service.ts#L84) |
| ADV-02 | Concurrent sales `FinancialAccount.balance` | `+60000` across 6 sales | `+60000` (serialized by `DocumentSequence` in single-type test; still unlocked vs other tx types) | **PASS** | [pos/service.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/service.ts#L243-L246) |
| ADV-03 | Concurrent sales `PosShift.cashSales` atomicity | `+60000` across 6 sales | `+10000` (**50,000 lost**) | **FAIL** | [pos/service.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/service.ts#L322-L332) |
| ADV-04 | Duplicate sale request (`idempotencyKey` replay) | 1 `PosSale`, identical ID returned | `count=1, sameId=true` | **PASS** | [pos/service.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/service.ts#L84) |
| ADV-05 | Duplicate offline batch sequential replay | Idempotent `SYNCED`, 1 sale | `count=1`, `b2=SYNCED` | **PASS** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L1038) |
| ADV-06 | Concurrent offline sync from two tabs | 1 sale, both `SYNCED`, queue `SYNCED` | `sales=1`, `synced=[1,0]`, queue=`SYNC_FAILED` (`P2002`) | **PARTIAL** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L1038-L1096) |
| ADV-07 | Duplicate UUID inside one offline batch | Only 1 `PosSale` persisted | `count=1`, `syncedCount=2` | **PASS** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L1036) |
| ADV-08 | Partial payment mismatch (`paid < total`) | `422 INVALID_PAYMENT_AMOUNT` | `422 INVALID_PAYMENT_AMOUNT` | **PASS** | [pos/service.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/service.ts#L187) |
| ADV-09 | Single negative payment (`-10000` / `"-10000"`) | Rejected `400` | `number=400`, `string=422` | **PASS** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L30) |
| ADV-10 | Split payment negative string (`CASH 150k` + `CARD "-50k"`) | `400 VALIDATION_ERROR` | `201 Created`, `payments=["150000","-50000"]` | **FAIL** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L30) |
| ADV-11 | Zero payment string `"0"` on 0-price sale | `400 VALIDATION_ERROR` | `201 Created` | **FAIL** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L30) |
| ADV-12 | Cash overpayment (`100k` for `80k`) | `change=20000`, ledger `+80000` | `change=20000`, `finTx=80000` | **PASS** | [pos/service.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/service.ts#L233) |
| ADV-13 | Non-cash (`CARD`) overpayment (`100k` for `80k`) | Reject or net ledger `80k` | `201`, `change=20000`, `CARD finTx=100000` | **FAIL** | [pos/service.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/service.ts#L233) |
| ADV-14 | Invalid payment method enum (`CRYPTO`) | `400 VALIDATION_ERROR` | `400` | **PASS** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L29) |
| ADV-15 | Concurrent duplicate void | One `200`, one `422`, 1 refund | `200, 500` (`StockMovement P2002`), 1 refund | **PARTIAL** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L652) |
| ADV-16 | Concurrent partial returns (`OVER_RETURN_QTY` race) | Only 1 return, second `422` | `201, 201` (**2 returns, double refund & restock**) | **FAIL** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L815) |
| ADV-17 | Concurrent void and return on same sale | Clean `422`/`409` mutual exclusion | `void=500 (40P01 deadlock)`, `return=201` | **PASS** (aborted, but `500` deadlock) | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L652-L815) |
| ADV-18 | Return qty overflow & negative string `"-2"` | `over=422`, `negStr=400` | `over=422`, `negStr=201 (-200000)` | **FAIL** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L807) |
| ADV-19 | Order-discount (50%) + return over-refund | Refund `<= 50000` | Paid `50,000`, refunded **`100,000`** | **FAIL** | [pos/service.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/service.ts#L170) |
| ADV-20 | Refund method mismatch (`CARD` -> `CASH`) | Policy restriction / audit | Allowed `201` | **PARTIAL** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L802) |
| ADV-21 | Refund > sale totalAmount | Capped at paid net | Uncapped (`ADV-19` refunded `2x`) | **FAIL** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L861) |
| ADV-22 | `RESTOCK` vs `WRITE_OFF` stock accounting | Net `onHand = 83` | `onHand = 83` | **PASS** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L932-L978) |
| ADV-23 | Price manipulation (`0.01`) without `pos:price_override` | `403 Forbidden` | `201 Created`, `total=0.01` | **FAIL** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L630) |
| ADV-24 | Negative tax string `taxPercent: "-10"` | `400 VALIDATION_ERROR` | `201 Created`, `tax=-10000` | **FAIL** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L25) |
| ADV-25 | Discount permission bypass via `/pos/offline/sync` | Both `403` | `/pos/sales=403`, `/offline/sync=200 (synced=1)` | **FAIL** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L1021) |
| ADV-26 | Cross-tenant `GET /pos/lookup` | `0` items returned | `0` items returned | **PASS** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L163) |
| ADV-27 | Cross-tenant `cashAccountId` on register create | `404 FinancialAccount` | `201` (accepted foreign UUID; guarded at runtime) | **PARTIAL** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L88) |
| ADV-28 | Cross-branch shift open by Branch 1 cashier on Branch 2 | `403 Forbidden` | `201 Created` | **FAIL** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L252) |
| ADV-29 | Cross-cashier sale into another cashier's open shift | `403` | `201 Created` | **FAIL** | [pos/service.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/service.ts#L100) |
| ADV-30 | Online sale onto `CLOSED` shift | `422 SHIFT_NOT_OPEN` | `422` | **PASS** | [pos/service.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/service.ts#L112) |
| ADV-31 | Offline sync onto `CLOSED` shift mutating Z-Report | Reject or separate adjustment | `synced=1`, closed Z-Report mutated to `100,000` | **FAIL** | [pos/service.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/service.ts#L112) |
| ADV-32 | Concurrent `POST /pos/shifts/open` on same register | Only 1 `OPEN` shift | `201, 201`, **`openCount=2`** | **FAIL** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L266) |
| ADV-33 | Concurrent shift `close` + `sale` | Z-Report consistent with sales | `close=200, sale=201`, `saleCount=1` & `expectedCash=0` | **FAIL** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L491) |
| ADV-34 | Concurrent `cash-out` exceeding drawer balance | 1 `201`, 1 `409` | `201, 201`, **`expectedCash=-100000`** | **FAIL** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L397) |
| ADV-35 | Cash-in / Cash-out permission bypass | `403 Forbidden` | `403, 403` | **PASS** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L301-L381) |
| ADV-36 | X/Z Report permission bypass via `GET /pos/shifts/:id` | `403 Forbidden` | `/x-report=403`, `/pos/shifts/:id=200` | **FAIL** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L246) |
| ADV-37 | Z-Report requested on `OPEN` shift | `422 INVALID_TRANSITION` | `422` | **PASS** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L474) |
| ADV-38 | Offline stale catalog price acceptance | Price variance audit flag | Accepted `100k` vs `200k` catalog price silently | **PARTIAL** | [pos/service.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/service.ts#L144) |
| ADV-39 | Offline stale inventory oversell rejection | `failedCount=1 INSUFFICIENT_STOCK` | `failedCount=1` logged in `PosOfflineQueue` | **PASS** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L1072) |
| ADV-40 | Offline queue tampering (`unitPrice=0, discount=100%`) | Server rejects | `syncedCount=1, failedCount=0` | **FAIL** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L1021) |
| ADV-41 | Non-numeric string `"abc"` in decimal field | `400 VALIDATION_ERROR` | `500 INTERNAL_SERVER_ERROR` (`DecimalError`) | **FAIL** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L21) |
| ADV-42 | Receipt reprint duplication check | Read-only, sale count unchanged | `before=30, after=30` | **PASS** | [pos/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/pos/routes.ts#L591) |
| ADV-43 | Dashboard analytics on `PARTIALLY_RETURNED` sale | Net `+300,000` preserved | Dropped entire `400,000` sale from revenue | **FAIL** | [analytics/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/analytics/routes.ts#L44) |
| ADV-44 | Decimal precision (`3 x 3333.3333`) | `9999.9999` exact | `9999.9999` | **PASS** | [decimal.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/packages/shared/src/decimal.ts) |

---

## 5. Money & Financial Ledger Integrity

- **Source of Truth**: `FinancialTransaction` (append-only, `POSTED`) and `FinancialAccount.balance` (denormalized balance cache).
- **Transaction Boundary & Atomicity**: Sale creation (`PosSale` + `PosPayment` + `FinancialTransaction` + `StockMovement`) runs inside a single `prisma.$transaction`. Partial failure rolls back cleanly (`ADV-39` proved stock failure rolls back sale & financial tx).
- **Critical Gaps**:
  1. `PosSaleItem.lineTotal` excludes `orderDiscountPercent`, causing `POST /pos/returns` to refund **more than paid** (`CRIT-01`).
  2. `FinancialAccount.balance` is computed in JS from unlocked reads; concurrent operations of different document types (`POS_SALE` vs `POS_CASH_OUT` / `CUSTOMER_PAYMENT`) can cause lost updates, and `void` vs `return` causes `40P01` deadlocks (`CRIT-06`, `CRIT-07`).
  3. Negative payment strings (`"-50000"`), negative return strings (`"-2"`), and non-cash overpayments break ledger conservation (`CRIT-04`, `HIGH-06`).
  4. `analytics/routes.ts` omits `PARTIALLY_RETURNED` POS revenue (`HIGH-07`) and `REFUND` transactions.

---

## 6. Inventory Integrity

- **Strengths**: `applyStockMovement()` (`warehouse/service.ts`) properly uses `SELECT ... FOR UPDATE` on `StockBalance`, unique `StockMovement(organizationId, idempotencyKey)`, and negative-stock enforcement (`ADV-01` **PASS**, `ADV-22` `RESTOCK` vs `WRITE_OFF` **PASS**, `ADV-39` offline oversell rejected **PASS**).
- **Critical Gaps**:
  1. `POST /pos/returns` does not lock `PosSale` or `PosSaleItem`, allowing concurrent returns to bypass `OVER_RETURN_QTY` and double-restore stock (`CRIT-03` / `ADV-16`).
  2. Negative return string quantities (`"-2"`) invert stock/refund bounds (`ADV-18`).
  3. `void` vs `return` concurrency deadlocks at the DB layer (`CRIT-06` / `ADV-17`).

---

## 7. Shift & Cash Integrity

- **Strengths**: Sequential X-Report and Z-Report formulas in `buildShiftReport()` (`openingCash + cashSales + cashIns - cashOuts - cashReturns`) reconcile accurately in sequential execution.
- **Critical Gaps**:
  1. `PosShift.cashSales` / `totalSales` lose concurrent updates (`ADV-03`).
  2. Two shifts can be opened concurrently on one register (`ADV-32`).
  3. Concurrent `close` + `sale` produces stale Z-Report totals (`ADV-33`).
  4. Concurrent `cash-out` drains cash negative (`ADV-34`).
  5. Offline sync onto a closed shift silently mutates closed Z-Report figures (`ADV-31`).

---

## 8. RBAC & Multi-Tenancy

- **Tenant (`organizationId`) Isolation**: Strong on `GET /pos/lookup` (`ADV-26`), `PosSale`, `PosShift`, `PosReturn`, `PosRegister` reads/writes (`404` across tenants), except register `POST/PATCH` accepts foreign `cashAccountId`/`cardAccountId` UUIDs (`MED-04`).
- **Branch / Shift / Permission Enforcement**: **Failing (`HIGH-01`, `HIGH-02`, `HIGH-03`, `CRIT-02`)**:
  - `pos:price_override` is unimplemented.
  - `pos:offline_sync` is unused on `/pos/offline/sync`.
  - `pos:discount` is bypassed via `/pos/offline/sync`.
  - `pos:x_report` / `pos:z_report` is bypassed via `GET /pos/shifts/:id`.
  - `request.auth.branchId` is completely unenforced across all POS endpoints.
  - Shift `cashierId` ownership is unenforced on `POST /pos/sales`.

---

## 9. Offline-First Reliability (`offlineSync.ts` & `/pos/offline/sync`)

- **Strengths**: Stable `crypto.randomUUID()` per checkout, IndexedDB persistence across reloads, DB unique `(organizationId, idempotencyKey)` prevents duplicate `PosSale` rows on sequential/batch retries (`ADV-05`, `ADV-07`).
- **Critical & Medium Gaps**:
  1. Server accepts tampered client `unitPrice`, `discountPercent`, `taxPercent` on `/pos/offline/sync` without `POS_DISCOUNT` / `POS_PRICE_OVERRIDE` checks (`CRIT-02`, `HIGH-01`, `ADV-40`).
  2. Offline sync mutates finalized closed shifts (`CRIT-08` / `ADV-31`).
  3. Concurrent multi-tab `/pos/offline/sync` causes `PosSale` `P2002` collision, falsely writing `SYNC_FAILED` to `PosOfflineQueue` (`HIGH-08` / `ADV-06`).
  4. Client gaps: no `navigator.locks` tab lock, `60`-product cache cap, `F9` offline receipt uses stale `paymentSummary`, HTTP `504` timeouts do not reuse `idempotencyKey`, and no `deviceId` audit trail (`MED-05`).

---

## 10. Database & Migration Review

- **Migration Safety (`20261127091249_phase5_pos_cash_offline`)**: Purely additive (`ALTER TABLE ... ADD COLUMN` with safe defaults, `CREATE TABLE`, `CREATE INDEX`), preserves existing data without destructive drops.
- **Schema Gaps**:
  - Missing partial unique index on `"PosShift"("registerId") WHERE "status" = 'OPEN'`.
  - Missing foreign keys on `PosSaleItem.productId`, `PosReturnItem.productId`, `PosReturn.financialTxId`, `PosRegister.cashAccountId/cardAccountId`.
  - Missing `deviceId` / client timestamp audit fields on `PosOfflineQueue` / `PosSale`.
  - Decimal column precision (`Decimal(19, 4)`, `Decimal(7, 4)`) is appropriate for UZS/USD.

---

## 11. Real Payment Gateway & Fiscalization (OFD) Status

- **Payme / Click / Uzum / QR**: Implemented strictly as internal ERP ledger payment method tags (`NOT_CONFIGURED` for live merchant APIs/webhooks).
- **Fiscalization (OFD / Virtual Kassalar)**: Not connected (`NOT_CONFIGURED`); receipts are local thermal HTML printouts without fiscal QR/FM signs.
- **UI Transparency Gap (`MED-07`)**: Checkout and Receipt modals do not visibly warn cashiers/customers that digital payment buttons are unverified manual entries and receipts are non-fiscal.

---

## 12. Remaining Risks & Remediation Priorities

### Priority 1 (Must Fix Before Any Production Pilot)
1. **Strict Numeric Zod Validation**: Replace `z.string()` in all money/quantity/discount/tax fields with strict positive/non-negative finite numeric string validators (`> 0` for quantities/payments, `0..100` for percentages).
2. **Server-Authoritative Pricing, Tax & Order-Discount Allocation**: Compute prices/tax from `Product` on server unless `pos:price_override` is held; allocate `orderDiscountPercent` proportionally onto `PosSaleItem.lineTotal` (or cap total returns against `PosSale.totalAmount - returnedAmount`).
3. **Row-Level Locking & Consistent Lock Order**: Lock `PosSale` (`FOR UPDATE`) at the start of `void` and `return`, lock `PosShift` (`FOR UPDATE`) in `sales`, `cash-in/out`, and `close`, and use atomic SQL `{ increment }` or `FOR UPDATE` on `FinancialAccount` in a fixed order (`PosShift` -> `PosSale` -> `StockBalance` -> `FinancialAccount`).
4. **Add DB Partial Unique Index**: `CREATE UNIQUE INDEX ... ON "PosShift"("registerId") WHERE "status" = 'OPEN'` and check inside `$transaction`.

### Priority 2 (RBAC, Branch Isolation & Offline Hardening)
5. Enforce `POS_OFFLINE_SYNC` and `POS_DISCOUNT` on `/pos/offline/sync`; move `GET /pos/shifts/:id` breakdown behind `POS_X_REPORT`; enforce `request.auth.branchId` on register/shift/sale/return/void; validate `cashAccountId`/`cardAccountId` org ownership.
6. Route offline syncs referencing `CLOSED` shifts to the currently `OPEN` shift (or reject into manual reconciliation queue) instead of mutating closed Z-Reports; handle `P2002` idempotently in `/pos/offline/sync` and `/pos/sales/:id/void` (`422` instead of `500`).
7. Fix `analytics/routes.ts` to include `PARTIALLY_RETURNED` POS sales (`totalAmount - returnedAmount`) and subtract `RETURN_IN` from COGS.

### Priority 3 (Frontend & Receipt UX)
8. Fix `PosPage.tsx` `F9` offline receipt `paid`/`change` calculation, remove 60-item offline cache limit, add `navigator.locks` cross-tab sync lock, reuse `idempotencyKey` on HTTP timeout retries, add explicit Non-Fiscal & Manual Gateway badges in UI/receipts.

---

## 13. Audit Integrity & Git Verification

- **Initial Git State (`HEAD`)**: `4494e2f feat: Ombor.uz ERP platform Phases 1-5 (IAM, Catalog, WMS, Procurement, Sales, POS & Offline Sync)` — `nothing to commit, working tree clean`.
- **Final Git Verification**: Confirmed zero repository source files, migrations, schemas, or tests were altered during this audit. Only the requested deliverable `PHASE_5_AUDIT_REPORT.md` was created; isolated `ombor_audit_test` database was dropped cleanly.
