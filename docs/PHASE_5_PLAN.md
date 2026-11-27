# OMBOR.UZ — PHASE 5 IMPLEMENTATION PLAN
## Professional POS, Cash Management & Offline-First System

### 1. Database Schema Additions (`phase5_pos_cash_offline`)
- **PosRegister**: `code`, `cashAccountId`, `cardAccountId`, `receiptHeader`, `receiptFooter`, `receiptWidth` (`58mm`/`80mm`), `autoPrintReceipt`, `createdAt`, `updatedAt`.
- **PosShift**: `shiftNumber`, `actualCash`, `discrepancy`, `discrepancyReason`, `cashSales`, `cardSales`, `otherSales`, `totalSales`, `totalReturns`, `cashIns`, `cashOuts`, `discountTotal`, `taxTotal`, `notes`, `closedById`.
- **PosCashMovement**: `id`, `organizationId`, `shiftId`, `type` (`CASH_IN`/`CASH_OUT`/`COLLECTION`), `amount`, `reason`, `financialTxId`, `createdById`, `createdAt`.
- **PosSale**: `cashierId`, `paidAmount`, `changeAmount`, `returnedAmount`, `status` (`COMPLETED`/`PARTIALLY_RETURNED`/`RETURNED`/`VOIDED`), `notes`, `voidedAt`, `voidedById`, `voidReason`, `isOffline`, `syncStatus`, `offlineCreatedAt`.
- **PosSaleItem**: `productName`, `sku`, `returnedQty`, `discountPercent`, `taxPercent`, `taxAmount`.
- **PosPayment**: `reference`, `financialTxId`, `status` (`COMPLETED`/`PENDING`/`FAILED`/`REVERSED`), `createdAt`.
- **PosReturn** & **PosReturnItem**: Full & partial receipt returns (`RESTOCK`/`WRITE_OFF`), `RETURN_IN` stock movement, financial reversal/refund.
- **PosOfflineQueue**: Idempotent offline queue tracking (`PENDING_SYNC`, `SYNCED`, `SYNC_FAILED`).

### 2. RBAC Permissions (`@ombor/shared`)
Granular POS permissions added to `PERMISSIONS` & role templates:
- `pos:operate`, `pos:shift_manage`, `pos:refund`, `pos:discount`, `pos:price_override`, `pos:void`, `pos:return`, `pos:cash_io`, `pos:x_report`, `pos:z_report`, `pos:settings`, `pos:offline_sync`.

### 3. Bilingual Localization (`uz` & `ru`)
Complete `pos.*` and `errors.*` keys added to both `uz.ts` and `ru.ts` with verified parity tests.

### 4. Backend APIs (`apps/api/src/modules/pos/routes.ts`)
- Register CRUD (`GET/POST/PATCH /pos/registers`)
- Barcode/SKU quick lookup (`GET /pos/lookup?q=...&warehouseId=...`)
- Shift open (`POST /pos/shifts/open`), list (`GET /pos/shifts`), detail (`GET /pos/shifts/:id`)
- Shift Cash-In / Cash-Out (`POST /pos/shifts/:id/cash-in`, `POST /pos/shifts/:id/cash-out`) with `FinancialTransaction` ledger posting
- X-Report (`GET /pos/shifts/:id/x-report`) & Close Shift / Z-Report (`POST /pos/shifts/:id/close`)
- Checkout (`POST /pos/sales`) with split payments, discounts, tax, stock `ISSUE`, financial ledger posting, customer stats, and idempotency
- Sales list & receipt detail (`GET /pos/sales`, `GET /pos/sales/:id/receipt`)
- Void sale (`POST /pos/sales/:id/void`) with `RETURN_IN` stock reversal and financial reversal
- Full/Partial Return (`POST /pos/returns`, `GET /pos/returns`) with `OVER_RETURN_QTY` protection
- Offline batch sync (`POST /pos/offline/sync`)

### 5. Frontend (`apps/web`)
- `apps/web/src/lib/offlineSync.ts` — IndexedDB storage (`ombor_pos_offline`) for product catalog caching and offline sale queue with online auto-sync
- `apps/web/src/pages/PosPage.tsx` — Professional dual-pane POS terminal: barcode scanner focus, category filter, cart +/-, per-line/order discount, split-payment modal, shift open/close with cash counting, Cash-In/Cash-Out modal, X/Z Report modals, Void/Return drawer, 58mm/80mm thermal receipt preview & print, keyboard shortcuts (`F2`, `F4`, `F8`, `F9`, `Esc`), offline queue banner & manual sync
- `apps/web/src/pages/PosSettingsPage.tsx` — Register management, warehouse/account linking, receipt template settings, shift history
- Routes & navigation links in `App.tsx` and `AppLayout.tsx`

### 6. Verification
- `apps/api/src/__tests__/phase5.db.test.ts` against real PostgreSQL 16
- Full regression across shared + Phase 1–5 API tests
- Browser E2E verification across POS terminal, shifts, split payments, X/Z reports, voids, returns, registers, and uz/ru switching
