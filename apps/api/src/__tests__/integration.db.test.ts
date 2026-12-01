import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { buildApp } from '../app.js';
import { prisma } from '../lib/prisma.js';

describe('Phase 1 Database & Security Integration Tests', () => {
  const appPromise = buildApp();
  let tenantAToken = '';
  let tenantARefresh = '';
  let tenantAOrgId = '';
  let tenantAWh1Id = '';
  let tenantAWh2Id = '';
  let tenantAProdId = '';
  let tenantAAccountId = '';

  let tenantBToken = '';

  const suffix = Date.now().toString(36);

  beforeAll(async () => {
    const app = await appPromise;

    // Register Tenant A
    const regA = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        organizationName: `Alpha Corp ${suffix}`,
        fullName: 'Alice Owner',
        email: `alice-${suffix}@alpha.uz`,
        password: 'Password123!',
      },
    });
    expect(regA.statusCode).toBe(201);
    const bodyA = regA.json().data;
    tenantAToken = bodyA.accessToken;
    tenantARefresh = bodyA.refreshToken;
    tenantAOrgId = bodyA.organization.id;

    // Register Tenant B
    const regB = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        organizationName: `Beta Corp ${suffix}`,
        fullName: 'Bob Owner',
        email: `bob-${suffix}@beta.uz`,
        password: 'Password123!',
      },
    });
    expect(regB.statusCode).toBe(201);
    tenantBToken = regB.json().data.accessToken;

    // Get Tenant A default warehouse & create second warehouse
    const whRes = await app.inject({
      method: 'GET',
      url: '/api/v1/warehouses',
      headers: { authorization: `Bearer ${tenantAToken}` },
    });
    tenantAWh1Id = whRes.json().data[0].id;

    const wh2Res = await app.inject({
      method: 'POST',
      url: '/api/v1/warehouses',
      headers: { authorization: `Bearer ${tenantAToken}` },
      payload: { name: 'Branch Warehouse', code: `WH2-${suffix}` },
    });
    expect(wh2Res.statusCode).toBe(201);
    tenantAWh2Id = wh2Res.json().data.id;

    // Create Product for Tenant A
    const prodRes = await app.inject({
      method: 'POST',
      url: '/api/v1/products',
      headers: { authorization: `Bearer ${tenantAToken}` },
      payload: {
        name: 'Test Scanner',
        sku: `SCN-${suffix}`,
        purchasePrice: '100',
        salePrice: '150',
        minStock: '2',
      },
    });
    expect(prodRes.statusCode).toBe(201);
    tenantAProdId = prodRes.json().data.id;

    // Get Tenant A Cash Account
    const accRes = await app.inject({
      method: 'GET',
      url: '/api/v1/finance/accounts',
      headers: { authorization: `Bearer ${tenantAToken}` },
    });
    tenantAAccountId = accRes.json().data[0].id;
  });

  afterAll(async () => {
    const app = await appPromise;
    await app.close();
    await prisma.$disconnect();
  });

  it('1. Enforces strict tenant isolation (Tenant B cannot access Tenant A product)', async () => {
    const app = await appPromise;
    const res = await app.inject({
      method: 'GET',
      url: `/api/v1/products/${tenantAProdId}`,
      headers: { authorization: `Bearer ${tenantBToken}` },
    });
    expect(res.statusCode).toBe(404);
  });

  it('2. Rotates refresh token and revokes family on reuse detection', async () => {
    const app = await appPromise;
    const rot1 = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: tenantARefresh },
    });
    expect(rot1.statusCode).toBe(200);
    const nextRefresh = rot1.json().data.refreshToken;
    expect(nextRefresh).not.toBe(tenantARefresh);

    // Reusing the old refresh token must fail and revoke the family
    const reuse = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: tenantARefresh },
    });
    expect(reuse.statusCode).toBe(401);

    // The newly rotated token must also now be revoked
    const afterRevoke = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: nextRefresh },
    });
    expect(afterRevoke.statusCode).toBe(401);
  });

  it('3. Inventory: Goods Receipt, Idempotency, Atomic Transfer, Oversell Prevention, Reconciliation', async () => {
    const app = await appPromise;
    const idemKey = `receipt-${suffix}`;

    // Receipt 10 units into WH1
    const r1 = await app.inject({
      method: 'POST',
      url: '/api/v1/stock/receipts',
      headers: { authorization: `Bearer ${tenantAToken}` },
      payload: {
        warehouseId: tenantAWh1Id,
        idempotencyKey: idemKey,
        items: [{ productId: tenantAProdId, quantity: 10, unitCost: 100 }],
      },
    });
    expect(r1.statusCode).toBe(201);

    // Transfer 4 units from WH1 to WH2
    const tr = await app.inject({
      method: 'POST',
      url: '/api/v1/stock/transfers',
      headers: { authorization: `Bearer ${tenantAToken}` },
      payload: {
        warehouseId: tenantAWh1Id,
        targetWarehouseId: tenantAWh2Id,
        items: [{ productId: tenantAProdId, quantity: 4, unitCost: 100 }],
      },
    });
    expect(tr.statusCode).toBe(201);

    // Concurrent write-offs: WH1 has 6 units left. Try two concurrent write-offs of 5 units each.
    const [wo1, wo2] = await Promise.all([
      app.inject({
        method: 'POST',
        url: '/api/v1/stock/write-offs',
        headers: { authorization: `Bearer ${tenantAToken}` },
        payload: {
          warehouseId: tenantAWh1Id,
          items: [{ productId: tenantAProdId, quantity: 5, unitCost: 100 }],
        },
      }),
      app.inject({
        method: 'POST',
        url: '/api/v1/stock/write-offs',
        headers: { authorization: `Bearer ${tenantAToken}` },
        payload: {
          warehouseId: tenantAWh1Id,
          items: [{ productId: tenantAProdId, quantity: 5, unitCost: 100 }],
        },
      }),
    ]);

    const statuses = [wo1.statusCode, wo2.statusCode].sort();
    expect(statuses).toEqual([201, 409]); // Exactly one succeeds, one fails with INSUFFICIENT_STOCK

    // Reconcile ledger vs balances
    const rec = await app.inject({
      method: 'GET',
      url: '/api/v1/stock/reconcile',
      headers: { authorization: `Bearer ${tenantAToken}` },
    });
    expect(rec.statusCode).toBe(200);
    expect(rec.json().data.discrepancyCount).toBe(0);
    expect(tenantAOrgId).toBeTruthy();
  });

  it('4. Financial Ledger: Income, Idempotency, and Immutable Reversal', async () => {
    const app = await appPromise;
    const idem = `fin-${suffix}`;

    const tx1 = await app.inject({
      method: 'POST',
      url: '/api/v1/finance/transactions',
      headers: { authorization: `Bearer ${tenantAToken}` },
      payload: {
        accountId: tenantAAccountId,
        type: 'INCOME',
        amount: '5000.25',
        description: 'Initial deposit',
        idempotencyKey: idem,
      },
    });
    expect(tx1.statusCode).toBe(201);
    const txId = tx1.json().data.id;

    // Duplicate idempotency key returns same transaction without double-crediting
    const txDup = await app.inject({
      method: 'POST',
      url: '/api/v1/finance/transactions',
      headers: { authorization: `Bearer ${tenantAToken}` },
      payload: {
        accountId: tenantAAccountId,
        type: 'INCOME',
        amount: '5000.25',
        idempotencyKey: idem,
      },
    });
    expect(txDup.statusCode).toBe(201);
    expect(txDup.json().data.id).toBe(txId);

    // Reverse transaction concurrently (only 1 succeeds, second gets 422 ALREADY_REVERSED)
    const [rev1, rev2] = await Promise.all([
      app.inject({
        method: 'POST',
        url: `/api/v1/finance/transactions/${txId}/reverse`,
        headers: { authorization: `Bearer ${tenantAToken}` },
      }),
      app.inject({
        method: 'POST',
        url: `/api/v1/finance/transactions/${txId}/reverse`,
        headers: { authorization: `Bearer ${tenantAToken}` },
      }),
    ]);
    expect([rev1.statusCode, rev2.statusCode].sort()).toEqual([200, 422]);
    const revOk = rev1.statusCode === 200 ? rev1 : rev2;
    const revId = revOk.json().data.id;

    // Reversing a reversal entry must be rejected
    const revOfRev = await app.inject({
      method: 'POST',
      url: `/api/v1/finance/transactions/${revId}/reverse`,
      headers: { authorization: `Bearer ${tenantAToken}` },
    });
    expect(revOfRev.statusCode).toBe(422);

    // Account balance should be back to 0.0000
    const accRes = await app.inject({
      method: 'GET',
      url: '/api/v1/finance/accounts',
      headers: { authorization: `Bearer ${tenantAToken}` },
    });
    expect(accRes.json().data[0].balance).toBe('0');

    // Dashboard analytics must not count reversal counter-entry as an operating expense or income
    const dashRes = await app.inject({
      method: 'GET',
      url: '/api/v1/analytics/dashboard',
      headers: { authorization: `Bearer ${tenantAToken}` },
    });
    expect(dashRes.statusCode).toBe(200);
    const kpis = dashRes.json().data.kpis;
    expect(kpis.totalIncome).toBe('0.00');
    expect(kpis.totalExpenses).toBe('0.00');
    expect(kpis.cashBalance).toBe('0.00');
  });
});
