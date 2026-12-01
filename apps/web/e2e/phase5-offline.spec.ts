import { test, expect, type Page } from '@playwright/test';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const API_BASE = 'http://127.0.0.1:4000/api/v1';
const ARTIFACTS_DIR = path.resolve(process.cwd(), 'e2e/artifacts');

function psqlJson(sql: string): Array<Record<string, unknown>> {
  const wrapped = `SELECT COALESCE(json_agg(t), '[]'::json) FROM (${sql}) t;`;
  const out = execSync('docker exec -i ombor-postgres psql -U ombor -d ombor_erp -t -A', {
    input: wrapped,
    encoding: 'utf8',
  }).trim();
  return JSON.parse(out || '[]');
}

async function readOfflineQueueIdb(page: Page) {
  return page.evaluate(
    () =>
      new Promise<Array<Record<string, unknown>>>((resolve, reject) => {
        const req = indexedDB.open('ombor_pos_v1', 1);
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('offline_sales')) {
            db.close();
            resolve([]);
            return;
          }
          const tx = db.transaction('offline_sales', 'readonly');
          const getReq = tx.objectStore('offline_sales').getAll();
          getReq.onsuccess = () => {
            db.close();
            resolve((getReq.result as Array<Record<string, unknown>>) || []);
          };
          getReq.onerror = () => {
            db.close();
            reject(getReq.error);
          };
        };
      })
  );
}

