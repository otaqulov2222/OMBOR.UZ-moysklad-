# Decision Log (ADR) — Ombor.uz ERP

## ADR-001: Modular Monolith Architecture
- **Decision**: Use a TypeScript Modular Monolith (`apps/api` + `apps/web` + `packages/shared`) rather than microservices.
- **Rationale**: Enables ACID database transactions across Inventory, Sales, Finance, and Outbox tables without distributed saga complexity, while keeping domain boundaries clean for future extraction.

## ADR-002: Fastify + Prisma + PostgreSQL
- **Decision**: Backend uses Fastify 5, Prisma ORM, and PostgreSQL 16 with `NUMERIC(19, 4)` for all monetary and stock quantities.
- **Rationale**: Fastify provides high throughput, native JSON schema validation, and clean OpenAPI generation. PostgreSQL provides `SERIALIZABLE`/`FOR UPDATE` row locking and strict relational constraints required for financial and inventory ledgers.

## ADR-003: React 19 + Vite + Tailwind CSS + TanStack Query
- **Decision**: Frontend uses Vite + React 19 SPA with Tailwind CSS and TanStack Query.
- **Rationale**: Enterprise ERP/POS applications are authenticated, interactive workspaces where SPA routing, optimistic/cached queries, and offline IndexedDB POS support are cleaner and faster than SSR.

## ADR-004: Local Environment Note (Docker Daemon & Port 5433)
- **Observation**: During Phase 0/1 audit, host port `5432` was found occupied by `HikCentral\VSM Servers\PostgreSQL`, and Docker Desktop WSL2 engine did not start in a non-interactive shell.
- **Decision**: Configure `docker-compose.yml`, `.env.example`, and `apps/api/src/config/env.ts` to expose PostgreSQL 16 on `localhost:5433` to avoid colliding with host services.
