# OMBOR.UZ — PHASE 6 IMPLEMENTATION PLAN
## CRM & Customer Relationship Management (MoySklad Parity + Enterprise Hardening)

**Prerequisites:** Final closure of Phase 5 offline browser E2E checks (`FC-01`..`FC-03`) or explicit user sign-off before coding begins.

---

## 1. Strategic Objectives & MoySklad Parity

Phase 6 transforms the current basic customer directory (`/customers`) and minimal `/crm/*` routes into an enterprise CRM integrated end-to-end with **Sales (Phase 4)**, **POS (Phase 5)**, and **Finance (Phase 7)** while enforcing the security, locking, and decimal precision discipline established in Phase 5.

| MoySklad CRM Capability | Phase 6 Deliverable in Ombor.uz | Notes |
|---|---|---|
| Контрагенты (Покупатели): карточки, теги, группы, реквизиты | Enhanced `Customer` 360° profile (`INDIVIDUAL`/`COMPANY`, INN/PINFL, `groupName`, `tags`, `creditLimit`, `priceListId`, `responsibleEmployeeId`, merge/dedup) | Preserves multi-tenant `organizationId` & branch scoping |
| Взаиморасчёты и история сделок | Live Customer 360° timeline unifying `Quotation`, `CustomerOrder`, `Shipment`, `SalesInvoice`, `CustomerPayment`, `CustomerReturn`, `PosSale`, and `PosReturn` | Calculated in PostgreSQL `Decimal(19,4)`, never floating point |
| Лиды и воронка продаж | Full `Lead` qualification & atomic **Lead -> Customer + Opportunity** conversion; `Opportunity` Kanban pipeline stages + probability weighted forecasting | Includes SLA/stale-deal alerts & `AuditLog` transitions |
| Задачи и история коммуникаций | `CrmInteraction` (`CALL`, `TELEGRAM`, `MEETING`, `EMAIL`, `NOTE`) + enhanced `Task` workflow (`TODO`, `IN_PROGRESS`, `DONE`, overdue filters, entity linking) | Telegram/telephony webhook hooks prepared for Phase 9 |
| Сегментация и программы лояльности | Server-side **RFM Segmentation** (`VIP`, `LOYAL`, `AT_RISK`, `LOST`, `NEW`) + **Transactional Loyalty Ledger (`LoyaltyTransaction`)** integrated with POS & Sales | Row-locked (`SELECT ... FOR UPDATE`) earn/burn to prevent race double-spend |

---

## 2. Database Schema & Migration Plan (`phase6_crm_loyalty`)

Using additive Prisma migrations only (no destructive resets):

