# PHASE-5-POST-REMEDIATION-E2E-001 — Final Verification Report

**Date:** 2026-11-27  
**Workspace:** `c:\Users\Firdavs\Desktop\Ombor.uz`  
**Predecessor Audits & Reports:**
- [PHASE_5_AUDIT_REPORT.md](file:///C:/Users/Firdavs/Desktop/Ombor.uz/PHASE_5_AUDIT_REPORT.md) (preserved untouched)
- [docs/PHASE_5_REMEDIATION_REPORT.md](file:///C:/Users/Firdavs/Desktop/Ombor.uz/docs/PHASE_5_REMEDIATION_REPORT.md)
- [docs/PHASE_5_REPORT.md](file:///C:/Users/Firdavs/Desktop/Ombor.uz/docs/PHASE_5_REPORT.md)

---

## 1. Executive Summary & Final Verdict

| Verification Pillar | Result | Scope & Conditions |
|---|---|---|
| Monorepo Build (`npm.cmd run build`) | **PASS** | `@ombor/shared` (`tsc`), `@ombor/api` (`tsc`), `@ombor/web` (`tsc -b && vite build`, 1,664 modules) exited `0`. |
| Automated Unit & PostgreSQL Integration (`npm.cmd run test`) | **PASS** | `@ombor/shared`: `6/6` (2 files). `@ombor/api`: `24/24` (7 files, including `phase5.db.test.ts` & `phase5.remediation.db.test.ts`). |
| 44-Scenario Adversarial Re-Audit (`ADV-01`..`ADV-44`) | **PASS (`44/44`)** | Executed against isolated PostgreSQL schema clone `ombor_audit_final` (dropped after verification). `0 FAIL`, `0 PARTIAL`. |
| Real Browser E2E — Online Cashier, Ledger, Analytics & i18n | **PASS** | Verified on live `http://localhost:5173` + `http://127.0.0.1:4000` (`e2e-postrem` org). `0` console errors, `0` unexpected HTTP `>=400` responses. |
| Real Browser E2E — Offline Mode & Multi-Cashier Browser Scripts | **BLOCKED (Sandbox / Minor UI Gaps)** | Built-in `webview_browser` lacks `context.setOffline` and `page.evaluate`; `/employees` lacks an interactive "Create Employee" button; Product form lacks a `minSalePrice` field. |

### Final Decision (Rule 5 Strict Gate)
- **Status:** **NO-GO for unconditional Phase 5 Browser-Offline Sign-Off / CONDITIONAL GO on Backend & Core Online POS**
- **Why Phase 5 is NOT marked unconditionally `COMPLETE`:** Section 5 forbids declaring Phase 5 `COMPLETE` until all critical checks pass in **both a real browser and PostgreSQL**, and forbids marking unexecuted browser checks as `PASS`. While every PostgreSQL, concurrency, RBAC, and adversarial check (`24/24` API tests + `44/44` adversarial checks) and every core online browser workflow passed with zero console/HTTP errors, **browser-level network disconnection (`#9`, `#10`)** and **multi-cashier / parallel JS browser triggers (`#5`, `#7`, `#12`)** could not be executed inside the `webview_browser` sandbox.
- Core online POS ledger operations, shift management, discounts, proportional returns, financial reconciliation, analytics, and `uz`/`ru` localization are **verified and safe**; Phase 6 readiness documentation is included in Section 6 below pending user sign-off on manual Chrome DevTools Offline verification (or Playwright `setOffline`).

---

## 2. Build, Regression & PostgreSQL Verification

### 2.1 Build (`npm.cmd run build`)
- **Command:** `npm.cmd run build`
- **Outcome:** **PASS** (Exit code `0`, `7.57s` Vite bundle)
- `@ombor/shared`: `tsc` clean
- `@ombor/api`: `tsc` clean
- `@ombor/web`: `tsc -b && vite build` (`1664 modules transformed`, `dist/assets/index-BUiL5bZw.js 609.64 kB`)

### 2.2 Automated Regression Suite (`npm.cmd run test`)
- **Command:** `npm.cmd run test`
- **Outcome:** **PASS** (Exit code `0`)
- **`@ombor/shared` (`2 test files, 6 passed`, `895ms`):**
  - `src/decimal.test.ts` — `4 passed`
  - `src/i18n/i18n.test.ts` — `2 passed`
- **`@ombor/api` (`7 test files, 24 passed`, `14.05s`):**
  - `src/__tests__/api.test.ts` — `4 passed`
  - `src/__tests__/integration.db.test.ts` — `4 passed`
  - `src/__tests__/phase2.db.test.ts` — `5 passed`
  - `src/__tests__/phase3.db.test.ts` — `3 passed`
  - `src/__tests__/phase4.db.test.ts` — `2 passed`
  - `src/__tests__/phase5.db.test.ts` — `2 passed`
  - `src/__tests__/phase5.remediation.db.test.ts` — `4 passed`:
    1. Order-discount proportional return cap (`ADV-19`) & analytics net revenue (`ADV-43`) (`949ms`)
    2. Concurrent partial returns (`ADV-16`), void+return deadlock avoidance (`ADV-17`), & concurrent cash-out TOCTOU (`ADV-34`) (`849ms`)
    3. 20 concurrent sales exact `PosShift` counters (`ADV-03`), single open shift constraint (`ADV-32`), & close+sale safety (`ADV-33`) (`4103ms`)
    4. RBAC (`POS_PRICE_OVERRIDE`, `POS_DISCOUNT`, `POS_X_REPORT`, `POS_Z_REPORT`), branch/cashier isolation, strict numeric validation, card overpayment, & concurrent offline sync `P2002` idempotency (`451ms`)
  - *Note:* Intentional negative concurrency tests trigger expected Prisma `Unique constraint failed` logs on stderr (`PosShift.registerId` partial unique index and `PosSale(organizationId, idempotencyKey)`), which are caught and converted cleanly to `409` / `SYNCED` responses.

### 2.3 44-Scenario Adversarial Re-Audit (`ADV-01` .. `ADV-44`)
- **Environment:** Isolated PostgreSQL database `ombor_audit_final` (schema cloned from `ombor_erp`, dropped cleanly afterward via `DROP DATABASE IF EXISTS ombor_audit_final;`).
- **Outcome:** **PASS (`44 / 44` passed, `0` failed)**

| Range | Covered Adversarial Vectors | Result | Key Observed Evidence |
|---|---|---|---|
| `ADV-01`..`ADV-03` | Concurrent last-item oversell, `FinancialAccount.balance` & `PosShift.cashSales` atomicity | **PASS (3/3)** | `201`/`409` on last unit (`onHand=0`), `+600000` exact delta (`lost=0`) |
| `ADV-04`..`ADV-07` | Duplicate sale replay, offline batch sequential & concurrent two-tab sync, duplicate batch UUID | **PASS (4/4)** | Single `PosSale`, concurrent tabs return `SYNCED` without queue corruption |
| `ADV-08`..`ADV-14` | Paid mismatch, negative/zero strings, split negative leg, cash change, CARD overpayment, invalid enum | **PASS (7/7)** | `422 INVALID_PAYMENT_AMOUNT`, `400 VALIDATION_ERROR` on negative/`"0"`/`"-10000"` |
| `ADV-15`..`ADV-22` | Duplicate void, concurrent partial returns, void+return deadlock, over-return/neg string, order-discount over-refund, refund method mismatch, cumulative refund cap, `RESTOCK` vs `WRITE_OFF` | **PASS (8/8)** | `void=200`/`return=422` (0 deadlocks), cumulative refund `<= 50000` on 50% order discount, `422 REFUND_METHOD_MISMATCH` |
| `ADV-23`..`ADV-29` | Price manipulation without `pos:price_override`, negative tax string, offline discount RBAC bypass, cross-tenant lookup & account UUID injection, cross-branch & cross-cashier isolation | **PASS (7/7)** | `403` without `pos:price_override`/`pos:discount`, `404` foreign `cashAccountId`, `403` on Branch 2 / Cashier 2 shift |
| `ADV-30`..`ADV-37` | Online & offline closed-shift protection, concurrent shift open, shift close+sale race, cash-out TOCTOU, cash I/O & X/Z RBAC bypass, Z-report on OPEN shift | **PASS (8/8)** | `ADV-31` closed Z-report unmutated (`grossSales: 0.0000`), `ADV-32` (`409`,`201`), `ADV-34` 1 ok / 1 rejected, `ADV-36` both `403` |
| `ADV-38`..`ADV-44` | Offline stale price audit log, offline oversell queue rejection, offline zero-price tampering, `"abc"` numeric strings, reprint read-only, `PARTIALLY_RETURNED` dashboard analytics, 4dp decimal | **PASS (7/7)** | `AuditLog` `PRICE_OVERRIDE`, `failed=1 INSUFFICIENT_STOCK`, `totalAmount=9999.9999` exact |

---

## 3. Real Browser E2E Checklist (Items 1–15)

**Browser Target:** `http://localhost:5173` (API `http://127.0.0.1:4000`, `BROWSER_HOST_FACTS` verified `visited_origins: http://localhost:5173`, `blocked_origins: none`)  
**Evidence Screenshot:** [final_step_86.png](file:///C:/Users/Firdavs/.gemini/antigravity/brain/9f3ad381-ae07-4d4d-bb77-705e6e2a6760/browser_evidence/a406799d-505b-402f-acb3-1010620e4415/final_step_86.png)  
**Isolated Test Organization:** `Post-Rem E2E Org` (`e2e-postrem-1795779655530@ombor.uz`), product `"Hardened Cola"` (`HCOLA-1`, purchase `6,000 UZS`, sale `10,000 UZS`, initial receipt `50` units).

| Test ID | Section 2 Check | Action Executed | Expected Result | Actual Result | Status | Evidence / Logs |
|---|---|---|---|---|---|---|
| **E2E-01** | Login va RBAC | Registered & logged in as Owner on `/register` -> `/`; checked RBAC on `/pos` vs `/employees` | Owner accesses POS/Finance/Reports; restricted cashier blocked with `403` | Owner login (`201`) & full POS flows (`200`/`201`) succeeded in browser with `0` console errors. Multi-user UI RBAC check **BLOCKED** in browser (`/employees` lacks Create Employee UI; `webview_browser` lacks `page.evaluate`); backend `403` RBAC verified in `ADV-23/25/35/36/40` & `phase5.remediation.db.test.ts` | **PARTIAL** *(Browser Owner PASS; Multi-role Browser BLOCKED / API PASS)* | Browser HTTP `201`; API `403` in `phase5.remediation.db.test.ts` |
| **E2E-02** | Kassa ochish va yopish | On `/pos`, opened `Kassa #1` with `100,000` opening cash; checked `X-Hisobot`; closed shift at `131,000` | Shift `SHF-000001` opens (`201`), X-report matches cash delta, Z-report closes cleanly with `0` discrepancy | `SHF-000001` opened (`201`); `X-Hisobot` showed `expectedCash: 131,000 UZS`; shift closed (`200`), Z-report showed `grossSales: 10,000`, `totalReturns: 5,000`, `expectedCash: 131,000`, `closingCash: 131,000`, `discrepancy: 0 UZS` | **PASS** | Browser `/pos` UI + `POST /pos/shifts`, `POST /pos/shifts/:id/close` |
| **E2E-03** | Naqd / karta / aralash to‘lov | Sold 2x `"Hardened Cola"` (`20,000`, `-50%` = `10,000 UZS`) with split `6,000 CASH` + `4,000 PAYME` | Yellow manual-gateway notice for PAYME; split sale persists (`201`); non-fiscal receipt shows breakdown | Yellow warning `"Payme / Click / Uzum to‘lovlari qo‘lda qayd etiladi (Shlyuz ulanmagan)"` shown; receipt `CHK-000001` (`201`) displayed `"NOFISKAL CHEK — OFD ulanmagan"`, `Total: 10,000 UZS`, `CASH 6,000`, `PAYME 4,000` | **PASS** | Browser `/pos` + `/finance` |
| **E2E-04** | Chegirmali sotuv va qisman/to‘liq qaytarish | Returned `1` of `2` discounted units on `CHK-000001` (`"Partial test"`, `RESTOCK`, `CASH`) | Refund strictly capped at discounted net unit price (`5,000 UZS`), not `10,000`; status `PARTIALLY_RETURNED`; stock `48 -> 49` | `PRET-000001` (`201`), `totalAmount: "5000"`, `CHK-000001` status `PARTIALLY_RETURNED`, inventory updated `48 -> 49` | **PASS** | Browser return modal + `ADV-19`/`ADV-21` full cap |
| **E2E-05** | Narxni o‘zgartirish ruxsatlari | Attempted unauthorized price override test | Owner permitted with `AuditLog` (`PRICE_OVERRIDE`); cashier without `pos:price_override` gets `403` | Browser multi-cashier override test **BLOCKED** (`webview_browser` lacks `page.evaluate`, no `/employees` create UI). Backend & PostgreSQL enforcement verified in `ADV-23` (`403`) and `ADV-38` (`AuditLog`) | **PARTIAL** *(Browser Multi-User BLOCKED; API/DB PASS)* | `ADV-23`, `ADV-38`, `phase5.remediation.db.test.ts` |
| **E2E-06** | Minimal narx va soliq validatsiyasi | Inspected product creation & `/products/:id` `Narxlar` tab in browser; tested backend `minSalePrice` & `taxPercent` | Product UI configures `minSalePrice`; server blocks below-min (`422`) and negative/non-numeric tax (`400`) | **UI Gap Observed:** Product modal & `/products/:id` `Narxlar` tab lack a `minSalePrice` input field (defaults to `"0"` from UI). Backend `minSalePrice` (`422 PRICE_BELOW_MINIMUM`) & `taxPercent` (`400`) passed in `ADV-24`, `ADV-40`, `ADV-41` | **PARTIAL** *(API/DB PASS; UI `minSalePrice` field missing)* | Browser product UI inspection + `ADV-24`/`ADV-40`/`ADV-41` |
| **E2E-07** | Parallel sotuvlar va parallel qaytarishlar | Attempted browser parallel dispatch; executed PostgreSQL concurrent tests | Concurrent returns capped (`201` + `422`), zero deadlocks, exact counters | Browser JS parallel fetch **BLOCKED** (`page.evaluate` unsupported in `webview_browser`). PostgreSQL/HTTP concurrency **PASS**: `20` concurrent sales exact (`ADV-03`), `ADV-01` (`201`/`409`), `ADV-16` (`201`/`422`), `ADV-17` (`void=200`/`return=422`) | **PARTIAL** *(Browser JS dispatch BLOCKED; DB/HTTP Concurrency PASS)* | `phase5.remediation.db.test.ts` + `final_adv_results.json` |
| **E2E-08** | Parallel cash-in / cash-out | Performed UI Cash-In `50,000` (`"Float"`) & Cash-Out `20,000` (`"Courier"`); ran PostgreSQL concurrent cash-out TOCTOU test | Sequential UI cash I/O updates drawer (`+50k`, `-20k`); parallel cash-outs prevent overdraft (`409`) | Browser UI Cash-In (`201`) & Cash-Out (`201`) **PASS**; browser parallel dispatch **BLOCKED** (`page.evaluate` unsupported); backend `ADV-34` **PASS** (1 succeeds, 1 rejected, `expectedCash >= 0`) | **PARTIAL** *(UI Cash I/O + DB Concurrency PASS; Browser Parallel BLOCKED)* | Browser `/pos` Cash modal + `ADV-34` |
| **E2E-09** | Offline sotuv va qayta sinxronlash | Checked `context.setOffline` capability & UI offline controls | Offline toggle/disconnect queues sale in `ombor_pos_v1` IndexedDB & syncs idempotently online | **BLOCKED in Browser:** `typeof page.context().setOffline === 'undefined'` in `webview_browser`, and UI has no offline simulator toggle. Backend `/pos/offline/sync` & concurrent `P2002` idempotency verified in `ADV-05`, `ADV-06`, `ADV-07`, `phase5.remediation.db.test.ts` | **BLOCKED** *(Browser Offline UI) / PASS (Sync API)* | `offlineSync.ts` `navigator.locks` + `ADV-05/06/07` |
| **E2E-10** | Yopilgan smenaga offline sotuv yuborishni bloklash | Checked offline closed-shift flow | Offline batch targeting a `CLOSED` shift never mutates Z-report totals (`422` or open-shift reconciliation) | **BLOCKED in Browser** (cannot queue offline sale in `webview_browser`). Backend `ADV-31` & `phase5.remediation.db.test.ts` **PASS**: closed Z-report `grossSales` remained `0.0000` (`failedCount=1` / active-shift routing) | **BLOCKED** *(Browser Offline UI) / PASS (Backend)* | `ADV-31`, `phase5.remediation.db.test.ts` |
| **E2E-11** | X va Z hisobotlarining RBAC va smena bo‘yicha ishlashi | Opened `X-Hisobot` mid-shift, closed shift for `Z-Hisobot`, opened `/pos/settings` `Smenalar tarixi` | Shift totals exclude pre-close ambiguity; `Z-Report` restricted to closed shifts; unauthorized user gets `403` | Browser `/pos` & `/pos/settings` accurately reported `SHF-000001` X & Z metrics (`expectedCash: 131,000`, `discrepancy: 0`); `ADV-36` & `ADV-37` verified `403` without `pos:x_report` and `422` on open Z-report | **PASS** *(UI Shift Reports + API RBAC)* | Browser `/pos`, `/pos/settings` + `ADV-36`/`ADV-37` |
| **E2E-12** | Filial va kassir ma'lumotlari izolyatsiyasi | Tested branch & cashier scoping | Branch 1 cashier blocked on Branch 2 (`403`); Cashier 2 blocked on Cashier 1 open shift (`403`) | Browser multi-user test **BLOCKED** (`/employees` read-only + `page.evaluate` unsupported). Backend `ADV-26`..`ADV-29` & `phase5.remediation.db.test.ts` **PASS** (`403` cross-branch, `403` cross-cashier, `0` cross-tenant leak) | **PARTIAL** *(Browser Multi-User BLOCKED; API/DB PASS)* | `ADV-26`..`ADV-29`, `phase5.remediation.db.test.ts` |
| **E2E-13** | POS va moliyaviy ledger balansining mosligi | Opened `/finance` after split sale, cash-in/out, and partial return | Finance account balance equals exact sum of `POSTED` ledger entries & dashboard cash summary | Browser `/finance` showed `"Main Cash Register"` balance **`35,000 UZS`** with 5 `POSTED` entries (`+6,000`, `+4,000` Payme fallback, `+50,000`, `-20,000`, `-5,000`), matching Dashboard `Naqd pul qoldig‘i: 35,000 UZS` *(Note: new org seeds Cash account only; Bank/Card created manually in Finance -> `0 UZS`)* | **PASS** | Browser `/finance` + `/` |
| **E2E-14** | `PARTIALLY_RETURNED` sotuvlar analitikada to‘g‘ri hisoblanishi | Opened `/` Dashboard (`GET /api/v1/analytics/dashboard`) after partial return on `CHK-000001` | Net revenue = `5,000 UZS` (`10,000 - 5,000`), POS count = `1`, COGS = `6,000 UZS` (`2*6k - 1*6k`), Stock = `294,000 UZS` (`49*6k`) | Browser `/` displayed `Umumiy tushum: 5,000 UZS` (`Kassa (POS): 1`), `COGS: 6,000 UZS`, `Ombor qiymati: 294,000 UZS` (`200 OK`) | **PASS** | Browser `/` + `ADV-43` |
| **E2E-15** | O‘zbekcha va ruscha tillar POS sahifalarida ishlashi | Toggled `O'zb` <-> `Рус` across `/pos/settings` (all 3 tabs: `Kassalar`, `Smenalar tarixi`, `Qaytarish`), `/pos`, `/` | All labels, warnings, tabs, modals, receipts translate cleanly without raw keys or missing strings | Verified clean bilingual rendering across all 3 `/pos/settings` tabs, `/pos` Non-Fiscal & Manual Gateway warnings, and `/`; `@ombor/shared` `i18n.test.ts` `2/2` passed | **PASS** | Browser UI (`final_step_86.png`) + `i18n.test.ts` |

---

## 4. Runtime Integrity Observations (Console, HTTP, Ledger)

- **Browser Console Errors:** `0` console errors across the entire UI verification session.
- **Unexpected HTTP `>=400` Responses:** `0` unexpected 4xx/5xx responses in UI workflows.
- **Ledger & Stock Consistency Check (`Post-Rem E2E Org`):**
  - Stock: `+50` (GRN) `-2` (`CHK-000001`) `+1` (`PRET-000001` `RESTOCK`) = **`49` units** (`49 * 6,000 = 294,000 UZS`).
  - Cash Register Financial Ledger: `+6,000` (cash sale) `+4,000` (Payme fallback) `+50,000` (cash-in) `-20,000` (cash-out) `-5,000` (cash return) = **`35,000 UZS`** (exact match across `/finance`, Dashboard, and `Z-Report` physical drawer `100,000 + 6,000 + 50,000 - 20,000 - 5,000 = 131,000 UZS`).
  - Analytics Net Revenue: `10,000 - 5,000 = 5,000 UZS` (`PARTIALLY_RETURNED` sale counted accurately).

---

## 5. Remaining Gaps & Recommended Follow-Up Actions

1. **Manual / Playwright Offline Browser Verification (to clear `E2E-09` & `E2E-10`):**
   - Open Chrome DevTools -> **Network -> Offline** on `/pos`, complete a cash sale (`CHK` queued in IndexedDB `ombor_pos_v1`), switch back to **Online**, verify automatic sync + idempotent server commit, and repeat against a closed shift (`422` / active-shift guard).
2. **Minor UI Enhancements Observed (Non-Blocking for API Security, Recommended UX):**
   - Add an optional `minSalePrice` input field in [ProductsPage.tsx](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/src/pages/ProductsPage.tsx) & [ProductDetailPage.tsx](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/src/pages/ProductDetailPage.tsx) (`Narxlar` tab) so managers can configure minimum price bounds via UI (currently API-supported, UI defaults to `"0"`).
   - Add an interactive Employee / Role assignment modal on the `/employees` page so multi-cashier RBAC and branch assignment can be managed from the UI without SQL/API scripting.
   - Optionally seed a default `CARD` / `BANK` `FinancialAccount` alongside `"Main Cash Register"` during `/auth/register` onboarding so card/Payme/Click/Uzum fallback sales do not mingle into Cash before a user configures Finance accounts.
3. **External Integrations Status (Preserved Transparently):**
   - Payme, Click, Uzum live payment gateway webhooks/SDKs and Uzbekistan OFD/Soliquz online fiscalization remain **`NOT_CONFIGURED`** (clearly disclosed in the POS UI as manual capture / non-fiscal receipt).

---

## 6. Phase 6 Preparation Report — CRM & Customer Relationship Management

*(Prepared for execution once Phase 5 offline browser sign-off is approved by the user.)*

### 6.1 Existing Foundation Already Present in Codebase
- **Prisma Schema ([apps/api/prisma/schema.prisma](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/prisma/schema.prisma#L1094-L1182)):**
  - `Customer`: `type` (`INDIVIDUAL`/`COMPANY`), `name`, `legalName`, `phone`, `email`, `inn`, `address`, `groupName`, `priceListId`, `creditLimit`, `paymentTerms`, `responsibleEmployeeId`, `tags`, `loyaltyPoints`, `totalSpent`, `ordersCount`, `debtBalance`, `isArchived`, indexed on `(organizationId, phone)` and `(organizationId, email)`. Linked to `Quotation`, `CustomerOrder`, `Shipment`, `SalesInvoice`, `CustomerPayment`, `CustomerReturn`, and `PosSale`.
  - `Lead`: `name`, `phone`, `email`, `source`, `status` (`NEW`, `CONTACTED`, `QUALIFIED`, `LOST`, `CONVERTED`), `assignedToId`, `notes`.
  - `Opportunity`: `title`, `customerId`, `stage` (`QUALIFICATION`, etc.), `expectedValue` (`Decimal(19,4)`), `probability`, `assignedToId`, `closeDate`.
  - `Task`: `title`, `description`, `status` (`TODO`, `IN_PROGRESS`, `DONE`), `priority`, `dueDate`, `assignedToId`, `referenceType`, `referenceId`.
- **Backend Routes ([apps/api/src/modules/crm/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/crm/routes.ts)):**
  - Basic `GET`/`POST` endpoints exist for `/crm/leads`, `/crm/opportunities`, and `/tasks` guarded by `PERMISSIONS.CRM_READ` / `PERMISSIONS.CRM_WRITE`.
- **Frontend ([apps/web/src/pages/CustomersDetailPage.tsx](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/src/pages/CustomersDetailPage.tsx)):**
  - Customer list search, creation modal (`name`, `phone`, `type`, `inn`), and basic detail view.

### 6.2 Recommended Phase 6 Scope & Hardening Goals
1. **Customer 360° & Duplicate Detection:** Phone/INN normalization & deduplication checks on create/merge; Customer 360° timeline aggregating `CustomerOrder`, `SalesInvoice`, `PosSale`, `CustomerPayment`, `CustomerReturn`, and CRM interactions.
2. **Leads & Pipeline Management:** Lead status transitions (`NEW -> CONTACTED -> QUALIFIED -> CONVERTED`), 1-click **Lead -> Customer + Opportunity** conversion inside a single transaction, and interactive Kanban/stage transitions for `/crm/opportunities` (`QUALIFICATION -> PROPOSAL -> NEGOTIATION -> WON/LOST`).
3. **Tasks, Call/Interaction Logs & Ownership:** Add `InteractionLog` (calls, Telegram, meetings, notes), status updates (`PATCH`/`DELETE`) for `Task` and `Opportunity`, due-date overdue filters, and RBAC/branch assignment rules.
4. **Customer Segmentation, RFM & Loyalty Integration:** Server-calculated RFM metrics (Recency, Frequency, Monetary from real `PosSale` + `SalesInvoice` net of returns), customer groups/tags, and transactional `loyaltyPoints` earn/burn synchronization with POS & Sales *(note: apply Phase 5 locking & `strictDecimal` patterns to prevent concurrent loyalty double-spend)*.
5. **Bilingual `uz`/`ru` UI & Verification:** Full `uz`/`ru` navigation and pages (`Mijozlar va CRM`, `Lidlar`, `Sotuv voronkasi`, `Vazifalar`) plus Vitest PostgreSQL integration & adversarial concurrency tests (loyalty race, cross-tenant lead/customer isolation, RBAC).

---

## 7. `PHASE-5-FINAL-CLOSURE-001` — Manual Chrome Offline E2E & PostgreSQL Ledger Re-Audit

**Audit Timestamp:** `2026-11-27 11:56:46 UTC` (`16:56:46 +05:00`)  
**Checked Targets:** Live API process (`pid 51572`, `task-920.log` on `http://127.0.0.1:4000`), PostgreSQL 16 (`ombor_erp`)

| Check | Requirement | Observed Database & API Log Evidence | Status |
|---|---|---|---|
| **FC-01** | Offline sale persisted in local Chrome IndexedDB queue (`ombor_pos_v1`) | Browser local IndexedDB inside the user's Chrome profile is inaccessible from the backend/workspace; active organization `sfm` (`d9113f87-2caa-4e49-9a27-b7732c216a33`) has `0` `PosRegister`, `0` `PosShift`, `0` `PosSale`, and `0` `PosOfflineQueue` rows. Zero browser-originated `isOffline = t` sales exist in `ombor_erp`. | **BLOCKED** *(Not yet executed / synced from user's Chrome)* |
| **FC-02** | Single idempotent sync upon network restore (`POST /api/v1/pos/offline/sync`) | API server logs (`task-920.log`, `pid 51572`, latest entries `1795780284..1795780447`) show only read-only `GET` requests (`/auth/me`, `/suppliers`, `/warehouses`, `/products`, `/finance/accounts`, `/purchase-orders`, `/analytics/dashboard`, `/categories`, `/price-lists`) and **zero `POST /api/v1/pos/offline/sync` requests** from Chrome. All 13 rows in `PosOfflineQueue` (`deviceId = NULL`) belong to automated Vitest runs (`Phase5 POS Org ...`, `Rem Org ...`). *(Backend single-sync idempotency itself is PASS in Vitest `ADV-05/06/07`.)* | **BLOCKED** *(Manual Chrome sync event not yet observed; Backend IDEMPOTENCY PASS)* |
| **FC-03** | Rejection of offline sale targeting a `CLOSED` shift | No browser `POST /api/v1/pos/offline/sync` against a `CLOSED` shift was received from Chrome (`Post-Rem E2E Org` `SHF-000001` has `1` online sale `CHK-000001`; `sfm` has `0` shifts). *(Backend closed-shift guard `SYNC_FAILED: "Original shift is closed and no open shift is active on this register"` is verified in PostgreSQL via Vitest `Rem Org mwyx6y3m` row `8cebfe0e-...` & `ADV-31`.)* | **BLOCKED** *(Manual Chrome closed-shift test not yet executed; Backend GUARD PASS)* |
| **FC-04** | Full PostgreSQL re-reconciliation (`FinancialAccount`, `FinancialTransaction`, `StockMovement`, `StockBalance`, `PosSale`, `PosShift`) | **`Post-Rem E2E Org` (`ea558c44-...`) verified exact:** `PosSale CHK-000001` (`totalAmount: 10000.0000`, `returnedAmount: 5000.0000`, `status: PARTIALLY_RETURNED`), `PosReturn PRET-000001` (`5000.0000 CASH`), `PosShift SHF-000001` (`CLOSED`, `openingCash: 100000`, `cashSales: 6000`, `cashIns: 50000`, `cashOuts: 20000`, `expectedCash = closingCash = 131000.0000`), `StockMovement` sum (`+50 -2 +1 = 49.0000`) === `StockBalance.onHand` (`49.0000`), `POSTED FinancialTransaction` sum (`+6000 +4000 +50000 -20000 -5000 = 35000.0000`) === `Main Cash Register.balance` (`35000.0000`). Stock sums for `Rem Org mwyx6y3m` (`177.0000`) and `Ombor Demo Distribution LLC` (`1.0000`) also match `StockBalance.onHand`. Global `FinancialAccount` check shows `0` mismatches across all POS organizations *(only 14 legacy Phase 1 `Alpha Corp ...` test orgs show `-5000.2500` from `integration.db.test.ts`)*. | **PASS** |

### Final Phase 5 Closure Decision (`PHASE-5-FINAL-CLOSURE-001`)
- **Phase 5 Status:** **NOT `COMPLETE` (Remains Open / Pending Manual Chrome Offline E2E Sync Evidence)**
- **Reason:** Strict Closure Rule 6 prohibits marking Phase 5 as `COMPLETE` if any mandatory check is `BLOCKED` or `FAIL`. Because manual Chrome Offline E2E steps (`FC-01`, `FC-02`, `FC-03`) have not yet executed a live offline queue + online sync against `http://localhost:4000` (active org `sfm` still has `0` registers, shifts, sales, and offline queue records), Phase 5 cannot be closed as `COMPLETE` yet.
- **How to Complete FC-01..FC-03 in Chrome (`http://localhost:5173/pos`):**
  1. Ensure your logged-in org (`sfm` or test org) has at least 1 Warehouse, 1 Product with stock, 1 Cash Account, and 1 POS Register created under `/pos/settings`, then open a shift on `/pos`.
  2. Open Chrome DevTools (`F12`) -> **Network** -> set throttling to **Offline** -> complete a sale in `/pos` -> check DevTools **Application -> IndexedDB -> `ombor_pos_v1` -> `offline_sales`** to verify local queuing (`PENDING_SYNC`).
  3. Switch DevTools back to **No throttling (Online)** -> wait/click sync once -> verify single `POST /api/v1/pos/offline/sync` (`200`), 1 new `PosSale` (`isOffline = t`), and `PosOfflineQueue` `SYNCED` row in PostgreSQL.
  4. Re-run step 2 offline, then in another tab (or after going online) close the shift before syncing (or send an offline batch targeting the closed shift) -> verify rejection (`SYNC_FAILED` / closed-shift guard) without mutating the closed shift's `Z-Report`.
- **Phase 6 Implementation Plan:** Ready for review in [docs/PHASE_6_PLAN.md](file:///C:/Users/Firdavs/Desktop/Ombor.uz/docs/PHASE_6_PLAN.md).
