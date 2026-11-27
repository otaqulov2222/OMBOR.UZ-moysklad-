# API Specification — Ombor.uz ERP

## 1. Conventions
- **Base Path**: `/api/v1`
- **OpenAPI Spec**: Auto-generated via `@fastify/swagger` at `/api/v1/docs` and `/api/v1/openapi.json`.
- **Authentication**: `Authorization: Bearer <accessToken>` (15m TTL) + HTTP-only or rotated `refreshToken` (7d TTL).
- **Idempotency**: Mutating endpoints (POS sync, payments, stock postings, webhooks) accept `Idempotency-Key` header.
- **Standard Response Envelope**:
```json
{
  "success": true,
  "data": { ... },
  "meta": { "page": 1, "limit": 25, "total": 142, "totalPages": 6 }
}
```
- **Standard Error Envelope**:
```json
{
  "success": false,
  "error": {
    "code": "INSUFFICIENT_STOCK",
    "message": "Available stock is 3, requested 5",
    "details": []
  }
}
```

## 2. Core Endpoint Groups
- `POST /auth/register`, `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `GET /auth/me`
- `GET|POST|PATCH /organizations`, `/branches`, `/warehouses`, `/storage-locations`, `/currencies`
- `GET|POST|PATCH|DELETE /roles`, `/permissions`, `/employees`, `/audit-logs`
- `GET|POST|PATCH|DELETE /products`, `/products/bulk`, `/categories`, `/brands`, `/units`, `/price-lists`
- `GET /stock/balances`, `GET /stock/movements`, `POST /stock/receipts`, `POST /stock/issues`, `POST /stock/transfers`, `POST /stock/adjustments`, `POST /stock/counts`, `POST /stock/reconcile`
- `GET|POST|PATCH /suppliers`, `/purchase-requests`, `/purchase-orders`, `/purchase-orders/:id/receive`, `/supplier-invoices`, `/supplier-returns`
- `GET|POST|PATCH /customers`, `/customer-orders`, `/customer-orders/:id/reserve`, `/customer-orders/:id/ship`, `/sales-invoices`, `/customer-returns`
- `GET|POST /pos/registers`, `/pos/shifts/open`, `/pos/shifts/:id/close`, `/pos/sales`, `/pos/sync`
- `GET|POST|PATCH /crm/leads`, `/crm/opportunities`, `/crm/tasks`, `/crm/rfm`
- `GET|POST /finance/accounts`, `/finance/transactions`, `/finance/transactions/:id/reverse`, `/finance/reports/pnl`, `/finance/reports/balance-sheet`, `/finance/reports/cash-flow`
- `GET|POST|PATCH /manufacturing/boms`, `/manufacturing/work-centers`, `/manufacturing/orders`
- `GET|POST /integrations`, `/integrations/:id/sync`, `/webhooks/:provider`
- `GET /analytics/dashboard`, `/analytics/reports/:type`
- `GET|POST|PATCH /automation/workflows`, `/notifications`, `/search`
