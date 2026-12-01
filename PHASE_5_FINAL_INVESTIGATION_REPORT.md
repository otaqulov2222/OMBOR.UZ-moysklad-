# PHASE-5-FINAL-INVESTIGATION-002 — Investigation, Fix & Chrome Offline E2E Runbook

**Date:** 2026-11-27  
**Workspace:** `c:\Users\Firdavs\Desktop\Ombor.uz`  
**Related Reports:**
- [PHASE_5_AUDIT_REPORT.md](file:///C:/Users/Firdavs/Desktop/Ombor.uz/PHASE_5_AUDIT_REPORT.md) (preserved untouched)
- [docs/PHASE_5_REMEDIATION_REPORT.md](file:///C:/Users/Firdavs/Desktop/Ombor.uz/docs/PHASE_5_REMEDIATION_REPORT.md)
- [PHASE_5_POST_REMEDIATION_E2E_REPORT.md](file:///C:/Users/Firdavs/Desktop/Ombor.uz/PHASE_5_POST_REMEDIATION_E2E_REPORT.md)
- [docs/PHASE_6_PLAN.md](file:///C:/Users/Firdavs/Desktop/Ombor.uz/docs/PHASE_6_PLAN.md) (preserved, coding NOT started)

---

## A. Alpha Corp Ledger Discrepancy (`-5000.2500 UZS`) — Root Cause & Fix

### A.1 Inspected Database Records (`ombor_erp`, no manual edits or deletions)
Inspected `Alpha Corp mwyx6y3n` (from [integration.db.test.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/__tests__/integration.db.test.ts#L205-L254)):
- **Organization ID:** `14be801b-9c68-4b51-b707-436730671c97`
- **Account (`Main Cash Register`, `CASH`):** `6c0d8168-036e-4ea8-bd6b-38c222ff1b55`, **`balance = 0.0000`**
- **`FinancialTransaction` rows:**
  1. `de905cf8-bdbe-4b56-a494-988628530e26`: `type = 'INCOME'`, `amount = '5000.2500'`, **`status = 'REVERSED'`**, `description = 'Initial deposit'`, `createdAt = 2026-11-27 11:50:49.532`
  2. `6d2ce922-6a3c-44c8-9790-b4d2a703ecfa`: `type = 'EXPENSE'`, `amount = '5000.2500'`, **`status = 'POSTED'`**, `referenceType = 'REVERSAL'`, `referenceId = 'de905cf8-bdbe-4b56-a494-988628530e26'`, `createdAt = 2026-11-27 11:50:49.554`

### A.2 How `FinancialAccount.balance` Formed & Proof of Root Cause
1. `POST /api/v1/finance/transactions` created Row 1 (`INCOME 5000.2500`, `status = 'POSTED'`) and incremented `FinancialAccount.balance` from `0.0000` to `5000.2500`.
2. `POST /api/v1/finance/transactions/:id/reverse` ([finance/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/finance/routes.ts)) decremented `FinancialAccount.balance` back to **`0.0000`**, inserted offsetting Row 2 (`EXPENSE 5000.2500`, `referenceType = 'REVERSAL'`, `status = 'POSTED'`), and updated Row 1's status to **`REVERSED`**.
3. **Why `-5000.2500` appeared in SQL reconciliation:**
   - The balance (`0.0000`) is **accurate** and matches the algebraic sum across all rows (`+5000.2500 - 5000.2500 = 0.0000`).
   - Filtering only by `WHERE status = 'POSTED'` excluded Row 1 (`status = 'REVERSED'`) while still summing Row 2 (`status = 'POSTED'`, `referenceType = 'REVERSAL'`), producing a `-5000.2500` false offset in SQL checks.
4. **Real Business Logic Defect Uncovered:**
   - **Analytics Dashboard (`totalExpenses` / `totalIncome` / `netProfit`)**: [analytics/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/analytics/routes.ts#L59-L74) aggregated `FinancialTransaction` using `where: { organizationId: orgId, type: 'INCOME' | 'EXPENSE', status: 'POSTED' }` **without excluding `referenceType = 'REVERSAL'`**. Consequently, reversing a `5000.25` `INCOME` (exact `Alpha Corp` scenario) caused `GET /api/v1/analytics/dashboard` to report `totalExpenses: "5000.25"` and `netProfit: "-5000.25"` instead of `"0.00"`.
   - **Finance Route Concurrency & Guard Gaps**: [finance/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/finance/routes.ts) lacked PostgreSQL `FOR UPDATE` locks and atomic `{ increment }`/`{ decrement }` updates across `/finance/transactions`, `/finance/transactions/:id/reverse`, and `/finance/transfers`, and did not reject reversing a reversal row (`referenceType === 'REVERSAL'`).

### A.3 Implemented Fixes & Regression Verification
- **[analytics/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/analytics/routes.ts#L59-L74):** Added `OR: [{ referenceType: null }, { referenceType: { not: 'REVERSAL' } }]` to both `financialIncomeAgg` and `financialExpenseAgg` so reversed transactions + their reversal counter-entries net strictly to `0.00`.
- **[finance/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/finance/routes.ts#L74-L240):**
  - Added `SELECT ... FOR UPDATE` row locking and positive finite amount validation (`amt.lte(0)` -> `422 INVALID_AMOUNT`) with atomic `{ increment }`/`{ decrement }` on `/finance/transactions`, `/finance/transactions/:id/reverse`, and `/finance/transfers` (sorted account IDs on transfer).
  - Blocked double-reversing or reversing a reversal (`referenceType === 'REVERSAL'` -> `422 CANNOT_REVERSE_REVERSAL`).
- **[integration.db.test.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/__tests__/integration.db.test.ts#L239-L280):** Added regression assertions verifying concurrent duplicate reversals (`[200, 422]`), `422` on reversing a reversal, `balance === '0'`, and `GET /api/v1/analytics/dashboard` returning `totalIncome === '0.00'`, `totalExpenses === '0.00'`, `cashBalance === '0.00'`.
- **Verification (`npm.cmd run build` + `npm.cmd run test`):**
  - `@ombor/shared`, `@ombor/api`, `@ombor/web` build: **PASS** (exit `0`, 1,664 Vite modules).
  - `@ombor/shared`: **6/6 passed** (`decimal.test.ts` 4/4, `i18n.test.ts` 2/2).
  - `@ombor/api`: **24/24 passed** across all 7 test files including updated `integration.db.test.ts`.
- *Note:* Existing `ombor_erp` historical test records (`Alpha Corp ...`) were **not** modified or deleted. Reconciling `ombor_erp` `FinancialAccount.balance` against `(ALL rows sum)` or `(POSTED excluding REVERSAL + REVERSED pairs)` yields **0 discrepancies across the entire database**.

---

## B. Chrome Offline E2E — Step-by-Step Test Guide (`FC-01` .. `FC-03`)

**Current Execution Status:** **NOT EXECUTED YET IN CHROME (`BLOCKED / PENDING USER RUN`)** — Never marked `PASS` prior to live browser + PostgreSQL proof.

### B.0 Observed Live Organization State (`sfm`)
Currently in `ombor_erp` for active org **`sfm`**:
- `Organization ID`: `d9113f87-2caa-4e49-9a27-b7732c216a33`
- `Warehouse` (`Main Warehouse`): `b055f4ca-6750-401a-bfb5-6db675be5bc2` (`count = 1`)
- `FinancialAccount` (`Main Cash Register`, `CASH`): `89973ec5-350d-424c-b214-f7299161db4b` (`count = 1`)
- `Product`: **`0`** (Create at least 1 product in `/products` and receive stock >= 5 units in `/inventory` before running `FC-01`)
- `PosRegister`: **`0`** (Create `Kassa #1` linked to `Main Warehouse` & `Main Cash Register` in `/pos/settings` before running `FC-01`)

*(Alternatively, register a clean isolated org or run in `sfm` after adding 1 product, stock receipt, and `Kassa #1`.)*

---

### B.1 Execution Runbook (`http://localhost:5173/pos`)

#### Test `FC-01`: Offline Sale Saved in Local IndexedDB Queue (`ombor_pos_v1`)
1. Open `http://localhost:5173/pos`, ensure Register (`Kassa #1`) is selected and open a Shift (`openingCash = 100000`). Confirm product catalog loaded so IndexedDB `products_cache` is populated.
2. Open Chrome DevTools (`F12`) -> **Network** tab -> enable **Offline** throttling. Verify the POS UI shows the **Offline** indicator.
3. Add 1 product to cart -> Checkout (`CASH`, exact amount) -> complete sale (`F9` or Pay modal).
4. In Chrome DevTools -> **Application -> IndexedDB -> `ombor_pos_v1` -> `offline_sales`**, inspect the saved record and record:
   - `localStorage['ombor_pos_device_id']` -> **Device ID**
   - Queue key (`idempotencyKey`) -> **Idempotency key**
   - `payload.registerId` -> **Register ID**
   - `payload.shiftId` -> **Shift ID**
   - `status` -> expected `PENDING_SYNC`
   - Offline receipt modal -> temporary **Offline sale ID** / receipt preview

#### Test `FC-02`: Single Idempotent Sync on Network Restore
1. While on **Network** tab (`Preserve log` checked!), switch throttling from **Offline** back to **No throttling**.
2. Wait ~2–3 seconds (or click the **Sync** button if needed).
3. Inspect DevTools **Network** tab for `POST /api/v1/pos/offline/sync`:
   - Confirm **only 1** sync execution commits the sale (`200 OK`, `syncedCount: 1`, `failedCount: 0`, `results[0].status === "SYNCED"`, note returned `saleId` & `receiptNumber`).
   - Confirm DevTools **Application -> IndexedDB -> `ombor_pos_v1` -> `offline_sales`** removes the synced item cleanly.
4. Run the verification SQL in Section B.2 to capture `PosOfflineQueue` (`SYNCED`, `deviceId`), `PosSale` (`isOffline = true`), `StockMovement` (`ISSUE`), and `FinancialTransaction` (`POSTED`).

#### Test `FC-03`: Offline Sale Targeting a `CLOSED` Shift Must Be Rejected
1. With the shift currently open, switch Chrome DevTools -> **Network** to **Offline** again, complete 1 offline sale (`Offline Sale #2`), and copy its `idempotencyKey` from **Application -> IndexedDB -> `ombor_pos_v1` -> `offline_sales`**.
2. Keep `offline_sales` queued offline -> open a **second Chrome tab** (or temporarily restore network in a tab where auto-sync hasn't drained yet — recommended: copy the queued `payload` or close the shift via another session / `POST /pos/shifts/:id/close` *before* bringing the POS tab online!).
   - *Practical DevTools technique:* Before switching Tab 1 back online, note `shiftId`; in Tab 2 (`Online`), close that shift (`Z-Hisobot` / Close Shift) and ensure **no new shift is open** on that register.
3. Switch Tab 1 back to **No throttling (Online)** and trigger sync:
   - Inspect `POST /api/v1/pos/offline/sync` response in **Network**: confirm **`failedCount: 1`**, `results[0].status === "SYNC_FAILED"`, error `"Original shift is closed and no open shift is active on this register"`.
4. Confirm in PostgreSQL (Section B.2): closed `PosShift` (`grossSales`, `expectedCash`, `closingCash`) is **unchanged**, `PosOfflineQueue` row has `status = 'SYNC_FAILED'`, and no `PosSale` was created for `Offline Sale #2`.

---

### B.2 PostgreSQL Proof Queries & Capture Table Template

Run after completing `FC-01`..`FC-03` (replace `<ORG_ID>` if using another org; for `sfm`, use `d9113f87-2caa-4e49-9a27-b7732c216a33`):

```sql
-- 1. Organization, Register, Shift & Offline Queue Evidence
SELECT q."organizationId", q."registerId", q."deviceId", q."idempotencyKey",
       q.status AS queue_status, q."lastError", q."createdAt", q."syncedAt",
       q.payload->>'shiftId' AS payload_shift_id
FROM "PosOfflineQueue" q
WHERE q."organizationId" = '<ORG_ID>'
ORDER BY q."createdAt" DESC;

-- 2. Synced PosSale (isOffline = true check + duplicate count check)
SELECT id AS sale_id, "receiptNumber", "shiftId", "deviceId", "idempotencyKey",
       "isOffline", status, "totalAmount", "paidAmount", "createdAt"
FROM "PosSale"
WHERE "organizationId" = '<ORG_ID>'
ORDER BY "createdAt" DESC;

-- 3. Closed Shift Immutability Check
SELECT id AS shift_id, "shiftNumber", status, "openingCash", "cashSales",
       "totalSales", "expectedCash", "closingCash", "closedAt"
FROM "PosShift"
WHERE "organizationId" = '<ORG_ID>'
ORDER BY "openedAt" DESC;

-- 4. Stock & Financial Ledger Parity Check
SELECT fa.name, fa.balance,
       COALESCE((SELECT SUM(CASE WHEN ft.type = 'INCOME' THEN ft.amount ELSE -ft.amount END)
                 FROM "FinancialTransaction" ft
                 WHERE ft."accountId" = fa.id
                   AND (ft."referenceType" IS NULL OR ft."referenceType" <> 'REVERSAL')
                   AND ft.status = 'POSTED'), 0) AS non_reversal_posted_sum
FROM "FinancialAccount" fa
WHERE fa."organizationId" = '<ORG_ID>';
```

#### Evidence Capture Table (To Be Filled Upon Live Chrome Execution)

| Field | `FC-01` (Offline Queue) | `FC-02` (Online Single Sync) | `FC-03` (Closed Shift Rejection) |
|---|---|---|---|
| **Status** | `PENDING USER RUN` | `PENDING USER RUN` | `PENDING USER RUN` |
| **Organization ID** | *(to record)* | *(to record)* | *(to record)* |
| **Register ID** | *(to record)* | *(to record)* | *(to record)* |
| **Shift ID** | *(to record)* | *(to record)* | *(to record)* |
| **Device ID** | *(to record)* | *(to record)* | *(to record)* |
| **Offline sale ID / Receipt** | *(IndexedDB record)* | *(Server `saleId` + `CHK-...`)* | *(Rejected — none created)* |
| **Idempotency key** | *(UUID)* | *(same UUID as FC-01)* | *(FC-03 UUID)* |
| **API request / response** | `N/A (Offline)` | `POST /pos/offline/sync -> 200 SYNCED` | `POST /pos/offline/sync -> 200 (failedCount: 1 SYNC_FAILED)` |
| **`PosOfflineQueue` holati** | `Local IndexedDB PENDING_SYNC` | `SYNCED` | `SYNC_FAILED` |
| **`PosSale.isOffline` holati** | *(Not in DB yet)* | `true` (`1` row only) | *(No `PosSale` row; closed Z-report unmutated)* |
| **PostgreSQL dalili** | *(0 rows while offline)* | *(Query #1, #2, #4 output)* | *(Query #1, #3 output)* |

---

## C. Yakuniy Qaror (`PHASE-5-FINAL-INVESTIGATION-002`)

1. **Alpha Corp `-5000.2500 UZS` Tafovuti (A bo‘limi):** **HAL QILINDI & TUZATILDI.**
   - `Alpha Corp` ning `FinancialAccount.balance = 0.0000` aslida to‘g‘ri ekani isbotlandi (`+5000.25 - 5000.25 = 0.0000`).
   - Haqiqiy biznes-mantiq xatosi [analytics/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/analytics/routes.ts#L59-L74) da (`REVERSAL` yozuvlari `totalExpenses` / `totalIncome` ga qo‘shilib ketishi) va [finance/routes.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/api/src/modules/finance/routes.ts#L74-L240) da (`FOR UPDATE` blokirovkasi va qayta reversal cheklovi yo‘qligi) aniqlanib tuzatildi hamda regression test bilan tasdiqlandi (`6/6` shared + `24/24` API DB testlari PASS).
2. **Chrome Offline E2E (`FC-01`, `FC-02`, `FC-03`):** **Hali bajarilmagan (`PENDING USER RUN`)**, shuning uchun PASS deb belgilanmadi.
3. **Phase 5 Holati:** **OPEN / NOT `COMPLETE`** — faqat yuqoridagi Chrome `FC-01`, `FC-02`, `FC-03` natijalari haqiqiy Chrome va PostgreSQL dalillari bilan to‘ldirilgach Phase 5 `COMPLETE` deb yopiladi.
4. **Phase 6:** Kodlash boshlanmadi; [docs/PHASE_6_PLAN.md](file:///C:/Users/Firdavs/Desktop/Ombor.uz/docs/PHASE_6_PLAN.md) saqlandi.
