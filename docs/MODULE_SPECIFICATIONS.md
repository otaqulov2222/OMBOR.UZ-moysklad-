# Module Specifications — Ombor.uz ERP

Each module in `apps/api/src/modules/` follows a strict contract:
1. **IAM (`iam`)**: Login, Register, Refresh Token Rotation, Logout, MFA setup/verify, Current User (`/me`), Roles & Permissions CRUD, Audit Log viewer.
2. **Organization (`org`)**: Organizations, Legal Entities, Branches, Warehouses, Storage Locations (Zones/Racks/Shelves/Bins), Currencies & Exchange Rates, Localization settings.
3. **Product Catalog (`catalog`)**: Products, Variants, Bundles, Categories, Brands, Units, Tax Rates, Price Lists, Barcode/QR lookup, Import/Export (CSV/XLSX), Bulk actions.
4. **Warehouse & Inventory (`warehouse`)**: Stock Balances, Stock Movements Ledger, Reservations, Goods Receipts, Goods Issues, Transfers, Inventory Counts, Adjustments, Write-offs, Reconciliation engine.
5. **Procurement (`procurement`)**: Suppliers, Purchase Requests, Purchase Orders, Goods Receiving (with partial delivery & landed cost), Supplier Invoices, Supplier Returns, Reorder Suggestions.
6. **Sales (`sales`)**: Customer Orders, Reservations, Sales Invoices, Shipments (partial/full), Customer Returns, Price List resolution, Discounts & Coupons.
7. **POS (`pos`)**: Registers, Shifts (Open/Close/X-Report/Z-Report), Cash-In/Cash-Out, Fast Checkout, Split Payments, Receipt Generation, Offline Sync endpoint (`/pos/sync`).
8. **CRM (`crm`)**: Customers (B2B/B2C), Duplicate Detection, Leads, Pipelines & Opportunities, Tasks, Notes, Loyalty Points, RFM Segmentation.
9. **Finance (`finance`)**: Cash & Bank Accounts, Financial Transactions Ledger, Payment Allocation, Reversals, Expense Categories, Budgets, P&L, Balance Sheet, Cash Flow, A/R & A/P Aging.
10. **Manufacturing (`manufacturing`)**: BOMs/Recipes, Work Centers, Production Orders, Material Reservation & Consumption, Scrap/Waste, Overhead & Unit Costing, Finished Goods Receipt.
11. **Integrations & E-commerce (`integrations`)**: Channel Connectors (Uzum Market, Wildberries, Ozon, Telegram, Website, MoySklad JSON API 1.2, Uzbekistan fiscal/payment stubs), Webhooks, Sync Logs, Retry/DLQ.
12. **Documents (`documents`)**: Numbering Sequences, PDF/CSV/Excel Generation, Print Templates, Approvals, Attachments.
13. **Analytics (`analytics`)**: Real-time Dashboard KPIs, Sales/Inventory/Procurement/Finance/Manufacturing/Employee reports with DB-level aggregation.
14. **Automation (`automation`)**: Workflow Rules (Trigger -> Condition -> Action), Execution Logs, Loop Prevention.
15. **Notifications & Search (`notifications`, `search`)**: Multi-channel notifications, Global Command Center search (`Ctrl+K`).
