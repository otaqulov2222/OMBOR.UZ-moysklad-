# Master Navigation Architecture — Ombor.uz ERP

## Top Bar (Global)
- Global Search Command Center (`Ctrl+K`)
- Bilingual Language Switcher (`O'zb` / `Рус`)
- Active Organization & Currency Badge
- Quick Create (`+`)
- Light / Dark Theme Toggle
- Notifications Bell & User Profile / Sign Out

## Left Sidebar Navigation Groups

### 1. Core (`Asosiy` / `Основное`)
- Dashboard (`/`)
- Products (`/products`) -> Detail (`/products/:id`)
- Categories (`/categories`)
- Price Lists (`/price-lists`)
- Brands & Units (`/catalog-settings`)
- Warehouses (`/warehouses`) -> Detail (`/warehouses/:id`)
- Inventory & Stock Ledger (`/inventory`)
- Inventory Counts (`/inventory-counts`)
- Batches & Expiry (`/batches`)
- Inventory Reports (`/inventory-reports`)

### 2. Commercial (`Savdo va Xarid` / `Торговля и Закупки`)
- **Procurement (`/purchases`)**:
  - Purchase Dashboard (`/purchases`)
  - Purchase Requests (`/purchases/requests`)
  - Purchase Orders (`/purchases/orders`) -> Detail (`/purchases/orders/:id`)
  - Supplier Invoices (`/purchases/invoices`)
  - Purchase Returns (`/purchases/returns`)
  - Supplier Payments (`/purchases/payments`)
  - Purchase Reports (`/purchases/reports`)
- **Suppliers (`/suppliers`)** -> 10-Tab Profile (`/suppliers/:id`)
- Sales (`/sales`)
- POS Terminal (`/pos`)
- POS Settings, Registers & Shift Reports (`/pos/settings`)
- Customers & CRM (`/customers`):
  - Customers Directory & Merge/Import/Export (`/customers`)
  - Customer 360° 12-Tab Profile (`/customers/:id`)
  - CRM Dashboard & Reports (`/crm`)
  - Leads Capture & Conversion (`/crm/leads`)
  - Sales Pipelines Kanban & Forecast (`/crm/pipeline`)
  - RFM Segmentation & Snapshots (`/crm/rfm`)
  - Loyalty Program & Ledger (`/crm/loyalty`)
  - CRM Tasks & Interactions (`/tasks`)

### 3. Operations & Finance
- **Finance & Accounting (`/finance`)**:
  - Finance Dashboard (`/finance`)
  - Cash Boxes & Cash Counts (`/finance/cash`)
  - Bank Accounts & Statement CSV Reconciliation (`/finance/bank`)
  - Income, Expenses, Approvals & Recurring (`/finance/transactions`)
  - Receivables & Payables Aging + Payment Reversals (`/finance/receivables`, `/finance/payables`)
  - Chart of Accounts (`/finance/coa`)
  - Double-Entry Journal Entries (`/finance/journals`)
  - 15 Financial Reports & CSV Export (`/finance/reports`)
  - Currencies & FX Converter (`/finance/currencies`)
  - Accounting Periods (`/finance/periods`)
  - Uzbekistan Tax & Provider Settings (`/finance/settings`)
- **Manufacturing & Production (`/manufacturing`)**:
  - Manufacturing Dashboard KPIs (`/manufacturing`)
  - BOMs, Versions, Clone & Compare (`/manufacturing/boms`)
  - Production Orders & Execution Detail (`/manufacturing/orders`)
  - Production Kanban Planning (`/manufacturing/planning`)
  - MRP Shortages & Draft PR Handoff (`/manufacturing/mrp`)
  - Work Centers & Rates (`/manufacturing/work-centers`)
  - Quality Control Queue (`/manufacturing/quality`)
  - Forward/Reverse Batch Traceability (`/manufacturing/traceability`)
  - 16 Manufacturing Reports & CSV Export (`/manufacturing/reports`)
  - Manufacturing Settings (`/manufacturing/settings`)
- E-commerce (`/ecommerce`)
- Marketplace (`/marketplace`)
- Documents (`/documents`)
- Analytics (`/analytics`)

### 4. Workspace & Admin
- Tasks (`/tasks`)
- Employees (`/employees`)
- Integrations (`/integrations`)
- Settings (`/settings`)
