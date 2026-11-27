# Phase 3 Implementation Plan — Procurement, Purchasing & Supplier Management

## 1. Existing State Audit
- **Database**: `Supplier`, `PurchaseOrder`, `PurchaseOrderItem` exist in `schema.prisma`. `InventoryDocument` & `StockMovement` (Phase 2) and `FinancialAccount` & `FinancialTransaction` (Phase 1) are operational.
- **API**: `apps/api/src/modules/procurement/routes.ts` currently has basic `/suppliers` (GET/POST) and `/purchase-orders` (GET/POST/approve/receive).
- **Frontend**: `SuppliersPage` & `PurchasesPage` in `apps/web/src/pages/ModulePages.tsx` are basic list views.

## 2. Phase 3 Target Architecture (Additive, Zero Duplication)
1. **Suppliers**: Full profile (`legalName`, `nameUz`, `nameRu`, `code`, `inn`, `vatNumber`, `legalAddress`, `actualAddress`, `contactName`, `phone`, `email`, `website`, `country`, `currency`, `paymentTerms`, `creditLimit`, `groupName`, `responsibleEmployeeId`, `bankAccount`, `notes`, `isArchived`), Supplier Contacts, Supplier Contracts, Supplier Price Lists, Balances & Settlements, 10-tab Supplier Detail page (`/suppliers/:id`), Archive/Restore/Merge/Import/Export.
2. **Purchase Requests (`PurchaseRequest` & `PurchaseRequestItem`)**: `DRAFT -> SUBMITTED -> APPROVED | REJECTED | CANCELLED -> CONVERTED_TO_PO`.
3. **Purchase Orders (`PurchaseOrder` extended)**: `DRAFT -> PENDING_APPROVAL -> APPROVED -> SENT_TO_SUPPLIER -> PARTIALLY_RECEIVED -> FULLY_RECEIVED -> COMPLETED | CANCELLED | REJECTED`, plus `PurchaseOrderComment`, discount/tax/paymentTerms/deliveryTerms, duplicate, print, 9-tab PO Detail page (`/purchases/orders/:id`).
4. **Goods Receipt Integration**: Reuse Phase 2 `applyStockMovement` + `InventoryDocument` (`GOODS_RECEIPT`) + `StockBatch` / `SerialNumber` / `StorageLocation` inside transactional row-locked PO receiving with idempotency keys.
5. **Supplier Invoices (`SupplierInvoice` & `SupplierInvoiceItem`)**: Link to PO/GR, duplicate invoice number detection, `DRAFT -> APPROVED | REJECTED -> PARTIALLY_PAID -> PAID`, discrepancy notes.
6. **Purchase Returns (`PurchaseReturn` & `PurchaseReturnItem`)**: `DRAFT -> PENDING_APPROVAL -> APPROVED -> DISPATCHED -> COMPLETED`, creates immutable `RETURN_OUT` stock movement, validates eligible quantity, updates supplier balance.
7. **Supplier Payments & Settlements (`SupplierPayment` & `SupplierPaymentAllocation`)**: Integrates directly with Phase 1 `FinancialAccount` & `FinancialTransaction` (never creates a second ledger!), supports partial/full/advance payments, multi-invoice allocation, and reversals.
8. **Procurement Rules & Reports**: Configurable approval threshold (`ProcurementRule`), Purchases by period/supplier/product/warehouse, A/P aging, overdue invoices, supplier price comparison, supplier performance.

## 3. Acceptance Criteria
- All 17 completion criteria in Phase 3 specification verified via unit tests, real PostgreSQL integration tests, `npm run build`, `npm run test`, and live Browser E2E in `uz` & `ru`.
