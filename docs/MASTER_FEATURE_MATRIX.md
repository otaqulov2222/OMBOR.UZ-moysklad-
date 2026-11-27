# Master Feature Matrix — Ombor.uz Unified ERP + CRM

> Statuses: `NOT_STARTED` | `PLANNED` | `IN_PROGRESS` | `IMPLEMENTED` | `TESTED` | `VERIFIED` | `BLOCKED`

| Feature ID | Module | Submodule | Page / Route | Key Actions | Dependencies | Status | Test Evidence |
|---|---|---|---|---|---|---|---|
| IAM-001 | IAM | Auth & Sessions | `/login` | Register, Login, Refresh Rotation, Logout, Change Password | Postgres | VERIFIED | `api.test.ts`, `integration.db.test.ts`, Browser E2E |
| IAM-002 | IAM | RBAC & Audit | `/employees` | Roles, Permissions, Employee CRUD, Audit Logs | IAM-001 | VERIFIED | Live Cashier 403 check, `api.test.ts` |
| I18N-001 | Platform | Localization | Header Switcher | `uz` (default) / `ru`, DB & local persistence | IAM-001 | VERIFIED | `i18n.test.ts`, Browser reload E2E |
| CAT-001 | Catalog | Products | `/products`, `/products/:id` | CRUD, Variants, Bundles, Barcodes, Price Lists, Import/Export | IAM-002 | VERIFIED | `phase2.db.test.ts`, Browser E2E |
| CAT-002 | Catalog | Categories/Brands/Units | `/categories`, `/catalog-settings` | Hierarchy, Cycle Guard, Safe Delete, Conversions | CAT-001 | VERIFIED | `phase2.db.test.ts`, Browser E2E |
| WMS-001 | Warehouse | Structure | `/warehouses`, `/warehouses/:id` | Warehouses, Zones, Storage Locations, Valuation | IAM-002 | VERIFIED | `phase2.db.test.ts`, Browser E2E |
| WMS-002 | Warehouse | Inventory Control | `/inventory`, `/inventory-counts`, `/batches`, `/inventory-reports` | Receipts, Issues, Staged Transfers, Adjustments, Reservations, Counts, Batches, Reports | CAT-001, WMS-001 | VERIFIED | `integration.db.test.ts`, `phase2.db.test.ts`, Browser E2E |
| PRC-001 | Procurement | Suppliers | `/suppliers`, `/suppliers/:id` | Profiles, Groups, Contacts, Contracts, Price Lists, Balances | IAM-002 | VERIFIED | `phase3.db.test.ts`, Browser E2E |
| PRC-002 | Procurement | Purchase Requests | `/purchases/requests` | Create, Submit, Approve/Reject, Convert to PO | PRC-001, CAT-001 | VERIFIED | `phase3.db.test.ts`, Browser E2E |
| PRC-003 | Procurement | Purchase Orders & Receiving | `/purchases`, `/purchases/orders/:id` | Lifecycle, Partial/Multiple Receipts, WMS Integration | PRC-001, WMS-002 | VERIFIED | `phase3.db.test.ts`, Browser E2E |
| PRC-004 | Procurement | Invoices, Returns, Payments | `/purchases/invoices`, `/purchases/returns`, `/purchases/payments` | Invoice matching, Return `RETURN_OUT`, Payment allocation & Financial Ledger | PRC-003, FIN-001 | VERIFIED | `phase3.db.test.ts`, Browser E2E |
| PRC-005 | Procurement | Reports & Rules | `/purchases/reports` | A/P Aging, Supplier Performance, Price Comparison, Approval Thresholds | PRC-004 | VERIFIED | `phase3.db.test.ts`, Browser E2E |
| SLS-001 | Sales | Orders, Quotations, Shipments, Invoices, Payments, Returns, Reports | `/sales/*` | Full Quotation -> Order -> Reserve -> Partial Ship -> Invoice -> Payment -> Return | CAT-001, WMS-002, FIN-001 | VERIFIED | `phase4.db.test.ts`, Browser E2E |
| POS-001 | POS | Terminal & Shifts | `/pos`, `/pos/settings` | Register CRUD, Barcode Lookup, Split Pay, Cash In/Out, X/Z Reports, Voids, Returns, Offline IndexedDB Sync, 58/80mm Receipt | SLS-001, FIN-001 | VERIFIED | `phase5.db.test.ts`, Browser E2E (`SHF-000001`, `CHK-000001`, `PRET-000001`) |
| CRM-001 | CRM | Customers & Pipelines | `/customers`, `/tasks` | Customers, Leads, Opportunities, RFM, Loyalty | IAM-002 | TESTED | Phase 6 deepening |
| FIN-001 | Finance | Accounts & Ledger | `/finance` | Cash/Bank, Immutable Ledger, Transfers, Reversals | IAM-002 | VERIFIED | `integration.db.test.ts`, Browser E2E |
| MFG-001 | Manufacturing | BOM & Production | `/manufacturing` | BOMs, Work Centers, Production Orders, Costing | CAT-001, WMS-002 | TESTED | Phase 8 deepening |
| INT-001 | Integrations | Marketplaces & Local | `/integrations`, `/marketplace` | MoySklad 1.2, Uzum, Wildberries, Ozon, Payme, Click, Didox | IAM-002 | TESTED | AES-256-GCM test; connectors Phase 9 |
| BI-001 | Analytics | Control Center | `/`, `/analytics` | Real-time KPIs, P&L, Stock Valuation | All | VERIFIED | Browser E2E |
