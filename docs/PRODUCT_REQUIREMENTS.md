# Product Requirements Document (PRD) — Ombor.uz ERP

## 1. Executive Summary
**Ombor.uz** is a next-generation, unified Enterprise Resource Planning (ERP) platform designed for retail, wholesale, distribution, e-commerce, and light manufacturing businesses, with first-class support for the Uzbekistan market (UZS/USD/EUR, Uzbek Latin / Russian / English, local tax/fiscalization/marketplace readiness) and functional parity with publicly documented MoySklad workflows.

## 2. Target Personas
- **Business Owner / CEO**: Real-time P&L, cash flow, branch/channel performance, approvals.
- **Accountant / Financial Controller**: Immutable financial ledger, A/R & A/P aging, bank/cash reconciliation, multi-currency.
- **Warehouse Manager / Operator**: Multi-warehouse stock, zones/bins, receiving, transfers, picking/packing, inventory counts, batch/serial/expiry tracking.
- **Procurement Manager**: Reorder points, purchase requests, POs, landed costs, supplier performance.
- **Sales Manager / Salesperson**: Quotations, customer orders, reservations, shipments, returns, price lists.
- **POS Cashier**: Fast barcode/keyboard/touchscreen checkout, split payments, shifts, X/Z reports, offline queue.
- **Production Manager**: BOMs, recipes, production orders, material consumption, WIP, unit cost calculation.
- **System Administrator**: Multi-tenant org/branch setup, RBAC, audit logs, integrations, automation rules.

## 3. Core Functional Scope (20 Architectural Domains)
1. **Identity & Access Management (IAM)**: Auth, JWT + refresh token rotation, optional MFA, granular RBAC (module, action, branch, warehouse, approval limit).
2. **Organization Management**: Multi-tenant isolation, legal entities, branches, warehouses, currencies, localization settings.
3. **Product Catalog**: Simple, variants (color/size), bundles/composites, services, materials, finished goods; SKU/barcode/QR; multi-price lists; tax rules; serial/batch/expiry flags.
4. **Warehouse Management (WMS)**: Multi-warehouse, zones/racks/shelves/bins, goods receipt, goods issue, transfers, inventory counts, adjustments, write-offs, picking/packing/shipments, immutable stock ledger.
5. **Inventory Management**: On-hand, reserved, available (`on_hand - reserved - allocated`), incoming, outgoing, in-transit; negative stock policy; reconciliation engine.
6. **Procurement**: Supplier directory, contracts, PR -> Approval -> PO -> Goods Receipt -> Supplier Invoice -> Payment -> Return; landed cost allocation; reorder alerts.
7. **Sales Management**: Lead -> Opportunity -> Customer Order -> Reservation -> Invoice -> Payment -> Shipment -> Completion; partial fulfillment; returns/refunds; validated state machine.
8. **Point of Sale (POS)**: Dedicated high-speed UI, barcode/shortcuts, split/mixed payments, shifts (open/close/X/Z), cash-in/out, offline IndexedDB queue with idempotent sync.
9. **CRM**: Individuals & companies, duplicate detection, pipelines, tasks, communication log, RFM segmentation, loyalty points.
10. **Financial Management**: Cash/bank/payment accounts, immutable financial ledger (`NUMERIC(19,4)`), A/R & A/P, debt aging, P&L, balance sheet, cash flow, budgets, reversals (no silent edits).
11. **Manufacturing**: BOM/recipes, work centers, production plans & orders, material reservation/consumption, scrap/waste, overhead & unit cost, QC, finished goods receipt.
12. **E-commerce & Marketplace Integrations**: Website/Telegram/Uzum Market/Wildberries/Ozon connectors, product/price/stock/order/return sync, commission accounting, idempotent webhooks & logs.
13. **Document Management**: Numbering, PDF/Excel/CSV export, print templates, attachments, versioning, approvals, digital signature hooks.
14. **Business Intelligence (BI)**: Database-aggregated Sales, Inventory, Procurement, Finance, Manufacturing, and Employee reports with drill-down and saved views.
15. **Workflow Automation**: Trigger -> Condition -> Action -> Audit Log engine with loop/duplicate prevention and retry handling.
16. **Employee Management**: Staff directory, branch/warehouse assignments, cashier/sales performance, tasks.
17. **Notification Center**: In-app, Email, SMS, Telegram, Push; preferences, delivery status, retries.
18. **Integration Platform**: REST API, OpenAPI, webhooks, transactional outbox, background workers, MoySklad JSON API 1.2 optional connector.
19. **Global Search & Command Center**: Cross-entity search (Ctrl+K) with keyboard navigation and quick-create actions.
20. **System Administration**: Tenant settings, Uzbekistan localization (Asl Belgisi, IKPU, TASnif, E-POS, Click, Payme, Uzum, Didox modular stubs), backup/health monitoring.

## 4. Non-Functional Requirements
- **Data Integrity**: ACID transactions for stock & money; `NUMERIC(19,4)` precision; immutable ledgers; zero silent overwrites.
- **Security**: Argon2/bcrypt password hashing, RBAC enforced on backend, strict `organizationId` tenant isolation, encrypted integration secrets, full audit trail.
- **Usability**: Modern minimalist SaaS UI (light/dark mode, responsive desktop/tablet/mobile), zero dead buttons, real backend data only.
