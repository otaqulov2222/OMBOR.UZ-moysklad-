# OMBOR.UZ — GLOBAL UX AUDIT & PROFESSIONAL REDESIGN PLAN

**Date:** 2026-11-27  
**Workspace:** `c:\Users\Firdavs\Desktop\Ombor.uz`  
**Core Principle:** *Complex backend, simple frontend.*

---

## 1. Module-by-Module UX Audit (Verified From Codebase)

### 1.1 Navigation & App Shell ([AppLayout.tsx](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/src/components/AppLayout.tsx), [App.tsx](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/src/App.tsx))
- **Problems Observed:**
  1. Sidebar currently displays **29 navigation items** across 4 groups, exposing duplicate sub-tab links (`/purchases/*` and `/sales/*` already appear as tabs inside `ProcurementPage` and `SalesHubPage`), creating cognitive overload for store owners and cashiers.
  2. **Dead / Placeholder Pages:** `/tasks`, `/settings`, `/documents`, `/ecommerce` route to `GenericModulePage`, showing only a blank `EmptyState` even though backend endpoints exist (`/tasks`, `/branches`, `/organization`, `/audit-logs`, `/notifications`).
  3. Header **Bell icon** navigates to empty `/settings` instead of displaying real `/notifications`.
  4. Topbar **`+ Tez buyurtma`** button navigates passively to `/sales` instead of offering instant **Quick Actions**.
- **Design Solution:**
  - Streamline sidebar to clean, role-friendly primary workflows (grouped clearly: `Asosiy`, `Ombor`, `Savdo va Kassa`, `Xaridlar`, `Moliya va CRM`, `Tizim`) while preserving every existing route URL so bookmarks/deep-links never break.
  - Replace the topbar button with a universal **Tezkor amallar / Быстрые действия** launcher (`QuickActionModal`) + live **Bildirishnomalar / Уведомления** popover backed by `/notifications`.
  - Replace placeholder `GenericModulePage` routes with real data-backed screens (`/tasks` -> `TasksPage`, `/settings` -> `OrgSettingsPage` with Organization/Branches/Tax/Audit, `/documents` -> unified recent documents registry).

### 1.2 Dashboard ([DashboardPage.tsx](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/src/pages/DashboardPage.tsx))
- **Problems Observed:**
  - Read-only KPI grid with zero action triggers — a new owner cannot create their first product, receive stock, or open POS directly from the Dashboard.
  - Hardcoded English labels (`COGS:`, `min `, raw status badges like `DRAFT`, `COMPLETED`).
- **Design Solution:**
  - Add a prominent, clean **Tezkor amallar (Quick Actions)** panel at the top of the Dashboard covering all 11 core workflows (`Mahsulot qo‘shish`, `Omborga kirim`, `Ombordan chiqarish`, `Ko‘chirish`, `Inventarizatsiya`, `Tezkor sotuv (POS)`, `Xarid yaratish`, `Mijoz qo‘shish`, `Yetkazib beruvchi qo‘shish`, `To‘lov qabul qilish`, `Qaytarish`) — all wired to real backend APIs and gated by RBAC `hasPermission`.
  - Add clickable shortcuts on low-stock alerts ("Kirim qilish" -> `/inventory?action=receipt&productId=...`) and recent orders (`/sales/orders/:id`).

### 1.3 Inventory & Warehouse Operations ([InventoryPage.tsx](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/src/pages/InventoryPage.tsx), [ModulePages.tsx](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/src/pages/ModulePages.tsx))
- **Problems Observed:**
  1. Receipt/Issue/Transfer modals ask for Warehouse *before* Product, even when only 1 warehouse exists; Product `<select>` is unsearchable (`limit=100` static list); `unitCost` defaults to `0` instead of pre-filling the selected product's `purchasePrice`.
  2. Receipt modal does not render `receiptMutation.error` on failure.
  3. No search input or warehouse filter on stock balances/movements tables.
  4. `WarehousesPage` shows raw warehouse `type` (`MAIN`, `BRANCH`) and unlocalized `'Main Warehouse'` seed name.
- **Design Solution:**
  - Simplify Receipt / Issue / Transfer into a fast **4-step flow**:
    1. Search & select Product (with SKU/barcode/current on-hand stock badge).
    2. Enter Quantity (+ quick `+1 / +5 / +10` or numeric input, auto-filled `unitCost` from `purchasePrice`).
    3. Warehouse auto-selected if 1 warehouse exists (compact pill) or selectable if multiple.
    4. Confirm with live preview of resulting stock & localized backend error handling (`tError`).
  - Support URL query deep-linking (`/inventory?action=receipt&productId=...&warehouseId=...`) so POS or Dashboard low-stock alerts open the pre-filled receipt drawer in 1 click.

