# Master Module Dependency Map — Ombor.uz ERP

```
[IAM & Multi-Tenancy] (Phase 1)
   ├──> [i18n (uz/ru)] (Phase 2)
   ├──> [Organization, Branches, Warehouses, Zones, Bins] (Phase 1-2)
   │       └──> [Immutable Stock Ledger (StockMovement + StockBalance)] (Phase 1-2)
   ├──> [Product Catalog (Products, Variants, Bundles, Barcodes, Prices)] (Phase 2)
   │       ├──> [Procurement & Suppliers] (Phase 3)
   │       │       ├──> depends on: Stock Ledger (Receipts, Returns)
   │       │       └──> depends on: Financial Ledger (Supplier Payments, A/P)
   │       ├──> [Sales & Shipments] (Phase 4)
   │       │       ├──> depends on: Stock Ledger (Reservations, Issues, Returns)
   │       │       └──> depends on: Financial Ledger (Customer Payments, A/R)
   │       ├──> [POS Terminal] (Phase 5)
   │       │       └──> depends on: Stock Ledger, Financial Ledger, CRM Loyalty Ledger
   │       ├──> [CRM, Customer 360°, Pipelines, RFM & Loyalty] (Phase 6)
   │       │       ├──> depends on: Sales & POS History (360° KPIs & RFM Net Revenue)
   │       │       └──> provides: Loyalty Ledger (Earn/Redeem/Reversal) & Customer Identity
   │       └──> [Manufacturing & Production (BOMs, MRP, Execution, QC, Costing)] (Phase 8)
│               ├──> depends on: Catalog (Products/Variants), WMS (`PRODUCTION_OUT`, `RETURN_IN`, `PRODUCTION_IN`, `StockBatch`, `SerialNumber`, `StockReservation`)
│               ├──> depends on: Procurement (`DRAFT` `PurchaseRequest` handoff from MRP shortages)
│               └──> depends on: Finance COA & GL (`1320` WIP, `5120` Absorbed, `1310` Inventory, `5410` Scrap)
   └──> [Treasury & Double-Entry Accounting (`FinancialAccount`/`FinancialTransaction` + `AccountingAccount`/`JournalEntry`/`AccountingPeriod`)] (Phase 1, 7)
           ├──> auto-posted atomically by: POS (`POS_SALE`, `POS_RETURN`, `POS_VOID`, `POS_CASH_IN/OUT`), Sales (`SALES_INVOICE`, `CUSTOMER_PAYMENT`, `CUSTOMER_RETURN`), Procurement (`SUPPLIER_INVOICE`, `SUPPLIER_PAYMENT`, `PURCHASE_RETURN`)
           └──> [15 Financial Reports, P&L, Balance Sheet, Trial Balance, AR/AP & BI] (Phase 1, 7, 10)
```
