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
   │       └──> [Manufacturing (BOM & Production)] (Phase 8)
   └──> [Immutable Financial Ledger (FinancialAccount + FinancialTransaction)] (Phase 1, 7)
           └──> [BI & Analytics Dashboard] (Phase 1, 10)
```