### 1.4 POS UX ([PosPage.tsx](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/src/pages/PosPage.tsx), [PosSettingsPage.tsx](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/src/pages/PosSettingsPage.tsx))
- **Problems Observed:**
  1. When no shift is open, the primary checkout button disables (`!openShift`) and the "Smenani ochish" button is tucked in the top-right action bar; cashiers need a persistent, unmistakable **Shift Status Strip** and a large inline **"Smenani ochish"** CTA right over the checkout area when closed.
  2. When a product has `0` stock or insufficient quantity in cart/checkout, the cashier gets an error without a direct path to restock; adding a clear message + **"Omborga kirim qilish"** quick button (when user has `warehouse:receipt` permission) eliminates guesswork.
  3. Creating a new walk-in/regular customer requires leaving `/pos` to `/customers`.
  4. All Phase 5 security controls (`offlineSync.ts`, `navigator.locks`, `deviceId`, `pendingCheckoutKey`, `hasPermission`, non-fiscal & manual-gateway notices, Z-report) must remain untouched in logic.
- **Design Solution:**
  - Add a clean **Always-Visible Shift Status Strip** (`OPEN`: shift #, cashier, opened at, cash in drawer | `CLOSED`: prominent amber banner with direct `Smenani ochish` button).
  - Add real-time cart stock validation warning (`available` vs cart qty) + `INSUFFICIENT_STOCK` recovery banner with 1-click link to `/inventory?action=receipt&productId=...&warehouseId=...`.
  - Add inline **`+ Mijoz`** modal inside POS cart header.
  - Keep every Phase 5 safety & offline mechanism intact.

### 1.5 Catalog, Procurement, Sales, Finance, Employees & Full UZ/RU Localization
- **Problems Observed:**
  1. **Hardcoded English UI Strings:** [ModulePages.tsx](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/src/pages/ModulePages.tsx) has English strings across `FinancePage`, `EmployeesPage`, `ManufacturingPage`, and `IntegrationsPage`. `DashboardPage.tsx` uses `'COGS:'` and `'min '`. Raw backend statuses (`DRAFT`, `COMPLETED`, `PARTIALLY_RETURNED`, `RECEIPT`, `ISSUE`, `CASH_IN`, etc.) render in English uppercase.
  2. **System Seeded Names ([iam/service.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/iam/service.ts)):** New registrations always seed `'Main Branch'`, `'Main Warehouse'`, `'Main Cash Register'`, `'Piece'`, `'Kilogram'`, `'Liter'`, `'Meter'`, `'VAT 12%'` in English regardless of user locale (`uz`/`ru`).
  3. **Missing Interactive UI Workflows:**
     - `EmployeesPage` is read-only even though `POST /employees` & `GET /roles` exist! Adding Employee Create modal unlocks cashier role creation (Scenario F).
     - `FinancePage` is read-only even though `POST /finance/transactions`, `POST /finance/transfers`, and `POST /finance/accounts` exist! Adding Quick Income / Expense / Transfer buttons completes financial workflows.
     - `ProductsPage` & `ProductDetailPage` omit `minSalePrice` input despite backend Phase 5 enforcement.
- **Design Solution:**
  - Add `@ombor/shared` localization helpers (`localizeSystemName`, `localizeStatus`, `localizeMovementType`) plus complete `uz`/`ru` keys across every single module, export/print header, and seeded org defaults (`uz` / `ru` based on registration locale, plus frontend `localizeSystemName` mapping for any existing `'Main Warehouse'` / `'Main Cash Register'` / `'Main Branch'` records!).
  - Implement `EmployeesPage` create modal, `FinancePage` transaction/transfer/account modals, `TasksPage`, `OrgSettingsPage`, and `DocumentsPage`.

---

## 2. Architecture & Safety Guardrails
- Zero changes to existing Prisma migrations or database data.
- Preserve all backend validations, `strictDecimal` schemas, `StockMovement` ledger atomicity, global lock order, RBAC `requirePermission`, and tenant `organizationId` isolation.
- Zero demo/mock endpoints: every Quick Action executes real `POST` API requests with TanStack Query cache invalidation.
- End-to-end verification in real Chromium/browser (`uz` and `ru`) across Scenarios **A–F** plus `npm.cmd run build` & `npm.cmd run test`, recorded in `docs/GLOBAL_UX_REDESIGN_REPORT.md`.
