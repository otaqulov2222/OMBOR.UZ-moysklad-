# PHASE 5 PLAYWRIGHT OFFLINE E2E FINAL REPORT — POS, Cash Management & Offline-First

**Sana:** 2026-12-01  
**Loyiha:** `C:\Users\Firdavs\Desktop\Ombor.uz`  
**Phase 5 Yakuniy Holati:** **COMPLETE (`PASS`)**  
**Phase 6 Holati:** Boshlanmadi ([PHASE_6_PLAN.md](file:///C:/Users/Firdavs/Desktop/Ombor.uz/docs/PHASE_6_PLAN.md) saqlangan)

---

## 1. Playwright Sozlash va Haqiqiy Chrome Muhiti

Oldingi `webview_browser` va Chrome DevTools MCP muhitlaridagi `setOffline` / `evaluate` cheklovlari `@playwright/test@1.65.1` yordamida bartaraf etildi:

- **O‘rnatilgan paket:** `@ombor/web` devDependency — `@playwright/test: ^1.58.2` (`playwright --version`: `1.65.1`)
- **Konfiguratsiya:** [playwright.config.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/playwright.config.ts) (`baseURL: http://localhost:5173`, `channel: 'chrome'`, `headless: true`, `testDir: ./e2e`)
- **Ishlatilgan brauzer:** Haqiqiy Google Chrome (`158.0.8127.37`, `C:\Program Files\Google\Chrome\Application\chrome.exe`)
- **Jonli lokal serverlar:** `http://localhost:5173` (Vite) va `http://127.0.0.1:4000` (Fastify API + PostgreSQL `ombor_erp`)
- **E2E Test fayli:** [phase5-offline.spec.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/e2e/phase5-offline.spec.ts)
- **Mashina dalili:** [fc-evidence.json](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/e2e/artifacts/fc-evidence.json)

---

## 2. Playwright Orqali Aniqlangan va Tuzatilgan Real Offline Kamchiliklar

Haqiqiy `browserContext.setOffline(true)` ishga tushirilganda 3 ta real frontend muammo aniqlandi va [PosPage.tsx](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/src/pages/PosPage.tsx) da tuzatildi:

1. **Offline rejimda mahsulot katalogi bo‘shab qolishi:** `pos-products` query onlayn yuklanganda `cachePosProducts(items)` await qilinmagan va `cachedProducts` React holati yangilanmagan edi; natijada shu sessiyaning o‘zida internet uzilganda `"Ma'lumot topilmadi"` chiqib qolar edi. Tuzatish: `await cachePosProducts(items); setCachedProducts(items);` hamda `onOffline` hodisasida `refreshOfflineState()` chaqiruvi qo‘shildi.
2. **Offline chekout (`checkoutMutation`) muzlab qolishi:** TanStack Query sukut bo‘yicha `networkMode: 'online'` bilan ishlagani sababli `navigator.onLine === false` paytida mutatsiya pauzaga tushib, `"Qayta ishlanmoqda..."` holatida qotib qolar edi. Tuzatish: `checkoutMutation` ga `networkMode: 'always'` qo‘shildi.
3. **Auto-sync xatolari UI bannerida ko‘rinmasligi:** `onOnline` listener faqat `res.syncedCount > 0` bo‘lgandagina `syncMessage` o‘rnatar, `res.failedCount > 0` (masalan, yopilgan smena rad etishi) holatida banner ko‘rsatmas edi. Tuzatish: `res.syncedCount > 0 || res.failedCount > 0` holati uchun reaktiv `dictMessage` banneri va `['pos-registers']` invalidatsiyasi qo‘shildi.

---

## 3. E2E Sinov Dalillari (`FC-01`, `FC-02`, `FC-03`)

Barcha test izolyatsiyalangan lokal test tashkilotida bajarildi (boshqa tashkilotlarga tegilmagan):
- **Organization (`Playwright FC Org mx4ahgxy`):** `f4baf9e2-9ccc-4bda-a375-7ba3b3bb3d41`
- **Warehouse:** `93ffcf16-71fb-4091-a201-ed6041ca6353`
- **Product (`PW Cola` / `PW-COLA-mx4ahgxy`, `10,000 UZS`, boshlang‘ich `onHand: 20.0000`):** `96a0f583-fe22-46dc-b889-8e83d2be5945`
- **Register (`Kassa #1` / `POS-01`):** `3a37395c-dd3d-4fa8-a382-e685d79f1ba6`
- **Shift (`SHF-000001`, opening `50,000 UZS`):** `db886bd5-eb3a-451f-a7da-a58e2d1c0d3b`
- **Browser `deviceId` (`localStorage.ombor_pos_device_id`):** `849f23f3-3304-41fe-a6a0-b1a409c273d7`

### FC-01 — Offline Sale (`setOffline(true)`)
- **UI:** `"Oflayn rejim"` indikatori, `PW Cola` savatga qo‘shildi, checkout yakunlangach offline chek `"Chek raqami: OFF-419B70"` ko‘rsatildi va `"Hozir sinxronlash (1)"` tugmasi chiqdi.
- **IndexedDB (`ombor_pos_v1` -> `offline_sales`):**
  - `idempotencyKey`: `419b7087-27e0-44a3-9633-e0e7e07da06b`
  - `status`: `PENDING_SYNC`
  - `payload.isOffline`: `true`, `payload.deviceId`: `849f23f3-3304-41fe-a6a0-b1a409c273d7`
  - `localTotal`: `"10000.00"`, `itemNames`: `["PW Cola x1"]`
- **PostgreSQL (oflayn paytda):** `PosSale` = `0`, `PosOfflineQueue` = `0`.
- **Screenshot:** [fc01-offline-queued.png](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/e2e/artifacts/fc01-offline-queued.png)

### FC-02 — Online Sync & Duplicate Replay Idempotency (`setOffline(false)`)
- **Tarmoq so‘rovi:** Tarmoq tiklanishi bilan brauzer avtomatik ravishda **1 marta** (`syncCalls: 1`) `POST /api/v1/pos/offline/sync` so‘rovini yubordi.
- **Response (`HTTP 200`):** `syncedCount: 1`, `failedCount: 0`, `results[0]`: `status: "SYNCED"`, `saleId: "f1546a23-2615-4204-a6e6-d8c7f1f6482d"`, `receiptNumber: "CHK-000001"`.
- **IndexedDB:** `offline_sales` muvaffaqiyatli tozalandi (`0` ta yozuv).
- **Duplicate Replay Idempotency:** Xuddi shu payload qayta `POST /api/v1/pos/offline/sync` ga yuborilganda `HTTP 200`, `status: "SYNCED"`, aynan o‘sha `saleId` (`f1546a23-2615-4204-a6e6-d8c7f1f6482d`) va `CHK-000001` qaytarildi (dublikat savdo/ledger yaratilmadi).
- **UI:** `"Onlayn"` va `"Sinxronlash muvaffaqiyatli: 1"` banneri ko‘rsatildi.
- **Screenshot:** [fc02-online-synced.png](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/e2e/artifacts/fc02-online-synced.png)

### FC-03 — Closed Shift Protection & UZ/RU Reactive Localization
- **Ssenariy:** Oflayn rejimda 2-savdo yaratildi (`idempotencyKey`: `c897227b-bf76-44d8-b4f6-5ac2ec013da7`, IndexedDB `PENDING_SYNC`), so‘ng serverda `SHF-000001` smena `60,000 UZS` bilan yopildi (`status: CLOSED`), keyin `setOffline(false)` qilindi.
- **Sync Response (`HTTP 200`):** `syncedCount: 0`, `failedCount: 1`, `results[0]`: `status: "FAILED"`, `error: "Original shift is closed and no open shift is active on this register"`.
- **IndexedDB saqlanishi:** Navbatdagi yozuv o‘chirilmadi, `status: "SYNC_FAILED"` va `lastError` bilan xavfsiz saqlandi.
- **O‘zbekcha UI:** `"Smena yopilgan — Kassa #1"`, `"Sinxronlash muvaffaqiyatli: 0, Sinxronlash xatosi: 1"`, `"Hozir sinxronlash (1)"`. Screenshot: [fc03-closed-shift-uz.png](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/e2e/artifacts/fc03-closed-shift-uz.png)
- **Ruscha UI (`Рус`):** Sahifa va ochiq xabarlar bir zumda rus tiliga o‘tdi (`"Смена закрыта — Касса #1"`, `"Синхронизация успешна: 0, Ошибка синхронизации: 1"`, `"Синхронизировать (1)"`, `"Онлайн"`). Screenshot: [fc03-closed-shift-ru.png](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/e2e/artifacts/fc03-closed-shift-ru.png)
- **Console xatolari:** `unexpectedErrors: []` (faqat ataylab `setOffline(true)` qilingan lahzadagi kutilgan `ERR_INTERNET_DISCONNECTED` xatosi: `1` dona).

---

## 4. PostgreSQL Reconciliation (Test Tashkiloti va Butun Baza)

### Playwright Test Tashkiloti (`Playwright FC Org mx4ahgxy`)
- **`PosSale`:** `1` ta yozuv (`CHK-000001`, `isOffline: true`, `deviceId: 849f23f3-3304-41fe-a6a0-b1a409c273d7`, `totalAmount: 10000.0000`, `status: COMPLETED`)
- **`PosOfflineQueue`:** `2` ta yozuv — `419b7087-...` (`SYNCED`), `c897227b-...` (`SYNC_FAILED`, `Original shift is closed...`)
- **`PosShift` (`SHF-000001`):** `status: CLOSED`, `openingCash: 50000.0000`, `cashSales: 10000.0000`, `totalSales: 10000.0000`, `expectedCash: 60000.0000`, `closingCash: 60000.0000`
- **`StockBalance` vs `StockMovement`:** `onHand = 19.0000`, `SUM(quantityDelta) = 19.0000` (boshlang‘ich `20` dan `1` dona ayirildi)
- **`FinancialAccount` vs `FinancialTransaction`:** `balance = 10000.0000`, `active_net_sum = 10000.0000`

### Butun `ombor_erp` Ma’lumotlar Bazasi Kesimida
Oxirgi `npm.cmd run test` + `npm.cmd run test:e2e` dan keyingi read-only PostgreSQL tekshiruvi:
- **Global Financial Ledger (`FinancialAccount` vs `FinancialTransaction`):** **0 ta tafovut (`0 rows`)** (shu jumladan `Alpha Corp` reversal juftliklari `balance = 0.0000`).
- **Global Stock Ledger (`StockBalance` vs `StockMovement`):** **0 ta tafovut (`0 rows`)**.
- **Uniqueness & Shift Guards:** `PosSale_dups = 0`, `PosOfflineQueue_dups = 0`, `Multi_open_shifts_per_register = 0`.

---

## 5. Yakuniy Build, Unit/Integratsiya va Playwright E2E Natijalari

Barcha oxirgi o‘zgarishlardan so‘ng ketma-ket bajarilgan tekshiruv (`exit code 0`):

1. **Workspace Build (`npm.cmd run build`):**
   - `@ombor/shared` (`tsc`) — **PASS**
   - `@ombor/api` (`tsc`) — **PASS**
   - `@ombor/web` (`tsc -b && vite build`, `1667 modules transformed`, `7.50s`) — **PASS**
2. **Unit & Backend Integratsiya Testlari (`npm.cmd run test`):**
   - `@ombor/shared` (`vitest run`): **`2/2` fayl, `10/10` test PASS** (`decimal.test.ts` `4`, `i18n.test.ts` `6`)
   - `@ombor/api` (`vitest run`): **`8/8` fayl, `26/26` test PASS** (`api.test.ts` `4`, `integration.db.test.ts` `4`, `phase2.db.test.ts` `5`, `phase3.db.test.ts` `3`, `phase4.db.test.ts` `2`, `phase5.db.test.ts` `2`, `inventoryCount.db.test.ts` `2`, `phase5.remediation.db.test.ts` `4`)
3. **Playwright Chrome Offline E2E (`npm.cmd run test:e2e`):**
   - [phase5-offline.spec.ts](file:///C:/Users/Firdavs/Desktop/Ombor.uz/apps/web/e2e/phase5-offline.spec.ts): **`1/1` PASS (`9.6s`, jami `11.1s`)**
