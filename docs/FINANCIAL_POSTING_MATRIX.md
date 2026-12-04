# Financial Posting Matrix — Ombor.uz ERP

Every ERP financial event posts atomically inside PostgreSQL transactions using `postJournalByCodes` / `reversePostedJournalEntry` with unique per-event idempotency keys (`je:*`).

| Trigger Event | Source Module | Debit (DR) | Credit (CR) | Treasury Impact |
|---|---|---|---|---|
| Opening Account Balance | `finance/routes.ts` | `1010` / `1020` / `1030` | `3010` Owner Equity | `+balance` + `OPENING_BALANCE` tx |
| Manual / Approved Income | `treasury.service.ts` | `1010` / `1020` / `1030` | Category COA / `4020` | `+balance` + `INCOME` tx |
| Manual / Approved Expense | `treasury.service.ts` | Category COA / `5110` | `1010` / `1020` / `1030` | `-balance` + `EXPENSE` tx |
| Bank Fee / Commission | `treasury.service.ts` (`applyBankFeePosting`) | `5210` Bank Fees | `1020` / `1010` | `-balance` + `BANK_FEE` tx |
| Inter-Account Transfer | `finance/routes.ts` (`/finance/transfers`) | Dest `1010`/`1020`/`1030` (+ `5210` if fee) | Source `1010`/`1020`/`1030` | `-src` / `+dest` |
| Cash Count Overage / Shortage | `finance/routes.ts` (`/cash-count`) | `1010` (overage) / `5410` (shortage) | `4020` (overage) / `1010` (shortage) | Sets exact `actualBalance` |
| POS Sale | `pos/service.ts` (`processPosSale`) | `1010` / `1020` / `1030` / `2310` Loyalty; + `5010` COGS | `4010` Sales + `2210` VAT; + `1310` Inventory | `+balance` per collected payment |
| POS Cash-In / Cash-Out | `pos/routes.ts` | `1010` (in) / `5110` or `1020` Collection (out) | `4020` (in) / `1010` (out) | `+/-balance` + `PosCashMovement` |
| POS Sale Void | `pos/routes.ts` (`/void`) | Reverses `POS_SALE` JE lines | Counter `JournalEntry` (`REVERSAL`) | `-balance` + `REFUND` tx |
| POS Return | `pos/routes.ts` (`/returns`) | `4010` Revenue + `2210` VAT; + `1310` (if restocked) | `1010` / `1020` / `2310`; + `5010` COGS | `-balance` + `POS_RETURN` tx |
| Sales Invoice Issued | `sales/routes.ts` (`POST /sales-invoices`) | `1210` Accounts Receivable | `4010` Revenue (+ `2210` VAT) | Increments `Customer.debtBalance` |
| Customer Payment | `sales/routes.ts` (`POST /customer-payments`) | `1010` / `1020` / `1030` | `1210` Accounts Receivable | `+balance`, updates invoice `paidAmount` |
| Customer Payment Reversal | `finance/routes.ts` (`/customer-payments/:id/reverse`) | Reverses `CUSTOMER_PAYMENT` JE + linked finTx JE | Counter `JournalEntry` (`REVERSAL`) | `-balance`, restores invoice & `Customer.debtBalance` |
| Customer Return Completed | `sales/routes.ts` (`/customer-returns/:id/complete`) | `4010` Revenue (+ `1310` if restocked) | `1210` AR (+ `5010` if restocked) | Decrements `Customer.debtBalance` |
| Supplier Invoice Approved | `procurement/routes.ts` (`/approve`) | `1310` Inventory (+ `1410` Input VAT) | `2110` Accounts Payable | Increments `Supplier.balance` |
| Supplier Payment | `procurement/routes.ts` (`/supplier-payments`) | `2110` Accounts Payable | `1010` / `1020` / `1030` | `-balance`, updates invoice `paidAmount` |
| Supplier Payment Reversal | `finance/routes.ts` (`/supplier-payments/:id/reverse`) | Reverses `SUPPLIER_PAYMENT` JE + linked finTx JE | Counter `JournalEntry` (`REVERSAL`) | `+balance`, restores invoice & `Supplier.balance` |
| Purchase Return Completed | `procurement/routes.ts` (`/purchase-returns/:id/complete`) | `2110` Accounts Payable | `1310` Merchandise Inventory | Decrements `Supplier.balance` |