1. **`Customer` Enhancements (existing model in [schema.prisma](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/prisma/schema.prisma#L1094-L1130)):**
   - Add `normalizedPhone String?`, `rfmSegment String?`, `lastPurchaseAt DateTime?`, `birthDate DateTime?`, `telegramHandle String?`, `branchId String? @db.Uuid`.
   - Add unique/lookup indexes: `(organizationId, normalizedPhone)`, `(organizationId, inn)` (nullable unique/partial index in SQL migration where non-null & non-archived), `(organizationId, rfmSegment)`.
2. **`Lead` Enhancements:**
   - Add `convertedCustomerId String? @db.Uuid`, `convertedOpportunityId String? @db.Uuid`, `convertedAt DateTime?`, `lostReason String?`, `branchId String? @db.Uuid`, `normalizedPhone String?`, `estimatedValue Decimal? @db.Decimal(19,4)`.
3. **`Opportunity` Enhancements:**
   - Add `branchId String? @db.Uuid`, `pipelineId String? @db.Uuid`, `lostReason String?`, `wonAt DateTime?`, `lostAt DateTime?`, `sourceLeadId String? @db.Uuid`, `notes String?`.
   - Restrict `stage` enum/workflow: `QUALIFICATION`, `PROPOSAL`, `NEGOTIATION`, `WON`, `LOST`.
4. **New Model `CrmInteraction`:**
   - `id`, `organizationId`, `branchId?`, `customerId?`, `leadId?`, `opportunityId?`, `channel` (`CALL`, `TELEGRAM`, `MEETING`, `EMAIL`, `NOTE`), `direction` (`INBOUND`, `OUTBOUND`, `INTERNAL`), `summary`, `outcome`, `durationSec?`, `createdById`, `occurredAt`, `createdAt`.
5. **New Model `CustomerSegment` & `LoyaltyProgram` / `LoyaltyTransaction`:**
   - `LoyaltyProgram`: `organizationId` (unique), `isEnabled`, `earnPercent` (`Decimal(7,4)`), `redeemRate` (`Decimal(19,4)`), `maxRedeemPercent` (`Decimal(7,4)`), `minOrderAmount` (`Decimal(19,4)`), `pointsExpiryDays Int?`.
   - `LoyaltyTransaction`: `id`, `organizationId`, `customerId`, `type` (`EARN`, `REDEEM`, `ADJUSTMENT`, `EXPIRE`, `REFUND_CLAWBACK`), `points` (`Decimal(19,4)` signed), `balanceAfter` (`Decimal(19,4)`), `referenceType` (`POS_SALE`, `POS_RETURN`, `CUSTOMER_ORDER`, `MANUAL`), `referenceId`, `idempotencyKey`, `createdById?`, `createdAt`.
   - Unique index: `(organizationId, idempotencyKey)` to prevent double earn/burn on retries.

---

## 3. RBAC & Multi-Tenancy Architecture ([permissions.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/packages/shared/src/permissions.ts))

Keep `crm:read` and `crm:write`, and add granular CRM permissions mapped cleanly into default role templates (`OWNER`, `ADMIN`, `SALES_MANAGER`, `CASHIER`, `ANALYST`):
- `crm:read` — View customers, leads, pipeline, interactions
- `crm:write` — Create/edit customers, leads, interactions, tasks
- `crm:delete` — Archive/merge duplicate customers, delete tasks/leads
- `crm:pipeline_manage` — Move opportunity stages (`WON`/`LOST`), assign owners
- `crm:loyalty_manage` — Configure loyalty rules & manual point adjustments
- `crm:export` — Export customer lists/segments (guarded separately for PII protection)

**Multi-Tenancy & Branch Isolation Rules:**
- Every query filters strictly by `organizationId: request.auth.organizationId`.
- Cross-tenant foreign keys (`customerId`, `leadId`, `assignedToId`, `priceListId`) validated inside `organizationId` prior to insert/update (`404` on foreign UUID).
- Branch-restricted staff (`request.auth.branchId != null`) only read/mutate CRM entities assigned to their branch or unassigned org-wide records according to org policy.

---

## 4. Backend APIs & Transaction Integrity (`apps/api/src/modules/crm/`)

Decompose cleanly into `service.ts` + `routes.ts`:

1. **Customers (`/api/v1/customers`):**
   - `GET /customers` (pagination, search by name/phone/INN, filters: `type`, `groupName`, `rfmSegment`, `hasDebt`, `tag`, `isArchived`).
   - `POST /customers` & `PATCH /customers/:id` with strict schema validation (`strictDecimal` on `creditLimit`, phone normalization `+998...`, duplicate detection returning `409 DUPLICATE_CUSTOMER` unless `allowDuplicate=true` or merge requested).
   - `POST /customers/merge` — Atomic transaction reassigning orders, invoices, payments, returns, POS sales, opportunities, interactions, and recomputing `totalSpent`, `ordersCount`, `debtBalance`, and `loyaltyPoints` via SQL `SELECT ... FOR UPDATE` on both source & target `Customer` rows (sorted by `id` to prevent deadlocks).
   - `GET /customers/:id/360` — Unified timeline + financial summary (`totalSpent`, `debtBalance`, `creditUtilization`, `rfmSegment`, `loyaltyPoints`, `returnsTotal`).
   - `POST /customers/recalculate-rfm` — Deterministic PostgreSQL aggregation using net revenue (`COMPLETED` + `PARTIALLY_RETURNED` minus returns).
2. **Leads (`/api/v1/crm/leads`):**
   - `GET`, `POST`, `PATCH /crm/leads/:id` (status transitions & assignment).
   - `POST /crm/leads/:id/convert` — Single transaction: verifies `status != 'CONVERTED'`, locks `Lead` (`FOR UPDATE`), deduplicates or creates `Customer`, optionally creates `Opportunity`, marks `Lead` `CONVERTED`, logs `AuditLog`.
3. **Opportunities (`/api/v1/crm/opportunities`):**
   - `GET`, `POST`, `PATCH /crm/opportunities/:id`, `PATCH /crm/opportunities/:id/stage`.
   - Pipeline summary endpoint (`GET /crm/pipeline/summary`) returning stage totals & weighted forecast (`expectedValue * probability / 100` in exact `Decimal`).
4. **Interactions & Tasks (`/api/v1/crm/interactions`, `/api/v1/tasks`):**
   - `GET`/`POST` `/crm/interactions`, `GET`/`POST`/`PATCH`/`DELETE` `/tasks/:id` with entity reference validation (`CUSTOMER`, `LEAD`, `OPPORTUNITY`).
5. **Loyalty Integration (`/api/v1/crm/loyalty` + POS/Sales Hooks):**
   - `GET/PUT /crm/loyalty/settings`, `POST /crm/customers/:id/loyalty/adjust`.
   - Hook `earn` and `LOYALTY` tender redemption inside `pos/service.ts` and `sales` inside the **same DB transaction** and global lock order (`PosShift -> PosSale -> Customer (sorted id) -> StockBalance -> FinancialAccount`), blocking concurrent negative loyalty balances and automatically reversing earned points proportionally on `PosSale` void/return.

---

## 5. Frontend UX & Bilingual Localization (`uz` & `ru`)

- **Shared i18n (`packages/shared/src/i18n/uz.ts` & `ru.ts`):**
  - Add complete `crm.*` dictionary keys (pipeline stages, RFM labels, duplicate warnings, merge modal, loyalty earn/burn, interaction channels, task priorities) verified by `i18n.test.ts` key-parity check.
- **Navigation (`AppLayout.tsx` & `App.tsx`):**
  - Upgrade `/customers` to tabbed CRM Hub + sub-views:
    1. **Mijozlar / Клиенты** (`/customers` & `/customers/:id` Customer 360° with Timeline, Orders/POS receipts, Debts, Loyalty ledger, Interactions, Tasks, Merge Duplicates).
    2. **Lidlar / Лиды** (`/crm/leads` — capture, status workflow, 1-click convert modal).
    3. **Sotuv voronkasi / Воронка продаж** (`/crm/pipeline` — Kanban board + list view, stage drag/dropdown transitions, expected revenue summary).
    4. **Vazifalar / Задачи** (`/tasks` — assignee filters, overdue badges, entity links).
    5. **POS integratsiyasi** (`/pos` — quick customer search by phone/name in cashier screen, live customer loyalty balance display, `LOYALTY` split payment validation against server balance).

---

## 6. Verification & Adversarial Security Plan for Phase 6

No Phase 6 feature is marked complete without real PostgreSQL + Browser E2E proof:
1. **Integration Tests (`apps/api/src/__tests__/phase6.db.test.ts`):**
   - Duplicate phone/INN conflict & atomic `merge` balance conservation (`totalSpent`, `debtBalance`, `loyaltyPoints`).
   - Atomic `Lead -> Customer + Opportunity` conversion & double-convert `409` protection.
   - `Opportunity` stage pipeline + weighted decimal forecast accuracy.
   - Loyalty earn -> POS `LOYALTY` redemption -> partial return point clawback.
2. **Adversarial & Concurrency Checks:**
   - **Concurrent Loyalty Double-Spend:** 5 parallel POS `LOYALTY` checkouts against the same `Customer` row -> only valid balance redeemed (`FOR UPDATE` on `Customer`, never negative loyalty points).
   - **Concurrent Lead Conversion Race:** 2 simultaneous `/crm/leads/:id/convert` calls -> exactly 1 `Customer`, second receives `409`.
   - **Cross-Tenant & RBAC Leakage:** Cross-org `customerId`/`leadId`/`taskId` access (`404`), cashier without `crm:loyalty_manage` or `crm:delete` blocked (`403`).
3. **Real Browser E2E:** Full `uz`/`ru` verification on `/customers`, `/customers/:id`, `/crm/leads`, `/crm/pipeline`, `/tasks`, and `/pos` customer loyalty checkout (`0` console errors, `0` unexpected `4xx/5xx`).
