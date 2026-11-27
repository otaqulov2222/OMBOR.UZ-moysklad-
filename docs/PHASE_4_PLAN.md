# Phase 4 Implementation Plan — Sales Management, Customer Orders & Revenue Operations

## 1. Audit of Existing State
- **Database**: `Customer`, `CustomerOrder`, `CustomerOrderItem`, `SalesInvoice` exist in `schema.prisma`.
- **API**: `apps/api/src/modules/sales/routes.ts` has basic `/customers` and `/customer-orders` (`reserve`, `ship` creating 1 invoice).
- **Gaps to Implement (Additive, Zero Duplication)**:
  1. **Customer Profile & CRM Integration**: Extend `Customer` with `legalName`, `priceListId`, `creditLimit`, `paymentTerms`, `notes`, `responsibleEmployeeId`, plus 8-tab Customer Detail (`/customers/:id`) showing derived `debtBalance`, `totalSpent`, `ordersCount`, invoices, payments, returns, and activity.
  2. **Quotations (`Quotation` & `QuotationItem`)**: `DRAFT -> SENT -> ACCEPTED | REJECTED | EXPIRED -> CONVERTED_TO_ORDER`, customer-specific pricing, printable view.
  3. **Customer Orders (`CustomerOrder` extended)**: `DRAFT -> CONFIRMED -> RESERVED -> PARTIALLY_SHIPPED -> SHIPPED -> COMPLETED | CANCELLED`, order-level & line-level discounts, delivery address/method, approval, duplicate, cancel (with automatic active reservation release!).
  4. **Shipments (`Shipment` & `ShipmentItem`)**: Partial & multiple shipments against an order, `DRAFT -> PACKED -> SHIPPED | CANCELLED`, integrates directly with Phase 2 `applyStockMovement` (`ISSUE`), prevents shipping > remaining ordered qty and prevents overselling.
  5. **Customer Invoices (`SalesInvoice` extended)**: Partial/multiple invoicing per order, standalone invoices, `DRAFT -> ISSUED -> PARTIALLY_PAID -> PAID | VOIDED`, due dates, duplicate number guard, printable view.
  6. **Customer Payments (`CustomerPayment` & `CustomerPaymentAllocation`)**: Integrates directly with Phase 1 `FinancialAccount` & `FinancialTransaction` (`INCOME` on payment, `EXPENSE` reversal on refund/reversal — never a second ledger!), multi-invoice allocation, partial/advance payments, idempotency, customer `debtBalance` & `totalSpent` reconciliation.
  7. **Sales Returns (`CustomerReturn` & `CustomerReturnItem`)**: Return against order/invoice, `DRAFT -> APPROVED -> COMPLETED | CANCELLED`, validates returned qty <= sold qty, restock (`RETURN_IN`) or write-off (`WRITE_OFF`), financial credit/refund reversal, updates customer balance.
  8. **Sales Dashboard & Reports**: Real DB aggregations (today/week/month/year revenue, AOV, gross profit/margin, A/R, overdue invoices, sales by product/customer/warehouse/payment method).

## 2. Acceptance Criteria
All 12 completion gates verified: additive migration, `uz`/`ru` parity, `npm run build`, all Phase 1–4 unit + PostgreSQL integration tests passing, and live Browser E2E covering the full 12-step Quotation -> Order -> Reserve -> Partial Shipment -> Invoice -> Partial Payment -> Remaining Shipment -> Remaining Payment -> Partial Return -> Reports flow.
