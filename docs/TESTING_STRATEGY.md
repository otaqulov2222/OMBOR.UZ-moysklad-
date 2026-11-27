# Testing Strategy — Ombor.uz ERP

## 1. Test Pyramid
1. **Unit Tests (Vitest)**: Pure business logic — decimal math, KPI formulas, state machine transitions, RFM scoring, BOM cost calculation, RBAC permission evaluation.
2. **Integration & API Tests (Vitest + Fastify `inject` + PostgreSQL)**: Full HTTP -> Service -> Prisma -> Postgres roundtrips covering all 15 critical scenarios.
3. **Concurrency & Ledger Tests**: Parallel `Promise.all` requests testing stock reservations, oversell prevention, and idempotent payment/POS sync.
4. **Tenant Isolation & Security Tests**: Automated assertions verifying Tenant A cannot read/write Tenant B records, unauthenticated/unauthorized calls return 401/403, and secrets are never leaked.
5. **Frontend E2E & UI Verification**: Playwright / browser verification of login, navigation, forms, tables, POS checkout, and zero console/network errors.

## 2. Mandatory Critical Scenarios (15/15 Required)
1. Receiving inventory updates stock & creates immutable `RECEIPT` movement.
2. Transfers decrease source warehouse and increase destination warehouse atomically.
3. Reservations do not create duplicate allocations.
4. Sales reduce inventory according to configured workflow.
5. Returns restore inventory correctly.
6. Partial deliveries preserve remaining quantities.
7. Payments cannot be duplicated (`idempotencyKey`).
8. Financial reversals preserve audit history (no silent edits).
9. Concurrent sales cannot oversell protected inventory (`allowNegativeStock = false`).
10. Unauthorized employees cannot access restricted records (403).
11. Tenant A cannot access Tenant B records.
12. Failed webhook/outbox deliveries can be safely retried.
13. Imports cannot create uncontrolled duplicates.
14. Offline POS synchronization cannot duplicate sales.
15. Reports reconcile with their underlying transactions.
