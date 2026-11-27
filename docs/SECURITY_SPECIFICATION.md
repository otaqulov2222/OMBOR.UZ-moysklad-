# Security Specification — Ombor.uz ERP

## 1. Authentication & Session Management
- **Password Hashing**: `bcryptjs` (cost 12) or `argon2id` via Node crypto/argon2.
- **JWT Access Tokens**: Short-lived (15 min), signed with HS256/RS256, containing `sub` (userId), `orgId` (organizationId), `roleId`, `jti`.
- **Refresh Token Rotation**: Stored hashed (SHA-256) in `RefreshToken` table; single-use rotation; reuse of a revoked token invalidates the entire token family.
- **Optional MFA**: TOTP (RFC 6238) with encrypted secret storage.

## 2. Authorization (RBAC + Scope)
- **Backend Enforcement**: Every route (except `/auth/login`, `/auth/register`, `/health`, `/webhooks/*`) requires `authenticate` + `requirePermission('domain:action')`.
- **Tenant Isolation**: Every DB query MUST include `organizationId: request.tenant.organizationId`. Cross-tenant IDs return `404` or `403`.
- **Branch/Warehouse Scope**: Employees restricted to specific branches/warehouses cannot view or mutate stock/orders outside their scope.
- **Approval Limits**: High-value POs, write-offs, and refunds require `approvalLimit` check.

## 3. Data & Transport Security
- **Secrets Encryption**: Integration API keys/tokens (MoySklad, Uzum, Payme, Click) encrypted at rest using AES-256-GCM (`ENCRYPTION_KEY` from env). Never returned in API responses or logged.
- **Input Validation**: Strict Zod / Fastify JSON Schema validation on all params, query, and body payloads.
- **Rate Limiting**: `@fastify/rate-limit` on auth endpoints (strict) and general API endpoints.
- **Security Headers**: `@fastify/helmet` (CSP, HSTS, X-Frame-Options, X-Content-Type-Options).
- **Audit Logging**: Immutable `AuditLog` entries for auth events, role changes, stock adjustments, financial reversals, and exports.
