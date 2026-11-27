# Deployment Readiness Checklist — Ombor.uz ERP

**Current Verdict**: **NOT READY FOR PRODUCTION** (Phase 1 DB migrations and live E2E verification pending PostgreSQL startup).

- [x] Monorepo TypeScript compilation (`@ombor/shared`, `@ombor/api`, `@ombor/web`)
- [x] Production Vite bundle build (`apps/web/dist`)
- [x] Prisma schema validation & client generation
- [x] Security headers (`@fastify/helmet`), CORS, Rate Limiting, JWT, AES-256-GCM secret encryption
- [x] Unit & API security tests (`decimal.test.ts`, `api.test.ts`)
- [ ] PostgreSQL 16 container running (`docker compose up -d` on port `5433`)
- [ ] Versioned Prisma initial migration (`prisma migrate dev --name init`)
- [ ] Live DB integration & concurrency tests (`integration.db.test.ts`)
- [ ] Live browser E2E verification across all routes
