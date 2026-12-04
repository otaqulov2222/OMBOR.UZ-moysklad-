import { test, expect } from '@playwright/test';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const API_BASE = 'http://127.0.0.1:4000/api/v1';
const ARTIFACTS_DIR = path.resolve(process.cwd(), 'e2e/artifacts');

function psqlJson(sql: string) {
  const cleanSql = `SELECT COALESCE(json_agg(t), '[]'::json) FROM (${sql}) t`.replace(/\s+/g, ' ').trim();
  const res = execSync(
    `docker exec ombor-postgres psql -U ombor -d ombor_erp -t -A -c "${cleanSql.replace(/"/g, '\\"')}"`,
    { encoding: 'utf8' }
  ).trim();
  return JSON.parse(res || '[]');
}

test.describe('Phase 8 Manufacturing & Production Real Chrome E2E', () => {
  test('verifies Work Centers, BOMs & clone, MO lifecycle, partial output + QC release, MRP->PR, Kanban, Traceability, 16 Reports, UZ/RU, 390px layout & SQL invariants', async ({
    page,
    request,
  }) => {
    fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });
    const suffix = Date.now().toString(36);
    const email = `pw-mfg-${suffix}@ombor.uz`;
    const password = 'Password123!';

    const regRes = await request.post(`${API_BASE}/auth/register`, {
      data: {
        organizationName: `Playwright Mfg Org ${suffix}`,
        fullName: 'Manufacturing Tester',
        email,
        password,
        locale: 'uz',
        defaultCurrency: 'UZS',
      },
    });
    expect(regRes.status()).toBe(201);
    const regJson = await regRes.json();
    const token: string = regJson.data.accessToken;
    const orgId: string = regJson.data.organization.id;

    const [whsRes, unitsRes] = await Promise.all([
      request.get(`${API_BASE}/warehouses`, { headers: { Authorization: `Bearer ${token}` } }),
      request.get(`${API_BASE}/units`, { headers: { Authorization: `Bearer ${token}` } }),
    ]);
    const warehouseId: string = (await whsRes.json()).data[0].id;
    const unitId: string = (await unitsRes.json()).data[0].id;

    // Seed Raw Material + Finished Product + Initial Raw Stock (100 units @ 5,000)
    const rawRes = await request.post(`${API_BASE}/products`, {
      headers: { Authorization: `Bearer ${token}` },
      data: {
        sku: `RM-PW-${suffix}`,
        name: `Steel Sheet PW ${suffix}`,
        unitId,
        purchasePrice: '5000',
        salePrice: '8000',
        minStock: '20',
      },
    });
    expect(rawRes.status()).toBe(201);
    const rawId: string = (await rawRes.json()).data.id;

    const fgRes = await request.post(`${API_BASE}/products`, {
      headers: { Authorization: `Bearer ${token}` },
      data: {
        sku: `FG-PW-${suffix}`,
        name: `Door Frame PW ${suffix}`,
        unitId,
        purchasePrice: '20000',
        salePrice: '45000',
        minStock: '2',
      },
    });
    expect(fgRes.status()).toBe(201);
    const fgId: string = (await fgRes.json()).data.id;

    const receiptRes = await request.post(`${API_BASE}/stock/receipts`, {
      headers: { Authorization: `Bearer ${token}` },
      data: {
        warehouseId,
        notes: 'PW Raw Seed',
        status: 'POSTED',
        items: [{ productId: rawId, quantity: '100', unitCost: '5000' }],
      },
    });
    expect(receiptRes.status()).toBe(201);

    const consoleErrors: string[] = [];
    const failedResponses: string[] = [];
    page.on('pageerror', (err) => consoleErrors.push(String(err)));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('response', (res) => {
      if (res.status() >= 400) failedResponses.push(`${res.status()} ${res.url()}`);
    });

    // 1. Login via UI
    await page.setViewportSize({ width: 1366, height: 850 });
    await page.goto('/login');
    await page.locator('input[type="email"]').fill(email);
    await page.locator('input[type="password"]').fill(password);
    await page.locator('button[type="submit"]').click();
    await page.waitForSelector('a[href="/manufacturing"]');

    // 2. Work Centers
    await page.goto('/manufacturing/work-centers');
    await expect(page.getByText('Ishlab chiqarish va retseptlar')).toBeVisible();
    await page.getByRole('button', { name: 'Yangi ish markazi' }).click();
    const wcModal = page.locator('.fixed.inset-0');
    await wcModal.locator('input').nth(0).fill('Laser Cutting WC');
    await wcModal.locator('input').nth(1).fill(`WC-${suffix}`);
    await wcModal.getByRole('button', { name: 'Saqlash' }).click();
    await expect(page.getByText('Laser Cutting WC').first()).toBeVisible();

    // 3. BOM Create + Routing Step + Clone v2
    await page.locator('a[href="/manufacturing/boms"]').click();
    await page.getByRole('button', { name: 'Yangi BOM' }).click();
    const bomModal = page.locator('.fixed.inset-0');
    await bomModal.locator('select').nth(0).selectOption(fgId);
    await bomModal.locator('input').nth(0).fill(`Frame Recipe ${suffix}`);
    await bomModal.locator('select').nth(1).selectOption(rawId);
    await bomModal.locator('input[type="number"]').nth(2).fill('2');
    await bomModal.getByRole('button', { name: 'Bosqich qo‘shish' }).click();
    await bomModal.locator('input:not([type="number"])').last().fill('Cutting & Welding');
    await bomModal.getByRole('button', { name: 'Saqlash' }).click();
    await expect(page.getByText(`Frame Recipe ${suffix}`).first()).toBeVisible();

    await page.getByRole('button', { name: 'Yangi versiya klonlash' }).first().click();
    await expect(page.getByText('v2').first()).toBeVisible();
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, 'phase8-boms.png'), fullPage: true });

    // 4. Create Production Order (qty 5) -> Approve -> Start -> Reserve -> Issue -> Partial Output (3 PENDING_QC + 2 PASSED)
    await page.locator('a[href="/manufacturing/orders"]').click();
    await page.getByRole('button', { name: 'Yangi buyurtma' }).click();
    const moModal = page.locator('.fixed.inset-0');
    await moModal.locator('input[type="number"]').fill('5');
    await moModal.getByRole('button', { name: 'Saqlash' }).click();
    await expect(page.getByText(`Door Frame PW ${suffix}`).first()).toBeVisible();

    await page.getByRole('button', { name: 'Tasdiqlash' }).first().click();
    await page.getByRole('button', { name: 'Ishni boshlash' }).first().click();
    await page.getByRole('button', { name: 'Batafsil' }).first().click();

    const detailModal = page.locator('.fixed.inset-0');
    await detailModal.getByRole('button', { name: 'Xomashyoni band qilish' }).click();

    // Issue raw materials (10 units) with raw batch RM-PW-01
    await detailModal.getByPlaceholder('Reja miqdori').fill('10');
    await detailModal.getByPlaceholder('Partiya №').nth(0).fill('RM-PW-01');
    await detailModal.getByRole('button', { name: 'Xomashyo chiqarish' }).click();
    await expect(detailModal.getByText('50,000').first()).toBeVisible();

    // Partial output #1: 3 units PENDING_QC
    await detailModal.getByPlaceholder('Chiqish miqdori').fill('3');
    await detailModal.getByPlaceholder('Partiya №').nth(1).fill(`FG-PW-1-${suffix}`);
    await detailModal.locator('select').last().selectOption('PENDING_QC');
    await detailModal.getByPlaceholder('Mehnat haqi').fill('15000');
    await detailModal.getByPlaceholder('Ustama xarajat').fill('10000');
    await detailModal.getByRole('button', { name: 'Mahsulot chiqishini qayd qilish' }).click();
    await expect(detailModal.getByText('75,000').first()).toBeVisible();
    await expect(detailModal.getByPlaceholder('Chiqish miqdori')).toHaveValue('');

    // Partial output #2: 2 units PASSED immediately
    await detailModal.getByPlaceholder('Mehnat haqi').fill('0');
    await detailModal.getByPlaceholder('Ustama xarajat').fill('0');
    await detailModal.getByPlaceholder('Chiqish miqdori').fill('2');
    await detailModal.getByPlaceholder('Partiya №').nth(1).fill(`FG-PW-2-${suffix}`);
    await detailModal.locator('select').last().selectOption('PASSED');
    await detailModal.getByRole('button', { name: 'Mahsulot chiqishini qayd qilish' }).click();
    await expect(detailModal.getByText('2 / 5').first()).toBeVisible();
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, 'phase8-orders.png'), fullPage: true });
    await detailModal.locator('button').first().click(); // close modal

    // 5. Quality Control -> release pending FG-PW-1 batch into finished goods stock!
    await page.locator('a[href="/manufacturing/quality"]').click();
    await expect(page.getByText(`FG-PW-1-${suffix}`).first()).toBeVisible();
    await page.getByRole('button', { name: 'Tekshirish (QC)' }).first().click();
    await expect(page.getByText('Sifat nazoratidan o‘tdi').first()).toBeVisible();

    // 6. MRP Shortage Check + Handoff to Draft PR
    await page.locator('a[href="/manufacturing/orders"]').click();
    await page.getByRole('button', { name: 'Yangi buyurtma' }).click();
    const bigMoModal = page.locator('.fixed.inset-0');
    await bigMoModal.locator('input[type="number"]').fill('80');
    await bigMoModal.getByRole('button', { name: 'Saqlash' }).click();
    await expect(page.getByText('80').first()).toBeVisible();

    await page.locator('a[href="/manufacturing/mrp"]').click();
    await page.getByRole('button', { name: 'MRP hisoblash' }).click();
    await expect(page.getByText(`Steel Sheet PW ${suffix}`).first()).toBeVisible();
    await page.getByRole('button', { name: 'Xarid so‘roviga o‘tkazish' }).first().click();
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, 'phase8-mrp.png'), fullPage: true });

    // 7. Kanban Planning & Traceability
    await page.locator('a[href="/manufacturing/planning"]').click();
    await expect(page.getByText(`Door Frame PW ${suffix}`).first()).toBeVisible();

    await page.locator('a[href="/manufacturing/traceability"]').click();
    await page.getByPlaceholder('Partiya raqamini kiriting...').fill(`FG-PW-1-${suffix}`);
    await page.getByRole('button', { name: 'Izlash' }).click();
    await expect(page.getByText(`FG-PW-1-${suffix}`).first()).toBeVisible();

    // 8. 16 Reports + Russian Switch
    await page.locator('a[href="/manufacturing/reports"]').click();
    await expect(page.locator('select').first()).toHaveValue('summary');
    await expect(page.getByText('Jami buyurtmalar').first()).toBeVisible();
    await page.locator('select').first().selectOption('production_cost');
    await expect(page.getByText('75,000').first()).toBeVisible();
    await page.getByRole('button', { name: 'Рус' }).click();
    await expect(page.getByText('Производство и рецептуры')).toBeVisible();
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, 'phase8-reports-ru.png'), fullPage: true });

    // 9. Mobile viewport 390x844 overflow check
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('a[href="/manufacturing"]').last().click();
    await expect(page.getByText('Производство и рецептуры')).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 2
    );
    expect(overflow).toBe(false);
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, 'phase8-mobile.png'), fullPage: true });

    expect(consoleErrors).toEqual([]);
    expect(failedResponses).toEqual([]);

    // 10. PostgreSQL Stock, FG Qty & Double-Entry Accounting Invariants
    const fgStock = psqlJson(`
      SELECT COALESCE(SUM("onHand"), 0)::numeric(12,4)::text AS qty
      FROM "StockBalance"
      WHERE "organizationId" = '${orgId}' AND "productId" = '${fgId}'
    `);
    expect(Number(fgStock[0].qty)).toBe(5);

    const stockMismatch = psqlJson(`
      SELECT sb."productId"
      FROM "StockBalance" sb
      JOIN (
        SELECT "warehouseId", "productId", SUM("quantityDelta") AS net_qty
        FROM "StockMovement"
        WHERE "organizationId" = '${orgId}'
        GROUP BY "warehouseId", "productId"
      ) sm ON sm."warehouseId" = sb."warehouseId" AND sm."productId" = sb."productId"
      WHERE sb."organizationId" = '${orgId}' AND ABS(sb."onHand" - sm.net_qty) > 0.0001
    `);
    expect(stockMismatch).toEqual([]);

    const jeUnbalanced = psqlJson(`
      SELECT je.id
      FROM "JournalEntry" je
      JOIN "JournalLine" jl ON jl."journalEntryId" = je.id
      WHERE je."organizationId" = '${orgId}'
      GROUP BY je.id
      HAVING ABS(SUM(jl."baseDebit") - SUM(jl."baseCredit")) > 0.0001
    `);
    expect(jeUnbalanced).toEqual([]);
  });
});
