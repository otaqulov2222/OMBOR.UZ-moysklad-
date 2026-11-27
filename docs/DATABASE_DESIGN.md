# Database Design — Ombor.uz ERP

## 1. Engine & Precision Standards
- **DBMS**: PostgreSQL 16+
- **ORM**: Prisma (schema-first migrations in `apps/api/prisma/migrations/`)
- **Monetary Precision**: `Decimal(19, 4)` (`NUMERIC(19, 4)` in Postgres) for all prices, totals, taxes, discounts, and financial ledger amounts. Never `FLOAT` or `DOUBLE`.
- **Quantity Precision**: `Decimal(19, 4)` for all stock quantities, BOM ratios, and movement quantities (supports fractional units like kg, meters, liters).
- **Multi-Tenancy**: Every tenant-owned table includes `organizationId` (UUID) with composite indexes `(organizationId, ...)` and foreign key constraints (`onDelete: Restrict` on financial/inventory history).

## 2. Core Entity Groups

### 2.1 Tenancy & IAM
- `Organization` (id, name, slug, defaultCurrency, timezone, locale, allowNegativeStock, settings)
- `LegalEntity` (id, organizationId, name, inn, oked, address, bankDetails)
- `Branch` (id, organizationId, legalEntityId, name, code, address, phone, isActive)
- `Warehouse` (id, organizationId, branchId, name, code, type, isDefault, isActive)
- `StorageLocation` (id, organizationId, warehouseId, zone, rack, shelf, bin, code)
- `User` (id, email, passwordHash, fullName, phone, mfaEnabled, mfaSecretEnc, isActive)
- `Role` (id, organizationId, name, isSystem, description)
- `Permission` (id, code, module, action, description)
- `RolePermission` (roleId, permissionId)
- `Employee` (id, organizationId, userId, roleId, branchId, warehouseId, position, status)
- `RefreshToken` (id, userId, tokenHash, expiresAt, revokedAt)
- `AuditLog` (id, organizationId, userId, entityType, entityId, action, beforeJson, afterJson, ipAddress, createdAt)

### 2.2 Product Catalog
- `ProductCategory` (id, organizationId, parentId, name, slug)
- `Brand` (id, organizationId, name)
- `Unit` (id, organizationId, name, shortName, isFractional)
- `TaxRate` (id, organizationId, name, ratePercent, isDefault)
- `Product` (id, organizationId, categoryId, brandId, unitId, taxRateId, type [SIMPLE, VARIANT_PARENT, BUNDLE, SERVICE, MATERIAL, FINISHED_GOOD], name, sku, article, barcode, qrCode, description, purchasePrice, salePrice, wholesalePrice, retailPrice, minStock, trackSerial, trackBatch, trackExpiry, isArchived, ikpuCode)
- `ProductVariant` (id, organizationId, productId, name, sku, barcode, attributesJson, purchasePrice, salePrice)
- `PriceList` & `ProductPrice` (multi-tier pricing)
- `BundleItem` (bundleProductId, componentProductId, quantity)

### 2.3 Warehouse & Immutable Stock Ledger
- `StockBalance` (id, organizationId, warehouseId, storageLocationId, productId, variantId, onHand, reserved, incoming, outgoing, updatedAt) — materialized balance updated atomically inside the same transaction as `StockMovement`.
- `StockMovement` (id, organizationId, warehouseId, storageLocationId, productId, variantId, movementType [RECEIPT, ISSUE, TRANSFER_OUT, TRANSFER_IN, ADJUSTMENT, WRITE_OFF, RESERVATION, RELEASE, PRODUCTION_IN, PRODUCTION_OUT, RETURN_IN, RETURN_OUT], quantityDelta, unitCost, referenceType, referenceId, idempotencyKey, batchNumber, serialNumber, expiresAt, createdById, createdAt) — **immutable append-only**.
- `StockReservation` (id, organizationId, warehouseId, productId, variantId, referenceType, referenceId, quantity, status [ACTIVE, FULFILLED, RELEASED])
- `InventoryDocument` (GoodsReceipt, GoodsIssue, StockTransfer, InventoryCount, StockAdjustment, WriteOff) + line items.

### 2.4 Procurement, Sales, POS, CRM
- `Supplier`, `Customer`, `Contract`
- `PurchaseRequest`, `PurchaseOrder`, `GoodsReceipt`, `SupplierInvoice`, `SupplierReturn`
- `Lead`, `Opportunity`, `CustomerOrder`, `SalesInvoice`, `Shipment`, `CustomerReturn`
- `PosRegister`, `PosShift`, `PosSale`, `PosPayment` (with `idempotencyKey` for offline sync)

### 2.5 Finance, Manufacturing, Automation & Outbox
- `FinancialAccount` (CASH, BANK, PAYMENT_SYSTEM, INTERNAL; currency, balance)
- `FinancialTransaction` (id, organizationId, accountId, counterAccountId, type [INCOME, EXPENSE, TRANSFER, REFUND], amount, currency, exchangeRate, baseAmount, categoryId, referenceType, referenceId, status [POSTED, REVERSED], reversedById, idempotencyKey, createdById, createdAt) — **immutable**.
- `BillOfMaterials`, `BomItem`, `WorkCenter`, `ProductionOrder`, `ProductionConsumption`
- `Integration`, `Webhook`, `IntegrationLog`, `OutboxEvent`, `AutomationWorkflow`, `AutomationExecution`, `Notification`, `Task`, `DocumentTemplate`
