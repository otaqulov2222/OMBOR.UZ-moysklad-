# Business Logic Specification — Ombor.uz ERP

## 1. Inventory & Stock Ledger Rules
- **Single Source of Truth**: `StockMovement` is an append-only immutable ledger. `StockBalance` is updated atomically in the same PostgreSQL `SERIALIZABLE` / `SELECT ... FOR UPDATE` transaction.
- **Available Stock Formula**:
  `Available = OnHand - Reserved`
- **Negative Stock Policy**: Controlled by `Organization.allowNegativeStock`. When `false`, any issue/shipment/POS sale that would cause `Available < 0` (or `OnHand < 0` on fulfillment) is rejected with `409 Conflict (INSUFFICIENT_STOCK)`.
- **Transfers**: Atomic 2-leg operation in one transaction: `TRANSFER_OUT` on source warehouse + `TRANSFER_IN` on destination warehouse.
- **Idempotency**: Every stock-mutating document posting checks `idempotencyKey` to prevent duplicate movements.

## 2. Financial Ledger Rules
- **Decimal Arithmetic**: All monetary calculations use `Decimal.js` / Prisma `Decimal` (`NUMERIC(19, 4)`), rounded half-even to 2 or 4 decimal places as appropriate.
- **Immutability**: Posted `FinancialTransaction` records cannot be updated or deleted. Corrections create a reversing transaction (`status = REVERSED` on original, new offsetting transaction linked via `reversedById`).
- **Source Traceability**: Every financial transaction links to `referenceType` and `referenceId` (e.g., `SALES_INVOICE`, `SUPPLIER_INVOICE`, `POS_SALE`, `MANUAL_ENTRY`).

## 3. Document State Machines
- **Purchase Order**: `DRAFT -> PENDING_APPROVAL -> APPROVED -> PARTIALLY_RECEIVED -> RECEIVED -> CLOSED` (or `CANCELLED`).
- **Customer Order**: `DRAFT -> CONFIRMED -> RESERVED -> PARTIALLY_SHIPPED -> SHIPPED -> COMPLETED` (or `CANCELLED`).
- **Sales Invoice**: `DRAFT -> ISSUED -> PARTIALLY_PAID -> PAID -> VOIDED`.
- **Production Order**: `PLANNED -> MATERIALS_RESERVED -> IN_PROGRESS -> QUALITY_CHECK -> COMPLETED` (or `CANCELLED`).
- Invalid transitions return `422 Unprocessable Entity`.

## 4. Dashboard & BI KPI Formulas
- **Total Revenue**: `SUM(SalesInvoice.totalAmount) + SUM(PosSale.totalAmount) - SUM(CustomerReturn.totalAmount)` for `POSTED`/`PAID`/`COMPLETED` documents in range.
- **COGS (Cost of Goods Sold)**: `SUM(StockMovement.quantity * StockMovement.unitCost)` for `ISSUE` / `POS_SALE` movements minus `RETURN_IN` cost.
- **Gross Profit**: `Total Revenue - COGS`.
- **Net Profit**: `Gross Profit - SUM(Operating Expenses)`.
- **Accounts Receivable (A/R)**: `SUM(SalesInvoice.totalAmount - SalesInvoice.paidAmount)` where `status IN (ISSUED, PARTIALLY_PAID)`.
- **Accounts Payable (A/P)**: `SUM(SupplierInvoice.totalAmount - SupplierInvoice.paidAmount)` where `status IN (ISSUED, PARTIALLY_PAID)`.
