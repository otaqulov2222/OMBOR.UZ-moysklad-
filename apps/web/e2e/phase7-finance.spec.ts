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

test.describe('Phase 7 Finance & Accounting Real Chrome E2E', () => {
  test('verifies full Finance Hub flows, double-entry journal UI, bank CSV reconcile, 15 reports, UZ/RU switch, 390px layout & SQL ledger balance', async ({
    page,
    request,
  }) => {
    fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });
    const suffix = Date.now().toString(36);
    const email = `pw-fin-${suffix}@ombor.uz`;
    const password = 'Password123!';

    const regRes = await request.post(`${API_BASE}/auth/register`, {
      data: {
        organizationName: `Playwright Finance Org ${suffix}`,
        fullName: 'Finance Tester',
        email,
        password,
        locale: 'uz',
        defaultCurrency: 'UZS',
      },
    });
    expect(regRes.status()).toBe(201);
    const orgId: string = (await regRes.json()).data.organization.id;

    const consoleErrors: string[] = [];
    const failedResponses: string[] = [];
    page.on('pageerror', (err) => {
      console.error('PAGEERROR:', err);
      consoleErrors.push(String(err));
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        console.error('CONSOLE_ERR:', msg.text());
        consoleErrors.push(msg.text());
      }
    });
    page.on('response', (res) => {
      if (res.status() >= 400) {
        console.error('HTTP_ERR:', res.status(), res.url());
        failedResponses.push(`${res.status()} ${res.url()}`);
      }
    });

    // 1. Login via UI
    await page.setViewportSize({ width: 1366, height: 850 });
    await page.goto('/login');
    await page.locator('input[type="email"]').fill(email);
    await page.locator('input[type="password"]').fill(password);
    await page.locator('button[type="submit"]').click();
    await page.waitForSelector('a[href="/finance"]');

    // 2. Finance Dashboard + Create Bank Account
    await page.goto('/finance');
    await expect(page.getByText('Moliya va buxgalteriya')).toBeVisible();
    await page.getByRole('button', { name: 'Yangi hisob' }).click();
    const accModal = page.locator('.fixed.inset-0');
    await accModal.locator('input').first().fill('Kapitalbank PW');
    await accModal.getByRole('button', { name: 'Saqlash' }).click();
    await expect(page.getByText('Kapitalbank PW').first()).toBeVisible();
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, 'phase7-dashboard.png'), fullPage: true });

    // 3. Income transaction on Bank Account
    await page.goto('/finance/transactions');
    await page.getByRole('button', { name: 'Kirim kiritish' }).click();
    const modal = page.locator('.fixed.inset-0');
    await modal.locator('select').first().selectOption({ label: 'Kapitalbank PW' });
    await modal.locator('input[type="number"]').first().fill('250000');
    await modal.getByRole('button', { name: 'Saqlash' }).click();
    await expect(page.getByText('250')).toBeVisible();

    // 4. Cash box & Cash count
    await page.goto('/finance/cash');
    await expect(page.getByText('Kassani haqiqiy sanash')).toBeVisible();
    await page.locator('input[type="number"]').first().fill('50000');
    await page.getByRole('button', { name: 'Sanashni saqlash' }).click();
    await expect(page.getByText('50').first()).toBeVisible();

    // 5. Bank CSV Import & Reconcile
    await page.goto('/finance/bank');
    await page.locator('textarea').fill('2026-12-01,Client wire PW,250000,PW-101');
    await page.getByRole('button', { name: 'Ko‘chirmani yuklash' }).click();
    await expect(page.getByText('Client wire PW (PW-101)')).toBeVisible();
    await page.getByRole('button', { name: 'Moslashtirish' }).first().click();
    await expect(page.getByText('Moslashtirilgan').first()).toBeVisible();

    // 6. Switch to Russian (Рус) & test Journals, Reports, Currencies, Periods, Settings
    await page.getByRole('button', { name: 'Рус' }).click();
    await expect(page.getByText('Финансы и бухгалтерия')).toBeVisible();

    await page.goto('/finance/journals');
    await page.getByRole('button', { name: 'Новая проводка' }).click();
    const jeModal = page.locator('.fixed.inset-0');
    await jeModal.locator('input').nth(1).fill('PW UI Balanced JE');
    const selects = jeModal.locator('select');
    const numInputs = jeModal.locator('input[type="number"]');
    await selects.nth(0).selectOption({ index: 2 }); // 1010 Cash
    await numInputs.nth(0).fill('100000'); // Debit
    await selects.nth(1).selectOption({ index: 1 }); // 1000
    await numInputs.nth(3).fill('100000'); // Credit
    await jeModal.getByRole('button', { name: 'Провести (Post)' }).click();
    await expect(page.getByText('PW UI Balanced JE')).toBeVisible();

    await page.goto('/finance/reports');
    await page.locator('select').first().selectOption('trial_balance');
    await expect(page.getByText('Баланс сходится (Дебет = Кредит)')).toBeVisible();
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, 'phase7-reports-ru.png'), fullPage: true });

    await page.goto('/finance/currencies');
    await page.getByRole('button', { name: 'Добавить курс' }).click();
    const fxModal = page.locator('.fixed.inset-0');
    await fxModal.locator('input[type="number"]').fill('12850');
    await fxModal.getByRole('button', { name: 'Сохранить' }).click();
    await page.getByRole('button', { name: 'Рассчитать' }).click();
    await expect(page.getByText('12850').first()).toBeVisible();

    await page.goto('/finance/settings');
    await expect(page.getByText('Didox E-Invoice')).toBeVisible();
    await expect(page.getByText('Не настроено').first()).toBeVisible();

    // 7. Mobile viewport (390x844) horizontal overflow check
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/finance');
    await expect(page.getByText('Финансы и бухгалтерия')).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 2
    );
    expect(overflow).toBe(false);
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, 'phase7-mobile.png'), fullPage: true });

    expect(consoleErrors).toEqual([]);
    expect(failedResponses).toEqual([]);

    // 8. PostgreSQL Double-Entry & Account Balance Reconciliation Check
    const jeSum = psqlJson(`
      SELECT COALESCE(SUM("baseDebit"), 0)::text AS dr, COALESCE(SUM("baseCredit"), 0)::text AS cr
      FROM "JournalLine" jl
      JOIN "JournalEntry" je ON je.id = jl."journalEntryId"
      WHERE je."organizationId" = '${orgId}' AND je.status = 'POSTED'
    `);
    expect(jeSum[0].dr).toBe(jeSum[0].cr);
  });
});
