import { test, expect } from '@playwright/test';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const API_BASE = 'http://127.0.0.1:4000/api/v1';
const ARTIFACTS_DIR = path.resolve(process.cwd(), 'e2e/artifacts');

function psqlJson(sql: string) {
  const cleanSql = `SELECT COALESCE(json_agg(t), '[]'::json) FROM (${sql}) t`;
  const res = execSync(
    `docker exec ombor-postgres psql -U ombor -d ombor_erp -t -A -c "${cleanSql.replace(/"/g, '\\"')}"`,
    { encoding: 'utf8' }
  ).trim();
  return JSON.parse(res || '[]');
}

test.describe('Phase 6 CRM, Customer 360°, Leads/Pipeline, RFM, Loyalty POS & Bilingual E2E', () => {
  test('executes full CRM workflow, POS loyalty earn/redeem/return clawback, UZ/RU switch, and 390px responsive check', async ({
    page,
    request,
  }) => {
    fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });
    const suffix = Date.now().toString(36);
    const email = `pw-crm-${suffix}@ombor.uz`;
    const password = 'Password123!';

    const regRes = await request.post(`${API_BASE}/auth/register`, {
      data: {
        organizationName: `Playwright CRM Org ${suffix}`,
        fullName: 'CRM Tester',
        email,
        password,
        locale: 'uz',
        defaultCurrency: 'UZS',
      },
    });
    expect(regRes.status()).toBe(201);
    const regBody = (await regRes.json()).data;
    const token: string = regBody.accessToken;
    const orgId: string = regBody.organization.id;
    const authHeaders = { Authorization: `Bearer ${token}` };

    const whRes = await request.get(`${API_BASE}/warehouses`, { headers: authHeaders });
    const warehouseId: string = (await whRes.json()).data[0].id;

    const prodRes = await request.post(`${API_BASE}/products`, {
      headers: authHeaders,
      data: {
        name: 'PW Espresso',
        sku: `ESP-${suffix}`,
        purchasePrice: '12000',
        salePrice: '25000',
        minSalePrice: '20000',
        trackInventory: true,
      },
    });
    expect(prodRes.status()).toBe(201);
    const productId: string = (await prodRes.json()).data.id;

    const rcptRes = await request.post(`${API_BASE}/stock/receipts`, {
      headers: authHeaders,
      data: { warehouseId, items: [{ productId, quantity: 30, unitCost: 12000 }] },
    });
    expect(rcptRes.status()).toBe(201);

    const consoleErrors: string[] = [];
    const badResponses: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(`${msg.text()} (${msg.location()?.url ?? 'unknown'})`);
      }
    });
    page.on('pageerror', (err) => consoleErrors.push(String(err)));
    page.on('response', (res) => {
      if (res.status() >= 400) badResponses.push(`${res.status()} ${res.url()}`);
    });

    // 1. Login via UI & navigate to Customers
    await page.goto('/login');
    await page.locator('input[type="email"]').fill(email);
    await page.locator('input[type="password"]').fill(password);
    await page.locator('button[type="submit"]').click();
    await expect(page).toHaveURL(/\/$/);

    await page.goto('/customers');
    await expect(page.getByRole('heading', { name: 'Mijozlar' })).toBeVisible();

    // 2. Create Customer (+998 normalizedPhone) + Edit + Open 360° profile
    await page.getByRole('button', { name: 'Yangi mijoz' }).first().click();
    const custModal = page.locator('form').last();
    await custModal.locator('input').nth(0).fill('Sardor Karimov');
    await custModal.locator('input[placeholder="+998901234567"]').fill('90 444 33 22');
    await custModal.getByRole('button', { name: 'Saqlash' }).click();

    await expect(page.getByText('+998904443322')).toBeVisible();
    await page.getByRole('button', { name: 'Sardor Karimov' }).first().click();
    await expect(page).toHaveURL(/\/customers\/[a-f0-9-]+$/);
    const customerUrl = page.url();
    const customerId = customerUrl.split('/').pop()!;

    // Verify Customer 360° tabs + Log Interaction
    await expect(page.getByText('Umumiy').first()).toBeVisible();
    await expect(page.getByText('Bonuslar va sodiqlik').first()).toBeVisible();
    await page.getByRole('button', { name: 'Aloqa qo‘shish' }).click();
    const intModal = page.locator('form').last();
    await intModal.locator('input').last().fill('Dastlabki tanishuv qo‘ng‘irog‘i');
    await intModal.getByRole('button', { name: 'Saqlash' }).click();
    await page.getByRole('button', { name: 'Aloqa tarixi' }).click();
    await expect(page.getByText('Dastlabki tanishuv qo‘ng‘irog‘i')).toBeVisible();
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, 'phase6-customer-360.png'), fullPage: true });

    // 3. Lead creation & conversion -> Pipeline Kanban transition
    await page.goto('/crm/leads');
    await page.getByRole('button', { name: 'Yangi lid' }).click();
    const leadModal = page.locator('form').last();
    await leadModal.locator('input').nth(0).fill('Azizbek Lead');
    await leadModal.locator('input[placeholder="+998901234567"]').fill('912223344');
    await leadModal.locator('input[type="number"]').fill('500000');
    await leadModal.getByRole('button', { name: 'Yaratish' }).click();

    await expect(page.getByText('Azizbek Lead')).toBeVisible();
    await page.getByRole('button', { name: 'Mijozga aylantirish' }).first().click();
    const convModal = page.locator('form').last();
    await convModal.getByRole('button', { name: 'Mijozga aylantirish' }).click();
    await expect(page).toHaveURL(/\/customers\/[a-f0-9-]+$/);

    await page.goto('/crm/pipeline');
    await expect(page.getByText('Azizbek Lead — Deal')).toBeVisible();
    await page.getByLabel('Azizbek Lead — Deal').selectOption('NEGOTIATION');
    await expect(page.getByText(/375,000|375 000/)).toBeVisible();
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, 'phase6-pipeline-kanban.png'), fullPage: true });

    // 4. Tasks: Create & Mark Done
    await page.goto('/tasks');
    await page.getByRole('button', { name: 'Yangi vazifa' }).first().click();
    const taskModal = page.locator('form').last();
    await taskModal.locator('input').first().fill('CRM Tekshiruv Vazifasi');
    await taskModal.getByRole('button', { name: 'Yaratish' }).click();
    await expect(page.getByText('CRM Tekshiruv Vazifasi')).toBeVisible();
    await page.getByRole('button', { name: 'Bajarilgan' }).first().click();

    // 5. Enable Loyalty Program (10% earn, 1 point = 1 UZS, 100% max redeem)
    await page.goto('/crm/loyalty');
    await page.getByLabel('Bonus dasturi faol').check();
    const numInputs = page.locator('input[type="number"]');
    await numInputs.nth(0).fill('10'); // earnPercent
    await numInputs.nth(1).fill('1'); // redeemRate
    await numInputs.nth(2).fill('100'); // maxRedeemPercent
    await numInputs.nth(3).fill('0'); // minPurchaseAmount
    await page.getByRole('button', { name: 'Saqlash' }).click();
    await expect(page.getByText('Amal muvaffaqiyatli bajarildi')).toBeVisible();

    // 6. POS Earn -> POS LOYALTY Redemption -> POS Return Loyalty Clawback
    await page.goto('/pos');
    await page.getByRole('button', { name: 'Smenani ochish' }).first().click();
    const shForm = page.locator('form').filter({ hasText: 'Smenani ochish' });
    await shForm.locator('input[type="number"]').fill('50000');
    await shForm.locator('button[type="submit"]').click();
    await expect(page.getByText(/Smena ochiq: SHF-000001/).first()).toBeVisible();

    // Select Sardor Karimov on POS
    const custSelect = page.locator('select').filter({ hasText: 'Oddiy mijoz' });
    await custSelect.selectOption(customerId);
    await expect(page.getByText(/Bonus balansi/)).toBeVisible();

    // Sale #1: 2x PW Espresso = 50,000 Cash -> earns 5,000 bonus points
    await page.getByRole('button', { name: /PW Espresso/ }).first().click();
    await page.getByRole('button', { name: /PW Espresso/ }).first().click();
    await page.getByRole('button', { name: /Sotuvni yakunlash \(F8\)/ }).click();
    await page.getByRole('button', { name: 'Sotuvni yakunlash', exact: true }).click();
    await page.getByRole('button', { name: 'Yopish', exact: true }).last().click();

    // Select Sardor Karimov again -> bonus badge shows 5,000!
    await custSelect.selectOption(customerId);
    await expect(page.getByText(/5[, ]000/).first()).toBeVisible();

    // Sale #2: 1x PW Espresso = 25,000 -> pay 5,000 LOYALTY + 20,000 CASH (earns +2,000 pts on 20,000 non-loyalty tender)
    await page.getByRole('button', { name: /PW Espresso/ }).first().click();
    await page.getByRole('button', { name: /Sotuvni yakunlash \(F8\)/ }).click();
    const modalSelects = page.locator('.fixed select, [role="dialog"] select');
    await modalSelects.first().selectOption('LOYALTY');
    const modalNums = page.locator('.fixed input[type="number"], [role="dialog"] input[type="number"]');
    await modalNums.first().fill('5000');
    await page.getByRole('button', { name: /Bo'lib to'lash/ }).click();
    await modalSelects.nth(1).selectOption('CASH');
    await page.getByRole('button', { name: 'Sotuvni yakunlash', exact: true }).click();
    await page.getByRole('button', { name: 'Yopish', exact: true }).last().click();

    // Return 1 unit of Sale #2 via Recent Sales UI -> full return claws back 2,000 -> balance 0!
    await page.getByRole('button', { name: 'Oxirgi sotuvlar' }).click();
    await page.getByRole('button', { name: 'Qaytarish' }).first().click();
    const retForm = page.locator('form').last();
    await retForm.locator('select').nth(1).selectOption('CASH');
    await retForm.locator('input:not([type="number"])').last().fill('Mijoz fikridan qaytdi');
    await retForm.locator('button[type="submit"]').click();
    await expect(retForm).toBeHidden();

    // 7. Customer 360° Loyalty Tab & RFM Recalc
    await page.goto(`/customers/${customerId}`);
    await page.getByRole('button', { name: 'Bonuslar va sodiqlik' }).click();
    await expect(page.getByText('Hisoblandi').first()).toBeVisible();
    await expect(page.getByText('Yechib olindi').first()).toBeVisible();
    await expect(page.getByText(/Storno/).first()).toBeVisible();

    await page.goto('/crm/rfm');
    await page.getByRole('button', { name: 'RFM qayta hisoblash' }).click();
    await expect(page.getByText('Sardor Karimov').first()).toBeVisible();

    // 8. Bilingual switch (O'zb -> Рус) & Mobile 390px responsiveness check
    await page.getByRole('button', { name: 'Рус', exact: true }).click();
    await expect(page.getByText('RFM-сегментация').first()).toBeVisible();
    await page.goto('/crm/loyalty');
    await expect(page.getByRole('heading', { name: 'Журнал бонусных операций' })).toBeVisible();
    await expect(page.getByText('Sardor Karimov').first()).toBeVisible();
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, 'phase6-loyalty-ru.png'), fullPage: true });

    await page.setViewportSize({ width: 390, height: 844 });
    for (const p of ['/customers', `/customers/${customerId}`, '/crm/leads', '/crm/pipeline', '/crm/loyalty']) {
      await page.goto(p);
      await page.waitForLoadState('networkidle');
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(2);
    }

    // Verify PostgreSQL Loyalty Ledger Parity for test org
    const loyaltyDb = psqlJson(
      `SELECT c.id, c."loyaltyPoints"::text AS cust_pts, COALESCE(SUM(lt.points), 0)::text AS ledger_sum FROM "Customer" c LEFT JOIN "LoyaltyTransaction" lt ON lt."customerId" = c.id WHERE c."organizationId" = '${orgId}' GROUP BY c.id, c."loyaltyPoints"`
    );
    for (const row of loyaltyDb) {
      expect(Number(row.cust_pts)).toBe(Number(row.ledger_sum));
      expect(Number(row.cust_pts)).toBeGreaterThanOrEqual(0);
    }

    expect(badResponses).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
});
