# Phase 2 Implementation Plan — Product Catalog & WMS

## 1. Audit Summary of Phase 1 Baseline
- **Existing Schema (`apps/api/prisma/schema.prisma`)**:
  - Already has `ProductCategory`, `Brand`, `Unit`, `TaxRate`, `Product`, `ProductVariant`, `PriceList`, `ProductPrice`, `BundleItem`, `Warehouse`, `StorageLocation`, `StockBalance`, `StockMovement`, `StockReservation`, `InventoryDocument`, `InventoryDocumentItem`.
  - **Gaps to Extend (Additive Migration, No Data Loss)**:
    1. **Bilingual Fields**: `nameUz`, `nameRu`, `descriptionUz`, `descriptionRu` on `Product`, `ProductCategory`, `Brand`, `Warehouse`, plus `User.preferredLocale` (`uz` | `ru`) persisted on backend.
    2. **Product Commercial & Inventory Fields**: `minSalePrice`, `currency`, `trackInventory`, `maxStock`, `reorderPoint`, `defaultWarehouseId`, `imageUrl`, `allowNegativeStock`.
    3. **Product Barcodes**: `ProductBarcode` table (multiple barcodes per product/variant, format: `EAN13`, `EAN8`, `UPCA`, `CODE128`, `INTERNAL`).
    4. **Price History**: `ProductPriceHistory` table for price change audit without mutating historical documents.
    5. **WMS Zones & Locations**: `WarehouseZone` (`RECEIVING`, `STORAGE`, `PICKING`, `PACKING`, `DISPATCH`, `QUARANTINE`, `RETURNS`, `CUSTOM`) + `StorageLocation` extended with `zoneId`, `aisle`, `rack`, `shelf`, `bin`, `capacity`, `barcode`, `isActive`, and `responsibleEmployeeId` / `contactPhone` / `address` on `Warehouse`.
    6. **Transfers Lifecycle (`DRAFT -> DISPATCHED -> RECEIVED | CANCELLED`)**: `StockTransfer` & `StockTransferItem` (or `InventoryDocument` extended with `dispatchedAt`, `receivedAt`, `sourceLocationId`, `targetLocationId`, `dispatchedQty`, `receivedQty`). Using `InventoryDocument` + `StockMovement` with `TRANSFER_OUT` on dispatch and `TRANSFER_IN` on receive keeps the single immutable ledger intact!
    7. **Inventory Counts**: `InventoryCount` & `InventoryCountItem` (`DRAFT`, `IN_PROGRESS`, `PENDING_APPROVAL`, `APPROVED`, `CANCELLED`) with snapshot `systemQty`, `countedQty`, `varianceQty`, blind count flag, and approval-gated `ADJUSTMENT` movements.
    8. **Batch, Serial & Expiry Tracking**: `StockBatch` (batchNumber, manufactureDate, expiryDate, supplierRef, qtyRemaining) and `SerialNumber` (serialNumber unique per org/product, status `IN_STOCK`, `RESERVED`, `ISSUED`).
- **Existing API & Frontend**:
  - `catalog/routes.ts` & `warehouse/routes.ts` exist and are operational; we will extend them cleanly without breaking Phase 1 POS/Sales/Finance contracts.
  - Frontend currently has hardcoded English strings; we will introduce centralized `uz` (default) and `ru` i18n dictionaries with a header language switcher, `User.preferredLocale` persistence, and automated missing-key tests.

## 2. Implementation Order
1. **i18n Foundation (`packages/shared` + `apps/web`)**: `uz` & `ru` dictionaries, locale context, header switcher, user profile persistence (`PATCH /auth/locale`), and missing-key Vitest test.
2. **Database & Permissions Extension**: Additive Prisma migration `phase2_catalog_wms`, new granular permissions in `packages/shared/src/permissions.ts`, and safe permission sync.
3. **Catalog Backend**: Products (full CRUD, bulk actions, archive/restore, detail tabs data), Categories (hierarchical cycle check, safe delete/reassign), Brands, Units (with conversions), Variants (separate stock tracking), Bundles (component availability & cycle check), Barcodes (EAN-13/EAN-8/Code128/internal generation & duplicate check), Price Lists & Price History.
4. **WMS Backend**: Warehouses (valuation, stats, safe delete), Zones, Storage Locations (hierarchy + barcode + active check), Stock Balances (physical/reserved/available/location/batch), Receipts/Issues (Draft -> Confirm/Cancel), Transfers (Draft -> Dispatch -> Receive with partial/over-receive guard), Adjustments, Reservations (expiry), Inventory Counts (Draft -> Count -> Approve -> Post Adjustments), Batches/Serials/Expiry alerts, Inventory Reports, CSV/XLSX Import & Export.
5. **Frontend UI (100% `uz` & `ru` localized)**:
   - Sidebar & Topbar with Language Switcher (`O'zb` / `Рус`)
   - Products List + Detail Page (8 tabs) + Create/Edit Modal + Label Print Modal + Import/Export Modal
   - Categories, Brands, Units, Price Lists management
   - Warehouses List + Detail Page (Zones, Locations, Stock, Movements, Counts)
   - Inventory Operations (Balances, Receipts, Issues, Transfers, Adjustments, Reservations, Counts, Batches/Serials, Reports)
6. **Tests & Verification**: Unit tests, real PostgreSQL integration tests (all mandatory Phase 2 scenarios), i18n completeness test, `npm run build`, `npm run test`, and live Browser E2E verification.

## 3. Risks & Mitigations
- **Data Preservation**: Never use `prisma migrate reset`. Use additive `prisma migrate dev --name phase2_catalog_wms`.
- **Double-Counting Variants**: Parent `VARIANT_PARENT` products must not hold direct stock when variants are used; stock balances aggregate across variants.
- **Locale Consistency**: All API errors return stable `error.code` strings; frontend maps codes via i18n dictionary.
