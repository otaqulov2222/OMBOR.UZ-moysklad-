# OMBOR.UZ — GLOBAL UX SIMPLIFICATION & PROFESSIONAL REDESIGN REPORT

**Date:** 2026-12-01  
**Workspace:** `c:\Users\Firdavs\Desktop\Ombor.uz`  
**Design & Audit Plan:** [docs/GLOBAL_UX_REDESIGN_PLAN.md](file:///C:/Users/Firdavs/Desktop/Ombor.uz/docs/GLOBAL_UX_REDESIGN_PLAN.md)

---

## 1. Summary of UX Simplifications & Improvements

### 1.1 Streamlined Navigation & Real Workspace Pages
- **[AppLayout.tsx](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/src/components/AppLayout.tsx) & [App.tsx](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/src/App.tsx):**
  - Simplified sidebar from 29 redundant sub-links into a structured 19-link, 4-group layout with mobile responsive drawer (`< lg`). Existing deep URLs remain active.
  - Replaced passive topbar `+ Tez buyurtma` link with **`+ Tezkor amal`** launching [QuickActionsModal.tsx](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/src/components/QuickActionsModal.tsx).
  - Replaced Bell redirect to `/settings` with a live Notifications modal backed by `GET /notifications` and `POST /notifications/:id/read`.
  - Replaced placeholder `GenericModulePage` routes on `/tasks`, `/settings`, and `/documents` with live data-backed pages (`TasksPage`, `OrgSettingsPage`, `DocumentsPage` in [ModulePages.tsx](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/src/pages/ModulePages.tsx)).

### 1.2 Dashboard & Universal Quick Actions
- **[DashboardPage.tsx](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/src/pages/DashboardPage.tsx) & [QuickActionsModal.tsx](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/src/components/QuickActionsModal.tsx):**
  - Added all 11 RBAC-gated real backend Quick Actions (`Mahsulot qo‘shish`, `Omborga kirim`, `Ombordan chiqarish`, `Omborlararo ko‘chirish`, `Inventarizatsiya`, `Tezkor sotuv (POS)`, `Xarid yaratish`, `Mijoz qo‘shish`, `Yetkazib beruvchi qo‘shish`, `To‘lov qabul qilish`, `Qaytarish`).
  - Made Low-Stock Alert items actionable with 1-click **"Omborga kirim qilish"** (`/inventory?action=receipt&productId=...`) and Recent Orders clickable (`/sales/orders/:id`).

### 1.3 Simplified 4-Step Inventory Operations
- **[InventoryPage.tsx](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/src/pages/InventoryPage.tsx):**
  - Unified Receipt / Issue / Transfer flow into 4 clear steps: (1) Searchable Product selector + auto-filled `purchasePrice` on receipt, (2) Quantity + `+1/+5/+10/+50` presets, (3) Auto-selected Warehouse when only 1 warehouse exists, (4) Confirm with live resulting stock preview & localized `tError` messages.
  - Added search + warehouse filter bars and URL deep-linking (`/inventory?action=receipt&productId=...&warehouseId=...`).
  - Raised `GET /api/v1/products` `limit` validation bound from `.max(100)` to `.max(500)` in [catalog/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/catalog/routes.ts#L341) after browser testing revealed `/products?limit=250` returned `400 VALIDATION_ERROR` on `InventoryPage` / `QuickActionsModal`.

### 1.4 POS UX, Finance, Employees & Catalog Enhancements
- **[PosPage.tsx](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/src/pages/PosPage.tsx):**
  - Added an always-visible Shift Status Banner showing open shift details (`SHF-...`, register, warehouse, opened time) or a prominent amber **"Smena yopilgan — Smenani ochish"** CTA when closed.
  - Added clear `INSUFFICIENT_STOCK` warning with 1-click **"Omborga kirim qilish"** recovery button deep-linking to `/inventory`.
  - Added inline **`+ Mijoz`** quick customer creation modal inside the POS cart.
  - Preserved all Phase 5 security, `offlineSync` locking, idempotency, RBAC, and non-fiscal/manual-gateway notices.
- **[ModulePages.tsx](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/src/pages/ModulePages.tsx):**
  - Added real Finance actions (`Kirim kiritish`, `Xarajat kiritish`, `Hisoblararo o‘tkazma`, `Yangi hisob`) and real Employee creation (`POST /employees` with `roleId` & `branchId`).
- **[ProductsPage.tsx](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/src/pages/ProductsPage.tsx) & [ProductDetailPage.tsx](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/src/pages/ProductDetailPage.tsx):**
  - Added `minSalePrice` UI field in product creation and price details.

### 1.5 Full UZ/RU Localization (Zero English Fallback)
- **[packages/shared/src/i18n/index.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/packages/shared/src/i18n/index.ts), [uz.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/packages/shared/src/i18n/uz.ts), [ru.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/packages/shared/src/i18n/ru.ts):**
  - Added `quickActions`, `finance`, `employees`, `integrations`, `tasks`, `settings`, `documents`, `manufacturing`, and `uxExtra` namespaces with full `uz`/`ru` parity verified by `i18n.test.ts`.
  - Added `localizeSystemName()` & `localizeStatus()` so seeded records (`Main Warehouse` -> `Asosiy ombor` / `Основной склад`, `Main Cash Register` -> `Asosiy kassa` / `Основная касса`, `Main Branch`, `Organization Owner`) and status enums render cleanly in the active language.
- **[apps/api/src/modules/iam/service.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/iam/service.ts) & [AuthContext.tsx](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/src/context/AuthContext.tsx):**
  - Registration now sends `locale` and seeds branch, warehouse, cash account, register, units, and tax rate directly in Uzbek or Russian.
- **[importExport.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/catalog/importExport.ts):** Localized XLSX worksheet tab (`Mahsulotlar` / `Товары`).

---

## 2. Verification Summary

| Check | Result | Scope & Notes |
|---|---|---|
| Full Monorepo Build (`npm.cmd run build`) | **PASS** | `@ombor/shared`, `@ombor/api`, `@ombor/web` (`1,665` Vite modules) compiled with zero errors. |
| Shared Unit Tests (`@ombor/shared`) | **PASS (`6/6`)** | `decimal.test.ts` (`4/4`) and `i18n.test.ts` (`2/2` full `uz`/`ru` key parity). |
| API Unit Tests (`api.test.ts`) | **PASS (`4/4`)** | Executed after final `catalog/routes.ts` edit (`limit` `.max(500)`). |
| PostgreSQL Integration Suite (`*.db.test.ts`, `20` DB tests across 6 files) | **PASS PRIOR TO `catalog/routes.ts` 1-line edit; PENDING RE-RUN AFTER HOST RESTART** | Passed `24/24` total API tests prior to the `.max(500)` line change; Docker Desktop daemon was offline after host restart at closure time. |
| Browser E2E (`UX Redesign E2E` in `ombor_erp`) | **PARTIAL / OBSERVED DB PROOF** | Verified live registration (`uz`), Dashboard 11 Quick Actions, localized `Asosiy ombor`, `Ikkinchi ombor` transfer (`4` units), `Kola UX` (`minSalePrice: 6500`), POS `CHK-000001` (`PARTIALLY_RETURNED`, `16,000` sold / `8,000` returned), and `Cashier` employee creation (`cashier-...@ombor.uz`). Direct `/inventory` Goods Receipt suffered from `products?limit=250` -> `.max(100)` (`400`), fixed in `catalog/routes.ts` (`max(500)`); post-fix UI re-check pending Docker & dev server run. |

**Phase 5 Closure Reminder:** Phase 5 remains **OPEN / NOT `COMPLETE`** pending manual Chrome Offline E2E execution (`FC-01`..`FC-03` in [PHASE_5_FINAL_INVESTIGATION_REPORT.md](file:///C:/Users/Firdavs/Desktop/Ombor.uz/PHASE_5_FINAL_INVESTIGATION_REPORT.md)), and Phase 6 coding has not started ([docs/PHASE_6_PLAN.md](file:///C:/Users/Firdavs/Desktop/Ombor.uz/docs/PHASE_6_PLAN.md)).
