# System Architecture — Ombor.uz ERP

## 1. Existing Repository Audit
- **Audit Date**: 2026-11-27
- **Finding**: Repository `c:\Users\Firdavs\Desktop\Ombor.uz` is completely empty (0 files, greenfield).
- **Host Environment**: Windows, Node.js `v26.13.1`, npm `11.20.0`, Python `3.12.10`, Git `2.56.0`, Docker `29.9.3`.
- **Conclusion**: Greenfield implementation with no legacy technical debt to migrate. We can establish clean modular boundaries from day one.

## 2. Architectural Style: Modular Monolith
We adopt a **Modular Monolith** with strict domain boundaries inside an npm workspaces monorepo:
- `apps/api`: Node.js + TypeScript + Fastify + Prisma ORM + PostgreSQL.
- `apps/web`: React 19 + TypeScript + Vite + Tailwind CSS + TanStack Query + React Router.
- `packages/shared`: Shared TypeScript types, Zod validation schemas, decimal/money utilities, and domain contracts.

### Why Modular Monolith?
- Single deployable unit for operational simplicity, atomic database transactions across modules (e.g., Sales Shipment -> Stock Ledger -> Financial Ledger -> Outbox Event in one ACID transaction), and zero distributed-transaction overhead.
- Each domain (`iam`, `org`, `catalog`, `warehouse`, `procurement`, `sales`, `pos`, `crm`, `finance`, `manufacturing`, `integrations`, `documents`, `analytics`, `automation`, `notifications`) lives in `apps/api/src/modules/<domain>/` with its own:
  - `routes.ts` (Fastify HTTP handlers + OpenAPI schemas)
  - `service.ts` (Business rules & transactional orchestration)
  - `repository.ts` (Prisma queries scoped by `organizationId`)
  - `events.ts` (Domain events emitted to Transactional Outbox)
  - `__tests__/` (Unit & integration tests)

## 3. Cross-Cutting Infrastructure
- **Tenant Context Middleware**: Extracts authenticated user & `organizationId` from JWT, injects `TenantContext` into every request, and enforces `organizationId` filtering on all queries.
- **RBAC Guard**: Declarative `requirePermission('module:action')` preHandler hook checking role permissions, branch/warehouse scope, and approval limits.
- **Transactional Outbox & Event Bus**: Business operations write an `OutboxEvent` row in the same DB transaction as the state change. A background worker polls/processes outbox events for automation rules, notifications, webhooks, and marketplace sync with idempotency keys and dead-letter handling.
- **Audit Logger**: Records `who`, `what`, `when`, `before`, `after`, `ip`, `userAgent` for all sensitive mutations.

## 4. Offline POS Architecture
- POS web app caches product catalog, prices, and customer list in **IndexedDB**.
- When offline, POS creates transactions with client-generated UUIDv7 `idempotencyKey` in a local sync queue and displays a clear **Stale Stock Warning**.
- On reconnect, the sync worker posts queued transactions to `/api/v1/pos/sync` idempotently, preventing duplicate sales or duplicate payments.
