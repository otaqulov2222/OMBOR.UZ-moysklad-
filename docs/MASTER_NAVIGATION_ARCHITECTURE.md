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
- Customers & CRM (`/customers`)

### 3. Operations & Finance
- Finance (`/finance`)
- Manufacturing (`/manufacturing`)
- E-commerce (`/ecommerce`)
- Marketplace (`/marketplace`)
- Documents (`/documents`)
- Analytics (`/analytics`)

### 4. Workspace & Admin
- Tasks (`/tasks`)
- Employees (`/employees`)
- Integrations (`/integrations`)
- Settings (`/settings`)
