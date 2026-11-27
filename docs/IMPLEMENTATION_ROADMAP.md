# Implementation Roadmap — Ombor.uz ERP

## Phase 0: Repository Audit & Architecture (Current)
- Audit repository & environment, author 11 architecture/spec docs, initialize `FEATURE_MATRIX.md`.

## Phase 1: Platform Foundation
- Initialize npm workspaces (`apps/api`, `apps/web`, `packages/shared`), Docker Compose (PostgreSQL 16), Prisma schema & initial migrations.
- Implement IAM (Auth, JWT, Refresh Rotation, RBAC, Audit Logs), Organization/Branch/Warehouse/Currency management, Design System & App Shell (Sidebar, Topbar, Light/Dark mode, Command Center).

## Phase 2: Product Catalog & Warehouse/Inventory
- Products, Variants, Bundles, Categories, Brands, Units, Price Lists, Barcode lookup, Import/Export.
- Multi-warehouse, Storage Locations, Immutable Stock Ledger, Receipts, Issues, Transfers, Reservations, Inventory Counts, Adjustments, Write-offs, Reconciliation.

## Phase 3: Procurement & Suppliers
- Suppliers, Purchase Requests, POs, Partial Receiving, Landed Cost, Supplier Invoices, Payments, Returns, Reorder Suggestions.

## Phase 4: Sales Management
- Customer Orders, Reservations, Shipments, Sales Invoices, Partial Fulfillment, Discounts, Customer Returns.

## Phase 5: Point of Sale (POS)
- High-speed Cashier UI, Barcode/Shortcuts, Split Payments, Shifts (X/Z Reports), Cash-in/out, Offline IndexedDB Queue & Idempotent Sync.

## Phase 6: CRM
- Customer Profiles, Duplicate Detection, Leads, Pipelines, Opportunities, Tasks, RFM Segmentation, Loyalty Points.

## Phase 7: Financial Management
- Cash/Bank Accounts, Immutable Financial Ledger, Reversals, A/R & A/P Aging, P&L, Balance Sheet, Cash Flow, Budgets.

## Phase 8: Manufacturing
- BOMs, Work Centers, Production Orders, Material Reservation/Consumption, Scrap, Unit Costing, Finished Goods Receipt.

## Phase 9: E-commerce & Marketplace Integrations
- Channel Connectors (Uzum, Wildberries, Ozon, Telegram, Website, MoySklad JSON API 1.2, Uzbekistan localization modules), Webhooks, Outbox Worker, Sync Logs.

## Phase 10: Analytics, Automation & Notifications
- BI Dashboard (real DB aggregations), Scheduled/Exportable Reports, Workflow Automation Engine, Notification Center.

## Phase 11–12: Document Center & Production Hardening
- PDF/Excel/CSV exports, Print Templates, Security Audit, Concurrency & Load Tests, Final Verification.
