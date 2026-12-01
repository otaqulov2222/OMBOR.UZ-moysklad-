# MoySklad Parity Matrix — Ombor.uz ERP

> Honest tracking against publicly documented MoySklad ERP capabilities. Unknown/external provider details are marked for investigation rather than assumed.

| MoySklad Domain | MoySklad Capability | Ombor.uz Implementation | Status | Gaps / Notes |
|---|---|---|---|---|
| Товары и услуги | Products, Variants, Bundles, Barcodes, Price Lists, Import/Export | `catalog` module + `/products`, `/categories`, `/price-lists`, `/catalog-settings` | VERIFIED | Custom attribute builder & image upload storage planned for Phase 11 |
| Склад | Multi-warehouse, Zones, Bins, Receipts, Issues, Transfers, Counts, Batches/Serials | `warehouse` module + immutable `StockMovement` ledger | VERIFIED | Label thermal ZPL direct print optional in Phase 11 |
| Закупки | Purchase Orders, Goods Receipts, Supplier Invoices, Returns, Payments | `procurement` module + `/purchases/*` | VERIFIED | Full lifecycle, partial receiving, returns, payments & reports verified |
| Контрагенты (Поставщики) | Suppliers, Contracts, Balances, Settlements, Price Lists | `suppliers` + `contracts` + `supplierPriceLists` | VERIFIED | 10-tab Supplier Detail, contracts, balances & price comparison verified |
| Продажи | Quotations, Customer Orders, Shipments, Invoices, Payments, Returns, Reports | `sales` module + `/sales/*` | VERIFIED | Full lifecycle, partial shipments, returns & financial ledger verified |
| Розница (POS) | Cashier Terminal, Shifts, X/Z Reports, Offline Mode | `pos` module (Phase 5: `/pos`, `/pos/settings`) | VERIFIED | Online POS, split payments, Cash In/Out, X/Z reports, voids/returns, backend offline sync & Playwright Chrome Offline E2E `FC-01..FC-03` verified ([PHASE_5_PLAYWRIGHT_FINAL_REPORT.md](file:///C:/Users/Firdavs/Desktop/Ombor.uz/docs/PHASE_5_PLAYWRIGHT_FINAL_REPORT.md)). Live Payme/Click/Uzum merchant gateways & fiscal OFD hardware driver `NOT_CONFIGURED` until Phase 9. |
| Деньги | Cash/Bank Accounts, Income/Expense, Reversals, P&L | `finance` module | VERIFIED | Bank statement auto-import in Phase 7 |
| Производство | BOMs, Tech Cards, Production Orders, Costing | `manufacturing` module | TESTED | Deepening in Phase 8 |
| Интеграции | MoySklad JSON API 1.2, Marketplaces, Fiscalization | `integrations` module | TESTED | Live provider sync in Phase 9 |