test.describe('Phase 5 Chrome Offline E2E Final Gate (FC-01, FC-02, FC-03)', () => {
  test('executes FC-01 offline sale, FC-02 single/idempotent sync, FC-03 closed shift guard, and DB reconciliation', async ({
    browser,
    context,
    page,
    request,
  }) => {
    fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });
    const chromeVersion = browser.version();
    const sfx = Date.now().toString(36);
    const email = `pw-fc-${sfx}@ombor.uz`;
    const password = 'Password123!';

    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    // 1. Setup isolated test organization, warehouse stock, product, and open shift
    const regRes = await request.post(`${API_BASE}/auth/register`, {
      data: {
        organizationName: `Playwright FC Org ${sfx}`,
        fullName: 'PW Cashier',
        email,
        password,
        locale: 'uz',
      },
    });
    expect(regRes.status()).toBe(201);
    const regJson = (await regRes.json()).data;
    const token: string = regJson.accessToken;
    const orgId: string = regJson.organization.id;
    const authHeaders = { authorization: `Bearer ${token}` };

    const [whRes, regsRes] = await Promise.all([
      request.get(`${API_BASE}/warehouses`, { headers: authHeaders }),
      request.get(`${API_BASE}/pos/registers`, { headers: authHeaders }),
    ]);
    const warehouseId: string = (await whRes.json()).data[0].id;
    const registerId: string = (await regsRes.json()).data[0].id;

    const prodRes = await request.post(`${API_BASE}/products`, {
      headers: authHeaders,
      data: {
        name: 'PW Cola',
        nameUz: 'PW Cola',
        nameRu: 'PW Кола',
        sku: `PW-COLA-${sfx}`,
        type: 'SIMPLE',
        purchasePrice: 5000,
        salePrice: 10000,
        trackInventory: true,
      },
    });
    expect(prodRes.status()).toBe(201);
    const productId: string = (await prodRes.json()).data.id;

    const rcptRes = await request.post(`${API_BASE}/stock/receipts`, {
      headers: authHeaders,
      data: {
        warehouseId,
        items: [{ productId, quantity: 20, unitCost: 5000 }],
      },
    });
    expect(rcptRes.status()).toBe(201);

    // Log in inside real Chrome page via UI
    await page.goto('/pos');
    await page.getByPlaceholder('owner@company.uz').fill(email);
    await page.locator('input[type="password"]').fill(password);
    await page.locator('form button[type="submit"]').click();
    await page.waitForURL('**/pos');

    // Open shift SHF-000001 from POS UI
    await expect(page.getByText(/Smena yopilgan/)).toBeVisible();
    const openShiftResPromise = page.waitForResponse(
      (r) => r.url().includes('/api/v1/pos/shifts/open') && r.request().method() === 'POST'
    );
    await page.getByRole('button', { name: 'Smenani ochish' }).first().click();
    const openShiftModal = page.locator('form').filter({ hasText: 'Smenani ochish' });
    await openShiftModal.locator('input[type="number"]').fill('50000');
    await openShiftModal.locator('button[type="submit"]').click();
    const openShiftRes = await openShiftResPromise;
    expect(openShiftRes.status()).toBe(201);
    const shiftId: string = (await openShiftRes.json()).data.id;

    await expect(page.getByText(/Smena ochiq: SHF-000001/).first()).toBeVisible();
    await expect(page.getByText('PW Cola').first()).toBeVisible();
    await expect(page.getByText('Onlayn', { exact: true }).first()).toBeVisible();

    // Baseline PostgreSQL snapshot before offline tests
    const preDb = {
      sales: psqlJson(`SELECT COUNT(*)::int AS cnt FROM "PosSale" WHERE "organizationId" = '${orgId}'`)[0].cnt,
      queue: psqlJson(`SELECT COUNT(*)::int AS cnt FROM "PosOfflineQueue" WHERE "organizationId" = '${orgId}'`)[0].cnt,
      stock: psqlJson(`SELECT "onHand"::text AS on_hand FROM "StockBalance" WHERE "organizationId" = '${orgId}'`)[0],
      account: psqlJson(`SELECT balance::text AS balance FROM "FinancialAccount" WHERE "organizationId" = '${orgId}'`)[0],
    };
    expect(preDb.sales).toBe(0);
    expect(preDb.queue).toBe(0);

    // =========================================================================
    // FC-01: OFFLINE SALE -> IndexedDB (ombor_pos_v1 -> offline_sales)
    // =========================================================================
    await context.setOffline(true);
    await expect(page.getByText('Oflayn rejim')).toBeVisible();

    await page.getByRole('button', { name: /PW Cola/ }).click();
    await expect(page.getByRole('button', { name: /Sotuvni yakunlash \(F8\)/ })).toBeEnabled();
    await page.getByRole('button', { name: /Sotuvni yakunlash \(F8\)/ }).click();
    await page.getByRole('button', { name: 'Sotuvni yakunlash', exact: true }).click();

    // Receipt preview shows offline OFF- receipt number
    const offReceiptHeading = page.locator('text=/OFF-[A-F0-9]+/');
    await expect(offReceiptHeading).toBeVisible();
    const fc01OfflineReceiptText = (await offReceiptHeading.textContent()) ?? '';
    await page.getByRole('button', { name: 'Yopish', exact: true }).last().click();

    await expect(page.getByRole('button', { name: /Hozir sinxronlash \(1\)/ })).toBeVisible();

    const deviceId = await page.evaluate(() => localStorage.getItem('ombor_pos_device_id'));
    expect(deviceId).toBeTruthy();

    const fc01Idb = await readOfflineQueueIdb(page);
    expect(fc01Idb.length).toBe(1);
    const rec1 = fc01Idb[0] as {
      idempotencyKey: string;
      status: string;
      localTotal: string;
      payload: {
        registerId: string;
        shiftId: string;
        deviceId: string;
        isOffline: boolean;
        items: Array<{ productId: string; quantity: number }>;
      };
    };
    expect(rec1.status).toBe('PENDING_SYNC');
    expect(rec1.payload.deviceId).toBe(deviceId);
    expect(rec1.payload.registerId).toBe(registerId);
    expect(rec1.payload.shiftId).toBe(shiftId);
    expect(rec1.payload.isOffline).toBe(true);
    expect(Number(rec1.localTotal)).toBe(10000);
    expect(rec1.payload.items[0].productId).toBe(productId);
    expect(rec1.payload.items[0].quantity).toBe(1);

    // PostgreSQL must still have 0 sales and 0 offline queue rows while offline
    expect(
      psqlJson(`SELECT COUNT(*)::int AS cnt FROM "PosSale" WHERE "organizationId" = '${orgId}'`)[0].cnt
    ).toBe(0);

    await page.screenshot({ path: path.join(ARTIFACTS_DIR, 'fc01-offline-queued.png'), fullPage: true });

    // =========================================================================
    // FC-02: ONLINE SYNC -> Single idempotent POST /api/v1/pos/offline/sync
    // =========================================================================
    let fc02SyncCount = 0;
    let fc02RequestPayload: unknown = null;
    page.on('request', (req) => {
      if (req.url().includes('/api/v1/pos/offline/sync') && req.method() === 'POST') {
        fc02SyncCount += 1;
        fc02RequestPayload = req.postDataJSON();
      }
    });

    const fc02SyncPromise = page.waitForResponse(
      (r) => r.url().includes('/api/v1/pos/offline/sync') && r.request().method() === 'POST'
    );
    await context.setOffline(false);
    await expect(page.getByText('Onlayn', { exact: true }).first()).toBeVisible();

    const fc02Res = await fc02SyncPromise;
    expect(fc02Res.status()).toBe(200);
    const fc02Body = (await fc02Res.json()).data as {
      syncedCount: number;
      failedCount: number;
      results: Array<{ idempotencyKey: string; status: string; saleId?: string; receiptNumber?: string }>;
    };
    expect(fc02Body.syncedCount).toBe(1);
    expect(fc02Body.failedCount).toBe(0);
    expect(fc02Body.results[0].status).toBe('SYNCED');
    expect(fc02Body.results[0].idempotencyKey).toBe(rec1.idempotencyKey);

    await expect(page.getByText(/Sinxronlash muvaffaqiyatli: 1/)).toBeVisible();
    await expect(page.getByRole('button', { name: /Hozir sinxronlash/ })).toBeHidden();
    expect(fc02SyncCount).toBe(1);
    const fc02SyncCalls = fc02SyncCount;
    const fc02PayloadSnapshot = fc02RequestPayload;

    // IndexedDB offline_sales must be drained after successful sync
    const fc02IdbAfter = await readOfflineQueueIdb(page);
    expect(fc02IdbAfter.length).toBe(0);

    // Replay exact same queue payload to prove idempotency (no duplicate sale or ledger entry)
    const replayStatusAndBody = await page.evaluate(
      async ({ apiBase, authToken, payload }) => {
        const res = await fetch(`${apiBase}/pos/offline/sync`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify(payload),
        });
        return { status: res.status, json: await res.json() };
      },
      { apiBase: API_BASE, authToken: token, payload: fc02RequestPayload }
    );
    expect(replayStatusAndBody.status).toBe(200);
    expect(replayStatusAndBody.json.data.results[0].status).toBe('SYNCED');
    expect(replayStatusAndBody.json.data.results[0].saleId).toBe(fc02Body.results[0].saleId);
    expect(replayStatusAndBody.json.data.results[0].receiptNumber).toBe(fc02Body.results[0].receiptNumber);

    await page.screenshot({ path: path.join(ARTIFACTS_DIR, 'fc02-online-synced.png'), fullPage: true });

    // =========================================================================
    // FC-03: CLOSED SHIFT PROTECTION + UZ/RU UI CHECK
    // =========================================================================
    await context.setOffline(true);
    await expect(page.getByText('Oflayn rejim')).toBeVisible();

    await page.getByRole('button', { name: /PW Cola/ }).click();
    await page.getByRole('button', { name: /Sotuvni yakunlash \(F8\)/ }).click();
    await page.getByRole('button', { name: 'Sotuvni yakunlash', exact: true }).click();
    await expect(page.locator('text=/OFF-[A-F0-9]+/')).toBeVisible();
    await page.getByRole('button', { name: 'Yopish', exact: true }).last().click();

    const fc03IdbBefore = await readOfflineQueueIdb(page);
    expect(fc03IdbBefore.length).toBe(1);
    const rec2 = fc03IdbBefore[0] as { idempotencyKey: string; status: string };
    expect(rec2.status).toBe('PENDING_SYNC');

    // Close the shift on server via online APIRequestContext (simulating shift closed by another tab/manager while register offline)
    const closeRes = await request.post(`${API_BASE}/pos/shifts/${shiftId}/close`, {
      headers: authHeaders,
      data: { closingCash: 60000 },
    });
    expect(closeRes.status()).toBe(200);
    expect((await closeRes.json()).data.status).toBe('CLOSED');

    await page.screenshot({ path: path.join(ARTIFACTS_DIR, 'fc03-offline-queued-before-sync.png'), fullPage: true });

    // Restore online network -> auto-sync attempts sync -> rejected by closed-shift guard
    const fc03SyncPromise = page.waitForResponse(
      (r) => r.url().includes('/api/v1/pos/offline/sync') && r.request().method() === 'POST'
    );
    await context.setOffline(false);
    await expect(page.getByText('Onlayn', { exact: true }).first()).toBeVisible();

    const fc03Res = await fc03SyncPromise;
    expect(fc03Res.status()).toBe(200);
    const fc03Body = (await fc03Res.json()).data as {
      syncedCount: number;
      failedCount: number;
      results: Array<{ idempotencyKey: string; status: string; error?: string }>;
    };
    expect(fc03Body.syncedCount).toBe(0);
    expect(fc03Body.failedCount).toBe(1);
    expect(fc03Body.results[0].status).toBe('FAILED');
    expect(fc03Body.results[0].error).toContain('Original shift is closed');

    // Verify IndexedDB preserves record safely as SYNC_FAILED with lastError
    const fc03IdbAfter = await readOfflineQueueIdb(page);
    expect(fc03IdbAfter.length).toBe(1);
    expect(fc03IdbAfter[0].status).toBe('SYNC_FAILED');
    expect(String(fc03IdbAfter[0].lastError)).toContain('Original shift is closed');

    // Check UZ UI status messages for closed shift & failed sync
    await expect(page.getByText(/Smena yopilgan — Kassa #1/)).toBeVisible();
    await expect(page.getByText(/Sinxronlash muvaffaqiyatli: 0, Sinxronlash xatosi: 1/)).toBeVisible();
    await expect(page.getByRole('button', { name: /Hozir sinxronlash \(1\)/ })).toBeVisible();
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, 'fc03-closed-shift-uz.png'), fullPage: true });

    // Switch to Russian (Рус) and verify reactive translation without losing banner/state
    await page.getByRole('button', { name: 'Рус', exact: true }).click();
    await expect(page.getByText(/Смена закрыта — Касса #1/)).toBeVisible();
    await expect(page.getByText(/Синхронизация успешна: 0, Ошибка синхронизации: 1/)).toBeVisible();
    await expect(page.getByText('Онлайн')).toBeVisible();
    await expect(page.getByRole('button', { name: /Синхронизировать \(1\)/ })).toBeVisible();
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, 'fc03-closed-shift-ru.png'), fullPage: true });

    // =========================================================================
    // POST-TEST POSTGRESQL RECONCILIATION
    // =========================================================================
    const postSales = psqlJson(
      `SELECT id, "receiptNumber", "isOffline", "deviceId", "idempotencyKey", status, "totalAmount"::text AS total FROM "PosSale" WHERE "organizationId" = '${orgId}' ORDER BY "createdAt"`
    );
    const postQueue = psqlJson(
      `SELECT "idempotencyKey", "deviceId", status, "lastError" FROM "PosOfflineQueue" WHERE "organizationId" = '${orgId}' ORDER BY "createdAt"`
    );
    const postShifts = psqlJson(
      `SELECT id, "shiftNumber", status, "openingCash"::text AS opening, "cashSales"::text AS cash_sales, "totalSales"::text AS total_sales, "expectedCash"::text AS expected, "closingCash"::text AS closing FROM "PosShift" WHERE "organizationId" = '${orgId}'`
    );
    const postStock = psqlJson(
      `SELECT sb."onHand"::text AS on_hand, (SELECT COALESCE(SUM(sm."quantityDelta"), 0)::text FROM "StockMovement" sm WHERE sm."organizationId" = '${orgId}' AND sm."productId" = sb."productId") AS movement_sum FROM "StockBalance" sb WHERE sb."organizationId" = '${orgId}'`
    );
    const postFinance = psqlJson(
      `SELECT fa.balance::text AS balance, (SELECT COALESCE(SUM(CASE WHEN ft.type = 'INCOME' THEN ft.amount ELSE -ft.amount END), 0)::text FROM "FinancialTransaction" ft WHERE ft."accountId" = fa.id AND ft.status = 'POSTED' AND (ft."referenceType" IS NULL OR ft."referenceType" <> 'REVERSAL')) AS tx_sum FROM "FinancialAccount" fa WHERE fa."organizationId" = '${orgId}'`
    );

    expect(postSales.length).toBe(1);
    expect(postSales[0].isOffline).toBe(true);
    expect(postSales[0].deviceId).toBe(deviceId);
    expect(postSales[0].idempotencyKey).toBe(rec1.idempotencyKey);
    expect(Number(postSales[0].total)).toBe(10000);

    expect(postQueue.length).toBe(2);
    expect(postQueue.find((q) => q.idempotencyKey === rec1.idempotencyKey)?.status).toBe('SYNCED');
    expect(postQueue.find((q) => q.idempotencyKey === rec2.idempotencyKey)?.status).toBe('SYNC_FAILED');

    expect(postShifts.length).toBe(1);
    expect(postShifts[0].status).toBe('CLOSED');
    expect(Number(postShifts[0].total_sales)).toBe(10000);
    expect(Number(postShifts[0].cash_sales)).toBe(10000);
    expect(Number(postShifts[0].expected)).toBe(60000);
    expect(Number(postShifts[0].closing)).toBe(60000);

    expect(Number(postStock[0].on_hand)).toBe(19);
    expect(Number(postStock[0].movement_sum)).toBe(19);
    expect(Number(postFinance[0].balance)).toBe(10000);
    expect(Number(postFinance[0].tx_sum)).toBe(10000);

    // Filter out expected net::ERR_INTERNET_DISCONNECTED noise during intentional setOffline(true)
    const unexpectedErrors = consoleErrors.filter(
      (e) => !e.includes('ERR_INTERNET_DISCONNECTED') && !e.includes('Failed to load resource')
    );
    expect(unexpectedErrors).toEqual([]);

    fs.writeFileSync(
      path.join(ARTIFACTS_DIR, 'fc-evidence.json'),
      JSON.stringify(
        {
          chromeVersion,
          orgId,
          warehouseId,
          productId,
          registerId,
          shiftId,
          deviceId,
          preDb,
          fc01: {
            offlineReceiptText: fc01OfflineReceiptText,
            idbQueueRecord: rec1,
          },
          fc02: {
            syncCalls: fc02SyncCalls,
            requestPayload: fc02PayloadSnapshot,
            response: fc02Body,
            replayStatus: replayStatusAndBody.status,
            replayResult: replayStatusAndBody.json.data.results[0],
          },
          fc03: {
            rec2IdempotencyKey: rec2.idempotencyKey,
            response: fc03Body,
            idbAfter: fc03IdbAfter,
          },
          postDb: {
            postSales,
            postQueue,
            postShifts,
            postStock,
            postFinance,
          },
          consoleErrorsCount: consoleErrors.length,
          unexpectedErrors,
        },
        null,
        2
      )
    );
  });
});
